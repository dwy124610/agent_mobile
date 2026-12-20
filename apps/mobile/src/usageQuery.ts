import type { UsageAnalyticsOverview, UsageQuery } from '@agent-mobile/protocol';

export type UsageRpcCaller = <T = unknown>(
  method: string,
  params?: Record<string, unknown>,
) => Promise<T>;

export function rpcTimeoutMs(method: string): number {
  if (method === 'usage.query' || method === 'usage.getAnalytics' || method === 'quota.refresh') {
    return 90_000;
  }
  if (method === 'host.ping') return 4200;
  if (method === 'observe.frame') return 6500;
  return 12_000;
}

export function normalizeUsageQuery(query: UsageQuery): UsageQuery {
  const normalized: UsageQuery = { period: query.period };
  if (query.period === 'custom') {
    if (query.start) normalized.start = query.start;
    if (query.end) normalized.end = query.end;
  }
  if (query.selectedDate) normalized.selectedDate = query.selectedDate;
  if (query.agent) normalized.agent = query.agent;
  if (query.model) normalized.model = query.model;
  return normalized;
}

export function canFallbackToLegacyUsage(
  query: UsageQuery,
): query is UsageQuery & { period: 'today' | '7d' | '30d' } {
  return query.period !== 'custom' && !query.agent && !query.model;
}

function rpcErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export async function fetchUsageAnalytics(
  rawQuery: UsageQuery,
  callRpc: UsageRpcCaller,
): Promise<UsageAnalyticsOverview> {
  const query = normalizeUsageQuery(rawQuery);
  try {
    const res = await callRpc<{ analytics: UsageAnalyticsOverview }>('usage.query', query);
    return res.analytics;
  } catch (err) {
    if (rpcErrorCode(err) === 'UNKNOWN_METHOD' && canFallbackToLegacyUsage(query)) {
      const legacyParams: Record<string, unknown> = { period: query.period };
      if (query.selectedDate) legacyParams.selectedDate = query.selectedDate;
      const res = await callRpc<{ analytics: UsageAnalyticsOverview }>(
        'usage.getAnalytics',
        legacyParams,
      );
      return res.analytics;
    }
    throw err;
  }
}

export function formatUsageQueryError(err: unknown, query: UsageQuery): string {
  const code = rpcErrorCode(err);
  if (code === 'UNKNOWN_METHOD') {
    return canFallbackToLegacyUsage(query)
      ? '电脑端版本过旧，请更新电脑端后重试。点此重试'
      : '当前电脑端版本暂不支持筛选查询，请更新电脑端后重试。点此重试';
  }
  const message = err instanceof Error ? err.message : '';
  if (message.includes('超时')) {
    return '查询超时，电脑端历史记录较多，请点此重试';
  }
  if (
    message.includes('未连接') ||
    message.includes('断开') ||
    message.includes('已切换') ||
    message.includes('已更新')
  ) {
    return '连接已中断，重新上线后请点此重试';
  }
  return '查询失败，请检查连接后点此重试';
}
