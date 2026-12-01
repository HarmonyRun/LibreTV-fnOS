'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, strmApi, STATUS_QUERY_KEY, STRM_CONFIG_QUERY_KEY } from '@/lib/client-api';
import {
  AUTO_SOURCE_INTERVAL_MAX_HOURS,
  AUTO_SOURCE_INTERVAL_MIN_HOURS,
  DEFAULT_FNV_BASE_URL,
  DEFAULT_SYNC_INTERVAL_HOURS,
  fnvStatus,
  formatAutoSourceResult,
  formatMigrateResult,
  formatSyncResult,
  STRM_LIMITS,
  SYNC_INTERVAL_MAX_HOURS,
  SYNC_INTERVAL_MIN_HOURS,
  type StrmActionName,
  type StrmConfigPublic,
  type StrmLastResult,
  type StrmStatusResponse,
} from '@/lib/strm';
import { useAppStore } from '@/lib/store';
import type { SourceConfig } from '@/lib/types';
import { cn, formatRelativeTime } from '@/lib/utils';
import { useToast } from './toast';
import { Icon } from './icon';
import { SectionTitle, SelectRow, ToggleRow } from './settings-shared';
import { ErrorState, Spinner } from './states';
import { ConfirmDialog } from './confirm-dialog';
import { McpPanel } from './mcp-panel';
import { StrmEntriesSection } from './strm-entries';

/**
 * 设置抽屉 →「媒体库 → STRM 媒体库」面板：
 * - 配置 STRM 根目录与同步间隔；
 * - 飞牛影视自动刷新（base_url / 账号 / secret_string / api_key / 媒体库名称），密码类字段只显示「已保存」；
 * - 保存 / 立即同步 / 立即清理 / 换源迁移 / 采集源自动修复 / 刷新状态，并展示索引条目数与运行状态；
 * - 「已入库条目」列表支持搜索与逐条移除（移除任务由引擎异步执行）。
 * 文案与交互沿用现有 Drawer / 设置面板风格（暗色主题、btn-* / input 样式）。
 */

/** 异步任务完成轮询：2s × 10 ≈ 20s（与契约一致） */
const JOB_POLL_INTERVAL_MS = 2000;
const JOB_POLL_MAX_ATTEMPTS = 10;
/** 采集源自动修复的检测间隔预设（小时） */
const AUTO_SOURCE_INTERVAL_PRESETS = [1, 3, 6, 12, 24];

/** 从采集源地址提取域名用于展示；非法地址原样返回 */
function sourceHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** 从任务结果中取字符串数组（宽松读取，非法项忽略） */
function readStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** dryRun 预览结果：将替换的源地址列表（旧 → 新） */
function autoSourcePreviewOf(result: unknown): { from: string[]; to: string[] } | null {
  if (!result || typeof result !== 'object') return null;
  const raw = result as Record<string, unknown>;
  const from = readStringList(raw.from);
  const to = readStringList(raw.to);
  return from.length > 0 || to.length > 0 ? { from, to } : null;
}

/**
 * 结果级错误：引擎对「自动修复未开启 / 已有检测任务」等守卫失败返回 ok=false，
 * 此时队列任务本身是成功完成的（lastResult.ok 为 true），需要单独判断。
 */
function autoSourceErrorMessage(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const raw = result as Record<string, unknown>;
  if (raw.ok !== false) return '';
  return typeof raw.error === 'string' && raw.error ? raw.error : '未知错误';
}

interface Draft {
  strmRoot: string;
  syncIntervalHours: string;
  fnvEnabled: boolean;
  baseUrl: string;
  username: string;
  libraryName: string;
  /** 密码类草稿：留空表示保持已保存的值不变 */
  password: string;
  secretString: string;
  apiKey: string;
  /** 采集源自动修复：开关与检测间隔（小时，字符串便于下拉/输入） */
  autoSourceEnabled: boolean;
  autoSourceIntervalHours: string;
}

