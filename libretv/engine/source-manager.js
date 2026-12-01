'use strict';

/**
 * 采集源健康探测与可用源发现（「源异常自动修复」功能的纯逻辑层）。
 *
 * 目的：采集站域名经常被墙或失效，导致搜索/同步全部失败。本模块负责：
 *   1) 探测当前配置的采集源是否可用（苹果 CMS 搜索接口返回合法 JSON）；
 *   2) 从内置候选池 + 远程源清单（TVBox sources.yaml → 配置 JSON → CMS API）发现新候选；
 *   3) 批量探测候选并挑选健康源，供引擎写回 config.json 并触发 STRM 原地重建。
 *
 * 不读写 config.json / 索引，也不保存状态；调用方（engine-core）负责落盘与迁移。
 */

const cms = require('./cms');

/** 远程候选清单（多通道，任一可达即可；GitHub API 通道额外带 Accept 头） */
const DEFAULT_DISCOVERY_URLS = [
  'https://cdn.jsdelivr.net/gh/TVboxorg/TVbox@main/sources.yaml',
  'https://gh-proxy.org/https://raw.githubusercontent.com/TVboxorg/TVbox/main/sources.yaml',
  'https://api.github.com/repos/TVboxorg/TVbox/contents/sources.yaml',
];

/**
 * 内置候选池：覆盖常见苹果 CMS 采集站（含历史默认源，作为“可用性探测”的候选）。
 * 大部分可能已失效，探测阶段会自动过滤；保留在池中以便某些时段恢复可用。
 */
const DEFAULT_CANDIDATES = [
  { name: '最大资源', url: 'https://api.zuidapi.com/api.php/provide/vod' },
  { name: '无尽资源', url: 'https://api.wujinapi.com/api.php/provide/vod' },
  { name: '非凡资源', url: 'https://api.ffzyapi.com/api.php/provide/vod' },
  { name: '猫眼资源', url: 'https://api.maoyanapi.top/api.php/provide/vod' },
  { name: '豪华资源', url: 'https://hhzyapi.com/api.php/provide/vod' },
  { name: '百度资源', url: 'https://api.apibdzy.com/api.php/provide/vod' },
  { name: '量子资源', url: 'https://lzizy1.com/api.php/provide/vod' },
  { name: '虎牙资源', url: 'https://www.huyaapi.com/api.php/provide/vod' },
  { name: '360资源', url: 'https://360zy.com/api.php/provide/vod' },
  { name: '极速资源', url: 'https://api.jisuzyapi.com/api.php/provide/vod' },
  { name: '暴风资源', url: 'https://bfzyapi.com/api.php/provide/vod' },
  { name: '红牛资源', url: 'https://api.hongniuzy.com/api.php/provide/vod' },
  { name: '索尼资源', url: 'https://suoniapi.com/api.php/provide/vod' },
  { name: '优质资源', url: 'https://api.yzzy-api.com/inc/apijson.php' },
  { name: '如意资源', url: 'https://cj.rycjapi.com/api.php/provide/vod' },
  { name: 'ikun资源', url: 'https://ikunzyapi.com/api.php/provide/vod' },
  { name: '新视觉', url: 'https://xzcjz.com/api.php/provide/vod' },
  { name: '光速资源', url: 'https://api.guangsuapi.com/api.php/provide/vod' },
  { name: '红牛2', url: 'https://www.hongniuzy2.com/api.php/provide/vod' },
  { name: '非凡5', url: 'http://ffzy5.tv/api.php/provide/vod' },
];

/** 探测用搜索关键词：几乎所有苹果 CMS 都能返回合法 JSON（无结果也算成功） */
const DEFAULT_PROBE_KEYWORD = '电影';

