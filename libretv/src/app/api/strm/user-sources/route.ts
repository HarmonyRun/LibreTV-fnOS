import path from 'node:path';
import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { getDataPaths, readJsonFile, writeJsonAtomic } from '@/lib/strm-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 用户自定义源登记表（var/user-sources.json）。
 *
 * 引擎的自动换源（含换源迁移、STRM 原地重建）只允许处理「部署者预置源」；
 * 用户自己在浏览器里添加的源属于用户，不能被自动替换掉。引擎读不到浏览器的
 * localStorage，因此由前端把当前手加源的 URL 上报到这里，引擎迁移时据此跳过。
 *
 * 合并语义：多次上报取并集（多个用户/多台设备各报各的，不会互相覆盖）；
 * 已登记的源即使被用户删除也保持登记——宁可少迁移，也不能误改用户的源。
 */

/** 登记表上限：足够覆盖若干浏览器里的全部手加源，同时挡住滥用 */
const MAX_URLS = 500;
const MAX_URL_LEN = 2048;

function normalizeUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim().slice(0, MAX_URL_LEN).replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(value)) return undefined;
  try {
    new URL(value);
  } catch {
    return undefined;
  }
  return value;
}

/** 读取已登记的源（引擎侧读取逻辑与此保持一致：只认 urls 数组） */
async function readRegistered(): Promise<string[]> {
  const raw = await readJsonFile(path.join(getDataPaths().dir, 'user-sources.json'));
  const urls = raw && typeof raw === 'object' ? (raw as { urls?: unknown }).urls : undefined;
  return Array.isArray(urls) ? urls.filter((u): u is string => typeof u === 'string') : [];
}

/** GET：返回已登记的用户源（便于排查「为什么这条没被自动换源」） */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;
  const urls = await readRegistered();
  return NextResponse.json({ ok: true, count: urls.length, urls });
}

/** POST：上报当前浏览器里的用户自加源（并集写入，幂等） */
export async function POST(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('请求格式错误', 400);
  }

  const list = body && typeof body === 'object' ? (body as { urls?: unknown }).urls : undefined;
  if (!Array.isArray(list)) return jsonError('urls 必须是数组', 400);

  const incoming: string[] = [];
  for (const item of list.slice(0, MAX_URLS)) {
    const url = normalizeUrl(item);
    if (url) incoming.push(url);
  }
  if (incoming.length === 0) return jsonError('没有可登记的 http(s) 源地址', 400);

  const merged = [...new Set([...normalizeAll(await readRegistered()), ...incoming])].sort();
  await writeJsonAtomic(path.join(getDataPaths().dir, 'user-sources.json'), {
    updatedAt: new Date().toISOString(),
    urls: merged,
  });
  return NextResponse.json({ ok: true, count: merged.length });
}

function normalizeAll(urls: string[]): string[] {
  return urls.map((u) => normalizeUrl(u)).filter((u): u is string => !!u);
}
