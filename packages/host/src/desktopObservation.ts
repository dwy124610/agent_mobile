import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { DesktopObservationFrame, DesktopObservationList, HistoricalSessionEntry, ObservationBlock } from '@agent-mobile/protocol';
import { listLockHoldersAsync, resolveExecutableOnHost, verifyAgyTurn } from './agents';

const execFileAsync = promisify(execFile);
const legacyPermissionPath = (dir: string) => join(dir, 'allow-desktop-observation');
const policyPath = (dir: string) => join(dir, 'desktop-observation-policy');
export function editPolicy(dir: string, enable?: boolean) {
  const path = join(dir, 'desktop-edit-enabled');
  if (enable === false) rmSync(path, {force:true});
  if (enable === true) {
    mkdirSync(dir,{recursive:true,mode:0o700});
    writeFileSync(path, 'enabled', {mode:0o600});
  }
  try { return readFileSync(path,'utf8').trim() === 'enabled'; } catch { return false; }
}

const boundedHandle = /^[A-Za-z0-9_-]{1,128}$/;
const maxPanes = 60;
const maxChars = 32_000;
const listSchema = z.object({
  ok: z.literal(true),
  result: z.object({
    hostScope: z.object({ hostIds: z.tuple([z.literal('local')]) }),
    terminals: z.array(z.object({
      handle: z.string(),
      incarnationId: z.string().optional(),
      title: z.string().optional(),
      paneTitle: z.string().optional(),
      connected: z.boolean(),
      orphaned: z.boolean().optional(),
      executionHostId: z.string(),
      agentIdentity: z.string().optional(),
    })),
  }),
});
const screenSchema = z.object({
  ok: z.literal(true),
  result: z.object({
    terminal: z.object({
      handle: z.string(),
      source: z.literal('screen'),
      status: z.literal('running'),
      tail: z.array(z.string()).max(160),
    }),
  }),
});

export function desktopObservationAllowed(configDir: string): boolean {
  try {
    return readFileSync(policyPath(configDir), 'utf8').trim() === 'enabled';
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return false;
    return existsSync(legacyPermissionPath(configDir)) || !existsSync(join(configDir, 'host-state.json'));
  }
}

