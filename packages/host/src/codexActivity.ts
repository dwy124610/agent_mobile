import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import type { AgentTurnActivity } from '@agent-mobile/protocol';
import { activityTimestamp } from './claudeActivity';

const WAITING_EVENT_TYPES = new Set([
  'exec_approval_request',
  'apply_patch_approval_request',
  'request_user_input',
  'approval_requested',
  'waiting_input',
  'permission_request',
]);

const INTERRUPTED_EVENT_TYPES = new Set([
  'turn_aborted',
  'task_aborted',
  'error',
  'fatal_error',
]);

const RUNNING_RESPONSE_TYPES = new Set([
  'reasoning',
  'function_call',
  'custom_tool_call',
  'function_call_output',
  'custom_tool_call_output',
]);

function eventHash(threadId: string, state: 'completed' | 'waiting' | 'interrupted', at: number): string {
  return createHash('sha256').update(JSON.stringify(['codex', threadId, state, at])).digest('hex');
}

export function parseCodexTurn(
  threadId: string,
  rows: readonly unknown[],
  fallbackObservedAt = 0,
): AgentTurnActivity {
  const safeFallback = Number.isFinite(fallbackObservedAt) && fallbackObservedAt > 0 ? Math.floor(fallbackObservedAt) : 0;
  let state: AgentTurnActivity['state'] = 'ready';
  let observedAt = 0;
  let eventId: string | undefined;

  for (const untyped of rows) {
    if (!untyped || typeof untyped !== 'object') continue;
    const row = untyped as {
      timestamp?: unknown;
      type?: string;
      payload?: { type?: string; role?: string };
    };
    const at = activityTimestamp(row.timestamp) || observedAt || safeFallback;
    const ptype = row.payload?.type;

    if (row.type === 'event_msg' && typeof ptype === 'string') {
      if (ptype === 'task_started' || ptype === 'user_message') {
        state = 'running';
        observedAt = at;
        eventId = undefined;
      } else if (WAITING_EVENT_TYPES.has(ptype)) {
        state = 'waiting';
        observedAt = at;
        eventId = at > 0 ? eventHash(threadId, 'waiting', at) : undefined;
      } else if (ptype === 'task_complete') {
        state = 'completed';
        observedAt = at;
        eventId = at > 0 ? eventHash(threadId, 'completed', at) : undefined;
      } else if (INTERRUPTED_EVENT_TYPES.has(ptype)) {
        state = 'interrupted';
        observedAt = at;
        eventId = at > 0 ? eventHash(threadId, 'interrupted', at) : undefined;
      }
      // Note: item_completed (e.g. post-task CommandExecution) and token_count can trail task_complete;
      // never revert a completed/interrupted turn back to running unless a new task_started/user message arrives.
    } else if (row.type === 'response_item' && typeof ptype === 'string') {
      if (ptype === 'message' && row.payload?.role === 'user') {
        state = 'running';
        observedAt = at;
        eventId = undefined;
      } else if (RUNNING_RESPONSE_TYPES.has(ptype) && (state === 'running' || state === 'waiting')) {
        state = 'running';
        observedAt = Math.max(observedAt, at);
        eventId = undefined;
      }
    }
  }

  const finalObservedAt = observedAt || safeFallback;
  return eventId
    ? { state, observedAt: finalObservedAt, eventId }
    : { state, observedAt: finalObservedAt };
}

function readTailRows(file: string, windowBytes: number): unknown[] {
  const rows: unknown[] = [];
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile()) return rows;
    const offset = Math.max(0, stat.size - windowBytes);
    const len = stat.size - offset;
    if (len <= 0) return rows;
    const buffer = Buffer.allocUnsafe(len);
    const bytesRead = readSync(fd, buffer, 0, len, offset);
    const text = buffer.subarray(0, bytesRead).toString('utf8');
    const lines = text.split('\n');
    if (offset > 0) lines.shift();
    if (lines.at(-1)) lines.pop(); // Ignore a line that may still be mid-write.
    for (const line of lines) {
      if (!line || (!line.includes('"event_msg"') && !line.includes('"response_item"'))) continue;
      try {
        rows.push(JSON.parse(line));
      } catch {
        // Ignore partial/malformed JSONL lines.
      }
    }
  } catch {
    // Missing or unreadable file falls back cleanly to ready.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return rows;
}

export function readCodexTurn(threadId: string, file?: string, fallbackObservedAt = 0): AgentTurnActivity {
  const safeFallback = Number.isFinite(fallbackObservedAt) && fallbackObservedAt > 0 ? Math.floor(fallbackObservedAt) : 0;
  if (!file) return { state: 'ready', observedAt: safeFallback };
  let rows = readTailRows(file, 131_072);
  let activity = parseCodexTurn(threadId, rows, safeFallback);
  if (activity.state === 'ready') {
    // A large tool output at the tail can push task_started/task_complete beyond 128 KiB.
    rows = readTailRows(file, 1_048_576);
    activity = parseCodexTurn(threadId, rows, safeFallback);
  }
  return activity;
}
