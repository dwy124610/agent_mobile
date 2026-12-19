import { execFile, spawn } from 'node:child_process';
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

type Choice = ModelCatalog['choices'][number];

function catalog(rows: Choice[]): ModelCatalog {
  const unique = new Map<string, Choice>();
  for (const row of rows) {
    const id = cleanModelId(row.id);
    if (!id || id === 'default' || unique.has(id)) continue;
    const label = typeof row.label === 'string' && row.label.length <= 128 &&
      !/[\u0000-\u001f\u007f]|:\/\/|\b(?:sk-|ghp_|ya29\.)/i.test(row.label) ? row.label.trim() : '';
    unique.set(id, { id, label: label || id });
  }
  const choices = [...unique.values()].slice(0, 2048);
  return choices.length ? { status: 'available', choices } : noCatalog;
}

export function parseModelList(agent: string, text: string): ModelCatalog {
  if (agent === 'agy') return parseAgyCatalog(text);
  const rows: Choice[] = [];
  for (const line of text.split(/\r?\n/)) {
    const id = agent === 'grok' ? /^\s*[-*]\s+(\S+)/.exec(line)?.[1]
      : agent === 'opencode' && /^\S+\/\S+$/.test(line.trim()) ? line.trim() : undefined;
    if (id) rows.push({ id, label: id });
  }
  return catalog(rows);
}

// Ask only for the CLI's picker metadata. No user turn, prompt or session resume.
function queryPicker(agent: 'codex' | 'claude', path: string, env: NodeJS.ProcessEnv): Promise<ModelCatalog> {
  return new Promise(resolve => {
    const codex = agent === 'codex';
    const child = spawn(path, codex ? ['app-server'] : [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--verbose', '--no-session-persistence', '--tools', '', '--strict-mcp-config',
    ], { cwd: '/', env, stdio: ['pipe', 'pipe', 'ignore'] });
    let done = false;
    const timer = setTimeout(() => finish(noCatalog), 12000);
    const rows: Choice[] = [];
    function finish(value: ModelCatalog) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      resolve(value);
    }
    const send = (data: unknown) => child.stdin.write(JSON.stringify(data) + '\n');
    child.on('error', () => finish(noCatalog));
    child.stdin.on('error', () => finish(noCatalog));
    child.on('close', () => finish(noCatalog));
    let buffer = '';
    let size = 0;
    let requestId = 1;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      size += chunk.length;
      if (size > 2_000_000) return finish(noCatalog);
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (done) return;
        try {
          const msg = JSON.parse(line);
          if (!codex) {
            if (msg.type !== 'control_response' || msg.response?.request_id !== 'picker') continue;
            for (const m of msg.response.response?.models ?? []) {
              rows.push({ id: m.value, label: m.displayName });
            }
            return finish(catalog(rows));
          }
          if (msg.id !== requestId || msg.method) continue;
          if (msg.error) return finish(noCatalog);
          if (requestId === 1) send({ method: 'initialized' });
          else {
            for (const m of msg.result.data) {
              if (!m.hidden) rows.push({ id: m.model ?? m.id, label: m.displayName });
            }
            if (!msg.result.nextCursor || rows.length >= 2048) return finish(catalog(rows));
          }
          send({ id: ++requestId, method: 'model/list', params: { includeHidden: false, cursor: msg.result.nextCursor } });
        } catch { /* Ignore non-protocol diagnostics. */ }
      }
    });
    send(codex ? { id: 1, method: 'initialize', params: { clientInfo: { name: 'agent_mobile', version: '1' } } }
      : { type: 'control_request', request_id: 'picker', request: { subtype: 'initialize' } });
  });
}

export class AgentModelCatalog {
  private cache = new Map<string, { expires: number; value: ModelCatalog }>();
  private pending = new Map<string, Promise<ModelCatalog>>();

  get(path: string, agent = 'agy', slot = '', overrides: Record<string, string> = {}, refresh = false): Promise<ModelCatalog> {
    const key = JSON.stringify([path, agent, slot]);
    const cached = this.cache.get(key);
    if (!refresh && cached && cached.expires > Date.now()) return Promise.resolve(cached.value);
    const pending = this.pending.get(key);
    if (pending) return pending;
    const env = { ...process.env, ...overrides, NO_COLOR: '1' };
    const task = agent === 'codex' || agent === 'claude' ? queryPicker(agent, path, env)
      : run(path, ['models'], { encoding: 'utf8', timeout: 12000, maxBuffer: 512 * 1024, cwd: '/', env })
        .then(({ stdout }) => parseModelList(agent, stdout));
    const result = task.catch(() => noCatalog).then(value => {
      if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, { expires: Date.now() + (value.status === 'available' ? 90_000 : 8000), value });
      return value;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, result);
    return result;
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
