import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { historicalSessionEntrySchema, rpcParamsSchemas } from '@agent-mobile/protocol';
import { scanAgySessionsAsync, verifyAgyTurn } from './agents';
import { DesktopObservation } from './desktopObservation';

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'am-agy-'));
  const root = join(home, '.gemini', 'antigravity-cli');
  const presence = join(root, 'presence');
  mkdirSync(presence, { recursive: true });
  const db = new Database(join(root, 'conversation_summaries.db'));
  db.run(`CREATE TABLE conversation_summaries (
    conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, last_modified_time TEXT,
    workspace_uris TEXT, status TEXT, not_fully_idle INTEGER, killed INTEGER, parent_conversation_id TEXT
  )`);
  const add = (id: string, status = 'RUNNING', pending = 0, killed = 0, parent = '') =>
    db.run('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, id, '', '2026-01-01 12:00:00+00:00', null, 'CASCADE_RUN_STATUS_' + status, pending, killed, parent]);
  const cleanup = () => { db.close(); rmSync(home, { recursive: true, force: true }); };
  return { home, presence, db, add, cleanup };
}

test('AGY requires a live turn and its own external lock, even when other CLIs are open', async () => {
  const { home, db, add, cleanup } = fixture();
  try {
    add('running');
    add('idle', 'IDLE');
    add('waiting', 'IDLE', 1);
    add('crashed');
    add('killed', 'RUNNING', 1, 1);
    add('child', 'RUNNING', 1, 0, 'running');
    add('managed');
    add('resumed');
    const holders = ['running', 'idle', 'waiting', 'killed', 'child', 'missing', 'resumed', 'managed']
      .map((id, i) => ({ pid: 100 + i, fileName: id + '.lock' }));
    const scan = (limit: number, pids?: Map<string, Set<number>>) =>
      scanAgySessionsAsync(limit, home, new Set(['resumed']), new Set([107]), holders, pids);
    const pids = new Map<string, Set<number>>();
    const rows = await scan(25, pids);
    expect(rows.map(r => r.resumeId).sort()).toEqual(['crashed', 'idle', 'running', 'waiting']);
    expect(rows.filter(r => r.externallyActive).map(r => r.agentActivity?.state).sort()).toEqual(['running', 'waiting']);
    expect(pids).toEqual(new Map([['running', new Set([100])], ['waiting', new Set([102])]]));
    expect(rows.find(r => r.resumeId === 'idle')?.resumeArgs).toEqual(['--resume', 'idle']);
    db.run("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_IDLE', not_fully_idle=0");
    expect((await scan(25)).some(r => r.externallyActive)).toBe(false);
    // An older running row outside the recent query must still be included.
    for (let i = 0; i < 65; i++) add('new-' + i, 'IDLE');
    db.run("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_RUNNING', last_modified_time='2025-01-01' WHERE conversation_id='running'");
    expect((await scan(1))[0]).toMatchObject({ resumeId: 'running', externallyActive: true });
  } finally { cleanup(); }
});

