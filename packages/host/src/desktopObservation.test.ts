import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rpcParamsSchemas } from '@agent-mobile/protocol';
import { DesktopObservation, desktopObservationAllowed, setDesktopObservationAllowed } from './desktopObservation';

const pane = (handle: string, overrides: Record<string, unknown> = {}) => ({
  handle, incarnationId: 'instance', executionHostId: 'local', title: handle,
  connected: true, orphaned: false, ...overrides,
});
const listed = (...terminals: unknown[]) => ({
  ok: true, result: { hostScope: { hostIds: ['local'] }, terminals },
});
const frame = (handle: string, source = 'screen') => ({
  ok: true, result: { terminal: {
    handle, status: 'running', source, tail: ['first', 'second'], draft: 'UNSENT',
  } },
});

test('observation is opt-in and exposes only connected, local, existing screen snapshots', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'am-observe-'));
  const calls: string[][] = [];
  let includeFirst = true;
  try {
    const observe = new DesktopObservation(() => desktopObservationAllowed(dir), async args => {
      calls.push(args);
      if (args[1] === 'list') return listed(
        ...(includeFirst ? [pane('term_first')] : []), pane('term_second'),
        pane('term_remote', { executionHostId: 'ssh:outside' }),
        pane('term_closed', { connected: false }),
        pane('term_orphan', { orphaned: true }), pane('--bad;arg'),
      );
      return frame(args[5]!);
    });
    expect(await observe.list()).toEqual({ status: 'disabled', panes: [] });
    expect(await observe.frame('0'.repeat(64))).toEqual({ status: 'unavailable' });
    expect(calls).toHaveLength(0);

    setDesktopObservationAllowed(dir, true);
    const inventory = await observe.list();
    expect(inventory.status).toBe('ready');
    expect(inventory.panes.map(x => x.title)).toEqual(['term_first', 'term_second']);
    const id = inventory.panes[0]!.id;
    const other = inventory.panes[1]!.id;
    expect(id).not.toBe('term_first');
    expect(await observe.frame('0'.repeat(64))).toEqual({ status: 'unavailable' });
    expect(calls.every(call => call[1] === 'list')).toBe(true);
    const first = await observe.frame(id);
    expect(first.status).toBe('frame');
    if (first.status !== 'frame') throw new Error('Expected current rendered output');
    expect(first.body).toBe('first\nsecond');
    expect(await observe.frame(id, first.revision)).toEqual({ status: 'unchanged' });
    expect((await observe.frame(other)).status).toBe('frame');
    expect(calls.filter(call => call[1] === 'read').map(call => call.slice(0, 10))).toEqual([
      ['terminal', 'read', '--environment', 'local', '--terminal', 'term_first', '--screen', '--limit', '160', '--json'],
      ['terminal', 'read', '--environment', 'local', '--terminal', 'term_first', '--screen', '--limit', '160', '--json'],
      ['terminal', 'read', '--environment', 'local', '--terminal', 'term_second', '--screen', '--limit', '160', '--json'],
    ]);

    includeFirst = false;
    expect(await observe.frame(id)).toEqual({ status: 'unavailable' });
    setDesktopObservationAllowed(dir, false);
    expect(await observe.frame(other, first.revision)).toEqual({ status: 'unavailable' });
    expect(await observe.list()).toEqual({ status: 'disabled', panes: [] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('permission is checked again before a pending response and stream fallback is denied', async () => {
  let enabled = true;
  let started!: () => void;
  const start = new Promise<void>(resolve => { started = resolve; });
  let resolveCapture!: (value: unknown) => void;
  const capture = new Promise(resolve => { resolveCapture = resolve; });
  const obs = new DesktopObservation(() => enabled, async args => {
    if (args[1] === 'list') return listed(pane('term_live'));
    started();
    return capture;
  });
  const id = (await obs.list()).panes[0]!.id;
  const pending = obs.frame(id);
  await start;
  enabled = false;
  resolveCapture(frame('term_live'));
  expect(await pending).toEqual({ status: 'unavailable' });

  const fallback = new DesktopObservation(() => true, async args =>
    args[1] === 'list' ? listed(pane('term_live')) : frame('term_live', 'screen-unavailable'));
  expect(await fallback.frame(id)).toEqual({ status: 'unavailable' });
  expect(rpcParamsSchemas['observe.frame'].safeParse({ id, text: 'input' }).success).toBe(false);
  expect(rpcParamsSchemas['observe.frame'].safeParse({ id: '--inject' }).success).toBe(false);
});

test('only binds an externally active session to its exact unambiguous local pane', async () => {
  const byPid = new Map([[11, 'term_a'], [12, 'term_b'], [13, 'term_remote']]);
  const requested = new Map([
    ['a', new Set([11])], ['ambiguous', new Set([11, 12])],
    ['unresolved', new Set([11, 99])], ['other-agent', new Set([12])], ['remote', new Set([13])],
    ['inactive', new Set([11])], ['renamed', new Set([11])],
  ]);
  const session = (resumeId: string, agentId = 'claude', externallyActive = true) => ({
    resumeId, agentId, externallyActive, title: 'same-looking title', cwd: '/tmp', updatedAt: '2026-12-18T00:00:00Z', resumeArgs: [],
  });
  const observe = new DesktopObservation(
    () => true,
    async args => {
      if (args[1] !== 'list') throw new Error('binding is metadata-only');
      return listed(pane('term_a', { agentIdentity: 'claude' }), pane('term_b', { agentIdentity: 'claude' }),
        pane('term_remote', { executionHostId: 'other', agentIdentity: 'claude' }));
    },
    async () => byPid,
  );
  const rows = [
    session('a'), session('ambiguous'), session('unresolved'), session('other-agent', 'codex'),
    session('remote'), session('inactive', 'claude', false), session('renamed'),
  ];
  const result = await observe.bindHistory(rows, requested);
  const target = (await observe.list()).panes[0]?.id;
  expect(result.map(row => row.observationId)).toEqual([target, undefined, undefined, undefined, undefined, undefined, target]);
  expect(JSON.stringify(result)).not.toContain('term_a');
});
