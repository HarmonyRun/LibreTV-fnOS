'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sourceManager = require('../source-manager');

function jsonResponse(payload, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)),
  };
}

const CMS = 'https://good-a.example.com/api.php/provide/vod';
const CMS2 = 'https://good-b.example.com/api.php/provide/vod';

test('normalizeBase / isCmsApiUrl / extractCmsApis', () => {
  assert.equal(sourceManager.normalizeBase(CMS + '/?ac=videolist&wd=x'), CMS);
  assert.equal(sourceManager.normalizeBase('not-a-url'), '');
  assert.equal(sourceManager.isCmsApiUrl(CMS), true);
  assert.equal(sourceManager.isCmsApiUrl('https://example.com/inc/apijson.php'), true);
  assert.equal(sourceManager.isCmsApiUrl('https://example.com/index.m3u8'), false);

  const text = `sources:
  - name: a
    api: "${CMS}"
  - api: ${CMS2}?ac=videolist
  - api: https://example.com/index.m3u8`;
  const apis = sourceManager.extractCmsApis(text);
  assert.deepEqual(apis.sort(), [CMS, CMS2].sort());
});

test('extractConfigUrls：从 YAML/JSON 清单提取配置地址并排除采集接口', () => {
  const text = `sources:
  - url: "https://cfg.example.com/tv.json"
  - url: ${CMS}
  - url: "https://live.example.com/list.m3u"`;
  const urls = sourceManager.extractConfigUrls(text);
  assert.deepEqual(urls, ['https://cfg.example.com/tv.json']);
});

test('probeSource：合法 list 视为可用，网络错误视为不可用', async () => {
  const ok = await sourceManager.probeSource({
    url: CMS,
    fetchImpl: async () => jsonResponse({ code: 1, list: [{ vod_id: 1, vod_name: '测试' }] }),
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.count, 1);
  assert.equal(ok.url, CMS);

  const bad = await sourceManager.probeSource({
    url: CMS,
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    },
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /网络错误|ECONNRESET/);
});

test('selectHealthy / mergeHealthySources / buildConfigSources / signature', () => {
  const probed = [
    { ok: true, url: CMS, ms: 300, count: 2 },
    { ok: true, url: CMS2, ms: 100, count: 1 },
    { ok: true, url: 'https://bad.example.com/api.php/provide/vod', ms: 999, count: 9 },
    { ok: false, url: 'https://down.example.com/api.php/provide/vod', error: 'x' },
  ];
  const healthy = sourceManager.selectHealthy(probed, { maxSources: 2 });
  assert.deepEqual(
    healthy.map((item) => item.url),
    [CMS2, CMS]
  );
  // 去重 + 保留已有健康源名称
  const merged = sourceManager.mergeHealthySources(
    [{ name: '旧源名', url: CMS }],
    [{ name: '', url: CMS2 }, { name: 'dup', url: CMS }],
    4
  );
  assert.deepEqual(merged, [
    { name: '旧源名', url: CMS },
    { name: 'good-b.example.com', url: CMS2 },
  ]);
  const cfgSources = sourceManager.buildConfigSources(merged);
  assert.deepEqual(cfgSources.map((item) => item.key), ['env_0', 'env_1']);
  assert.equal(sourceManager.sourcesSignature(cfgSources), sourceManager.sourcesSignature(merged));
  assert.notEqual(
    sourceManager.sourcesSignature(cfgSources),
    sourceManager.sourcesSignature([{ url: CMS2 }])
  );
});

test('discoverCandidates：清单 → TVBox 配置 JSON → CMS 接口', async () => {
  const discovery = 'https://cdn.example.com/sources.yaml';
  const configUrl = 'https://cfg.example.com/tv.json';
  const fetchImpl = async (url) => {
    if (url === discovery || url.includes('sources.yaml')) {
      return jsonResponse(`sources:\n  - url: "${configUrl}"\n`);
    }
    if (url === configUrl) {
      return jsonResponse({
        sites: [
          { key: 'a', type: 1, api: CMS },
          { key: 'b', type: 3, api: 'https://spider.example.com/x' },
          { key: 'c', type: 1, api: CMS2 + '?ac=videolist' },
        ],
      });
    }
    throw new Error('unexpected ' + url);
  };
  const apis = await sourceManager.discoverCandidates({
    fetchImpl,
    discoveryUrls: [discovery],
    timeoutMs: 2000,
    maxConfigUrls: 4,
  });
  assert.deepEqual(apis.sort(), [CMS, CMS2].sort());
});
