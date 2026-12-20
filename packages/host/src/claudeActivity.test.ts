import { expect, test } from 'bun:test';
import { parseClaudeTurn } from './claudeActivity';

const base = 1_800_000_000_000;
const meta = { sessionId: 'session', startedAtMs: base, statusAtMs: base + 100 };
const row = (type: string, extra: object = {}, delta = 30) => ({
  type, ...extra, sessionId: 'session', timestamp: base + delta,
});
const done = [row('assistant', {message:{stop_reason:'end_turn'}}), row('system', {subtype:'turn_duration'}, 40)];

test('Claude treats only structured current-turn evidence as complete', () => {
  expect(parseClaudeTurn({...meta,status:'idle'}, []).state).toBe('ready');
  expect(parseClaudeTurn({...meta,status:'idle'}, done.slice(0,1)).state).toBe('ready');
  expect(parseClaudeTurn({...meta,status:'idle'}, done).state).toBe('completed');
  expect(parseClaudeTurn({...meta,status:'working'}, done).state).toBe('running');
  const waiting = parseClaudeTurn({...meta,status:'waiting_input'}, done);
  expect(waiting.state).toBe('waiting');
  expect(waiting.eventId).toMatch(/^[a-f0-9]{64}$/);
  expect(parseClaudeTurn({...meta,status:'idle'}, [...done,row('user',{},50)]).state).toBe('ready');
  expect(parseClaudeTurn({...meta,status:'idle'}, done.map(r=>({...r,isSidechain:true}))).state).toBe('ready');
  expect(parseClaudeTurn({...meta,status:'idle',startedAtMs:base+80}, done).state).toBe('ready');
  expect(parseClaudeTurn({...meta,status:'idle'}, [row('system',{subtype:'api_error'})]).state).toBe('ready');
  expect(parseClaudeTurn({...meta,status:'interrupted'}, []).state).toBe('interrupted');
});
