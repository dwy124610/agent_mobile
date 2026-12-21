import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import type { AgentTurnActivity } from '@agent-mobile/protocol';

type ClaudeMetadata = { sessionId: string; status?: string; statusAtMs?: number; startedAtMs?: number };

export function activityTimestamp(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : 0;
  return Number.isFinite(n) && n > 0 ? Math.floor(n < 1e11 ? n * 1000 : n) : 0;
}

export function parseClaudeTurn(meta: ClaudeMetadata, rows: readonly unknown[]): AgentTurnActivity {
  const startedAt = Number.isFinite(meta.startedAtMs) && (meta.startedAtMs ?? 0) > 0 ? Math.floor(meta.startedAtMs!) : 0;
  const observedAt = Number.isFinite(meta.statusAtMs) && (meta.statusAtMs ?? 0) > 0 ? Math.floor(meta.statusAtMs!) : 0;
  const status = meta.status?.toLowerCase();
  if (status && ['working', 'running', 'busy', 'processing'].includes(status)) return { state: 'running', observedAt };
  if (status && ['waiting', 'waiting_input', 'awaiting_input', 'waiting_for_permission', 'permission', 'permission_prompt', 'blocked'].includes(status)) {
    return observedAt > 0
      ? {
          state: 'waiting',
          observedAt,
          eventId: createHash('sha256').update(JSON.stringify([meta.sessionId, 'waiting', observedAt])).digest('hex'),
        }
      : { state: 'waiting', observedAt };
  }
  // Read only structural fields. A tool call, silence, or a stopped terminal
  // is not proof that an agent completed the current turn.
  let pendingEndAt = 0;
  let result: AgentTurnActivity | undefined;
  const terminal = (state: 'completed' | 'interrupted', at: number): AgentTurnActivity => ({
    state, observedAt: at, eventId: createHash('sha256').update(JSON.stringify([meta.sessionId, state, at])).digest('hex'),
  });
  for (const untyped of rows) {
    if (!untyped || typeof untyped !== 'object' || !startedAt) continue;
    const row = untyped as { sessionId?: string; timestamp?: unknown; type?: string; subtype?: string; isSidechain?: boolean;
      isMeta?: boolean; isApiErrorMessage?: boolean; message?: { content?: unknown; stop_reason?: string }; };
    if (row.sessionId !== meta.sessionId || row.isSidechain) continue;
    const at = activityTimestamp(row.timestamp);
    if (!at || at < startedAt) continue;
    if (row.type === 'user' && !row.isMeta) {
      const content = row.message?.content;
      if (Array.isArray(content) && content.length && content.every(part => part?.type === 'tool_result')) continue;
      pendingEndAt = 0; result = undefined;
    } else if (row.type === 'assistant' && !row.isApiErrorMessage) {
      const stop = row.message?.stop_reason;
      if (stop === 'end_turn') pendingEndAt = at;
      else if (stop === 'tool_use' || stop === 'pause_turn') { pendingEndAt = 0; result = undefined; }
    } else if (row.type === 'system' && row.subtype === 'turn_duration' && pendingEndAt && at >= pendingEndAt) {
      result = terminal('completed', at);
      pendingEndAt = 0;
    } else if (row.type === 'system' && ['turn_interrupted', 'turn_aborted', 'turn_failed', 'fatal_error'].includes(row.subtype ?? '')) {
      result = terminal('interrupted', at); pendingEndAt = 0;
    }
  }
  if (status && ['error', 'failed', 'crashed', 'interrupted', 'aborted'].includes(status) && observedAt >= startedAt && observedAt > 0) {
    return terminal('interrupted', observedAt);
  }
  if (result && status && ['idle', 'ready', 'completed', 'stopped'].includes(status)) return result;
  if (status === 'idle' || status === 'ready') return { state: 'ready', observedAt };
  return { state: 'unknown', observedAt };
}

export function readClaudeTurn(meta: ClaudeMetadata, file?: string): AgentTurnActivity {
  if (!file) return parseClaudeTurn(meta, []);
  const rows: unknown[] = [];
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile()) return parseClaudeTurn(meta, []);
    const offset = Math.max(0, stat.size - 262_144);
    const buffer = Buffer.alloc(stat.size - offset);
    const last = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, offset)).toString('utf8');
    const lines = last.split('\n');
    if (offset > 0) lines.shift();
    if (lines.at(-1)) lines.pop(); // Ignore a record that may still be being written.
    for (const line of lines) {
      try { rows.push(JSON.parse(line)); } catch { /* No inferred states from incomplete records. */ }
    }
  } catch { /* File absent or not readable: still available metadata is separate. */ }
  finally { if (fd !== undefined) closeSync(fd); }
  return parseClaudeTurn(meta, rows);
}
