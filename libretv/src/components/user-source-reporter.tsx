'use client';

import { useEffect, useRef } from 'react';
import { strmApi } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { useAuth } from './auth';

/**
 * 用户自定义源上报：把当前浏览器里「用户自己添加的源」同步给 NAS 上的引擎，
 * 引擎在自动换源/换源迁移时据此跳过它们（预置源照常自动修复）。
 *
 * 为什么必须上报：手加源只存在浏览器 localStorage，引擎看不到；
 * 不上报的话，引擎只能按「源已不在预置列表」判断条目该不该换源，会误改用户的源。
 *
 * 幂等且失败无副作用：源列表没变就不重复提交；未登录/网络失败下次再报。
 */

const DEBOUNCE_MS = 1200;

export function UserSourceReporter() {
  const { verified } = useAuth();
  const customAPIs = useAppStore((s) => s.customAPIs);
  const sentRef = useRef('');

  useEffect(() => {
    if (!verified) return;
    // 只要「手动添加」的源：env_ 为部署者预置（引擎自己管），sub_ 为订阅托管（远端清单管）
    const urls = [
      ...new Set(
        customAPIs
          .filter((s) => !s.key.startsWith('sub_'))
          .map((s) => s.url.trim().replace(/\/+$/, ''))
          .filter((u) => /^https?:\/\//i.test(u))
      ),
    ].sort();
    if (urls.length === 0) return;
    const signature = urls.join('\n');
    if (signature === sentRef.current) return;

    const timer = setTimeout(() => {
      sentRef.current = signature;
      void strmApi.reportUserSources(urls).catch(() => {
        // 失败不提示：下次源变化或重新登录会重试；引擎在无登记时按预置源历史保守判断
        sentRef.current = '';
      });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [customAPIs, verified]);

  return null;
}
