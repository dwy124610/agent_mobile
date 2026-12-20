import { describe, expect, test } from 'bun:test';
import type { UsageAnalyticsOverview } from '@agent-mobile/protocol';
import {
  fetchUsageAnalytics,
  formatUsageQueryError,
  normalizeUsageQuery,
  rpcTimeoutMs,
} from './usageQuery';

const sampleOverview = (period: UsageAnalyticsOverview['period']): UsageAnalyticsOverview => ({
  period,
  totals: {
    turns: 3,
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 200,
    cacheHitRatePercent: 66.7,
    equivalentCostUsd: 0.01,
  },
  dailyBars: [{ date: '2026-12-20', totalTokens: 350, cacheReadTokens: 200, equivalentCostUsd: 0.01, turns: 3 }],
  byAgent: [],
  byProject: [],
  byModel: [],
});

describe('usageQuery helpers', () => {
  test('gives usage.query the same 90s RPC timeout as usage.getAnalytics and quota.refresh', () => {
    expect(rpcTimeoutMs('usage.query')).toBe(90_000);
    expect(rpcTimeoutMs('usage.getAnalytics')).toBe(90_000);
    expect(rpcTimeoutMs('quota.refresh')).toBe(90_000);
    expect(rpcTimeoutMs('host.ping')).toBe(4200);
    expect(rpcTimeoutMs('observe.frame')).toBe(6500);
    expect(rpcTimeoutMs('session.listByAgent')).toBe(12_000);
  });

  test('normalizes usage queries canonically and strips undefined or stale custom range fields', () => {
    expect(
      normalizeUsageQuery({
        period: '30d',
        start: '2026-11-01',
        end: '2026-11-30',
        agent: undefined,
        model: undefined,
      }),
    ).toEqual({ period: '30d' });
    expect(
      JSON.stringify(normalizeUsageQuery({ period: '30d', model: 'gpt-5', agent: 'codex' })),
    ).toBe(
      JSON.stringify(normalizeUsageQuery({ agent: 'codex', period: '30d', model: 'gpt-5' })),
    );
  });

  test('falls back to usage.getAnalytics on pre-1.0.21 hosts for standard 30d queries', async () => {
    const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const result = await fetchUsageAnalytics({ period: '30d', selectedDate: '2026-12-19' }, async (method, params) => {
      calls.push({ method, params });
      if (method === 'usage.query') {
        throw Object.assign(new Error('不支持的 RPC 方法: usage.query'), { code: 'UNKNOWN_METHOD' });
      }
      return { analytics: sampleOverview('30d') } as never;
    });
    expect(result.period).toBe('30d');
    expect(calls).toEqual([
      { method: 'usage.query', params: { period: '30d', selectedDate: '2026-12-19' } },
      { method: 'usage.getAnalytics', params: { period: '30d', selectedDate: '2026-12-19' } },
    ]);
  });

  test('does not silently fall back for filtered or custom queries on old hosts and formats errors clearly', async () => {
    const err = Object.assign(new Error('不支持的 RPC 方法: usage.query'), { code: 'UNKNOWN_METHOD' });
    await expect(
      fetchUsageAnalytics({ period: '30d', agent: 'codex' }, async () => {
        throw err;
      }),
    ).rejects.toThrow('不支持的 RPC 方法');
    expect(formatUsageQueryError(err, { period: '30d', agent: 'codex' })).toContain('暂不支持筛选查询');
    expect(formatUsageQueryError(new Error('请求超时: usage.query'), { period: '30d' })).toContain('查询超时');
    expect(formatUsageQueryError(new Error('电脑连接已更新'), { period: '30d' })).toContain('连接已中断');
  });
});