export function initializeDesktopObservationPolicy(configDir: string): void {
  if (existsSync(policyPath(configDir))) return;
  // The old CLI used absence for both default-off and explicit-off. Existing
  // ambiguous installations stay off rather than reversing a possible refusal.
  const enabled = desktopObservationAllowed(configDir);
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(policyPath(configDir), enabled ? 'enabled\n' : 'disabled\n', { mode: 0o600, flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}

export function setDesktopObservationAllowed(configDir: string, enabled: boolean): void {
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const tmp = policyPath(configDir) + '.' + process.pid;
  try {
    writeFileSync(tmp, enabled ? 'enabled\n' : 'disabled\n', { mode: 0o600, flag: 'wx' });
    renameSync(tmp, policyPath(configDir));
  } finally { rmSync(tmp, { force: true }); }
  if (!enabled) rmSync(legacyPermissionPath(configDir), { force: true });
}

interface Pane { id: string; handle: string; title: string; agentId?: string; incarnationId?: string }
type RunOrca = (args: string[]) => Promise<unknown>;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

function resolveOrca(): RunOrca | undefined {
  // Only use an installed local desktop CLI, never select an environment from the phone.
  if (process.platform !== 'darwin') return undefined;
  const bin = resolveExecutableOnHost('/usr/local/bin/orca') ??
    resolveExecutableOnHost('/opt/homebrew/bin/orca') ??
    resolveExecutableOnHost('/Applications/Orca.app/Contents/Resources/bin/orca');
  if (!bin) return undefined;
  const env = { ...process.env };
  delete env.ORCA_ENVIRONMENT;
  delete env.ORCA_PAIRING_CODE;
  return async args => {
    const { stdout } = await execFileAsync(bin, args, {
      encoding: 'utf8', timeout: 2200, maxBuffer: 1024 * 1024, env,
    });
    return JSON.parse(stdout);
  };
}

// Process bindings are used only to resolve the actual pane of the requested live
// provider session. No command line, environment or PID goes to the phone.
async function readLocalProcessHandles(pids: number[]): Promise<Map<number, string>> {
  const handles = new Map<number, string>();
  if (process.platform !== 'darwin' || !pids.length) return handles;
  const uid = process.getuid?.();
  if (uid === undefined) return handles;
  try {
    const { stdout } = await execFileAsync('/bin/ps', [
      'eww', '-p', pids.join(','), '-o', 'pid=,uid=,command=',
    ], { encoding: 'utf8', timeout: 1300, maxBuffer: 1024 * 1024 });
    for (const line of stdout.split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      if (!m || Number(m[2]) !== uid || !pids.includes(Number(m[1]))) continue;
      const fields = [...m[3]!.matchAll(/(?:^|\s)ORCA_TERMINAL_HANDLE=([A-Za-z0-9_-]{1,128})(?=\s|$)/g)];
      if (fields.length === 1 && fields[0]?.[1]) handles.set(Number(m[1]), fields[0][1]);
    }
  } catch { /* No exact supported process binding. */ }
  return handles;
}

type PaneGrant = { paneId: string; pids: number[]; agentId: string; resumeId: string; expiresAt: number };
type VerifyPaneGrant = (grant: PaneGrant) => boolean | Promise<boolean>;
const verifyLocalPaneGrant: VerifyPaneGrant = async (grant) => {
  if (grant.agentId === 'agy') return verifyAgyTurn(homedir(), grant.resumeId, grant.pids);
  if (grant.agentId === 'codex') {
    const holders = await listLockHoldersAsync(join(homedir(), '.codex', 'thread-writer-locks'), grant.pids);
    // Startup arguments are insufficient after a Codex session switch.
    return grant.pids.every(pid => {
      const items = holders.filter(holder => holder.pid === pid);
      return items.length === 1 && items[0]!.fileName === grant.resumeId + '.lock';
    });
  }
  // Claude can resume a different conversation without replacing the terminal
  // or its PID. Re-read only the provider's exact PID record before screen reads.
  if (grant.agentId !== 'claude') return false;
  for (const pid of grant.pids) {
    try {
      const meta = JSON.parse(readFileSync(join(homedir(), '.claude', 'sessions', pid + '.json'), 'utf8')) as {
        pid?: number; sessionId?: string;
      };
      if (meta.pid !== pid || meta.sessionId !== grant.resumeId) return false;
    } catch { return false; }
  }
  return true;
};

export class DesktopObservation {
  private listing?: Promise<Pane[]>;
  private readonly grants = new Map<string, Map<string, PaneGrant>>();
  private controls = new Map<string, {
    owner:string; id:string; token:string; expires:number; sequence:number; busy:boolean;
  }>();

  clearMobile(owner: string): void {
    this.grants.delete(owner);
    for (const [pane, c] of this.controls) if (c.owner === owner) this.controls.delete(pane);
  }

  async acquire(owner:string, id:string, allowed:()=>boolean) {
    if (!allowed()) return {status:'disabled'};
    const pane = (await this.permittedPanes(owner,id))[0];
    if (!pane || !allowed() || !this.enabled) return {status:'closed'};
    const now = Date.now();
    for (const [key,c] of this.controls) if (c.expires <= now && !c.busy) this.controls.delete(key);
    const current = this.controls.get(pane.handle);
    if (current && (current.owner !== owner || current.busy)) return {status:'busy'};
    const token = crypto.randomUUID();
    this.controls.set(pane.handle,{id,owner,token,expires:now+120000,sequence:0,busy:false});
    return {status:'ok',token};
  }

  release(owner:string,id:string,token:string) {
    for (const [key,c] of this.controls) {
      if (c.owner === owner && c.id === id && c.token === token) this.controls.delete(key);
    }
  }

  async input(owner:string, req:{id:string;token:string;sequence:number;text?:string;
    key?:'enter'|'interrupt'|'escape'|'up'|'down'|'tab'}, allowed:()=>boolean) {
    if (!allowed() || !this.run) return {status:'disabled'};
    const pane = (await this.permittedPanes(owner,req.id))[0];
    const c = pane && this.controls.get(pane.handle);
    if (!pane || !c || c.id !== req.id || c.owner !== owner || c.token !== req.token ||
      c.expires <= Date.now() || c.sequence + 1 !== req.sequence || c.busy || !this.enabled || !allowed())
      return {status:'closed'};
    const keys = {enter:['--enter'],interrupt:['--interrupt'],up:['--text','\x1b[A'],
      down:['--text','\x1b[B'],escape:['--text','\x1b'],tab:['--text','\t']};
    const args = req.key ? keys[req.key] : ['--text',req.text!, '--enter'];
    c.sequence = req.sequence;
    c.busy = true;
    try {
      const receipt = await this.run(['terminal','send','--environment','local','--terminal',pane.handle,...args,'--json']);
      if ((receipt as {ok?:boolean})?.ok !== true) throw Error();
      c.expires = Date.now()+120000;
      return {status:'ok'};
    } catch {
      this.release(owner,c.id,c.token);
      return {status:'uncertain'};
    } finally { c.busy = false; }
  }
  clearMobiles(): void { this.grants.clear(); this.controls.clear(); }

  private readonly reads = new Map<string, Promise<string>>();

  constructor(
    private readonly isAllowed: () => boolean,
    private readonly run = resolveOrca(),
    private readonly resolveProcessHandles = readLocalProcessHandles,
    private readonly verifyGrant = verifyLocalPaneGrant,
  ) {}

  get enabled(): boolean { return this.isAllowed() && Boolean(this.run); }

  async bindHistory(history: HistoricalSessionEntry[], pids: Map<string, Set<number>>, owner?: string,
    agentId?: string, stillAuthorized: () => boolean = () => true, requestedIds?: ReadonlySet<string>): Promise<HistoricalSessionEntry[]> {
    const denied = (h: HistoricalSessionEntry, observationBlock: ObservationBlock, stripActivity = false) => {
      if (!h.externallyActive) return h;
      const { observationId: _id, ...rest } = h;
      if (stripActivity) {
        const { agentActivity: _activity, ...sanitized } = rest;
        return { ...sanitized, observationBlock };
      }
      return { ...rest, observationBlock };
    };
    const authorizedNow = stillAuthorized();
    if (!this.isAllowed() || !authorizedNow) {
      if (owner && !this.isAllowed()) this.clearMobile(owner);
      return history.map(h => denied(h, 'disabled', !authorizedNow));
    }
    if (!this.run) return history.map(h => denied(h, 'unavailable'));
    if (!pids.size) {
      if (owner && agentId) {
        const grants = this.grants.get(owner);
        if (grants) this.grants.set(owner, new Map([...grants].filter(([,grant]) => grant.agentId !== agentId)));
      }
      return history.map(h => denied(h, 'no_process'));
    }
    try {
      const within = history.filter(h => h.externallyActive);
      const requested = [...new Set(within.flatMap(h => [...(pids.get(h.resumeId) ?? [])]))].slice(0, 60);
      const [panes, handles] = await Promise.all([this.listPanes(), this.resolveProcessHandles(requested)]);
      const authorizedAfterList = stillAuthorized();
      if (!this.isAllowed() || !authorizedAfterList) return history.map(h => denied(h, 'disabled', !authorizedAfterList));
      const collected = new Map<string, PaneGrant>();
      const assigned = new Map<string, Set<string>>();
      const result = await Promise.all(history.map(async h => {
        if (!h.externallyActive) return h;
        const tracked = [...(pids.get(h.resumeId) ?? [])];
        if (!tracked.length || tracked.some(pid => !handles.has(pid))) return denied(h, 'no_process');
        const matched = new Set(tracked.map(pid => handles.get(pid)));
        if (matched.size !== 1) return denied(h, 'ambiguous');
        const matching = panes.filter(p => matched.has(p.handle) && p.agentId === h.agentId);
        if (matching.length !== 1) return denied(h, matching.length ? 'ambiguous' : 'no_local_pane');
        const pane = matching[0]!;
        if (owner && !pane.incarnationId) return denied(h, 'unavailable');
        const id = owner ? digest(JSON.stringify([pane.id, h.agentId, h.resumeId])) : pane.id;
        const grant = { paneId: pane.id, pids: tracked.sort((a,b) => a-b), agentId: h.agentId, resumeId: h.resumeId, expiresAt: Date.now() + 32_000 };
        if (owner && !(await this.verifyGrant(grant))) return denied(h, 'no_process');
        collected.set(id, grant);
        const claims = assigned.get(pane.id) ?? new Set<string>();
        claims.add(h.resumeId);
        assigned.set(pane.id, claims);
        return { ...h, observationId: id };
      }));
      const authorizedFinal = stillAuthorized();
      if (!authorizedFinal || !this.isAllowed()) return history.map(h => denied(h, 'disabled', !authorizedFinal));
      for (const [id, grant] of collected) {
        if ((assigned.get(grant.paneId)?.size ?? 0) > 1) collected.delete(id);
      }
      if (owner) {
        const merged = this.grants.get(owner) ?? new Map();
        for (const [id, grant] of merged) if (grant.agentId === agentId) merged.delete(id);
        for (const [id, grant] of collected) if (!requestedIds || requestedIds.has(id)) merged.set(id, grant);
        this.grants.set(owner, new Map([...merged].slice(-maxPanes)));
      }
      return result.map(h => h.observationId && !collected.has(h.observationId) ? denied(h, 'ambiguous') : h);
    } catch {
      return history.map(h => denied(h, 'unavailable'));
    }
  }

  private async permittedPanes(owner: string, requestedId?: string): Promise<Pane[]> {
    if (!this.enabled) return [];
    const grants = this.grants.get(owner);
    if (!grants || (requestedId && !grants.has(requestedId))) return [];
    const filtered = [...grants].filter(([id, grant]) => (!requestedId || requestedId === id) &&
      grant.expiresAt > Date.now());
    if (!filtered.length) return [];
    const [panes, bindings] = await Promise.all([
      this.listPanes(), this.resolveProcessHandles([...new Set(filtered.flatMap(([, grant]) => grant.pids))].slice(0, 60)),
    ]);
    if (!this.enabled) return [];
    const proven = await Promise.all(filtered.map(async ([id, grant]) => [id, await this.verifyGrant(grant)] as const));
    if (!this.enabled) return [];
    const eligible = new Map(proven);
    return filtered.flatMap(([id, grant]) => {
      const live = this.grants.get(owner)?.get(id);
      if (!live || live.paneId !== grant.paneId || live.resumeId !== grant.resumeId ||
          live.agentId !== grant.agentId || live.pids.join(',') !== grant.pids.join(',') ||
          live.expiresAt <= Date.now() || !eligible.get(id)) return [];
      const p = panes.find(p => p.id === grant.paneId && p.agentId === grant.agentId &&
        grant.pids.length > 0 && grant.pids.every(pid => bindings.get(pid) === p.handle));
      return p ? [{ ...p, id }] : [];
    });
  }

  async listForMobile(owner: string): Promise<DesktopObservationList> {
    if (!this.isAllowed()) { this.clearMobiles(); return { status: 'disabled', panes: [] }; }
    if (!this.run) return { status: 'unavailable', panes: [] };
    try {
      const panes = await this.permittedPanes(owner);
      return this.isAllowed()
        ? { status: 'ready', panes: panes.map(({id,title}) => ({id,title})) }
        : { status: 'disabled', panes: [] };
    } catch { return { status: 'unavailable', panes: [] }; }
  }

  async frameForMobile(owner: string, id: string, knownRevision?: string): Promise<DesktopObservationFrame> {
    try {
      const grant = this.grants.get(owner)?.get(id);
      const pane = (await this.permittedPanes(owner, id))[0];
      if (!pane || !grant) return { status: 'unavailable' };
      // Re-check after the asynchronous screen read as well.
      return this.frame(grant.paneId, knownRevision, () => {
        const current = this.grants.get(owner)?.get(id);
        return Boolean(current && current.paneId === grant.paneId && current.agentId === grant.agentId &&
          current.resumeId === grant.resumeId && current.pids.join(',') === grant.pids.join(',') &&
          current.expiresAt > Date.now());
      }, () => this.verifyGrant(grant), id);
    } catch { return { status: 'unavailable' }; }
  }

  private listPanes(): Promise<Pane[]> {
    if (!this.run || !this.isAllowed()) return Promise.resolve([]);
    if (!this.listing) {
      this.listing = this.run(['terminal', 'list', '--environment', 'local', '--json'])
        .then(value => {
          const terminals = listSchema.parse(value).result.terminals;
          return terminals
            .filter(p => p.connected && !p.orphaned && p.executionHostId === 'local' && boundedHandle.test(p.handle))
            .slice(0, maxPanes)
            .map(p => ({
              id: digest(JSON.stringify([p.handle, p.incarnationId])),
              handle: p.handle,
              incarnationId: p.incarnationId,
              agentId: p.agentIdentity === 'antigravity' ? 'agy' : p.agentIdentity,
              title: (p.paneTitle?.trim() || p.title?.trim() || '终端').slice(0, 100),
            }));
        })
        .finally(() => { this.listing = undefined; });
    }
    return this.listing;
  }

  async list(): Promise<DesktopObservationList> {
    if (!this.isAllowed()) return { status: 'disabled', panes: [] };
    if (!this.run) return { status: 'unavailable', panes: [] };
    try {
      const panes = await this.listPanes();
      if (!this.isAllowed()) return { status: 'disabled', panes: [] };
      return { status: 'ready', panes: panes.map(({ id, title }) => ({ id, title })) };
    } catch {
      return { status: 'unavailable', panes: [] };
    }
  }

  async frame(id: string, knownRevision?: string, permitted = () => true, verifyAfter?: () => boolean | Promise<boolean>, captureId = id): Promise<DesktopObservationFrame> {
    if (!this.isAllowed() || !this.run || !permitted()) return { status: 'unavailable' };
    try {
      // Refresh the live local inventory. IDs from another host, closed or replaced panes
      // cannot reach a screen read; the phone never supplies an Orca terminal handle.
      const pane = (await this.listPanes()).find(p => p.id === id);
      if (!pane || !this.isAllowed() || !permitted()) return { status: 'unavailable' };
      let read = this.reads.get(captureId);
      if (!read) {
        if (this.reads.size >= 4) return { status: 'unavailable' };
        read = this.run([
          'terminal', 'read', '--environment', 'local', '--terminal', pane.handle,
          '--screen', '--limit', '160', '--json',
        ]).then(value => {
          const screen = screenSchema.parse(value).result.terminal;
          if (screen.handle !== pane.handle) throw new Error('Mismatched terminal');
          // No CLI draft, hidden history or ANSI side effects are returned.
          return screen.tail.join('\n').slice(0, maxChars)
            .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
        }).finally(() => { this.reads.delete(captureId); });
        this.reads.set(captureId, read);
      }
      const body = await read;
      if (verifyAfter && (!(await this.listPanes()).some(p => p.id === id) || !(await verifyAfter()))) return { status: 'unavailable' };
      if (!this.isAllowed() || !permitted()) return { status: 'unavailable' };
      const revision = digest(body);
      return revision === knownRevision ? { status: 'unchanged' } : { status: 'frame', revision, body };
    } catch {
      return { status: 'unavailable' };
    }
  }
}