function draftFromConfig(config: StrmConfigPublic): Draft {
  return {
    strmRoot: config.strmRoot,
    syncIntervalHours: String(config.syncIntervalHours),
    fnvEnabled: config.fnv.enabled,
    baseUrl: config.fnv.baseUrl || DEFAULT_FNV_BASE_URL,
    username: config.fnv.username,
    libraryName: config.fnv.libraryName,
    password: '',
    secretString: '',
    apiKey: '',
    autoSourceEnabled: config.autoSource.enabled,
    autoSourceIntervalHours: String(config.autoSource.intervalHours),
  };
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/[^\s]+$/.test(value);
}

function relativeFromIso(iso: string | undefined): string {
  if (!iso) return '—';
  const timestamp = Date.parse(iso);
  return Number.isFinite(timestamp) ? formatRelativeTime(timestamp) : iso;
}

function mediaTypeLabel(type: string): string {
  if (type === 'movie') return '电影';
  if (type === 'tv') return '剧集';
  return type;
}

const FNV_TONE_CLASS: Record<'ok' | 'warn' | 'error' | 'muted', string> = {
  ok: 'text-success',
  warn: 'text-warning',
  error: 'text-danger',
  muted: 'text-faint',
};

export function StrmMediaPanel() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingAction, setPendingAction] = useState<'sync' | 'cleanup' | null>(null);
  const [status, setStatus] = useState<StrmStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  // 换源迁移：确认弹窗 + 进行中（期间禁用操作按钮并轮询引擎结果）
  const [confirmMigrate, setConfirmMigrate] = useState(false);
  const [migrating, setMigrating] = useState(false);
  // 采集源自动修复：设置保存中 + 检测任务 + 当前预置源列表（来自 /api/status）
  const [savingAutoSource, setSavingAutoSource] = useState(false);
  const [autoSourceRunning, setAutoSourceRunning] = useState(false);
  const [confirmAutoSource, setConfirmAutoSource] = useState<{ dryRun: boolean } | null>(null);
  const [defaultSources, setDefaultSources] = useState<SourceConfig[]>([]);
  const [envSourcesLoading, setEnvSourcesLoading] = useState(false);
  // 「仅预览」结果：将替换的源地址（旧 → 新），非预览任务结束 / 下次检测时清空
  const [autoSourcePreview, setAutoSourcePreview] = useState<{ from: string[]; to: string[] } | null>(null);
  // 密码类字段是否已保存：只用于占位文案，原文不会下发到前端
  const [hasPassword, setHasPassword] = useState(false);
  const [hasSecretString, setHasSecretString] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(false);
  // 组件卸载后不再 setState（换源迁移轮询可能晚于卸载返回）
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const next = await strmApi.status();
      if (!aliveRef.current) return;
      setStatus(next);
    } catch (err) {
      if (aliveRef.current) toast(err instanceof Error ? err.message : '读取 STRM 状态失败', 'error');
    } finally {
      if (aliveRef.current) setStatusLoading(false);
    }
  }, [toast]);

  /**
   * 读取当前预置采集源（/api/status 优先读 NAS config.json）。
   * 引擎自动换源会写回 config.json：这里顺带写回浏览器 store，
   * 让网页无需重启即可使用新源（setEnvSources 会清掉同 key 的旧健康记录并重新勾选）。
   */
  const loadDefaultSources = useCallback(async () => {
    setEnvSourcesLoading(true);
    try {
      const next = await api.status();
      if (!aliveRef.current) return;
      setDefaultSources(next.defaultSources);
      useAppStore.getState().setEnvSources(next.defaultSources);
      queryClient.setQueryData(STATUS_QUERY_KEY, next);
    } catch {
      // 读取失败时保留上次结果；登录态等错误不打扰用户
    } finally {
      if (aliveRef.current) setEnvSourcesLoading(false);
    }
  }, [queryClient]);

  useEffect(() => {
    void loadDefaultSources();
  }, [loadDefaultSources]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const config = await strmApi.config();
        if (cancelled) return;
        setDraft(draftFromConfig(config));
        setHasPassword(config.fnv.hasPassword);
        setHasSecretString(config.fnv.hasSecretString);
        setHasApiKey(config.fnv.hasApiKey);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : '读取 STRM 配置失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    void loadStatus();
    return () => {
      cancelled = true;
    };
  }, [loadStatus]);

  const setField = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const save = async () => {
    if (!draft || saving) return;
    const strmRoot = draft.strmRoot.trim();
    if (!strmRoot) {
      toast('请填写 STRM 根目录', 'warning');
      return;
    }
    const hours = Number(draft.syncIntervalHours);
    if (!Number.isInteger(hours) || hours < SYNC_INTERVAL_MIN_HOURS || hours > SYNC_INTERVAL_MAX_HOURS) {
      toast(`同步间隔需为 ${SYNC_INTERVAL_MIN_HOURS}–${SYNC_INTERVAL_MAX_HOURS} 之间的整数小时`, 'warning');
      return;
    }
    const baseUrl = draft.baseUrl.trim();
    if (baseUrl && !isHttpUrl(baseUrl)) {
      toast('飞牛影视 base_url 需以 http:// 或 https:// 开头', 'warning');
      return;
    }
    // 采集源自动修复草稿一并保存（区块内也有独立保存按钮，两处都能生效）
    const autoSourceHours = Number(draft.autoSourceIntervalHours);
    if (
      !Number.isInteger(autoSourceHours) ||
      autoSourceHours < AUTO_SOURCE_INTERVAL_MIN_HOURS ||
      autoSourceHours > AUTO_SOURCE_INTERVAL_MAX_HOURS
    ) {
      toast(
        `检测间隔需为 ${AUTO_SOURCE_INTERVAL_MIN_HOURS}–${AUTO_SOURCE_INTERVAL_MAX_HOURS} 之间的整数小时`,
        'warning'
      );
      return;
    }

    setSaving(true);
    try {
      const next = await strmApi.saveConfig({
        strmRoot,
        syncIntervalHours: hours,
        fnv: {
          enabled: draft.fnvEnabled,
          baseUrl,
          username: draft.username.trim(),
          libraryName: draft.libraryName.trim(),
          // 空字符串 = 保持原密码，服务端按此约定合并
          password: draft.password,
          secretString: draft.secretString,
          apiKey: draft.apiKey,
        },
        autoSource: { enabled: draft.autoSourceEnabled, intervalHours: autoSourceHours },
      });
      setDraft(draftFromConfig(next));
      setHasPassword(next.fnv.hasPassword);
      setHasSecretString(next.fnv.hasSecretString);
      setHasApiKey(next.fnv.hasApiKey);
      // 配置变化后引擎下次轮询自动生效；引导条共用同一份配置查询，需要刷新
      queryClient.setQueryData(STRM_CONFIG_QUERY_KEY, next);
      void queryClient.invalidateQueries({ queryKey: STRM_CONFIG_QUERY_KEY });
      toast('STRM 配置已保存', 'success');
      await loadStatus();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  /** 保存「采集源自动修复」开关与检测间隔（只提交 autoSource 字段，不影响其它配置） */
  const saveAutoSource = async () => {
    if (!draft || savingAutoSource) return;
    const hours = Number(draft.autoSourceIntervalHours);
    if (
      !Number.isInteger(hours) ||
      hours < AUTO_SOURCE_INTERVAL_MIN_HOURS ||
      hours > AUTO_SOURCE_INTERVAL_MAX_HOURS
    ) {
      toast(
        `检测间隔需为 ${AUTO_SOURCE_INTERVAL_MIN_HOURS}–${AUTO_SOURCE_INTERVAL_MAX_HOURS} 之间的整数小时`,
        'warning'
      );
      return;
    }
    setSavingAutoSource(true);
    try {
      const next = await strmApi.saveConfig({
        autoSource: { enabled: draft.autoSourceEnabled, intervalHours: hours },
      });
      setDraft(draftFromConfig(next));
      queryClient.setQueryData(STRM_CONFIG_QUERY_KEY, next);
      void queryClient.invalidateQueries({ queryKey: STRM_CONFIG_QUERY_KEY });
      toast('采集源自动修复设置已保存', 'success');
      await loadStatus();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      if (aliveRef.current) setSavingAutoSource(false);
    }
  };

  const runAction = async (action: 'sync' | 'cleanup') => {
    if (pendingAction) return;
    setPendingAction(action);
    try {
      const result = await strmApi.action(action);
      if (action === 'sync') {
        toast(
          result.existing ? '已有同步任务在队列中，无需重复提交' : '已加入同步队列，稍后自动执行',
          'success'
        );
      } else {
        toast('已加入清理队列，稍后自动执行', 'success');
      }
      await loadStatus();
    } catch (err) {
      toast(err instanceof Error ? err.message : '触发失败', 'error');
    } finally {
      setPendingAction(null);
    }
  };

  /**
   * 等待某个引擎动作完成：优先按 jobId 精确匹配，
   * jobId 缺失时用「action 匹配且 at 不早于提交时间」兜底，避免读到上一次任务的结果。
   */
  const waitForJobResult = useCallback(
    async (action: StrmActionName, jobId: string, submittedAt: number) => {
      for (let attempt = 0; attempt < JOB_POLL_MAX_ATTEMPTS; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, JOB_POLL_INTERVAL_MS));
        if (!aliveRef.current) return null;
        let last: StrmLastResult | null = null;
        try {
          const next = await strmApi.status();
          if (!aliveRef.current) return null;
          last = next.state?.engine?.lastResult ?? null;
        } catch {
          // 轮询期间的瞬时失败忽略，继续等下一次
          continue;
        }
        if (!last || last.action !== action) continue;
        if (last.jobId) {
          if (last.jobId === jobId) return last;
          continue;
        }
        const at = Date.parse(last.at ?? '');
        if (Number.isFinite(at) && at >= submittedAt - 2000) return last;
      }
      return null;
    },
    []
  );

  /** 二次确认后提交换源迁移，并轮询引擎结果（成功后刷新面板状态） */
  const runMigrate = async () => {
    if (migrating || autoSourceRunning) return;
    setConfirmMigrate(false);
    setMigrating(true);
    const submittedAt = Date.now();
    try {
      const result = await strmApi.migrate();
      if (!aliveRef.current) return;
      toast('已提交换源迁移', 'success');

      const last = await waitForJobResult('migrate', result.jobId, submittedAt);
      if (!aliveRef.current) return;

      await loadStatus();
      if (!aliveRef.current) return;

      if (!last) {
        toast('换源迁移任务已提交，等待结果超时，请稍后刷新状态确认', 'warning');
      } else if (last.ok === false) {
        toast(`换源迁移失败：${last.error || '未知错误'}`, 'error');
      } else {
        toast(formatMigrateResult(last.result) || '换源迁移完成', 'success');
      }
    } catch (err) {
      if (aliveRef.current) toast(err instanceof Error ? err.message : '换源迁移失败', 'error');
    } finally {
      if (aliveRef.current) setMigrating(false);
    }
  };

  /**
   * 采集源自动修复：手动检测（dryRun=false 时引擎会切换源并原地重建 STRM）。
   * 轮询完成后再刷新一次预置源列表，让新源立即反映到浏览器端。
   */
  const runAutoSource = async (dryRun: boolean) => {
    if (autoSourceRunning || migrating || pendingAction) return;
    setConfirmAutoSource(null);
    setAutoSourcePreview(null);
    setAutoSourceRunning(true);
    const submittedAt = Date.now();
    try {
      // force：手动触发时立即检查，跳过引擎侧的间隔等待
      const result = await strmApi.autoSource({ dryRun, force: true });
      if (!aliveRef.current) return;
      toast(dryRun ? '已提交换源预览' : '已提交采集源检测', 'success');

      const last = await waitForJobResult('auto-source', result.jobId, submittedAt);
      if (!aliveRef.current) return;

      // 完成后刷新状态与预置源列表（引擎可能已改写 config.json 的 sources）
      await loadStatus();
      await loadDefaultSources();
      if (!aliveRef.current) return;

      if (!last) {
        toast('检测任务已提交，等待结果超时，可稍后点「刷新状态」查看', 'warning');
      } else if (last.ok === false) {
        toast(`采集源自动修复失败：${last.error || '未知错误'}`, 'error');
      } else {
        const resultError = autoSourceErrorMessage(last.result);
        if (resultError) {
          toast(`采集源自动修复未执行：${resultError}`, 'error');
        } else {
          if (dryRun) setAutoSourcePreview(autoSourcePreviewOf(last.result));
          toast(
            formatAutoSourceResult(last.result) ||
              (dryRun ? '预览完成：没有需要切换的源' : '采集源检测完成'),
            'success'
          );
        }
      }
    } catch (err) {
      if (aliveRef.current) toast(err instanceof Error ? err.message : '采集源检测失败', 'error');
    } finally {
      if (aliveRef.current) setAutoSourceRunning(false);
    }
  };

  const engine = status?.state?.engine;
  const fnv = fnvStatus(status?.state);
  const types = status?.indexSummary.types ?? {};
  const typeText = Object.entries(types)
    .map(([type, count]) => `${mediaTypeLabel(type)} ${count}`)
    .join(' · ');
  const syncResultText = formatSyncResult(engine?.lastSyncResult);
  const configuredRoot = status?.config.strmRoot || draft?.strmRoot.trim() || '';
  const autoSourceState = status?.state?.autoSource;
  const autoSourceResultText = formatAutoSourceResult(autoSourceState?.lastResult);
  // 间隔下拉：预设值之外的历史配置（如 8 小时）也作为选项展示，避免选中态丢失
  const autoSourceIntervalValue = draft?.autoSourceIntervalHours ?? '';
  const autoSourceIntervalOptions = (() => {
    const current = Number(autoSourceIntervalValue);
    const values = (
      AUTO_SOURCE_INTERVAL_PRESETS.includes(current)
        ? AUTO_SOURCE_INTERVAL_PRESETS
        : [...AUTO_SOURCE_INTERVAL_PRESETS, current]
    )
      .filter(
        (hours) =>
          Number.isInteger(hours) &&
          hours >= AUTO_SOURCE_INTERVAL_MIN_HOURS &&
          hours <= AUTO_SOURCE_INTERVAL_MAX_HOURS
      )
      .sort((a, b) => a - b);
    return values.map((hours) => ({ value: String(hours), label: `${hours} 小时` }));
  })();

  return (
    <section>
      <SectionTitle
        title="STRM 媒体库"
        hint="把点播源中的影片生成为 .strm 文件，供飞牛影视扫描播放"
      />

      {loading ? (
        <div className="flex items-center justify-center py-10">
          <Spinner />
        </div>
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => window.location.reload()} />
      ) : !draft ? (
        <ErrorState message="未获取到 STRM 配置" onRetry={() => window.location.reload()} />
      ) : (
        <div className="space-y-3">
          <label className="block">
            <span className="text-xs text-muted">STRM 根目录</span>
            <input
              className="input w-full mt-1"
              value={draft.strmRoot}
              onChange={(e) => setField('strmRoot', e.target.value)}
              placeholder="/vol2/1000/liberTV/strmdata"
              aria-label="STRM 根目录"
              maxLength={STRM_LIMITS.strmRoot}
              spellCheck={false}
              autoComplete="off"
            />
            <span className="mt-1 block text-[11px] text-faint leading-relaxed">
              请在「文件管理」中创建普通文件夹，复制其绝对路径；不要使用应用内部目录（如 /vol1/@appdata）。
            </span>
          </label>

          <label className="block">
            <span className="text-xs text-muted">同步间隔（小时）</span>
            <input
              type="number"
              className="input w-full mt-1"
              value={draft.syncIntervalHours}
              onChange={(e) => setField('syncIntervalHours', e.target.value)}
              min={SYNC_INTERVAL_MIN_HOURS}
              max={SYNC_INTERVAL_MAX_HOURS}
              step={1}
              aria-label="同步间隔（小时）"
            />
            <span className="mt-1 block text-[11px] text-faint leading-relaxed">
              每隔多少小时做一次增量同步，范围 {SYNC_INTERVAL_MIN_HOURS}–{SYNC_INTERVAL_MAX_HOURS} 小时，默认{' '}
              {DEFAULT_SYNC_INTERVAL_HOURS} 小时。
            </span>
          </label>

          <div className="pt-3 mt-3 border-t border-line space-y-3">
            <ToggleRow
              label="飞牛影视自动刷新"
              description="生成/更新 STRM 后调用飞牛影视接口触发扫描；凭据不完整时自动跳过，不影响 STRM 生成"
              checked={draft.fnvEnabled}
              onChange={(v) => setField('fnvEnabled', v)}
            />

            {draft.fnvEnabled && (
              <div className="space-y-2.5">
                <label className="block">
                  <span className="text-xs text-muted">base_url</span>
                  <input
                    className="input w-full mt-1"
                    value={draft.baseUrl}
                    onChange={(e) => setField('baseUrl', e.target.value)}
                    placeholder={DEFAULT_FNV_BASE_URL}
                    aria-label="飞牛影视 base_url"
                    maxLength={STRM_LIMITS.baseUrl}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="text-xs text-muted">用户名</span>
                    <input
                      className="input w-full mt-1"
                      value={draft.username}
                      onChange={(e) => setField('username', e.target.value)}
                      placeholder="飞牛影视用户名"
                      aria-label="飞牛影视用户名"
                      maxLength={STRM_LIMITS.username}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-muted">密码</span>
                    <input
                      type="password"
                      className="input w-full mt-1"
                      value={draft.password}
                      onChange={(e) => setField('password', e.target.value)}
                      placeholder={hasPassword ? '已保存（留空不修改）' : '未保存'}
                      aria-label="飞牛影视密码"
                      maxLength={STRM_LIMITS.password}
                      autoComplete="new-password"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="text-xs text-muted">secret_string</span>
                  <input
                    type="password"
                    className="input w-full mt-1"
                    value={draft.secretString}
                    onChange={(e) => setField('secretString', e.target.value)}
                    placeholder={hasSecretString ? '已保存（留空不修改）' : '未保存'}
                    aria-label="飞牛影视 secret_string"
                    maxLength={STRM_LIMITS.secretString}
                    spellCheck={false}
                    autoComplete="new-password"
                  />
                </label>

                <label className="block">
                  <span className="text-xs text-muted">api_key</span>
                  <input
                    type="password"
                    className="input w-full mt-1"
                    value={draft.apiKey}
                    onChange={(e) => setField('apiKey', e.target.value)}
                    placeholder={hasApiKey ? '已保存（留空不修改）' : '未保存'}
                    aria-label="飞牛影视 api_key"
                    maxLength={STRM_LIMITS.apiKey}
                    spellCheck={false}
                    autoComplete="new-password"
                  />
                </label>

                <label className="block">
                  <span className="text-xs text-muted">媒体库名称</span>
                  <input
                    className="input w-full mt-1"
                    value={draft.libraryName}
                    onChange={(e) => setField('libraryName', e.target.value)}
                    placeholder="留空 = 使用索引中的媒体库 / 全量刷新"
                    aria-label="飞牛影视媒体库名称"
                    maxLength={STRM_LIMITS.libraryName}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button className="btn-primary btn-sm" onClick={() => void save()} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </button>
            <button
              className="btn-ghost btn-sm"
              onClick={() => void runAction('sync')}
              disabled={pendingAction !== null || migrating || autoSourceRunning || !configuredRoot}
            >
              {pendingAction === 'sync' ? '同步中…' : '立即同步'}
            </button>
            <button
              className="btn-ghost btn-sm"
              onClick={() => void runAction('cleanup')}
              disabled={pendingAction !== null || migrating || autoSourceRunning || !configuredRoot}
            >
              {pendingAction === 'cleanup' ? '清理中…' : '立即清理'}
            </button>
            <button
              className="btn-ghost btn-sm"
              onClick={() => setConfirmMigrate(true)}
              disabled={pendingAction !== null || migrating || autoSourceRunning || !configuredRoot}
              title="把仍指向已失效采集源的条目按当前预置源重新搜索并原地重写 STRM"
            >
              {migrating ? '迁移中…' : '换源迁移'}
            </button>
          </div>

          {/* 采集源自动修复：源异常时自动探测并切换；引擎改完 config 后网页免重启拿到新源 */}
          <details className="rounded-lg border border-line bg-card p-3">
            <summary className="cursor-pointer select-none text-xs font-medium text-content">
              采集源自动修复
            </summary>
            <div className="mt-3 space-y-2.5">
              <ToggleRow
                label="源异常时自动探测并切换"
                description="预置采集源连接异常时，引擎自动探测候选源并切换，已入库条目原地重建 STRM"
                checked={draft.autoSourceEnabled}
                onChange={(v) => setField('autoSourceEnabled', v)}
              />
              <SelectRow
                label="检测间隔"
                value={autoSourceIntervalValue}
                onChange={(v) => setField('autoSourceIntervalHours', v)}
                options={autoSourceIntervalOptions}
                description="引擎每隔多久检查一次预置采集源健康度"
              />

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  className="btn-primary btn-sm"
                  onClick={() => void saveAutoSource()}
                  disabled={savingAutoSource}
                >
                  {savingAutoSource ? '保存中…' : '保存设置'}
                </button>
                <button
                  className="btn-ghost btn-sm"
                  onClick={() => setConfirmAutoSource({ dryRun: false })}
                  disabled={autoSourceRunning || migrating || !configuredRoot}
                >
                  {autoSourceRunning ? '检测中…' : '立即检测并修复'}
                </button>
                <button
                  className="btn-ghost btn-sm"
                  onClick={() => setConfirmAutoSource({ dryRun: true })}
                  disabled={autoSourceRunning || migrating || !configuredRoot}
                  title="只预览将切换的源，不写 config、不重建 STRM"
                >
                  仅预览
                </button>
                <button
                  className="btn-ghost btn-sm"
                  onClick={() => void loadDefaultSources()}
                  disabled={envSourcesLoading}
                >
                  {envSourcesLoading ? (
                    <Spinner size="sm" />
                  ) : (
                    <Icon name="refresh" className="w-3.5 h-3.5" />
                  )}
                  刷新源列表
                </button>
              </div>

              <dl className="grid grid-cols-1 gap-1.5 text-xs">
                <StatusRow
                  label="最近检测"
                  value={autoSourceState?.lastCheckAt ? relativeFromIso(autoSourceState.lastCheckAt) : '—'}
                />
                <StatusRow
                  label="健康预置源"
                  value={autoSourceState ? `${autoSourceState.healthy ?? 0} 个` : '—'}
                />
                <StatusRow label="最近结果" value={autoSourceResultText || '—'} />
              </dl>
              {autoSourceState?.lastError && (
                <p className="text-[11px] text-warning break-all">上次检测失败：{autoSourceState.lastError}</p>
              )}

              {autoSourcePreview && (
                <div className="rounded-md bg-chip px-2 py-1.5 text-[11px] text-muted">
                  <div className="mb-1 text-faint">预览：将替换以下采集源</div>
                  <ul className="space-y-0.5">
                    {autoSourcePreview.from.map((url, index) => (
                      <li key={`${url}-${index}`} className="break-all">
                        <span className="text-danger">{sourceHost(url) || url}</span>
                        <span className="mx-1 text-faint">→</span>
                        <span className="text-success">
                          {sourceHost(autoSourcePreview.to[index] ?? '') || '（待发现）'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pt-2 mt-2 border-t border-line">
                <div className="mb-1 text-[11px] text-faint">当前预置采集源</div>
                {defaultSources.length === 0 ? (
                  <p className="text-[11px] text-faint">
                    暂无预置采集源（config.json 与 DEFAULT_SOURCES 均为空）
                  </p>
                ) : (
                  <ul className="max-h-40 overflow-y-auto scrollbar-thin space-y-1">
                    {defaultSources.map((source) => (
                      <li key={source.key} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="min-w-0 truncate text-content" title={source.url}>
                          {source.name}
                        </span>
                        <span className="shrink-0 text-faint" title={source.url}>
                          {sourceHost(source.url)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </details>

          {/* 运行状态：数据来自 /api/strm/status（引擎未启动时也安全返回空值） */}
          <div className="mt-4 rounded-lg border border-line bg-card p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h4 className="text-xs font-medium text-content">运行状态</h4>
              <button className="btn-ghost btn-sm" onClick={() => void loadStatus()} disabled={statusLoading}>
                {statusLoading ? <Spinner size="sm" /> : <Icon name="refresh" className="w-3.5 h-3.5" />}
                刷新状态
              </button>
            </div>

            <dl className="grid grid-cols-1 gap-1.5 text-xs">
              <StatusRow
                label="索引条目"
                value={
                  status
                    ? `${status.indexSummary.count} 条${typeText ? `（${typeText}）` : ''}`
                    : '—'
                }
              />
              <StatusRow
                label="队列"
                value={
                  status
                    ? `${status.queuePending} 个待处理${engine?.processingJob ? ' · 正在处理 1 个' : ''}`
                    : '—'
                }
              />
              <StatusRow
                label="最近同步"
                detail={syncResultText || undefined}
                value={status ? relativeFromIso(engine?.lastSyncAt) : '—'}
              />
              <StatusRow
                label="飞牛影视"
                detail={fnv.detail}
                value={<span className={FNV_TONE_CLASS[fnv.tone]}>{fnv.label}</span>}
              />
              <StatusRow
                label="STRM 目录"
                value={
                  !configuredRoot
                    ? '未配置'
                    : status
                      ? status.strmRootWritable
                        ? '可写'
                        : '不可写（请检查目录是否存在与权限）'
                      : '—'
                }
                valueClassName={
                  configuredRoot && status && !status.strmRootWritable ? 'text-warning' : undefined
                }
              />
            </dl>

            {lastFnvOkAt(status) && (
              <p className="mt-2 text-[11px] text-faint">上次飞牛刷新成功：{relativeFromIso(lastFnvOkAt(status))}</p>
            )}

            {status && status.log.length > 0 && (
              <details className="mt-3">
                <summary className="text-[11px] text-muted cursor-pointer select-none">
                  引擎日志（最近 {status.log.length} 行）
                </summary>
                <pre className="mt-1.5 max-h-48 overflow-y-auto scrollbar-thin rounded-md bg-chip p-2 text-[10px] leading-relaxed text-faint whitespace-pre-wrap break-all">
                  {status.log.join('\n')}
                </pre>
              </details>
            )}
          </div>

          {/* 已入库条目：搜索 / 逐条移除（入队后由引擎异步删除并清理索引） */}
          <StrmEntriesSection onChanged={() => void loadStatus()} />
        </div>
      )}

      <ConfirmDialog
        open={confirmMigrate}
        title="换源迁移"
        confirmLabel="开始迁移"
        message="将把仍指向已失效采集源的已入库条目，按当前预置采集源重新搜索同名剧集，并原地重写 STRM 文件（文件名与目录不变，飞牛影视播放进度保留）；找不到同名条目或无法确认的条目会跳过，不会删除任何文件。"
        onConfirm={() => void runMigrate()}
        onCancel={() => setConfirmMigrate(false)}
      />
      <ConfirmDialog
        open={confirmAutoSource !== null}
        title={confirmAutoSource?.dryRun ? '预览换源结果' : '采集源自动修复'}
        confirmLabel={confirmAutoSource?.dryRun ? '开始预览' : '开始检测并修复'}
        message={
          confirmAutoSource?.dryRun
            ? '将探测当前预置源并预览候选源切换结果，不会修改 config.json，也不会重建任何 STRM 文件。'
            : '将探测当前预置源，失效时自动发现并切换到可用源；已入库条目会原地重建 STRM（文件名不变、影视进度保留）。'
        }
        onConfirm={() => {
          if (confirmAutoSource) void runAutoSource(confirmAutoSource.dryRun);
        }}
        onCancel={() => setConfirmAutoSource(null)}
      />
      <McpPanel />
    </section>
  );
}

function lastFnvOkAt(status: StrmStatusResponse | null): string | undefined {
  return status?.state?.fnv?.lastOkAt;
}

function StatusRow({
  label,
  value,
  detail,
  valueClassName,
}: {
  label: string;
  value: ReactNode;
  detail?: string;
  valueClassName?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-faint">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className={cn('text-content', valueClassName)}>{value}</span>
        {detail && <span className="block text-[11px] text-faint break-all">{detail}</span>}
      </dd>
    </div>
  );
}
