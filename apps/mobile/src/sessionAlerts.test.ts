import { expect, test } from 'bun:test';
import type { AgentTurnActivity, TerminalSessionSummary } from '@agent-mobile/protocol';
import { SessionAlertGate, evaluateMobileSessionAlert } from './sessionAlerts';
import {
  ALL_AGENTS_ID,
  formatAgentSummaryNote,
  formatAttentionNote,
  getDesktopSessionKind,
  getMobileSessionKind,
  isVisibleMobileSession,
  sessionSortWeight,
  summarizeAgentRuntimeCounts,
  summarizeAttentionCounts,
} from './sessionStatus';

const row = (state: AgentTurnActivity['state'], observedAt: number, eventId?: string) => ({
  resumeId: 'same-resume', observationId: 'opaque-pane', externallyActive: true,
  agentId: 'claude', title: 'private fake', cwd: '/tmp', updatedAt: '', resumeArgs: [],
  agentActivity: { state, observedAt, eventId },
});

test('notifies on new completed, waiting (needs review), and interrupted transitions; suppresses reconnect, history, missing eventId and duplicates', () => {
  const g = new SessionAlertGate();
  const completion = row('completed', 2, 'completed-record');
  expect(g.ingest('host/channel', [completion], 1000)).toEqual([]);
  expect(g.ingest('host/channel', [row('running', 1)], 4000)).toEqual([]);
  const doneAlerts = g.ingest('host/channel', [completion], 5000);
  expect(doneAlerts.map((a) => a.kind)).toEqual(['completed']);
  expect(doneAlerts[0]?.observationId).toBe('opaque-pane');
  expect(doneAlerts[0]?.agentId).toBe('claude');
  expect(g.ingest('host/channel', [completion], 6000)).toEqual([]);

  // Waiting without eventId does not notify; structured waiting with eventId notifies once
  g.ingest('host/channel', [row('running', 3)], 6500);
  expect(g.ingest('host/channel', [row('waiting', 4)], 7000)).toEqual([]);
  const waitAlerts = g.ingest('host/channel', [row('waiting', 5, 'wait-review-1')], 7500);
  expect(waitAlerts.map((a) => a.kind)).toEqual(['waiting']);
  expect(g.ingest('host/channel', [row('waiting', 5, 'wait-review-1')], 8000)).toEqual([]);

  // Completion not preceded by running does not notify
  expect(g.ingest('host/channel', [row('completed', 6, 'not-from-running')], 8500)).toEqual([]);

  // Reconnect resets baseline; history rows do not notify; fresh interruption notifies
  g.ingest('host/channel', [row('running', 7)], 9000);
  expect(g.ingest('host/reconnected', [row('interrupted', 8, 'new-error')], 10000)).toEqual([]);
  g.ingest('host/reconnected', [row('running', 9)], 11000);
  expect(g.ingest('host/reconnected', [{ ...row('interrupted', 10, 'stale'), externallyActive: false }], 12000)).toEqual([]);
  g.ingest('host/reconnected', [row('running', 11)], 13000);
  expect(g.ingest('host/reconnected', [row('interrupted', 12, 'new-error')], 14000).map((a) => a.kind)).toEqual(['interrupted']);
});

test('simultaneous sessions and repeat turns stay independent through reconnect', () => {
  const gate = new SessionAlertGate();
  const runningA = row('running', 1);
  const b = (...args: Parameters<typeof row>) => ({
    ...row(...args), resumeId: 'other-resume', observationId: 'other-pane',
  });
  const completeA = row('completed', 2, 'a-first-turn');
  const runningB = b('running', 1);
  expect(gate.ingest('paired/first', [runningA, runningB], 1000)).toEqual([]);
  expect(gate.ingest('paired/first', [completeA, runningB], 2000).map(({ id }) => id))
    .toEqual(['paired:a-first-turn']);
  const waitingB = b('waiting', 3, 'b-wait-1');
  expect(gate.ingest('paired/reconnected', [completeA, waitingB], 3000)).toEqual([]);
  expect(gate.ingest('paired/reconnected', [row('running', 4), waitingB], 4000)).toEqual([]);
  const secondA = row('completed', 5, 'a-second-turn');
  expect(gate.ingest('paired/reconnected', [secondA, waitingB], 5000).map(({ id }) => id))
    .toEqual(['paired:a-second-turn']);
  expect(gate.ingest('paired/reconnected', [secondA, waitingB], 6000)).toEqual([]);
});

