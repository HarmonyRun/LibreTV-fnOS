import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET, POST } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import type { StrmConfigPublic } from '@/lib/strm';

/**
 * STRM 配置接口单测：公开配置包含脱敏的 autoSource（缺省时回退默认值），
 * POST 支持只更新 autoSource 的部分字段且不影响 config.json 其它字段。
 */

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-strm-config-'));
const configFile = path.join(dataDir, 'config.json');

function makeRequest(method: 'GET' | 'POST', body?: unknown): Request {
  const { token } = signSession();
  return new Request('https://local.test/api/strm/config', {
    method,
    headers: { cookie: `${SESSION_COOKIE}=${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function writeConfig(value: unknown): void {
  fs.writeFileSync(
    configFile,
    JSON.stringify({
      port: 8090,
      password: 'secret-password',
      strmRoot: '/vol2/1000/strmdata',
      syncIntervalHours: 6,
      movieLibraryName: '电影',
      sources: [{ name: '源A', url: 'https://a.example.com/api.php/provide/vod' }],
      ...(value as Record<string, unknown>),
    }),
    'utf8'
  );
}

function readConfigFile(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(configFile, 'utf8')) as Record<string, unknown>;
}

beforeAll(() => {
  process.env.PASSWORD = 'test-password';
  process.env.LIBRETV_DATA_DIR = dataDir;
});

beforeEach(() => {
  fs.rmSync(configFile, { force: true });
  writeConfig({});
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('GET /api/strm/config autoSource', () => {
  it('缺省时回退默认值（enabled / interval 6 / maxSources 4 / discovery）', async () => {
    const res = await GET(makeRequest('GET'));
    expect(res.status).toBe(200);
    const config = (await res.json()) as StrmConfigPublic;
    expect(config.autoSource).toEqual({
      enabled: true,
      intervalHours: 6,
      maxSources: 4,
      discoveryEnabled: true,
    });
    // 既有字段不受影响
    expect(config.strmRoot).toBe('/vol2/1000/strmdata');
    expect(config.hasPassword).toBe(true);
    expect(JSON.stringify(config)).not.toContain('secret-password');
  });

  it('读取已保存的 autoSource', async () => {
    writeConfig({ autoSource: { enabled: false, intervalHours: 12, maxSources: 8, discoveryEnabled: false } });
    const config = (await (await GET(makeRequest('GET'))).json()) as StrmConfigPublic;
    expect(config.autoSource).toEqual({
      enabled: false,
      intervalHours: 12,
      maxSources: 8,
      discoveryEnabled: false,
    });
  });
});

describe('POST /api/strm/config autoSource', () => {
  it('只更新 autoSource 的部分字段，config.json 其它字段与 sources 保持原值', async () => {
    const res = await POST(makeRequest('POST', { autoSource: { enabled: false, intervalHours: 12 } }));
    expect(res.status).toBe(200);
    const config = (await res.json()) as StrmConfigPublic;
    expect(config.autoSource).toEqual({
      enabled: false,
      intervalHours: 12,
      maxSources: 4,
      discoveryEnabled: true,
    });

    const raw = readConfigFile();
    expect(raw.port).toBe(8090);
    expect(raw.password).toBe('secret-password');
    expect(raw.sources).toEqual([{ name: '源A', url: 'https://a.example.com/api.php/provide/vod' }]);
    expect(raw.autoSource).toMatchObject({ enabled: false, intervalHours: 12 });
  });

  it('非法 autoSource 字段返回 400 且不写盘', async () => {
    const before = fs.readFileSync(configFile, 'utf8');
    for (const body of [
      { autoSource: { enabled: 'yes' } },
      { autoSource: { intervalHours: 0 } },
      { autoSource: { intervalHours: 1.5 } },
      { autoSource: { maxSources: 11 } },
      { autoSource: { discoveryEnabled: 1 } },
      { autoSource: 'oops' },
    ]) {
      const res = await POST(makeRequest('POST', body));
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(fs.readFileSync(configFile, 'utf8')).toBe(before);
  });
});
