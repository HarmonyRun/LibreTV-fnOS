import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET, POST } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';

/**
 * 用户自加源登记接口单测：并集写入、URL 归一化（去尾斜杠）、去重、非法地址过滤、
 * 未登录 401。引擎侧据此跳过自动换源，契约是「只登记，不删除」。
 */

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-user-sources-'));
const file = path.join(dataDir, 'user-sources.json');

function makeRequest(method: 'GET' | 'POST', body?: unknown): Request {
  const { token } = signSession();
  return new Request('https://local.test/api/strm/user-sources', {
    method,
    headers: { cookie: `${SESSION_COOKIE}=${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function unauthedRequest(): Request {
  return new Request('https://local.test/api/strm/user-sources', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ urls: ['https://a.example.com/api.php/provide/vod'] }),
  });
}

function readFile(): { urls: string[] } {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as { urls: string[] };
}

beforeAll(() => {
  process.env.PASSWORD = 'test-password';
  process.env.LIBRETV_DATA_DIR = dataDir;
});

beforeEach(() => {
  fs.rmSync(file, { force: true });
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('POST /api/strm/user-sources', () => {
  it('登记用户源：归一化尾斜杠、去重、过滤非法地址', async () => {
    const res = await POST(
      makeRequest('POST', {
        urls: [
          'https://a.example.com/api.php/provide/vod/',
          'https://a.example.com/api.php/provide/vod',
          'http://b.example.com/api.php/provide/vod',
          'ftp://c.example.com',
          'not-a-url',
        ],
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, count: 2 });
    expect(readFile().urls).toEqual([
      'http://b.example.com/api.php/provide/vod',
      'https://a.example.com/api.php/provide/vod',
    ]);
  });

  it('并集写入：多次上报互不覆盖（多用户/多设备）', async () => {
    await POST(makeRequest('POST', { urls: ['https://a.example.com/api.php/provide/vod'] }));
    const res = await POST(makeRequest('POST', { urls: ['https://b.example.com/api.php/provide/vod'] }));
    expect(res.status).toBe(200);
    const urls = readFile().urls;
    expect(urls).toContain('https://a.example.com/api.php/provide/vod');
    expect(urls).toContain('https://b.example.com/api.php/provide/vod');
  });

  it('拒绝没有合法地址的请求', async () => {
    const res = await POST(makeRequest('POST', { urls: ['ftp://x'] }));
    expect(res.status).toBe(400);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('拒绝非数组 urls', async () => {
    const res = await POST(makeRequest('POST', { urls: 'https://a.example.com/api' }));
    expect(res.status).toBe(400);
  });

  it('未登录返回 401 且不写盘', async () => {
    const res = await POST(unauthedRequest());
    expect(res.status).toBe(401);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('GET /api/strm/user-sources', () => {
  it('返回已登记的源', async () => {
    await POST(makeRequest('POST', { urls: ['https://a.example.com/api.php/provide/vod'] }));
    const res = await GET(makeRequest('GET'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      count: 1,
      urls: ['https://a.example.com/api.php/provide/vod'],
    });
  });

  it('空登记时返回空列表', async () => {
    const res = await GET(makeRequest('GET'));
    expect(await res.json()).toEqual({ ok: true, count: 0, urls: [] });
  });
});