test('mobile session status transitions emit waiting, completed, and interrupted alerts; shell stays silent', () => {
  const base = { hostId: 'h1', agentId: 'claude', sessionId: 's1', now: 1000 };
  expect(evaluateMobileSessionAlert({ ...base, prevStatus: 'working', nextStatus: 'waiting_input' })?.kind).toBe('waiting');
  expect(evaluateMobileSessionAlert({ ...base, prevStatus: 'working', nextStatus: 'idle' })?.kind).toBe('completed');
  expect(evaluateMobileSessionAlert({ ...base, prevStatus: 'idle', nextStatus: 'idle' })).toBeNull();
  expect(evaluateMobileSessionAlert({ ...base, prevStatus: 'working', nextStatus: 'exited', exitCode: 1 })?.kind).toBe('interrupted');
  expect(evaluateMobileSessionAlert({ ...base, prevStatus: 'working', nextStatus: 'exited', exitCode: 0 })).toBeNull();
  expect(evaluateMobileSessionAlert({ ...base, agentId: 'shell', prevStatus: 'working', nextStatus: 'idle' })).toBeNull();
});

test('sessionStatus summarizes attention counts, priority ordering and visible crashed sessions', () => {
  const mkSess = (overrides: Partial<TerminalSessionSummary>): TerminalSessionSummary => ({
    sessionId: 's', backend: 'bun_pty', hostId: 'h', title: 't', agentId: 'claude',
    command: 'claude', cwd: '/tmp', isWorktree: false, status: 'idle',
    lastLinePreview: '', memoryRssMb: 10, cols: 80, rows: 24, latestOffset: 0,
    startedAt: '', updatedAt: '', ...overrides,
  });
  const sWait = mkSess({ sessionId: 's-wait', status: 'waiting_input' });
  const sDone = mkSess({ sessionId: 's-done', status: 'idle' });
  const sCrash = mkSess({ sessionId: 's-crash', status: 'exited', exitCode: 7 });
  const sCleanExit = mkSess({ sessionId: 's-ok-exit', status: 'exited', exitCode: 0 });
  const completedIds = { 's-done': true };

  expect(isVisibleMobileSession(sCrash)).toBe(true);
  expect(isVisibleMobileSession(sCleanExit)).toBe(false);
  expect(getMobileSessionKind(sWait, completedIds)).toBe('waiting');
  expect(getMobileSessionKind(sDone, completedIds)).toBe('completed');
  expect(getMobileSessionKind(sCrash, completedIds)).toBe('interrupted');
  expect(getDesktopSessionKind(row('waiting', 1))).toBe('waiting');
  expect(sessionSortWeight('waiting')).toBeLessThan(sessionSortWeight('interrupted'));
  expect(sessionSortWeight('interrupted')).toBeLessThan(sessionSortWeight('completed'));
  expect(sessionSortWeight('completed')).toBeLessThan(sessionSortWeight('running'));

  const summary = summarizeAttentionCounts(
    [sWait, sDone, sCrash, sCleanExit],
    { codex: [row('completed', 2, 'e1')] },
    completedIds,
  );
  expect(summary.waiting).toBe(1);
  expect(summary.interrupted).toBe(1);
  expect(summary.completed).toBe(2);
  expect(summary.total).toBe(4);
  expect(summary.highest).toBe('interrupted');
  expect(summary.firstTarget.waiting).toEqual({ source: 'mobile', agentId: 'claude', sessionId: 's-wait' });
  expect(summary.firstTarget.interrupted).toEqual({ source: 'mobile', agentId: 'claude', sessionId: 's-crash' });
  expect(formatAttentionNote(summary)).toBe('1 异常 · 1 待审核 · 2 已完成');

  const allSummary = summarizeAttentionCounts(
    [sWait, sDone, sCrash, sCleanExit],
    { codex: [row('completed', 2, 'e1')] },
    completedIds,
    ALL_AGENTS_ID,
  );
  expect(allSummary.total).toBe(4);

  const runtimeAll = summarizeAgentRuntimeCounts(
    [sWait, sDone, sCrash, mkSess({ sessionId: 's-run', agentId: 'codex', status: 'working' })],
    {
      agy: [
        { ...row('running', 10), agentId: 'agy', resumeId: 'agy-1' },
        { ...row('ready', 11, 'agy-r1'), agentId: 'agy', resumeId: 'agy-2' },
      ],
      codex: [{ ...row('completed', 12, 'c-1'), agentId: 'codex', resumeId: 'codex-1' }],
    },
    completedIds,
    ALL_AGENTS_ID,
  );
  expect(runtimeAll).toEqual({ running: 2, ready: 1, desktopActive: 3, mobileActive: 4 });
  expect(formatAgentSummaryNote(allSummary, runtimeAll)).toBe('1 异常 · 1 待审核 · 2 执行中 · 2 已完成 · 1 待输入');

  const agyAttention = summarizeAttentionCounts([], {
    agy: [
      { ...row('running', 10), agentId: 'agy', resumeId: 'agy-1' },
      { ...row('ready', 11, 'agy-r1'), agentId: 'agy', resumeId: 'agy-2' },
    ],
  }, {}, 'agy');
  const agyRuntime = summarizeAgentRuntimeCounts(
    [],
    {
      agy: [
        { ...row('running', 10), agentId: 'agy', resumeId: 'agy-1' },
        { ...row('ready', 11, 'agy-r1'), agentId: 'agy', resumeId: 'agy-2' },
      ],
    },
    {},
    'agy',
  );
  expect(agyRuntime).toEqual({ running: 1, ready: 1, desktopActive: 2, mobileActive: 0 });
  expect(formatAgentSummaryNote(agyAttention, agyRuntime)).toBe('1 执行中 · 1 待输入');
});

