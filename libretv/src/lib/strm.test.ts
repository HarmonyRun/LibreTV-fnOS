import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUTO_SOURCE_INTERVAL_HOURS,
  DEFAULT_AUTO_SOURCE_MAX_SOURCES,
  DEFAULT_FNV_BASE_URL,
  DEFAULT_SYNC_INTERVAL_HOURS,
  fnvStatus,
  formatAutoSourceResult,
  formatMigrateResult,
  formatRemoveResult,
  formatSyncResult,
  makeJobId,
  mergeStrmConfig,
  normalizeStrmRoot,
  normalizeSyncInterval,
  publicStrmConfig,
  summarizeIndex,
  tailLogLines,
  validateAddPayload,
  validateRefreshPayload,
  validateRemovePayload,
} from './strm';

describe('validateAddPayload', () => {
  it('接受合法 payload 并补齐可选字段', () => {
    const r = validateAddPayload({
      sourceApiBase: 'https://example.com/api.php/provide/vod',
      vodId: '12345',
      type: 'movie',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual({
      sourceApiBase: 'https://example.com/api.php/provide/vod',
      sourceName: '',
      sourceDetailBase: '',
      vodId: '12345',
      vodName: '',
      vodYear: '',
      type: 'movie',
    });
  });

  it('保留完整字段并允许数字 vodId', () => {
    const r = validateAddPayload({
      sourceApiBase: ' http://example.com/api.php/provide/vod ',
      sourceName: '示例源',
      sourceDetailBase: 'https://example.com',
      vodId: 42,
      vodName: '沙丘',
      vodYear: '2021',
      type: 'tv',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.sourceApiBase).toBe('http://example.com/api.php/provide/vod');
    expect(r.value.vodId).toBe('42');
    expect(r.value.type).toBe('tv');
  });

  it('拒绝非法源地址 / 空 vodId / 超长 vodId / 非法类型', () => {
    const base = { sourceApiBase: 'https://a.com/api', vodId: '1', type: 'movie' };
    expect(validateAddPayload({ ...base, sourceApiBase: 'ftp://a.com' }).ok).toBe(false);
    expect(validateAddPayload({ ...base, vodId: '' }).ok).toBe(false);
    expect(validateAddPayload({ ...base, vodId: 'x'.repeat(65) }).ok).toBe(false);
    expect(validateAddPayload({ ...base, type: 'anime' }).ok).toBe(false);
    expect(validateAddPayload(null).ok).toBe(false);
  });

  it('拒绝非 http(s) 的 sourceDetailBase', () => {
    const r = validateAddPayload({
      sourceApiBase: 'https://a.com/api',
      vodId: '1',
      type: 'movie',
      sourceDetailBase: 'javascript:alert(1)',
    });
    expect(r.ok).toBe(false);
  });

  it('记录源归属 sourceKind：只接受 preset / user，缺省不写', () => {
    const base = { sourceApiBase: 'https://a.com/api', vodId: '1', type: 'movie' };
    const preset = validateAddPayload({ ...base, sourceKind: 'preset' });
    expect(preset.ok && preset.value.sourceKind).toBe('preset');
    const user = validateAddPayload({ ...base, sourceKind: 'user' });
    expect(user.ok && user.value.sourceKind).toBe('user');
    // 缺省 / 空字符串：不落该字段（引擎按预置源历史推断）
    const legacy = validateAddPayload(base);
    expect(legacy.ok && 'sourceKind' in legacy.value).toBe(false);
    const empty = validateAddPayload({ ...base, sourceKind: '' });
    expect(empty.ok && 'sourceKind' in empty.value).toBe(false);
    // 非法值直接拒绝
    expect(validateAddPayload({ ...base, sourceKind: 'sub' }).ok).toBe(false);
  });
});

describe('validateRefreshPayload', () => {
  it('只接受 sourceApiBase + vodId', () => {
    expect(validateRefreshPayload({ sourceApiBase: 'https://a.com/api', vodId: '9' }).ok).toBe(true);
    expect(validateRefreshPayload({ sourceApiBase: 'https://a.com/api' }).ok).toBe(false);
    expect(validateRefreshPayload({ vodId: '9' }).ok).toBe(false);
  });
});

describe('validateRemovePayload', () => {
  it('只带 key 时补齐空字符串字段', () => {
    const r = validateRemovePayload({ key: 'https://a.com/api::1' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual({ key: 'https://a.com/api::1', title: '', year: '' });
  });

  it('无 key 时可用 title，并去除首尾空格 / 支持可选精确条件', () => {
    const r = validateRemovePayload({
      title: '  庆余年  ',
      year: ' 2019 ',
      type: 'tv',
      season: 2,
      dryRun: false,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual({
      key: '',
      title: '庆余年',
      year: '2019',
      type: 'tv',
      season: 2,
      dryRun: false,
    });
  });

  it('key / title 至少提供一个，非对象直接拒绝', () => {
    expect(validateRemovePayload({}).ok).toBe(false);
    expect(validateRemovePayload({ key: '   ', title: '   ' }).ok).toBe(false);
    expect(validateRemovePayload(null).ok).toBe(false);
    expect(validateRemovePayload('key').ok).toBe(false);
    expect(validateRemovePayload([]).ok).toBe(false);
  });

  it('key 最长 512 / title 最长 256', () => {
    expect(validateRemovePayload({ key: 'k'.repeat(512) }).ok).toBe(true);
    expect(validateRemovePayload({ key: 'k'.repeat(513) }).ok).toBe(false);
    expect(validateRemovePayload({ title: 't'.repeat(256) }).ok).toBe(true);
    expect(validateRemovePayload({ title: 't'.repeat(257) }).ok).toBe(false);
    expect(validateRemovePayload({ key: 'k'.repeat(513) })).toEqual({
      ok: false,
      error: 'key 过长（最多 512 字符）',
    });
  });

  it('season 只能是 1–99 的正整数（数字字符串也接受）', () => {
    for (const bad of [0, 100, 1.5, -1, 'abc', true, '0', '100']) {
      expect(validateRemovePayload({ key: 'k', season: bad }).ok, String(bad)).toBe(false);
    }
    for (const good of [1, 99, '3', ' 12 ']) {
      expect(validateRemovePayload({ key: 'k', season: good }).ok, String(good)).toBe(true);
    }
    const r = validateRemovePayload({ key: 'k', season: '3' });
    expect(r.ok && r.value.season).toBe(3);
  });

  it('type 只能是 movie/tv，dryRun 只能是 boolean', () => {
    expect(validateRemovePayload({ key: 'k', type: 'movie' }).ok).toBe(true);
    expect(validateRemovePayload({ key: 'k', type: 'tv' }).ok).toBe(true);
    expect(validateRemovePayload({ key: 'k', type: 'anime' }).ok).toBe(false);
    expect(validateRemovePayload({ key: 'k', dryRun: true }).ok).toBe(true);
    expect(validateRemovePayload({ key: 'k', dryRun: 'yes' }).ok).toBe(false);
    expect(validateRemovePayload({ key: 'k', dryRun: 1 }).ok).toBe(false);
  });

  it('非法输入返回中文错误信息', () => {
    expect(validateRemovePayload({})).toEqual({ ok: false, error: 'key 与 title 至少需要提供一个' });
    expect(validateRemovePayload({ key: 'k', type: 'anime' })).toEqual({
      ok: false,
      error: 'type 只能是 movie 或 tv',
    });
    expect(validateRemovePayload({ key: 'k', dryRun: 'yes' })).toEqual({
      ok: false,
      error: 'dryRun 必须是布尔值',
    });
  });
});

describe('formatRemoveResult', () => {
  it('按引擎契约输出目录数 / 文件数 / 索引移除数', () => {
    expect(
      formatRemoveResult({
        ok: true,
        mode: 'resource',
        dirsRemoved: 1,
        deletedFiles: 3,
        entriesRemoved: 1,
        prunedEntries: 0,
        failed: 0,
      })
    ).toBe('已移除 1 个目录（3 个文件），索引移除 1 条');
  });

  it('只移除某季时补充裁剪说明，失败目录数用警示补充', () => {
    expect(
      formatRemoveResult({
        dirsRemoved: 1,
        deletedFiles: 8,
        entriesRemoved: 0,
        prunedEntries: 1,
        failed: 2,
      })
    ).toBe('已移除 1 个目录（8 个文件），索引移除 0 条 · 1 条索引仅移除该季 · 2 个目录删除失败');
  });

  it('兼容旧实现的数组写法与 dryRun 前缀', () => {
    expect(
      formatRemoveResult({ dryRun: true, deletedDirs: ['a', 'b'], deletedFiles: 5, removedEntries: [{}, {}] })
    ).toBe('试运行 · 已移除 2 个目录（5 个文件），索引移除 2 条');
  });

  it('空结果返回空字符串，字段缺失按 0 处理', () => {
    expect(formatRemoveResult(null)).toBe('');
    expect(formatRemoveResult({})).toBe('');
    expect(formatRemoveResult({ dirsRemoved: 0, deletedFiles: 0, entriesRemoved: 0 })).toBe(
      '已移除 0 个目录（0 个文件），索引移除 0 条'
    );
  });
});

describe('makeJobId', () => {
  it('生成 job-<epochMs>-<6位随机> 格式', () => {
    expect(makeJobId(1710000000000, () => 'a1b2c3')).toBe('job-1710000000000-a1b2c3');
    expect(makeJobId(1710000000000, () => 'ZZZ')).toBe('job-1710000000000-zzz000');
    expect(makeJobId()).toMatch(/^job-\d{10,}-[a-z0-9]{6}$/);
  });
});

describe('publicStrmConfig', () => {
  it('脱敏所有密码类字段，只暴露 hasXxx', () => {
    const raw = {
      port: 8090,
      password: 'libretv',
      strmRoot: '/vol2/1000/liberTV/strmdata',
      syncIntervalHours: 6,
      movieLibraryName: '电影',
      tvLibraryName: '剧集',
      fnv: {
        enabled: true,
        baseUrl: 'http://127.0.0.1:5666',
        username: 'admin',
        password: 'p',
        secretString: 's',
        apiKey: 'k',
        libraryName: 'LibreTV',
      },
      sources: [{ key: 'a', name: 'a', url: 'https://a.com' }],
    };
    const pub = publicStrmConfig(raw);
    expect(pub.strmRoot).toBe('/vol2/1000/liberTV/strmdata');
    expect(pub.hasPassword).toBe(true);
    expect(pub.fnv).toMatchObject({
      enabled: true,
      baseUrl: 'http://127.0.0.1:5666',
      username: 'admin',
      hasPassword: true,
      hasSecretString: true,
      hasApiKey: true,
    });
    const text = JSON.stringify(pub);
    expect(text).not.toContain('libretv');
    expect(text).not.toContain('"secretString"');
    expect(text).not.toContain('"apiKey"');
  });

  it('缺失字段回退默认值（未配置时 strmRoot 为空）', () => {
    const pub = publicStrmConfig(null);
    expect(pub.strmRoot).toBe('');
    expect(pub.syncIntervalHours).toBe(DEFAULT_SYNC_INTERVAL_HOURS);
    expect(pub.fnv.baseUrl).toBe(DEFAULT_FNV_BASE_URL);
    expect(pub.fnv.enabled).toBe(false);
    expect(pub.hasPassword).toBe(false);
  });

  it('容忍损坏的 fnv / 越界间隔', () => {
    expect(publicStrmConfig({ fnv: 'oops', syncIntervalHours: 999 }).syncIntervalHours).toBe(
      DEFAULT_SYNC_INTERVAL_HOURS
    );
  });
});

describe('paths & interval validation', () => {
  it('normalizeStrmRoot 规范化绝对路径', () => {
    expect(normalizeStrmRoot('/vol2/1000//liberTV/./strmdata/')).toBe('/vol2/1000/liberTV/strmdata');
    expect(normalizeStrmRoot('/vol2/1000/a/../strmdata')).toBe('/vol2/1000/strmdata');
    expect(normalizeStrmRoot('relative/path')).toBeNull();
    expect(normalizeStrmRoot('/../etc')).toBeNull();
    expect(normalizeStrmRoot('/vol2/1000/\u0000bad')).toBeNull();
  });

  it('normalizeSyncInterval 只接受 1–168 整数', () => {
    expect(normalizeSyncInterval(6)).toBe(6);
    expect(normalizeSyncInterval('12')).toBe(12);
    for (const v of [0, 169, 1.5, 'abc', null, undefined, -1]) {
      expect(normalizeSyncInterval(v)).toBeNull();
    }
  });
});

describe('mergeStrmConfig', () => {
  const current = {
    port: 8090,
    password: 'old-password',
    strmRoot: '/vol2/1000/liberTV/strmdata',
    syncIntervalHours: 6,
    movieLibraryName: 'LibreTV 电影',
    tvLibraryName: 'LibreTV 剧集',
    sources: [{ key: 'a', name: 'a', url: 'https://a.com' }],
    fnv: { enabled: false, baseUrl: '', password: 'old-fnv-password', secretString: 'old-secret', apiKey: 'old-key' },
  };

  it('部分更新保留未提交字段（含引擎侧 port / sources）', () => {
    const r = mergeStrmConfig(current, { syncIntervalHours: 12 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.syncIntervalHours).toBe(12);
    expect(r.value.port).toBe(8090);
    expect(r.value.sources).toEqual(current.sources);
    expect(r.value.password).toBe('old-password');
  });

  it('strmRoot 必须是绝对路径且不得位于应用内部 / 系统目录', () => {
    for (const bad of ['relative/path', '/vol1/@appdata/libretv', '/vol1/@appstore/x', '/var/apps/libretv', '/usr/local/x', '/etc/libretv', '/proc/x', '/sys/x', '/']) {
      const r = mergeStrmConfig(current, { strmRoot: bad });
      expect(r.ok, bad).toBe(false);
    }
    const ok = mergeStrmConfig(current, { strmRoot: '/vol2/1000/liberTV/strmdata/' });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.value.strmRoot).toBe('/vol2/1000/liberTV/strmdata');
  });

  it('同步间隔越界 / 非整数时拒绝', () => {
    for (const bad of [0, 169, 1.5, 'abc']) {
      expect(mergeStrmConfig(current, { syncIntervalHours: bad }).ok).toBe(false);
    }
  });

  it('密码类字段传空字符串表示保持原值', () => {
    const r = mergeStrmConfig(current, {
      password: '',
      fnv: { password: '', secretString: '', apiKey: '', username: 'admin' },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.password).toBe('old-password');
    expect(r.value.fnv).toMatchObject({
      password: 'old-fnv-password',
      secretString: 'old-secret',
      apiKey: 'old-key',
      username: 'admin',
    });
  });

  it('密码类字段非空时覆盖', () => {
    const r = mergeStrmConfig(current, {
      password: 'new-password',
      fnv: { password: 'new-fnv', secretString: 'new-secret', apiKey: 'new-key' },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.password).toBe('new-password');
    expect(r.value.fnv).toMatchObject({
      password: 'new-fnv',
      secretString: 'new-secret',
      apiKey: 'new-key',
    });
  });

  it('fnv.baseUrl 允许 http(s) 或留空', () => {
    for (const bad of ['127.0.0.1:5666', 'ftp://x', 'javascript:alert(1)']) {
      expect(mergeStrmConfig(current, { fnv: { baseUrl: bad } }).ok, bad).toBe(false);
    }
    for (const okUrl of ['', 'http://127.0.0.1:5666', 'https://fnv.local']) {
      expect(mergeStrmConfig(current, { fnv: { baseUrl: okUrl } }).ok, okUrl).toBe(true);
    }
  });

  it('字符串长度超限时拒绝', () => {
    expect(mergeStrmConfig(current, { fnv: { password: 'x'.repeat(257) } }).ok).toBe(false);
    expect(mergeStrmConfig(current, { movieLibraryName: 'x'.repeat(129) }).ok).toBe(false);
    expect(mergeStrmConfig(current, { strmRoot: `/${'a'.repeat(600)}` }).ok).toBe(false);
  });

  it('非对象 patch 直接拒绝', () => {
    expect(mergeStrmConfig(current, null).ok).toBe(false);
    expect(mergeStrmConfig(current, '[]').ok).toBe(false);
  });
});

describe('summarizeIndex / tailLogLines / 状态文案', () => {
  it('汇总索引条目数与类型，损坏结构返回 0', () => {
    const summary = summarizeIndex({
      entries: {
        'https://a.com::1': { type: 'movie' },
        'https://a.com::2': { type: 'movie' },
        'https://a.com::3': { type: 'tv' },
      },
    });
    expect(summary).toEqual({ count: 3, types: { movie: 2, tv: 1 } });
    expect(summarizeIndex(null)).toEqual({ count: 0, types: {} });
    expect(summarizeIndex({ entries: 'oops' })).toEqual({ count: 0, types: {} });
  });

  it('日志取末尾 N 行并忽略空行', () => {
    const log = ['a', '', 'b', 'c', 'd'].join('\n');
    expect(tailLogLines(log, 2)).toEqual(['c', 'd']);
    expect(tailLogLines('', 50)).toEqual([]);
  });

  it('FnV 状态文案覆盖未配置 / 降级 / 错误 / 已配置', () => {
    expect(fnvStatus(null).label).toBe('未配置');
    expect(fnvStatus({ fnv: { configured: false } }).label).toBe('未配置');
    expect(fnvStatus({ fnv: { configured: true, lastMode: 'fallback', lastError: 'x' } })).toMatchObject({
      label: '降级',
      tone: 'warn',
    });
    expect(fnvStatus({ fnv: { configured: true, lastError: 'boom' } }).label).toBe('错误');
    expect(fnvStatus({ fnv: { configured: true, lastMode: 'api' } })).toMatchObject({
      label: '已配置',
      tone: 'ok',
    });
  });

  it('同步结果摘要', () => {
    expect(formatSyncResult({ checked: 3, updated: 1, deleted: 0, orphansDeleted: 2, errors: 0 })).toBe(
      '检查 3 · 更新 1 · 删除 0 · 孤儿 2 · 错误 0'
    );
    expect(formatSyncResult(null)).toBe('');
  });
});

describe('formatMigrateResult', () => {
  it('按契约输出迁移 / 跳过 / 失败数量', () => {
    expect(
      formatMigrateResult({
        ok: true,
        dryRun: false,
        checked: 5,
        migrated: 3,
        skipped: 1,
        failed: 1,
        entries: [{ title: '庆余年', from: 'https://a.com/api', to: 'https://b.com/api', files: 3 }],
      })
    ).toBe('迁移 3 条（跳过 1，失败 1）');
  });

  it('dryRun 结果加「试运行」前缀', () => {
    expect(formatMigrateResult({ dryRun: true, migrated: 2, skipped: 0, failed: 0 })).toBe(
      '试运行 · 迁移 2 条（跳过 0，失败 0）'
    );
  });

  it('字段缺失按 0 处理，空结果返回空字符串', () => {
    expect(formatMigrateResult({ migrated: 2 })).toBe('迁移 2 条（跳过 0，失败 0）');
    expect(formatMigrateResult({})).toBe('');
    expect(formatMigrateResult(null)).toBe('');
  });
});

describe('autoSource 配置（公开视图 / 部分更新）', () => {
  it('publicStrmConfig 缺省时回退默认值（enabled / interval 6 / maxSources 4 / discovery）', () => {
    const pub = publicStrmConfig(null);
    expect(pub.autoSource).toEqual({
      enabled: true,
      intervalHours: DEFAULT_AUTO_SOURCE_INTERVAL_HOURS,
      maxSources: DEFAULT_AUTO_SOURCE_MAX_SOURCES,
      discoveryEnabled: true,
    });
  });

  it('publicStrmConfig 读取已保存值，非法值回退默认', () => {
    const pub = publicStrmConfig({
      autoSource: { enabled: false, intervalHours: 12, maxSources: 8, discoveryEnabled: false },
    });
    expect(pub.autoSource).toEqual({
      enabled: false,
      intervalHours: 12,
      maxSources: 8,
      discoveryEnabled: false,
    });
    const bad = publicStrmConfig({ autoSource: { intervalHours: 0, maxSources: 99, enabled: 'yes' } });
    expect(bad.autoSource).toEqual({
      enabled: true,
      intervalHours: DEFAULT_AUTO_SOURCE_INTERVAL_HOURS,
      maxSources: DEFAULT_AUTO_SOURCE_MAX_SOURCES,
      discoveryEnabled: true,
    });
  });

  it('mergeStrmConfig 只更新提交的 autoSource 字段，其它字段与 sources 保持原值', () => {
    const current = {
      strmRoot: '/vol2/1000/strmdata',
      sources: [{ name: 'A', url: 'https://a.com/api.php/provide/vod' }],
      autoSource: { enabled: true, intervalHours: 6, maxSources: 4, discoveryEnabled: true },
    };
    const r = mergeStrmConfig(current, { autoSource: { enabled: false, intervalHours: 12 } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.autoSource).toEqual({
      enabled: false,
      intervalHours: 12,
      maxSources: 4,
      discoveryEnabled: true,
    });
    expect(r.value.sources).toEqual(current.sources);
    expect(r.value.strmRoot).toBe(current.strmRoot);
  });

  it('mergeStrmConfig 校验 autoSource 字段类型与范围', () => {
    const current = { autoSource: { enabled: true, intervalHours: 6, maxSources: 4, discoveryEnabled: true } };
    expect(mergeStrmConfig(current, { autoSource: { enabled: 'yes' } }).ok).toBe(false);
    expect(mergeStrmConfig(current, { autoSource: { discoveryEnabled: 1 } }).ok).toBe(false);
    expect(mergeStrmConfig(current, { autoSource: { intervalHours: 0 } }).ok).toBe(false);
    expect(mergeStrmConfig(current, { autoSource: { intervalHours: 169 } }).ok).toBe(false);
    expect(mergeStrmConfig(current, { autoSource: { intervalHours: 1.5 } }).ok).toBe(false);
    expect(mergeStrmConfig(current, { autoSource: { maxSources: 0 } }).ok).toBe(false);
    expect(mergeStrmConfig(current, { autoSource: { maxSources: 11 } }).ok).toBe(false);
    expect(mergeStrmConfig(current, { autoSource: { maxSources: 2.5 } }).ok).toBe(false);
    expect(mergeStrmConfig(current, { autoSource: 'oops' }).ok).toBe(false);
    // 合法边界
    expect(mergeStrmConfig(current, { autoSource: { intervalHours: 1, maxSources: 10 } }).ok).toBe(true);
  });

  it('autoSource 传 undefined 视为不更新', () => {
    const current = { autoSource: { enabled: false, intervalHours: 6 } };
    const r = mergeStrmConfig(current, { autoSource: undefined });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.autoSource).toEqual(current.autoSource);
  });
});

describe('formatAutoSourceResult', () => {
  it('发生切换：输出切换源数、检查数与迁移条数', () => {
    expect(
      formatAutoSourceResult({
        ok: true,
        dryRun: false,
        switched: true,
        checked: 5,
        healthy: 2,
        from: ['https://a.com/api'],
        to: ['https://b.com/api'],
        migrated: 17,
        skipped: 2,
        failed: 0,
        error: '',
      })
    ).toBe('已切换 1 个源（检查 5，迁移 17 条）');
  });

  it('未切换：输出当前健康源数', () => {
    expect(
      formatAutoSourceResult({ ok: true, dryRun: false, switched: false, checked: 4, healthy: 4, migrated: 0 })
    ).toBe('源正常，未切换（健康 4 个）');
  });

  it('dryRun 预览加前缀并使用「将切换 / 预期迁移」措辞', () => {
    expect(
      formatAutoSourceResult({ dryRun: true, switched: true, checked: 3, from: [], to: ['a', 'b'], migrated: 5 })
    ).toBe('试运行 · 将切换 2 个源（检查 3，预期迁移 5 条）');
    expect(formatAutoSourceResult({ dryRun: true, switched: false, healthy: 3 })).toBe(
      '试运行 · 源正常，未切换（健康 3 个）'
    );
  });

  it('结果级失败（任务本身完成但引擎拒绝执行）优先展示错误', () => {
    expect(formatAutoSourceResult({ ok: false, error: '自动修复未开启' })).toBe(
      '自动修复失败：自动修复未开启'
    );
    expect(formatAutoSourceResult({ ok: false, dryRun: true, error: '已有采集源检测任务在进行' })).toBe(
      '试运行 · 自动修复失败：已有采集源检测任务在进行'
    );
  });

  it('空结果 / null 返回空字符串', () => {
    expect(formatAutoSourceResult(null)).toBe('');
    expect(formatAutoSourceResult({})).toBe('');
  });
});
