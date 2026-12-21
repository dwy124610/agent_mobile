import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentTurnActivitySchema } from '@agent-mobile/protocol';
import { parseCodexTurn, readCodexTurn } from './codexActivity';

const base = 1_800_000_000_000;
const ev = (ptype: string, delta: number) => ({
  timestamp: new Date(base + delta).toISOString(),
  type: 'event_msg',
  payload: { type: ptype },
});
const resp = (ptype: string, delta: number, role?: string) => ({
  timestamp: new Date(base + delta).toISOString(),
  type: 'response_item',
  payload: { type: ptype, ...(role ? { role } : {}) },
});

test('parseCodexTurn identifies ready, running, waiting, completed, and interrupted states accurately', () => {
  const ready = parseCodexTurn('t1', [], base + 0.75);
  expect(ready).toEqual({ state: 'ready', observedAt: base });
  expect(agentTurnActivitySchema.safeParse(ready).success).toBe(true);
  expect(parseCodexTurn('t1', [ev('thread_settings_applied', 10)], base).state).toBe('ready');

  expect(parseCodexTurn('t1', [ev('task_started', 20), resp('reasoning', 30)], base)).toMatchObject({
    state: 'running',
    observedAt: base + 30,
  });

  const waiting = parseCodexTurn('t1', [ev('task_started', 20), ev('exec_approval_request', 40)], base);
  expect(waiting.state).toBe('waiting');
  expect(waiting.eventId).toMatch(/^[a-f0-9]{64}$/);

  // Tool output after approval returns turn to running
  expect(
    parseCodexTurn('t1', [ev('task_started', 20), ev('exec_approval_request', 40), resp('custom_tool_call_output', 50)], base).state,
  ).toBe('running');

  // Trailing item_completed after task_complete does not falsely revert completed to running
  const completed = parseCodexTurn(
    't1',
    [ev('task_started', 20), resp('message', 40, 'assistant'), ev('task_complete', 60), ev('item_completed', 70)],
    base,
  );
  expect(completed.state).toBe('completed');
  expect(completed.observedAt).toBe(base + 60);
  expect(completed.eventId).toMatch(/^[a-f0-9]{64}$/);

  const aborted = parseCodexTurn('t1', [ev('task_started', 20), ev('turn_aborted', 80)], base);
  expect(aborted.state).toBe('interrupted');
  expect(aborted.eventId).toMatch(/^[a-f0-9]{64}$/);
});

test('readCodexTurn scans beyond 128 KiB when large tool output trails task_started', () => {
  const dir = mkdtempSync(join(tmpdir(), 'am-codex-turn-'));
  try {
    const file = join(dir, 'rollout.jsonl');
    const pad = 'x'.repeat(160_000);
    writeFileSync(
      file,
      [
        JSON.stringify(ev('task_started', 100)),
        JSON.stringify({ timestamp: new Date(base + 110).toISOString(), type: 'event_msg', payload: { type: 'item_completed', blob: pad } }),
        '',
      ].join('\n'),
    );
    expect(readCodexTurn('t-large', file, base).state).toBe('running');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