test('AGY running -> ready with eventId emits completed alert with title, and Codex alerts work', () => {
  const gate = new SessionAlertGate();
  const agyRunning = {
    ...row('running', 100),
    agentId: 'agy',
    resumeId: 'agy-conv-1',
    title: 'Fix mobile quota',
    observationId: 'obs-agy-1',
  };
  const agyReady = {
    ...agyRunning,
    agentActivity: { state: 'ready' as const, observedAt: 200, eventId: 'agy-done-ev1' },
  };
  expect(gate.ingest('h1/c1', [agyRunning], 1000)).toEqual([]);
  const agyAlerts = gate.ingest('h1/c1', [agyReady], 5000);
  expect(agyAlerts).toHaveLength(1);
  expect(agyAlerts[0]).toMatchObject({
    kind: 'completed',
    agentId: 'agy',
    title: 'Fix mobile quota',
    observationId: 'obs-agy-1',
  });
  expect(gate.ingest('h1/c1', [agyReady], 10_000)).toEqual([]);

  const codexRunning = {
    ...row('running', 100),
    agentId: 'codex',
    resumeId: 'codex-1',
    title: 'Audit ERP sync',
  };
  const codexDone = {
    ...codexRunning,
    agentActivity: { state: 'completed' as const, observedAt: 200, eventId: 'codex-done-1' },
  };
  expect(gate.ingest('h1/c1', [agyReady, codexRunning], 15_000)).toEqual([]);
  const codexAlerts = gate.ingest('h1/c1', [agyReady, codexDone], 20_000);
  expect(codexAlerts.map((a) => [a.agentId, a.kind, a.title])).toEqual([['codex', 'completed', 'Audit ERP sync']]);

  const mobileAlert = evaluateMobileSessionAlert({
    hostId: 'h1',
    agentId: 'codex',
    sessionId: 's-codex',
    title: 'Deploy relay',
    prevStatus: 'working',
    nextStatus: 'idle',
    now: 25_000,
  });
  expect(mobileAlert).toMatchObject({ kind: 'completed', agentId: 'codex', title: 'Deploy relay' });
});
