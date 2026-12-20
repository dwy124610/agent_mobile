import type { HistoricalSessionEntry } from '@agent-mobile/protocol';
import {
  formatLocalDateTime,
  formatProjectLabel,
  formatReadableSessionTitle,
  formatShortPath,
} from './sessionFormat';

export type HistoryTimeFilter = 'all' | 'today' | 'yesterday' | '7d' | '30d';

export interface HistoryTimeOption {
  id: HistoryTimeFilter;
  label: string;
  shortLabel: string;
}

export const HISTORY_TIME_OPTIONS: readonly HistoryTimeOption[] = [
  { id: 'all', label: '全部时间', shortLabel: '全部' },
  { id: 'today', label: '今天', shortLabel: '今天' },
  { id: 'yesterday', label: '昨天', shortLabel: '昨天' },
  { id: '7d', label: '近 7 天', shortLabel: '近7天' },
  { id: '30d', label: '近 30 天', shortLabel: '近30天' },
] as const;

export function getHistoryTimeOption(id: HistoryTimeFilter): HistoryTimeOption {
  return HISTORY_TIME_OPTIONS.find((item) => item.id === id) ?? HISTORY_TIME_OPTIONS[0]!;
}

function startOfLocalDayOffset(nowMs: number, daysAgo: number): number {
  const now = new Date(nowMs);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();
}

export function matchesHistoryTimeFilter(
  updatedAt: string | undefined,
  filter: HistoryTimeFilter,
  nowMs = Date.now(),
): boolean {
  if (filter === 'all') return true;
  if (!updatedAt) return false;
  const ts = Date.parse(updatedAt);
  if (Number.isNaN(ts)) return false;

  const todayStart = startOfLocalDayOffset(nowMs, 0);
  switch (filter) {
    case 'today':
      return ts >= todayStart;
    case 'yesterday':
      return ts >= startOfLocalDayOffset(nowMs, 1) && ts < todayStart;
    case '7d':
      return ts >= startOfLocalDayOffset(nowMs, 6);
    case '30d':
      return ts >= startOfLocalDayOffset(nowMs, 29);
  }
}

function compactText(value: string): string {
  return value.toLowerCase().replace(/[\s\u3000\-_/:.,·•]+/g, '');
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true;
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j += 1) {
    if (haystack[j] === needle[i]) i += 1;
  }
  return i === needle.length;
}

interface SearchableFields {
  primaryNorm: string[];
  secondaryNorm: string[];
  primaryCompact: string[];
  secondaryCompact: string[];
}

function buildSearchableFields(
  entry: HistoricalSessionEntry,
  agentShortLabel?: string,
): SearchableFields {
  const displayTitle = formatReadableSessionTitle(entry.title, entry.cwd, agentShortLabel);
  const projectLabel = formatProjectLabel(entry.cwd);
  const shortPath = formatShortPath(entry.cwd);
  const updatedLabel = formatLocalDateTime(entry.updatedAt);

  const primaryRaw = [displayTitle, entry.title, projectLabel];
  const secondaryRaw = [shortPath, entry.cwd, updatedLabel, entry.agentId, agentShortLabel ?? ''];

  return {
    primaryNorm: primaryRaw.map((s) => s.toLowerCase()),
    secondaryNorm: secondaryRaw.map((s) => s.toLowerCase()),
    primaryCompact: primaryRaw.map(compactText).filter(Boolean),
    secondaryCompact: secondaryRaw.map(compactText).filter(Boolean),
  };
}

function scoreToken(token: string, fields: SearchableFields): number {
  const norm = token.toLowerCase();
  if (fields.primaryNorm.some((s) => s.includes(norm))) return 3;
  if (fields.secondaryNorm.some((s) => s.includes(norm))) return 2;

  const comp = compactText(norm);
  if (!comp) return 0;
  if (
    fields.primaryCompact.some((s) => s.includes(comp)) ||
    fields.secondaryCompact.some((s) => s.includes(comp))
  ) {
    return 2;
  }
  if (comp.length >= 2 && fields.primaryCompact.some((s) => isSubsequence(comp, s))) {
    return 1;
  }
  return 0;
}

export function scoreHistoryQueryMatch(
  entry: HistoricalSessionEntry,
  query: string,
  agentShortLabel?: string,
): number {
  const tokens = query
    .trim()
    .split(/[\s\u3000]+/)
    .filter(Boolean);
  if (tokens.length === 0) return 3;

  const fields = buildSearchableFields(entry, agentShortLabel);
  let minScore = 3;
  for (const token of tokens) {
    const score = scoreToken(token, fields);
    if (score === 0) return 0;
    if (score < minScore) minScore = score;
  }
  return minScore;
}

export function filterHistoricalSessions(
  entries: readonly HistoricalSessionEntry[],
  opts: {
    query?: string;
    timeFilter?: HistoryTimeFilter;
    agentShortLabel?: string;
    resolveAgentLabel?: (agentId: string) => string;
    nowMs?: number;
  } = {},
): HistoricalSessionEntry[] {
  const query = opts.query ?? '';
  const timeFilter = opts.timeFilter ?? 'all';
  const nowMs = opts.nowMs ?? Date.now();
  const hasQuery = query.trim().length > 0;

  if (!hasQuery && timeFilter === 'all') {
    return entries.slice();
  }

  const matched: Array<{ entry: HistoricalSessionEntry; score: number; index: number }> = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!;
    if (!matchesHistoryTimeFilter(entry.updatedAt, timeFilter, nowMs)) continue;
    const label = opts.resolveAgentLabel ? opts.resolveAgentLabel(entry.agentId) : opts.agentShortLabel;
    const score = hasQuery ? scoreHistoryQueryMatch(entry, query, label) : 3;
    if (score > 0) matched.push({ entry, score, index });
  }

  if (hasQuery) {
    matched.sort((a, b) => b.score - a.score || a.index - b.index);
  }
  return matched.map((item) => item.entry);
}

export function countHistoricalSessionsByTime(
  entries: readonly HistoricalSessionEntry[],
  opts: {
    query?: string;
    agentShortLabel?: string;
    resolveAgentLabel?: (agentId: string) => string;
    nowMs?: number;
  } = {},
): Record<HistoryTimeFilter, number> {
  const queryMatched = filterHistoricalSessions(entries, {
    query: opts.query,
    timeFilter: 'all',
    agentShortLabel: opts.agentShortLabel,
    resolveAgentLabel: opts.resolveAgentLabel,
    nowMs: opts.nowMs,
  });
  const nowMs = opts.nowMs ?? Date.now();
  const counts: Record<HistoryTimeFilter, number> = {
    all: queryMatched.length,
    today: 0,
    yesterday: 0,
    '7d': 0,
    '30d': 0,
  };

  for (const entry of queryMatched) {
    if (matchesHistoryTimeFilter(entry.updatedAt, 'today', nowMs)) counts.today += 1;
    if (matchesHistoryTimeFilter(entry.updatedAt, 'yesterday', nowMs)) counts.yesterday += 1;
    if (matchesHistoryTimeFilter(entry.updatedAt, '7d', nowMs)) counts['7d'] += 1;
    if (matchesHistoryTimeFilter(entry.updatedAt, '30d', nowMs)) counts['30d'] += 1;
  }

  return counts;
}
