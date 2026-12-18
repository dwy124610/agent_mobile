import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { DesktopObservationFrame, DesktopObservationList } from '@agent-mobile/protocol';
import { resolveExecutableOnHost } from './agents';

const execFileAsync = promisify(execFile);
const permissionPath = (dir: string) => join(dir, 'allow-desktop-observation');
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
  return existsSync(permissionPath(configDir));
}

export function setDesktopObservationAllowed(configDir: string, enabled: boolean): void {
  if (!enabled) {
    rmSync(permissionPath(configDir), { force: true });
    return;
  }
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(permissionPath(configDir), 'enabled\n', { mode: 0o600, flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}

interface Pane { id: string; handle: string; title: string }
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

export class DesktopObservation {
  private listing?: Promise<Pane[]>;
  private readonly reads = new Map<string, Promise<string>>();

  constructor(private readonly isAllowed: () => boolean, private readonly run = resolveOrca()) {}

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

  async frame(id: string, knownRevision?: string): Promise<DesktopObservationFrame> {
    if (!this.isAllowed() || !this.run) return { status: 'unavailable' };
    try {
      // Refresh the live local inventory. IDs from another host, closed or replaced panes
      // cannot reach a screen read; the phone never supplies an Orca terminal handle.
      const pane = (await this.listPanes()).find(p => p.id === id);
      if (!pane || !this.isAllowed()) return { status: 'unavailable' };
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
      if (!this.isAllowed()) return { status: 'unavailable' };
      const revision = digest(body);
      return revision === knownRevision ? { status: 'unchanged' } : { status: 'frame', revision, body };
    } catch {
      return { status: 'unavailable' };
    }
  }
}
