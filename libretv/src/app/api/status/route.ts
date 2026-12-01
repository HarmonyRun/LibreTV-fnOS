import { NextResponse } from 'next/server';
import { isPasswordConfigured, sessionFromCookieHeader } from '@/lib/auth';
import { getEnvSources } from '@/lib/env-sources';
import { getEnvLiveSources } from '@/lib/env-live-sources';
import { getEnvSubscriptions } from '@/lib/env-subscriptions';
import { getEnvRecommendSource } from '@/lib/env-recommend-source';
import { getEnvImageMode } from '@/lib/env-image-mode';
import { readConfigRaw } from '@/lib/strm-server';
import type { SourceConfig } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 读取 NAS config.json 里引擎维护的 sources（自动换源会写回这里），
 * 映射为与 DEFAULT_SOURCES 同形的预置源：key 固定 env_<i>，仅暴露 name / url。
 * 文件缺失 / 损坏 / 无 sources 时返回空数组，由调用方回退到环境变量预置源。
 */
async function readConfigSources(): Promise<SourceConfig[]> {
  const config = await readConfigRaw();
  const rawList = Array.isArray(config.sources) ? config.sources : [];
  const list: SourceConfig[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const { name, url } = item as Record<string, unknown>;
    if (typeof url !== 'string') continue;
    const normalizedUrl = url.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//.test(normalizedUrl)) continue;
    const normalizedName = typeof name === 'string' && name.trim() ? name.trim() : normalizedUrl;
    list.push({ key: `env_${list.length}`, name: normalizedName, url: normalizedUrl, isAdult: false });
  }
  return list;
}

/** 站点状态：客户端据此决定是否弹出登录框 / 提示管理员配置密码，并获取预置采集站与预置直播源 */
export async function GET(req: Request) {
  const passwordRequired = isPasswordConfigured();
  const verified = passwordRequired && sessionFromCookieHeader(req.headers.get('cookie'));
  // 优先使用 NAS config.json 的 sources（引擎自动换源后的最新结果），无配置时回退 DEFAULT_SOURCES
  const configSources = await readConfigSources();
  return NextResponse.json({
    passwordRequired,
    verified,
    // 构建时由 next.config.ts 从 package.json 注入
    version: process.env.APP_VERSION || 'dev',
    // 采集站：config.json（引擎维护，自动换源后无需重启即可下发）→ 部署者 DEFAULT_SOURCES
    defaultSources: configSources.length > 0 ? configSources : getEnvSources(),
    // 部署者通过 DEFAULT_LIVE_SOURCES 预置的直播源（M3U 订阅）
    defaultLiveSources: getEnvLiveSources(),
    // 部署者通过 DEFAULT_SUBSCRIPTIONS 预置的 SourceList 订阅链接
    defaultSubscriptions: getEnvSubscriptions(),
    // 部署者通过 DEFAULT_RECOMMEND_SOURCE 指定的首页推荐数据源默认值（未配置时为 null）
    defaultRecommendSource: getEnvRecommendSource() ?? null,
    // 部署者通过 DEFAULT_IMAGE_MODE 指定的封面图加载方式默认值（未配置时为 null）
    defaultImageMode: getEnvImageMode() ?? null,
  });
}
