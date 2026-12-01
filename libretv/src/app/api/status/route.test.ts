import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET } from './route';
import type { AuthStatusResponse } from '@/lib/types';

/**
 * /api/status 预置采集源单测：
 * 优先读 NAS config.json 的 sources（引擎自动换源后的最新结果，免重启下发），
 * 无有效配置时回退 DEFAULT_SOURCES 环境变量。
 */

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-status-'));
const configFile = path.join(dataDir, 'config.json');
const ORIGINAL_DEFAULT_SOURCES = process.env.DEFAULT_SOURCES;

function writeConfig(value: unknown): void {
  fs.writeFileSync(configFile, JSON.stringify(value), 'utf8');
}

async function getStatus(): Promise<AuthStatusResponse> {
  const res = await GET(new Request('https://local.test/api/status'));
  expect(res.status).toBe(200);
  return (await res.json()) as AuthStatusResponse;
}

beforeAll(() => {
  process.env.LIBRETV_DATA_DIR = dataDir;
});

beforeEach(() => {
  fs.rmSync(configFile, { force: true });
  delete process.env.DEFAULT_SOURCES;
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  if (ORIGINAL_DEFAULT_SOURCES === undefined) delete process.env.DEFAULT_SOURCES;
  else process.env.DEFAULT_SOURCES = ORIGINAL_DEFAULT_SOURCES;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('GET /api/status defaultSources', () => {
  it('优先使用 config.json 的 sources，映射为 env_<i> 并规范化 URL', async () => {
    process.env.DEFAULT_SOURCES = JSON.stringify([
      { name: '环境变量源', url: 'https://env.example.com/api.php/provide/vod' },
    ]);
    writeConfig({
      strmRoot: '/vol2/1000/strmdata',
      sources: [
        { name: ' 配置源 ', url: ' https://cfg.example.com/api.php/provide/vod/ ' },
        { url: 'https://noname.example.com/api.php/provide/vod' },
      ],
    });

    const status = await getStatus();
    expect(status.defaultSources).toEqual([
      {
        key: 'env_0',
        name: '配置源',
        url: 'https://cfg.example.com/api.php/provide/vod',
        isAdult: false,
      },
      {
        key: 'env_1',
        name: 'https://noname.example.com/api.php/provide/vod',
        url: 'https://noname.example.com/api.php/provide/vod',
        isAdult: false,
      },
    ]);
    // 其它字段保持原样
    expect(status.passwordRequired).toBe(false);
    expect(status.verified).toBe(false);
    expect(typeof status.version).toBe('string');
    expect(Array.isArray(status.defaultLiveSources)).toBe(true);
    expect(Array.isArray(status.defaultSubscriptions)).toBe(true);
  });

  it('config.json 缺失 / 无 sources 时回退 DEFAULT_SOURCES', async () => {
    process.env.DEFAULT_SOURCES = JSON.stringify([
      { name: '环境变量源', url: 'https://env.example.com/api.php/provide/vod' },
    ]);

    expect((await getStatus()).defaultSources).toEqual([
      {
        key: 'env_0',
        name: '环境变量源',
        url: 'https://env.example.com/api.php/provide/vod',
        isAdult: false,
      },
    ]);

    writeConfig({ strmRoot: '/vol2/1000/strmdata' });
    expect((await getStatus()).defaultSources[0].name).toBe('环境变量源');
  });

  it('config.json 损坏 / sources 全非法时回退 DEFAULT_SOURCES', async () => {
    process.env.DEFAULT_SOURCES = JSON.stringify([
      { name: '环境变量源', url: 'https://env.example.com/api.php/provide/vod' },
    ]);

    fs.writeFileSync(configFile, '{ broken json', 'utf8');
    expect((await getStatus()).defaultSources[0]?.key).toBe('env_0');

    writeConfig({ sources: [{ name: '无地址' }, { url: 'ftp://x.example.com/api' }, null] });
    expect((await getStatus()).defaultSources[0]?.name).toBe('环境变量源');
  });

  it('config.json 与环境变量都为空时返回空数组', async () => {
    expect((await getStatus()).defaultSources).toEqual([]);
  });
});
