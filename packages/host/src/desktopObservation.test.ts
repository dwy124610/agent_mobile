import { test, expect } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rpcParamsSchemas } from '@agent-mobile/protocol';
import { DesktopObservation, desktopObservationAllowed, initializeDesktopObservationPolicy, setDesktopObservationAllowed } from './desktopObservation';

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

test('explicitly disabled observation blocks access; reads only existing local screen snapshots', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'am-observe-'));
  const calls: string[][] = [];
  let includeFirst = true;
  try {
    setDesktopObservationAllowed(dir, false);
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
    session('remote'), session('inactive', 'claude', false),
  ];
  const result = await observe.bindHistory(rows, requested);
  const target = (await observe.list()).panes[0]?.id;
  expect(result.map(row => row.observationId)).toEqual([target, undefined, undefined, undefined, undefined, undefined]);
  expect(JSON.stringify(result)).not.toContain('term_a');
});

test('defaults on for new installs, but never re-enables a legacy off or explicit denial', () => {
  const root = mkdtempSync(join(tmpdir(), 'observe-policy-'));
  try {
    const fresh = join(root, 'fresh');
    initializeDesktopObservationPolicy(fresh);
    writeFileSync(join(fresh, 'host-state.json'), '{}');
    expect(desktopObservationAllowed(fresh)).toBe(true);
    setDesktopObservationAllowed(fresh, false);
    initializeDesktopObservationPolicy(fresh);
    expect(desktopObservationAllowed(fresh)).toBe(false);
    for (const wasEnabled of [false,true]) {
      const legacy = join(root, String(wasEnabled));
      mkdirSync(legacy);
      writeFileSync(join(legacy, 'host-state.json'), '{}');
      if (wasEnabled) writeFileSync(join(legacy, 'allow-desktop-observation'), 'enabled');
      initializeDesktopObservationPolicy(legacy);
      expect(desktopObservationAllowed(legacy)).toBe(wasEnabled);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('paired mobile sees only its exact binding, with no read after revoke, mismatch, or disable', async () => {
  let enabled = true;
  let handle = 'term_match';
  const calls: string[] = [];
  const obs = new DesktopObservation(() => enabled, async args => {
    if (args[1] === 'list') return listed(pane('term_match', { agentIdentity: 'claude' }), pane('term_other', { agentIdentity:'claude' }));
    calls.push(args[5]!); return frame(args[5]!);
  }, async () => new Map([[7, handle]]), () => true);
  const history = { resumeId:'resume-a', agentId:'claude', externallyActive:true, title:'demo', cwd:'/tmp', updatedAt:'2026-12-18', resumeArgs:[] };
  const pids = new Map([['resume-a', new Set([7])]]);
  expect((await obs.listForMobile('pair-a')).panes).toEqual([]);
  const [bound] = await obs.bindHistory([history], pids, 'pair-a', 'claude');
  const id = bound?.observationId!;
  expect(id).toBeTruthy();
  expect((await obs.listForMobile('pair-a')).panes.map(p => p.id)).toEqual([id]);
  expect((await obs.frameForMobile('pair-b', id)).status).toBe('unavailable');
  expect((await obs.frameForMobile('pair-a', id)).status).toBe('frame');
  handle = 'term_other';
  expect((await obs.frameForMobile('pair-a', id)).status).toBe('unavailable');
  handle = 'term_match';
  obs.clearMobile('pair-a');
  expect((await obs.frameForMobile('pair-a', id)).status).toBe('unavailable');
  const duplicate = await obs.bindHistory([history, {...history,resumeId:'b'}], new Map([...pids, ['b',new Set([7])]]), 'pair-a','claude');
  expect(duplicate.map(r => r.observationBlock)).toEqual(['ambiguous','ambiguous']);
  enabled = false;
  expect((await obs.bindHistory([history], pids))[0]?.observationBlock).toBe('disabled');
  expect(calls).toEqual(['term_match']);
});


test('a reconnect revalidates the same conversation but never opens a replacement in the same pane', async () => {
  let resume = 'session-old';
  let reads = 0;
  const owner = 'mobile';
  const history = (resumeId: string) => ({ resumeId, agentId: 'claude', externallyActive: true,
    title: 'same title', cwd: '/fixture', updatedAt: '2026-12-18', resumeArgs: [] });
  const obs = new DesktopObservation(() => true, async args => {
    if (args[1] === 'list') return listed(pane('term_same', { agentIdentity: 'claude' }));
    reads++;
    return frame('term_same');
  }, async () => new Map([[3, 'term_same']]), async grant => grant.resumeId === resume);
  const id = (await obs.bindHistory([history(resume)], new Map([[resume, new Set([3])]]), owner, 'claude'))[0]!.observationId!;
  obs.clearMobiles();
  expect(await obs.frameForMobile(owner, id)).toEqual({ status: 'unavailable' });
  await obs.bindHistory([history(resume)], new Map([[resume, new Set([3])]]), owner, 'claude', () => true, new Set([id]));
  expect((await obs.frameForMobile(owner, id)).status).toBe('frame');
  obs.clearMobiles();
  resume = 'session-other';
  const replacement = (await obs.bindHistory([history(resume)], new Map([[resume, new Set([3])]]), owner, 'claude',
    () => true, new Set([id])))[0]!.observationId;
  expect(replacement).not.toBe(id);
  expect(await obs.frameForMobile(owner, id)).toEqual({ status: 'unavailable' });
  expect((await obs.listForMobile(owner)).panes).toEqual([]);
  expect(reads).toBe(1);
});

test('editing is exclusive, bound to the original process and never replays an input', async () => {
  const sent:string[][]=[];
  let live=true;
  const obs=new DesktopObservation(()=>true, async args=>{
    if(args[1]==='list') return listed(pane('term_live',{agentIdentity:'codex'}));
    sent.push(args);
    return {ok:true};
  },async()=>new Map([[42,'term_live']]),()=>live);
  const row={agentId:'codex',resumeId:'abc',title:'test',cwd:'/test',updatedAt:'',resumeArgs:[],externallyActive:true};
  const bind=async(owner:string)=>(await obs.bindHistory([row],new Map([['abc',new Set([42])]]),owner,'codex'))[0]!.observationId!;
  const id=await bind('a'); await bind('b');
  expect((await obs.acquire('a',id,()=>false)).status).toBe('disabled');
  const token=(await obs.acquire('a',id,()=>true)).token!;
  expect(token).toBeTruthy();
  expect((await obs.acquire('b',id,()=>true)).status).toBe('busy');
  const req={token,id,sequence:1,text:'hello'};
  expect(rpcParamsSchemas['observe.input'].safeParse({...req,text:'\x1b[2J'}).success).toBe(false);
  expect((await obs.input('b',req,()=>true)).status).toBe('closed');
  expect((await obs.input('a',req,()=>true)).status).toBe('ok');
  expect((await obs.input('a',req,()=>true)).status).toBe('closed');
  live=false;
  expect((await obs.input('a',{...req,sequence:2},()=>true)).status).toBe('closed');
  expect(sent).toEqual([['terminal','send','--environment','local','--terminal','term_live','--text','hello','--enter','--json']]);
  live=true;
  obs.clearMobile('a');
  expect((await obs.acquire('b',id,()=>true)).status).toBe('ok');
});

test('bindHistory keeps agentActivity for authorized clients when observation is blocked, but strips it when unauthorized', async () => {
  const row = {
    agentId: 'codex', resumeId: 'c1', title: 't', cwd: '/tmp', updatedAt: '2026-12-20T00:00:00Z',
    resumeArgs: [], externallyActive: true,
    agentActivity: { state: 'completed' as const, observedAt: 1000, eventId: 'ev1' },
  };
  const disabledObs = new DesktopObservation(() => false);
  const [disabledRow] = await disabledObs.bindHistory([row], new Map([['c1', new Set([55])]]), 'pair-a', 'codex', () => true);
  expect(disabledRow?.observationBlock).toBe('disabled');
  expect(disabledRow?.observationId).toBeUndefined();
  expect(disabledRow?.agentActivity).toEqual(row.agentActivity);

  const [revokedRow] = await disabledObs.bindHistory([row], new Map([['c1', new Set([55])]]), 'pair-a', 'codex', () => false);
  expect(revokedRow?.observationBlock).toBe('disabled');
  expect(revokedRow?.agentActivity).toBeUndefined();

  const noPaneObs = new DesktopObservation(() => true, async () => listed(), async () => new Map(), () => false);
  const [noProcessRow] = await noPaneObs.bindHistory([row], new Map(), 'pair-a', 'codex', () => true);
  expect(noProcessRow?.observationBlock).toBe('no_process');
  expect(noProcessRow?.agentActivity).toEqual(row.agentActivity);
});
