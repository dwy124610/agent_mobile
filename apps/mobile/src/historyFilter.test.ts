import { describe, expect, test } from 'bun:test';
import type { HistoricalSessionEntry } from '@agent-mobile/protocol';
import {
  countHistoricalSessionsByTime,
  filterHistoricalSessions,
  matchesHistoryTimeFilter,
} from './historyFilter';

function localIso(year: number, month: number, day: number, hour = 12, minute = 0): string {
  return new Date(year, month - 1, day, hour, minute, 0, 0).toISOString();
}

const NOW = new Date(2026, 11, 19, 18, 30, 0, 0).getTime(); // 2026-12-19 18:30 local

const SAMPLE_ENTRIES: HistoricalSessionEntry[] = [
  {
    resumeId: 's-today-1',
    agentId: 'claude',
    title: '修复终端滚动与观察切换',
    cwd: '/Users/alice/orca/agent_mobile',
    updatedAt: localIso(2026, 12, 19, 14, 20),
    resumeArgs: ['--resume', 's-today-1'],
  },
  {
    resumeId: 's-today-2',
    agentId: 'claude',
    title: '一键快筛与明细诊断的列表查询',
    cwd: '/Users/alice/orca/yt-erp',
    updatedAt: localIso(2026, 12, 19, 0, 5),
    resumeArgs: ['--resume', 's-today-2'],
  },
  {
    resumeId: 's-yesterday',
    agentId: 'claude',
    title: 'Refactor AuthMiddleware for OAuth2',
    cwd: '/Users/alice/work/auth-service',
    updatedAt: localIso(2026, 12, 18, 23, 59),
    resumeArgs: ['--resume', 's-yesterday'],
  },
  {
    resumeId: 's-6d-ago',
    agentId: 'claude',
    title: '构建离线打包脚本',
    cwd: '/Users/alice/orca/agent_mobile',
    updatedAt: localIso(2026, 12, 13, 0, 1),
    resumeArgs: ['--resume', 's-6d-ago'],
  },
  {
    resumeId: 's-15d-ago',
    agentId: 'claude',
    title: 'ERP 库存对账排查',
    cwd: '/Users/alice/orca/yt-erp',
    updatedAt: localIso(2026, 12, 4, 10, 0),
    resumeArgs: ['--resume', 's-15d-ago'],
  },
  {
    resumeId: 's-45d-ago',
    agentId: 'claude',
    title: '旧版配对协议迁移',
    cwd: '/Users/alice/orca/agent_mobile',
    updatedAt: localIso(2026, 11, 4, 9, 0),
    resumeArgs: ['--resume', 's-45d-ago'],
  },
];

describe('history time filter', () => {
  test('filters local calendar boundaries accurately for today, yesterday, 7d, 30d and all', () => {
    const ids = (timeFilter: 'all' | 'today' | 'yesterday' | '7d' | '30d') =>
      filterHistoricalSessions(SAMPLE_ENTRIES, { timeFilter, nowMs: NOW }).map((e) => e.resumeId);

    expect(ids('all')).toEqual([
      's-today-1',
      's-today-2',
      's-yesterday',
      's-6d-ago',
      's-15d-ago',
      's-45d-ago',
    ]);
    expect(ids('today')).toEqual(['s-today-1', 's-today-2']);
    expect(ids('yesterday')).toEqual(['s-yesterday']);
    expect(ids('7d')).toEqual(['s-today-1', 's-today-2', 's-yesterday', 's-6d-ago']);
    expect(ids('30d')).toEqual(['s-today-1', 's-today-2', 's-yesterday', 's-6d-ago', 's-15d-ago']);
  });

  test('handles invalid timestamps safely', () => {
    expect(matchesHistoryTimeFilter('invalid-date', 'all', NOW)).toBe(true);
    expect(matchesHistoryTimeFilter('invalid-date', 'today', NOW)).toBe(false);
    expect(matchesHistoryTimeFilter(undefined, '7d', NOW)).toBe(false);
  });
});

describe('history fuzzy search', () => {
  test('supports case-insensitive substrings, separator-free matching, multi-token AND, and Chinese/English subsequence', () => {
    const search = (query: string, timeFilter: 'all' | 'today' | 'yesterday' | '7d' | '30d' = 'all') =>
      filterHistoricalSessions(SAMPLE_ENTRIES, {
        query,
        timeFilter,
        agentShortLabel: 'Claude',
        nowMs: NOW,
      }).map((e) => e.resumeId);

    expect(search('终端')).toEqual(['s-today-1']);
    expect(search('终端切换')).toEqual(['s-today-1']); // CJK fuzzy subsequence
    expect(search('oauth2')).toEqual(['s-yesterday']); // case-insensitive
    expect(search('agentmobile')).toEqual(['s-today-1', 's-6d-ago', 's-45d-ago']); // separator-stripped project
    expect(search('yt　列表')).toEqual(['s-today-2']); // multi-token with full-width IME space
    expect(search('am')).toEqual(['s-today-1', 's-yesterday', 's-6d-ago', 's-45d-ago']); // acronym subsequence ("agent_mobile" & "AuthMiddleware")
    expect(search('agm')).toEqual(['s-today-1', 's-6d-ago', 's-45d-ago']); // project subsequence ("agent_mobile")
    expect(search('12-18')).toEqual(['s-yesterday']); // date substring
    expect(search('12/04')).toEqual(['s-15d-ago']); // separator-normalized date
    expect(search('erp', 'today')).toEqual(['s-today-2']); // combined fuzzy + time filter
    expect(search('不存在的关键词')).toEqual([]);
  });

  test('ranks direct title/project hits ahead of looser subsequence hits while keeping recency order within ties', () => {
    const entries: HistoricalSessionEntry[] = [
      {
        resumeId: 'subseq-newer',
        agentId: 'claude',
        title: '修复终端滚动与观察切换',
        cwd: '/Users/alice/orca/agent_mobile',
        updatedAt: localIso(2026, 12, 19, 17, 0),
        resumeArgs: ['--resume', 'subseq-newer'],
      },
      {
        resumeId: 'exact-older',
        agentId: 'claude',
        title: '终端切换菜单优化',
        cwd: '/Users/alice/orca/agent_mobile',
        updatedAt: localIso(2026, 12, 18, 10, 0),
        resumeArgs: ['--resume', 'exact-older'],
      },
    ];
    const result = filterHistoricalSessions(entries, { query: '终端切换', nowMs: NOW });
    expect(result.map((e) => e.resumeId)).toEqual(['exact-older', 'subseq-newer']);
  });

  test('computes per-time-bucket counts respecting the active query', () => {
    expect(
      countHistoricalSessionsByTime(SAMPLE_ENTRIES, {
        query: 'erp',
        agentShortLabel: 'Claude',
        nowMs: NOW,
      }),
    ).toEqual({
      all: 2,
      today: 1,
      yesterday: 0,
      '7d': 1,
      '30d': 2,
    });
  });

  test('does not falsely match parent home path letters via subsequence', () => {
    // "/Users/alice/..." contains "ac", which should not match a session whose title & project lack "ac"
    const res = filterHistoricalSessions(
      [
        {
          resumeId: 's-1',
          agentId: 'claude',
          title: '构建打包',
          cwd: '/Users/alice/demo',
          updatedAt: localIso(2026, 12, 19, 12, 0),
          resumeArgs: ['--resume', 's-1'],
        },
      ],
      { query: 'ac', nowMs: NOW },
    );
    expect(res).toEqual([]);
  });
});
