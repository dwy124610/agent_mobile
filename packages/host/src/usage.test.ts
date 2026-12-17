import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { AccountAndQuotaManager } from './accounts';
import { scanHistoricalSessions } from './agents';
import { loadOrInitHostState, resolveHostDirectories } from './paths';
import { dayKey } from './usage';

test('Claude & Codex daily totals, cache accounting, resume metadata and opt-in fallback', async () => {
  const root = mkdtempSync(join(tmpdir(), 'am-usage-'));
  try {
    const claude = join(root, '.claude/projects/test');
    const codex = join(root, '.codex/sessions/2026/01/02');
    mkdirSync(claude, { recursive: true });
    mkdirSync(codex, { recursive: true });
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);
    const row = { timestamp: yesterday.toISOString(), cwd: root, message: { id: 'm1', model: 'test',
      usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 40 } } };
    writeFileSync(join(claude, 'abc.jsonl'), [row, row].map((r) => JSON.stringify(r)).join('\n'));
    const event = {
      timestamp: now.toISOString(), type: 'event_msg',
      payload: {
        type: 'token_count',
        info: { last_token_usage: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 10 },
          total_token_usage: { total_tokens: 110 } },
        rate_limits: { primary: { window_minutes: 300, used_percent: 100, resets_at: Math.floor(Date.now() / 1000) + 3600 } },
      },
    };
    writeFileSync(join(codex, 'rollout-test.jsonl'), [
      { type: 'session_meta', payload: { id: 'real-session-id', cwd: root } },
      { type: 'turn_context', payload: { model: 'test-codex' } }, event, event,
    ].map((r) => JSON.stringify(r)).join('\n') + '\n{');
    const dirs = resolveHostDirectories(root);
    const state = loadOrInitHostState(dirs, () => [], () => [], () => []);
    const manager = new AccountAndQuotaManager(dirs, state, () => {}, root);
    expect(scanHistoricalSessions('codex', 5, root)[0]?.resumeArgs).toEqual(['resume', 'real-session-id']);
    expect(scanHistoricalSessions('claude', 5, root)[0]?.cwd).toBe(root);
    const backup = manager.addApiKeySlot('codex', '备用', 'test-fixture-key');
    expect(() => manager.resolveSlotForSession('claude', backup.slotId)).toThrow();
    expect(manager.pickNextHealthyFallbackSlot('codex', 'codex_sys_default')).toBeUndefined();
    manager.setPoolPolicy('codex', true, ['codex_sys_default', backup.slotId]);
    const week = await manager.computeUsageAnalytics('7d');
    expect(week.dailyBars).toHaveLength(7);
    expect(week.dailyBars.at(-1)?.totalTokens).toBe(110);
    expect(week.dailyBars.at(-2)?.totalTokens).toBe(160);
    expect(week.totals).toMatchObject({ inputTokens: 120, cacheReadTokens: 120, outputTokens: 30, turns: 2, cacheHitRatePercent: 50 });
    expect(week.byAgent.map((a) => a.tokens)).toEqual([160, 110]);
    expect(week.byModel).toHaveLength(2);
    expect(week.byProject[0]?.tokens).toBe(270);
    expect(manager.resolveSlotForSession('codex').slot?.slotId).toBe(backup.slotId);
    expect(manager.resolveSlotForSession('codex', 'codex_sys_default').slot?.healthStatus).toBe('rate_limited');
    const selected = await manager.computeUsageAnalytics('30d', dayKey(yesterday));
    expect(selected.dailyBars).toHaveLength(30);
    expect(selected.totals.turns).toBe(1);
    expect(selected.byAgent[0]?.agentId).toBe('claude');
    expect((await manager.computeUsageAnalytics('today')).totals.turns).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
