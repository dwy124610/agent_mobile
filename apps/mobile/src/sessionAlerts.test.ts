import { expect, test } from 'bun:test';
import type { AgentTurnActivity } from '@agent-mobile/protocol';
import { SessionAlertGate } from './sessionAlerts';

const row = (state: AgentTurnActivity['state'], observedAt: number, eventId?: string) => ({
  resumeId: 'same-resume', observationId: 'opaque-pane', externallyActive: true,
  agentId: 'claude', title:'private fake', cwd:'/tmp', updatedAt:'', resumeArgs:[],
  agentActivity: { state, observedAt, eventId },
});
test('only a new observed transition notifies; reconnect, permission, history and duplicate do not', () => {
  const g = new SessionAlertGate();
  const completion = row('completed', 2, 'completed-record');
  expect(g.ingest('host/channel', [completion], 1000)).toEqual([]);
  expect(g.ingest('host/channel', [row('running',1)], 4000)).toEqual([]);
  expect(g.ingest('host/channel', [completion], 5000).map(a=>a.kind)).toEqual(['completed']);
  expect(g.ingest('host/channel', [completion], 6000)).toEqual([]);
  g.ingest('host/channel', [row('running',3)], 6500);
  expect(g.ingest('host/channel', [row('waiting',4)], 7500)).toEqual([]);
  expect(g.ingest('host/channel', [row('completed',5,'not-from-running')], 8500)).toEqual([]);
  g.ingest('host/channel', [row('running',6)], 9000);
  expect(g.ingest('host/reconnected', [row('interrupted',7,'new-error')], 10000)).toEqual([]);
  g.ingest('host/reconnected', [row('running',8)], 11000);
  expect(g.ingest('host/reconnected', [{...row('interrupted',9,'stale'),externallyActive:false}], 12000)).toEqual([]);
  g.ingest('host/reconnected', [row('running',10)], 13000);
  expect(g.ingest('host/reconnected', [row('interrupted',11,'new-error')], 14000).map(a=>a.kind)).toEqual(['interrupted']);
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
  const waitingB = b('waiting', 3);
  expect(gate.ingest('paired/reconnected', [completeA, waitingB], 3000)).toEqual([]);
  expect(gate.ingest('paired/reconnected', [row('running', 4), waitingB], 4000)).toEqual([]);
  const secondA = row('completed', 5, 'a-second-turn');
  expect(gate.ingest('paired/reconnected', [secondA, waitingB], 5000).map(({ id }) => id))
    .toEqual(['paired:a-second-turn']);
  expect(gate.ingest('paired/reconnected', [secondA, waitingB], 6000)).toEqual([]);
});