test('AGY includeIdle exposes lock-holding idle and empty-status sessions as ready with deterministic eventId', async () => {
  const { home, db, add, cleanup } = fixture();
  try {
    add('running');
    add('idle', 'IDLE');
    db.run('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['empty-status', 'Empty Status Session', '', '2026-01-01 12:00:00+00:00', null, '', 0, 0, '']);
    add('killed-idle', 'IDLE', 0, 1);
    add('closed', 'IDLE');
    const holders = ['running', 'idle', 'empty-status', 'killed-idle'].map((id, i) => ({ pid: 200 + i, fileName: id + '.lock' }));
    const withoutIdle = await scanAgySessionsAsync(25, home, new Set(), new Set(), holders);
    expect(withoutIdle.filter(r => r.externallyActive).map(r => r.resumeId)).toEqual(['running']);

    const withIdle = await scanAgySessionsAsync(25, home, new Set(), new Set(), holders, undefined, true);
    const active = withIdle.filter(r => r.externallyActive);
    expect(active.map(r => r.resumeId).sort()).toEqual(['empty-status', 'idle', 'running']);
    for (const row of withIdle) {
      expect(historicalSessionEntrySchema.safeParse(row).success).toBe(true);
    }
    for (const id of ['idle', 'empty-status']) {
      const entry = active.find(r => r.resumeId === id);
      expect(entry?.agentActivity?.state).toBe('ready');
      expect(entry?.agentActivity?.eventId).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(active.some(r => r.resumeId === 'killed-idle')).toBe(false);
    expect(withIdle.find(r => r.resumeId === 'closed')?.externallyActive).toBeUndefined();

    // WAL heartbeat mtime ticks on disk must keep waiting eventId stable and observedAt an integer
    add('waiting-wal', 'IDLE', 1);
    const walPath = join(home, '.gemini', 'antigravity-cli', 'conversations', 'waiting-wal.db-wal');
    mkdirSync(join(home, '.gemini', 'antigravity-cli', 'conversations'), { recursive: true });
    writeFileSync(walPath, 'x');
    const walHolder = [{ pid: 299, fileName: 'waiting-wal.lock' }];
    utimesSync(walPath, new Date(1_800_000_001_000.4), new Date(1_800_000_001_000.4));
    const first = (await scanAgySessionsAsync(25, home, new Set(), new Set(), walHolder, undefined, true)).find(r => r.resumeId === 'waiting-wal');
    utimesSync(walPath, new Date(1_800_000_009_000.6), new Date(1_800_000_009_000.6));
    const second = (await scanAgySessionsAsync(25, home, new Set(), new Set(), walHolder, undefined, true)).find(r => r.resumeId === 'waiting-wal');
    expect(historicalSessionEntrySchema.safeParse(first).success).toBe(true);
    expect(historicalSessionEntrySchema.safeParse(second).success).toBe(true);
    expect(first?.agentActivity?.eventId).toBeTruthy();
    expect(second?.agentActivity?.eventId).toBe(first?.agentActivity?.eventId);
  } finally { cleanup(); }
});

test.skipIf(!Bun.which('lsof'))('AGY observation rechecks the exact lock and stops before reading an idle pane', async () => {
  const { home, presence, db, add, cleanup } = fixture();
  const fd = openSync(join(presence, 'live.lock'), 'w');
  try {
    add('live');
    const pids = new Map<string, Set<number>>();
    const rows = await scanAgySessionsAsync(10, home, new Set(), new Set(), [{ pid: process.pid, fileName: 'live.lock' }], pids);
    let reads = 0;
    const obs = new DesktopObservation(() => true, async args => {
      if (args[1] === 'list') return { ok: true, result: { hostScope: { hostIds: ['local'] }, terminals: [
        { handle: 'synthetic', incarnationId: 'original', connected: true, executionHostId: 'local', agentIdentity: 'antigravity' },
      ] } };
      reads++;
      return { ok: true, result: { terminal: { handle: 'synthetic', source: 'screen', status: 'running', tail: ['test'] } } };
    }, async () => new Map([[process.pid, 'synthetic']]), grant => verifyAgyTurn(home, grant.resumeId, grant.pids));
    const id = (await obs.bindHistory(rows, pids, 'phone', 'agy'))[0]?.observationId;
    expect(id).toBeTruthy();
    expect(rpcParamsSchemas['observe.refresh'].safeParse({ agentId: 'agy', ids: [id] }).success).toBe(true);
    expect((await obs.frameForMobile('phone', id!)).status).toBe('frame');
    expect(await verifyAgyTurn(home, 'other', [process.pid])).toBe(false);
    db.run("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_IDLE'");
    expect((await obs.frameForMobile('phone', id!)).status).toBe('unavailable');
    expect(reads).toBe(1);
  } finally { closeSync(fd); cleanup(); }
}, 15_000);

test('AGY retries transient summaries db errors instead of dropping active sessions', async () => {
  const { home, add, cleanup } = fixture();
  const origQuery = Database.prototype.query;
  let injected = 0;
  try {
    add('live-retry', 'RUNNING', 1);
    Database.prototype.query = function patched(this: Database, sql: string, ...args: unknown[]) {
      if (typeof sql === 'string' && sql.includes('FROM conversation_summaries') && injected === 0) {
        injected++;
        const err = new Error('unable to open database file') as Error & { code: string };
        err.code = 'SQLITE_CANTOPEN';
        throw err;
      }
      return (origQuery as (...a: unknown[]) => unknown).call(this, sql, ...args);
    } as typeof origQuery;
    const rows = await scanAgySessionsAsync(10, home, new Set(), new Set(), [{ pid: 101, fileName: 'live-retry.lock' }], undefined, true);
    expect(injected).toBe(1);
    expect(rows.find(r => r.resumeId === 'live-retry')?.externallyActive).toBe(true);
    expect(rows.find(r => r.resumeId === 'live-retry')?.agentActivity?.state).toBe('running');
  } finally {
    Database.prototype.query = origQuery;
    cleanup();
  }
});
