import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { DesktopObservationFrame, DesktopObservationList, HistoricalSessionEntry, ObservationBlock } from '@agent-mobile/protocol';
import { resolveExecutableOnHost } from './agents';

const execFileAsync = promisify(execFile);
const legacyPermissionPath = (dir: string) => join(dir, 'allow-desktop-observation');
const policyPath = (dir: string) => join(dir, 'desktop-observation-policy');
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

interface Pane { id: string; handle: string; title: string; agentId?: string }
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

type PaneGrant = { pids: number[]; agentId: string; resumeId: string; expiresAt: number };
type VerifyPaneGrant = (grant: PaneGrant) => boolean;
const verifyLocalPaneGrant: VerifyPaneGrant = (grant) => {
  // Claude can resume a different conversation without replacing the terminal
  // or its PID. Re-read only the provider's exact PID record before screen reads.
  if (grant.agentId !== 'claude') return true;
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
  clearMobile(owner: string): void { this.grants.delete(owner); }
  clearMobiles(): void { this.grants.clear(); }

  private readonly reads = new Map<string, Promise<string>>();

  constructor(
    private readonly isAllowed: () => boolean,
    private readonly run = resolveOrca(),
    private readonly resolveProcessHandles = readLocalProcessHandles,
    private readonly verifyGrant = verifyLocalPaneGrant,
  ) {}

  get enabled(): boolean { return this.isAllowed() && Boolean(this.run); }

  async bindHistory(history: HistoricalSessionEntry[], pids: Map<string, Set<number>>, owner?: string,
    agentId?: string, stillAuthorized: () => boolean = () => true): Promise<HistoricalSessionEntry[]> {
    const denied = (h: HistoricalSessionEntry, observationBlock: ObservationBlock) => {
      if (!h.externallyActive) return h;
      const { agentActivity: _activity, observationId: _id, ...rest } = h;
      return { ...rest, observationBlock };
    };
    if (!this.isAllowed() || !stillAuthorized()) {
      if (owner && !this.isAllowed()) this.clearMobile(owner);
      return history.map(h => denied(h, 'disabled'));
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
      if (!this.isAllowed() || !stillAuthorized()) return history.map(h => denied(h, 'disabled'));
      const collected = new Map<string, PaneGrant>();
      const assigned = new Map<string, Set<string>>();
      const result = history.map(h => {
        if (!h.externallyActive) return h;
        const tracked = [...(pids.get(h.resumeId) ?? [])];
        if (!tracked.length || tracked.some(pid => !handles.has(pid))) return denied(h, 'no_process');
        const matched = new Set(tracked.map(pid => handles.get(pid)));
        if (matched.size !== 1) return denied(h, 'ambiguous');
        const matching = panes.filter(p => matched.has(p.handle) && p.agentId === h.agentId);
        if (matching.length !== 1) return denied(h, matching.length ? 'ambiguous' : 'no_local_pane');
        const id = matching[0]!.id;
        const grant = { pids: tracked, agentId: h.agentId, resumeId: h.resumeId, expiresAt: Date.now() + 32_000 };
        if (owner && !this.verifyGrant(grant)) return denied(h, 'no_process');
        collected.set(id, grant);
        const claims = assigned.get(id) ?? new Set<string>();
        claims.add(h.resumeId);
        assigned.set(id, claims);
        return { ...h, observationId: id };
      });
      for (const [id, claims] of assigned) if (claims.size > 1) collected.delete(id);
      if (owner) {
        const merged = this.grants.get(owner) ?? new Map();
        for (const [id, grant] of merged) if (grant.agentId === agentId) merged.delete(id);
        for (const [id, grant] of collected) merged.set(id, grant);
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
      grant.expiresAt > Date.now() && this.verifyGrant(grant));
    if (!filtered.length) return [];
    const [panes, bindings] = await Promise.all([
      this.listPanes(), this.resolveProcessHandles([...new Set(filtered.flatMap(([, grant]) => grant.pids))].slice(0, 60)),
    ]);
    if (!this.enabled || grants !== this.grants.get(owner)) return [];
    return panes.filter(p => filtered.some(([id, grant]) => id === p.id && p.agentId === grant.agentId &&
      grant.pids.length > 0 && grant.pids.every(pid => bindings.get(pid) === p.handle)));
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
      return this.frame(id, knownRevision, () => this.grants.get(owner)?.get(id) === grant &&
        grant.expiresAt > Date.now() && this.verifyGrant(grant));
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
              agentId: p.agentIdentity,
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

  async frame(id: string, knownRevision?: string, permitted = () => true): Promise<DesktopObservationFrame> {
    if (!this.isAllowed() || !this.run || !permitted()) return { status: 'unavailable' };
    try {
      // Refresh the live local inventory. IDs from another host, closed or replaced panes
      // cannot reach a screen read; the phone never supplies an Orca terminal handle.
      const pane = (await this.listPanes()).find(p => p.id === id);
      if (!pane || !this.isAllowed() || !permitted()) return { status: 'unavailable' };
      let read = this.reads.get(id);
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
        }).finally(() => { this.reads.delete(id); });
        this.reads.set(id, read);
      }
      const body = await read;
      if (!this.isAllowed() || !permitted()) return { status: 'unavailable' };
      const revision = digest(body);
      return revision === knownRevision ? { status: 'unchanged' } : { status: 'frame', revision, body };
    } catch {
      return { status: 'unavailable' };
    }
  }
}