/** 判断 URL 是否苹果 CMS 播放接口 */
function isCmsApiUrl(url) {
  const value = String(url || '').trim();
  if (!/^https?:\/\//i.test(value)) return false;
  return /\/api\.php\/provide\/vod(\/|$|\?)/i.test(value) || /\/provide\/vod(\/|$|\?)/i.test(value) || /\/apijson\.php(\?|$)/i.test(value);
}

/** 归一化采集源地址：去首尾空白/末尾斜杠/查询串与 hash */
function normalizeBase(url) {
  const value = typeof url === 'string' ? url.trim() : '';
  if (!/^https?:\/\//i.test(value)) return '';
  try {
    const parsed = new URL(value);
    parsed.search = '';
    parsed.hash = '';
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return value.replace(/[?#].*$/, '').replace(/\/+$/, '');
  }
}

/** 从任意文本（YAML / JSON / TVBox 配置）中提取 CMS API 地址 */
function extractCmsApis(text) {
  const out = new Set();
  if (typeof text !== 'string' || !text) return [];
  // 直接匹配 URL；再按接口特征过滤
  const matches = text.match(/https?:\/\/[^\s"'<>,\\)\]}]+/g) || [];
  for (const raw of matches) {
    const base = normalizeBase(raw.replace(/[),.;]+$/, ''));
    if (base && isCmsApiUrl(base)) out.add(base);
  }
  // JSON 形式：sites[] 里的 api 字段（TVBox）
  try {
    const json = JSON.parse(text);
    collectApisFromJson(json, out, 0);
  } catch {
    /* 非 JSON，忽略 */
  }
  return [...out];
}

function collectApisFromJson(node, out, depth) {
  if (!node || depth > 5) return;
  if (Array.isArray(node)) {
    for (const item of node) collectApisFromJson(item, out, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  for (const key of ['api', 'url', 'api_url', 'apiUrl']) {
    const value = node[key];
    if (typeof value === 'string') {
      const base = normalizeBase(value);
      if (base && isCmsApiUrl(base)) out.add(base);
    }
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') collectApisFromJson(value, out, depth + 1);
  }
}

/** 从源清单文本中提取“配置地址”（TVBox 接口 JSON / 订阅 URL） */
function extractConfigUrls(text) {
  const out = new Set();
  if (typeof text !== 'string' || !text) return [];
  // YAML: url: "https://..."；JSON: "url": "https://..."
  const re = /(?:^|[\s,{])["']?url["']?\s*[:=]\s*["']?(https?:\/\/[^"'\s,]+)/g;
  let match;
  while ((match = re.exec(text))) {
    const raw = match[1].replace(/[),.;]+$/, '');
    const base = normalizeBase(raw);
    if (!base) continue;
    if (isCmsApiUrl(base)) continue;
    if (/\.m3u8?(\?|$)/i.test(base)) continue;
    out.add(base);
  }
  return [...out];
}

/** 拉取文本（带超时；GitHub API 通道自动加 Accept 头） */
async function fetchText(fetchImpl, url, options = {}) {
  const impl = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000;
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    ...(options.headers || {}),
  };
  try {
    if (String(url).includes('api.github.com')) headers.Accept = 'application/vnd.github.raw';
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined;
    const res = await impl(url, { method: 'GET', headers, redirect: 'follow', signal });
    const status = Number(res && res.status) || 0;
    let contentType = '';
    try {
      contentType = res && res.headers && typeof res.headers.get === 'function' ? String(res.headers.get('content-type') || '') : '';
    } catch {
      /* ignore */
    }
    const text = typeof res.text === 'function' ? await res.text() : '';
    if (status < 200 || status >= 300) return { ok: false, status, error: `HTTP ${status}` };
    return { ok: true, status, text, contentType };
  } catch (err) {
    return { ok: false, error: (err && err.message) || '网络错误' };
  }
}

/** 并发受限地执行任务 */
async function mapLimit(items, limit, fn) {
  const list = Array.isArray(items) ? items : [];
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 4;
  const results = new Array(list.length);
  let cursor = 0;
  async function worker() {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= list.length) return;
      try {
        results[index] = await fn(list[index], index);
      } catch (err) {
        results[index] = { ok: false, error: (err && err.message) || '执行失败' };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(max, list.length) }, () => worker()));
  return results;
}

/** 明显是图片/二进制/网页（非 TVBox JSON 配置）的内容，跳过解析 */
function isBinaryContent(contentType, text) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.startsWith('image/') || ct.includes('octet-stream') || ct.includes('application/zip')) return true;
  const sample = String(text || '').slice(0, 64);
  if (sample.startsWith('\u0000') || sample.includes('\u0000')) return true;
  // 二进制/图片魔数（JFIF/PNG/JPEG/PDF/zip）
  if (/^\uFFFD/.test(sample) || /^\x89PNG/.test(sample) || sample.startsWith('\uFFFD\uFFFD')) return true;
  if (sample.startsWith('\uFFFDJFIF') || sample.startsWith('JFIF')) return true;
  return false;
}

/**
 * 从远程清单发现候选 CMS API。
 * @returns {Promise<string[]>} 归一化后的 CMS API 地址列表
 */
async function discoverCandidates(options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  const discoveryUrls = Array.isArray(options.discoveryUrls) && options.discoveryUrls.length > 0
    ? options.discoveryUrls
    : DEFAULT_DISCOVERY_URLS;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000;
  const maxConfigUrls = Number(options.maxConfigUrls) > 0 ? Math.min(30, Number(options.maxConfigUrls)) : 20;
  const concurrency = Number(options.concurrency) > 0 ? Math.min(8, Number(options.concurrency)) : 4;
  const logger = options.logger && typeof options.logger === 'object' ? options.logger : null;

  const apis = new Set();
  const configUrls = new Set();

  for (const url of discoveryUrls.slice(0, 4)) {
    const res = await fetchText(fetchImpl, url, { timeoutMs });
    if (!res.ok) continue;
    for (const api of extractCmsApis(res.text)) apis.add(api);
    for (const cfg of extractConfigUrls(res.text)) configUrls.add(cfg);
  }

  const toFetch = [...configUrls].slice(0, maxConfigUrls);
  const fetched = await mapLimit(toFetch, concurrency, (url) => fetchText(fetchImpl, url, { timeoutMs }));
  let usableConfigs = 0;
  for (const res of fetched) {
    if (!res || !res.ok || !res.text) continue;
    if (isBinaryContent(res.contentType, res.text)) continue;
    const found = extractCmsApis(res.text);
    if (found.length > 0) usableConfigs += 1;
    for (const api of found) apis.add(api);
  }

  const list = [...apis];
  if (logger && typeof logger.info === 'function') {
    logger.info(
      `候选源发现: 配置地址 ${toFetch.length} 个（含接口配置 ${usableConfigs} 个），发现 CMS 接口 ${list.length} 个`
    );
  }
  return list;
}

/** 探测单个采集源（搜索接口返回合法 list 即视为可用） */
async function probeSource(options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  const base = normalizeBase(options.url || options.base);
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 6000;
  const keyword = typeof options.keyword === 'string' && options.keyword.trim() ? options.keyword.trim() : DEFAULT_PROBE_KEYWORD;
  const startedAt = Date.now();
  if (!base) return { ok: false, url: String(options.url || ''), ms: 0, count: 0, error: '无效地址' };
  const result = await cms.searchVods({
    sourceApiBase: base,
    keyword,
    fetchImpl,
    timeoutMs,
    retries: 0,
  });
  const ms = Date.now() - startedAt;
  if (!result.ok) return { ok: false, url: base, ms, count: 0, error: result.error || '探测失败' };
  return { ok: true, url: base, ms, count: Array.isArray(result.list) ? result.list.length : 0, error: '' };
}

/** 批量探测（并发受限） */
async function probeSources(options = {}) {
  const sources = Array.isArray(options.sources) ? options.sources : [];
  const list = sources
    .map((item) => {
      if (typeof item === 'string') return { name: '', url: item };
      if (item && typeof item === 'object') return { name: String(item.name || ''), url: String(item.url || '') };
      return null;
    })
    .filter((item) => item && item.url);
  const concurrency = Number(options.concurrency) > 0 ? Math.min(8, Number(options.concurrency)) : 5;
  const results = await mapLimit(list, concurrency, (item) =>
    probeSource({
      fetchImpl: options.fetchImpl,
      url: item.url,
      timeoutMs: options.timeoutMs,
      keyword: options.keyword,
    })
  );
  return results.map((probe, index) => ({ ...probe, name: list[index].name || '' }));
}

/** 过滤并按质量排序（延迟低、结果多优先），去重后截取 maxSources */
function selectHealthy(probed, options = {}) {
  const maxSources = Number(options.maxSources) > 0 ? Math.min(10, Math.floor(Number(options.maxSources))) : 4;
  const seen = new Set();
  return (Array.isArray(probed) ? probed : [])
    .filter((item) => item && item.ok && item.url)
    .sort((a, b) => (a.ms || 0) - (b.ms || 0) || (b.count || 0) - (a.count || 0))
    .filter((item) => {
      const base = normalizeBase(item.url);
      if (!base || seen.has(base)) return false;
      seen.add(base);
      return true;
    })
    .slice(0, maxSources)
    .map((item) => ({ name: item.name || hostNameOf(item.url), url: normalizeBase(item.url), ms: item.ms || 0, count: item.count || 0 }));
}

/** 合并：优先保留已健康的现有源（名字不变），再用新发现源补足到 maxSources */
function mergeHealthySources(existingHealthy, discoveredHealthy, maxSources) {
  const limit = Number(maxSources) > 0 ? Math.min(10, Math.floor(Number(maxSources))) : 4;
  const out = [];
  const seen = new Set();
  for (const item of [...(existingHealthy || []), ...(discoveredHealthy || [])]) {
    if (!item || !item.url) continue;
    const base = normalizeBase(item.url);
    if (!base || seen.has(base)) continue;
    seen.add(base);
    out.push({ name: item.name || hostNameOf(base), url: base });
    if (out.length >= limit) break;
  }
  return out;
}

function hostNameOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return String(url || '');
  }
}

/** 生成 config.sources 形态（key 按位置 env_i 保持兼容） */
function buildConfigSources(list) {
  return (Array.isArray(list) ? list : []).map((item, index) => ({
    key: `env_${index}`,
    name: item.name || hostNameOf(item.url),
    url: normalizeBase(item.url),
  }));
}

/** 源集合签名（用于判断“是否真的变化”） */
function sourcesSignature(list) {
  return (Array.isArray(list) ? list : [])
    .map((item) => normalizeBase(typeof item === 'string' ? item : item && item.url))
    .filter(Boolean)
    .sort()
    .join('\n');
}

module.exports = {
  DEFAULT_DISCOVERY_URLS,
  DEFAULT_CANDIDATES,
  DEFAULT_PROBE_KEYWORD,
  isCmsApiUrl,
  normalizeBase,
  extractCmsApis,
  extractConfigUrls,
  fetchText,
  discoverCandidates,
  probeSource,
  probeSources,
  selectHealthy,
  mergeHealthySources,
  buildConfigSources,
  sourcesSignature,
  hostNameOf,
  mapLimit,
};
