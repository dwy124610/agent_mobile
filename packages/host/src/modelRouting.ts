import { execFile } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { cleanModelId, type ModelCatalog, type ModelLaunch } from '@agent-mobile/protocol';

const run = promisify(execFile);
export const noCatalog: ModelCatalog = { status: 'unavailable', choices: [] };
export function parseAgyCatalog(output: string): ModelCatalog {
  const models = new Map<string, { id: string; label: string }>();
  for (const raw of output.split(/\r?\n/)) {
    const [rawId, rawLabel] = raw.split('\t');
    const id = cleanModelId(rawId);
    const label = rawLabel?.trim();
    if (id && label && label.length <= 90 && !/[\\/\u0000-\u001f\u007f]/.test(label) && !label.includes('://')) models.set(id, { id, label });
  }
  const choices = [...models.values()].slice(0, 120);
  return choices.length ? { status: 'available', choices } : noCatalog;
}

export class AgyModelCatalog {
  private cached?: { path: string; expires: number; value: ModelCatalog };
  private pending?: { path: string; promise: Promise<ModelCatalog> };

  get(path: string): Promise<ModelCatalog> {
    if (this.cached?.path === path && this.cached.expires > Date.now()) return Promise.resolve(this.cached.value);
    if (this.pending?.path === path) return this.pending.promise;
    const promise = run(path, ['models'], {
      encoding: 'utf8', timeout: 6000, maxBuffer: 32 * 1024, cwd: '/', env: process.env,
    }).then(({ stdout }) => parseAgyCatalog(stdout)).catch(() => noCatalog).then(value => {
      this.cached = { path, expires: Date.now() + (value.status === 'available' ? 90_000 : 8000), value };
      return value;
    }).finally(() => { if (this.pending?.promise === promise) this.pending = undefined; });
    this.pending = { path, promise };
    return promise;
  }
}

function readBounded(file: string, max: number, tail: boolean): { text: string; cropped: boolean } | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = fstatSync(fd);
    if (!st.isFile() || (!tail && st.size > max)) return;
    const start = tail ? Math.max(0, st.size - max) : 0;
    const b = Buffer.alloc(st.size - start);
    const n = readSync(fd, b, 0, b.length, start);
    return { text: b.subarray(0, n).toString('utf8'), cropped: start > 0 };
  } catch { return; }
  finally { if (fd !== undefined) closeSync(fd); }
}

/** Only the managed Claude PID's exact running session, never echoes, terminal headings,
 * another pane, a past run of a resumed session, or user text. */
export function readClaudeModelSample(configRoot: string, pid: number, cwd: string, startedAt: number): {
  sessionId: string; confirmed?: ModelLaunch['confirmed'];
} | undefined {
  if (!Number.isSafeInteger(pid) || pid < 1 || !startedAt) return;
  const metaFile = join(configRoot, 'sessions', pid + '.json');
  const selected = readBounded(metaFile, 8192, false);
  if (!selected) return;
  let meta: { pid?: number; sessionId?: string; cwd?: string };
  try { meta = JSON.parse(selected.text); } catch { return; }
  const id = meta?.sessionId;
  if (meta?.pid !== pid || typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
      typeof meta.cwd !== 'string' || resolve(meta.cwd) !== cwd) return;
  const dir = cwd.replace(/[^A-Za-z0-9-]/g, '-');
  const transcript = readBounded(join(configRoot, 'projects', dir, id + '.jsonl'), 98_304, true);
  if (!transcript) return { sessionId: id };
  const lines = transcript.text.split('\n');
  if (transcript.cropped) lines.shift();
  if (lines.at(-1)) lines.pop();
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const row = JSON.parse(lines[i]!);
      if (row?.type !== 'assistant' || row.sessionId !== id || row.isSidechain || row.isApiErrorMessage) continue;
      const observedAt = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
      const model = cleanModelId(row.message?.model);
      if (model && observedAt >= startedAt && observedAt <= Date.now() + 5000) {
        const latest = readBounded(metaFile, 8192, false);
        const current = latest ? JSON.parse(latest.text) : null;
        if (current?.pid !== pid || current?.sessionId !== id || current?.cwd !== meta.cwd) return;
        return { sessionId: id, confirmed: { id: model, observedAt, evidence: 'provider-response' } };
      }
    } catch { /* A malformed or incomplete record is not evidence. */ }
  }
  return { sessionId: id };
}

export function readClaudeModel(configRoot: string, pid: number, cwd: string, startedAt: number): ModelLaunch['confirmed'] {
  return readClaudeModelSample(configRoot, pid, cwd, startedAt)?.confirmed;
}
