import { usageQuerySchema } from '@agent-mobile/protocol';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { AccountAndQuotaManager } from './accounts';
import {
  cleanSessionTitle,
  parseAgyConversationsOutput,
  parseLsofLockHolders,
  scanHistoricalSessions,
  scanHistoricalSessionsAsync,
} from './agents';
import { loadOrInitHostState, resolveHostDirectories } from './paths';
import { dayKey } from './usage';

test('Claude & Codex daily totals, cache accounting, resume metadata and opt-in fallback', async () => {
  const root = mkdtempSync(join(tmpdir(), 'am-usage-'));
  try {
    const claude = join(root, '.claude/projects/test');
    const codex = join(root, '.codex/sessions/2026/01/02');
    mkdirSync(claude, { recursive: true });
    mkdirSync(codex, { recursive: true });
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);
    const row = { timestamp: yesterday.toISOString(), cwd: root, message: { id: 'm1', model: 'test',
      usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 40 } } };
    writeFileSync(join(claude, 'abc.jsonl'), [row, row].map((r) => JSON.stringify(r)).join('\n'));
    const event = {
      timestamp: now.toISOString(), type: 'event_msg',
      payload: {
        type: 'token_count',
        info: { last_token_usage: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 10 },
          total_token_usage: { total_tokens: 110 } },
        rate_limits: { primary: { window_minutes: 300, used_percent: 100, resets_at: Math.floor(Date.now() / 1000) + 3600 } },
      },
    };
    writeFileSync(join(codex, 'rollout-test.jsonl'), [
      { type: 'session_meta', payload: { id: 'real-session-id', cwd: root } },
      { type: 'turn_context', payload: { model: 'test-codex' } }, event, event,
    ].map((r) => JSON.stringify(r)).join('\n') + '\n{');
    const dirs = resolveHostDirectories(root);
    const state = loadOrInitHostState(dirs, () => [], () => [], () => []);
    const manager = new AccountAndQuotaManager(dirs, state, () => {}, root);
    expect(scanHistoricalSessions('codex', 5, root)[0]?.resumeArgs).toEqual(['resume', 'real-session-id']);
    expect(scanHistoricalSessions('claude', 5, root)[0]?.cwd).toBe(root);
    const backup = manager.addApiKeySlot('codex', '备用', 'test-fixture-key');
    expect(() => manager.resolveSlotForSession('claude', backup.slotId)).toThrow();
    expect(manager.pickNextHealthyFallbackSlot('codex', 'codex_sys_default')).toBeUndefined();
    manager.setPoolPolicy('codex', true, ['codex_sys_default', backup.slotId]);
    const week = await manager.computeUsageAnalytics('7d');
    expect(week.dailyBars).toHaveLength(7);
    expect(week.dailyBars.at(-1)?.totalTokens).toBe(110);
    expect(week.dailyBars.at(-2)?.totalTokens).toBe(160);
    expect(week.totals).toMatchObject({ inputTokens: 120, cacheReadTokens: 120, outputTokens: 30, turns: 2, cacheHitRatePercent: 50 });
    expect(week.byAgent.map((a) => a.tokens)).toEqual([160, 110]);
    expect(week.byModel).toHaveLength(2);
    expect(week.byProject[0]?.tokens).toBe(270);
    expect(manager.resolveSlotForSession('codex').slot?.slotId).toBe(backup.slotId);
    expect(manager.resolveSlotForSession('codex', 'codex_sys_default').slot?.healthStatus).toBe('rate_limited');
    const selected = await manager.computeUsageAnalytics('30d', dayKey(yesterday));
    expect(selected.dailyBars).toHaveLength(30);
    expect(selected.totals.turns).toBe(1);
    expect(selected.byAgent[0]?.agentId).toBe('claude');
    expect((await manager.computeUsageAnalytics('today')).totals.turns).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('scanHistoricalSessions extracts human-readable titles and real cwds for Claude and Codex', async () => {
  const root = mkdtempSync(join(tmpdir(), 'am-titles-'));
  try {
    const projectA = join(root, 'yt-erp');
    const projectB = join(root, 'agent_mobile');
    mkdirSync(projectA, { recursive: true });
    mkdirSync(projectB, { recursive: true });

    const claudeDir = join(root, '.claude/projects/-tmp-yt-erp');
    const codexDir = join(root, '.codex/sessions/2026/12/17');
    mkdirSync(claudeDir, { recursive: true });
    mkdirSync(codexDir, { recursive: true });

    // Large Claude JSONL where line 1 has no cwd, cwd is near head, and ai-title is at tail (>200KB file)
    const pad = 'x'.repeat(240 * 1024);
    writeFileSync(join(claudeDir, 'e160f84f-406f-4608-b6d6-d36c35f78352.jsonl'), [
      JSON.stringify({ type: 'permission-mode', mode: 'default' }),
      JSON.stringify({ type: 'attachment', cwd: projectA }),
      JSON.stringify({ type: 'user', cwd: projectA, message: { content: '<command-name>/clear</command-name><command-args></command-args>' } }),
      JSON.stringify({ type: 'assistant', payload: pad }),
      JSON.stringify({ type: 'last-prompt', lastPrompt: '[Image #1] 旧提示词' }),
      JSON.stringify({ type: 'ai-title', aiTitle: '一键快筛与明细诊断的列表查询' }),
    ].join('\n'));

    // Claude session without ai-title falls back to cleaned user prompt (strips slash command wrapper & image tags)
    writeFileSync(join(claudeDir, '041e3d33-3547-4f63-b521-4715cafccac3.jsonl'), [
      JSON.stringify({ type: 'user', cwd: projectB, message: { content: '<command-name>/gemini-app</command-name><command-args>[Image #2] 修复会话名称显示</command-args>' } }),
    ].join('\n'));

    // Codex session with thread_name in session_index.jsonl
    writeFileSync(join(root, '.codex/session_index.jsonl'), [
      JSON.stringify({ id: '01a283b4-1fc1-70c0-b47f-36db3e860744', thread_name: '旧标题' }),
      JSON.stringify({ id: '01a283b4-1fc1-70c0-b47f-36db3e860744', thread_name: '更换域名并优化移动端界面' }),
    ].join('\n'));
    writeFileSync(join(codexDir, 'rollout-2026-12-17-01a283b4-1fc1-70c0-b47f-36db3e860744.jsonl'), [
      JSON.stringify({ type: 'session_meta', payload: { id: '01a283b4-1fc1-70c0-b47f-36db3e860744', cwd: projectB } }),
      JSON.stringify({ type: 'response_item', payload: { role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md\nignored' }] } }),
    ].join('\n'));

    // Codex session without index entry falls back to cleaned user prompt
    writeFileSync(join(codexDir, 'rollout-2026-12-17-01a28264-bc38-79e1-8103-3275ea00a686.jsonl'), [
      JSON.stringify({ type: 'session_meta', payload: { id: '01a28264-bc38-79e1-8103-3275ea00a686', cwd: projectA } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: '/plan 补齐独立经营记录\n明细检查' } }),
    ].join('\n'));

    const claudeList = scanHistoricalSessions('claude', 5, root);
    const byIdClaude = new Map(claudeList.map((item) => [item.resumeId, item]));
    expect(byIdClaude.get('e160f84f-406f-4608-b6d6-d36c35f78352')).toMatchObject({
      title: '一键快筛与明细诊断的列表查询',
      cwd: projectA,
    });
    expect(byIdClaude.get('041e3d33-3547-4f63-b521-4715cafccac3')).toMatchObject({
      title: '修复会话名称显示',
      cwd: projectB,
    });

    const codexList = scanHistoricalSessions('codex', 5, root);
    const byIdCodex = new Map(codexList.map((item) => [item.resumeId, item]));
    expect(byIdCodex.get('01a283b4-1fc1-70c0-b47f-36db3e860744')).toMatchObject({
      title: '更换域名并优化移动端界面',
      cwd: projectB,
    });
    expect(byIdCodex.get('01a28264-bc38-79e1-8103-3275ea00a686')).toMatchObject({
      title: '补齐独立经营记录 明细检查',
      cwd: projectA,
    });
    expect(cleanSessionTitle('<command-name>/clear</command-name><command-args></command-args>')).toBeUndefined();
    expect(cleanSessionTitle('(untitled)')).toBeUndefined();

    // OpenCode SQLite session_v2 scanner (skips subagents, archived, and /tmp probe dirs)
    const ocDir = join(root, '.local/share/opencode');
    mkdirSync(ocDir, { recursive: true });
    const ocDb = new Database(join(ocDir, 'opencode.db'));
    ocDb.run(`CREATE TABLE session_v2 (
      id TEXT, parent_id TEXT, directory TEXT, title TEXT, time_updated INTEGER, time_archived INTEGER
    )`);
    ocDb.run('INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?)', ['ses_main_1', null, projectB, '重构移动端会话列表', Date.now(), null]);
    ocDb.run('INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?)', ['ses_sub_1', 'ses_main_1', projectB, '子任务', Date.now() + 10, null]);
    ocDb.run('INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?)', ['ses_tmp_1', null, '/tmp/probe', 'Started.', Date.now() + 20, null]);
    ocDb.close();
    const ocList = scanHistoricalSessions('opencode', 5, root);
    expect(ocList).toHaveLength(1);
    expect(ocList[0]).toMatchObject({
      resumeId: 'ses_main_1',
      title: '重构移动端会话列表',
      cwd: projectB,
      resumeArgs: ['--session', 'ses_main_1'],
    });

    // Grok session scanner + active_sessions.json
    const grokSessDir = join(root, '.grok/sessions', encodeURIComponent(projectA), '01a2818f-80fb-7d21-bc0a-dcf8646d9adf');
    mkdirSync(grokSessDir, { recursive: true });
    writeFileSync(join(root, '.grok/active_sessions.json'), JSON.stringify(['01a2818f-80fb-7d21-bc0a-dcf8646d9adf']));
    writeFileSync(join(grokSessDir, 'chat_history.jsonl'), [
      JSON.stringify({ type: 'user', content: [{ type: 'text', text: '<user_info>OS: macos</user_info>' }] }),
      JSON.stringify({ type: 'user', content: [{ type: 'text', text: '<user_query>\n排查库存异常并补齐回归测试\n</user_query>' }] }),
    ].join('\n'));
    const grokList = scanHistoricalSessions('grok', 5, root);
    expect(grokList).toHaveLength(1);
    expect(grokList[0]).toMatchObject({
      resumeId: '01a2818f-80fb-7d21-bc0a-dcf8646d9adf',
      title: '排查库存异常并补齐回归测试',
      cwd: projectA,
      resumeArgs: ['--resume', '01a2818f-80fb-7d21-bc0a-dcf8646d9adf'],
      externallyActive: true,
    });

    // AGY CLI table parser (including empty title lines)
    const agyParsed = parseAgyConversationsOutput([
      'Saved conversations: 3',
      'ID                                    SIZE     MODIFIED          STATUS  TITLE',
      '49db17fc-502b-43de-8e19-e003274006be  20.4 MB  2026-12-17 23:56  active  Git Commit And Push To TF',
      'bd3814a6-a029-4a5e-8b88-764610b3806e  416 KB   2026-12-17 22:34  idle    (untitled)',
      '11111111-2222-3333-4444-555555555555  128 KB   2026-12-17 22:00  idle',
    ].join('\n'));
    expect(agyParsed).toHaveLength(3);
    expect(agyParsed[0]).toMatchObject({ id: '49db17fc-502b-43de-8e19-e003274006be', active: true, title: 'Git Commit And Push To TF' });
    expect(agyParsed[1]).toMatchObject({ id: 'bd3814a6-a029-4a5e-8b88-764610b3806e', active: false, title: undefined });
    expect(agyParsed[2]).toMatchObject({ id: '11111111-2222-3333-4444-555555555555', active: false, title: undefined });

    // Claude active sessions from ~/.claude/sessions/*.json + managed PID deduplication
    const claudeSessionsDir = join(root, '.claude/sessions');
    mkdirSync(claudeSessionsDir, { recursive: true });
    writeFileSync(join(claudeSessionsDir, '2001.json'), JSON.stringify({
      pid: 2001, sessionId: 'c1111111-1111-1111-1111-111111111111', cwd: projectA,
      status: 'busy', entrypoint: 'cli', updatedAt: Date.now(),
    }));
    writeFileSync(join(claudeSessionsDir, '2002.json'), JSON.stringify({
      pid: 2002, sessionId: 'c2222222-2222-2222-2222-222222222222', cwd: projectB,
      status: 'idle', entrypoint: 'cli', updatedAt: Date.now(),
    }));
    writeFileSync(join(claudeSessionsDir, '2003.json'), JSON.stringify({
      pid: 2003, sessionId: 'c3333333-3333-3333-3333-333333333333', cwd: '/',
      status: 'idle', entrypoint: 'sdk-ts', updatedAt: Date.now(),
    }));
    const claudeAsync = await scanHistoricalSessionsAsync('claude', {
      limit: 10,
      home: root,
      excludePids: new Set([2002]),
      isPidAliveFn: (pid) => pid === 2001 || pid === 2002 || pid === 2003,
      skipProcessProbe: true,
    });
    expect(claudeAsync[0]).toMatchObject({
      resumeId: 'c1111111-1111-1111-1111-111111111111',
      externallyActive: true,
    });
    expect(claudeAsync.some((s) => s.resumeId === 'c2222222-2222-2222-2222-222222222222')).toBe(false);
    expect(claudeAsync.some((s) => s.resumeId === 'c3333333-3333-3333-3333-333333333333')).toBe(false);

    // lsof lock holder parser (Codex thread-writer-locks & AGY presence locks)
    const lockHolders = parseLsofLockHolders([
      'p38799',
      'f45',
      'n/Users/test/.codex/thread-writer-locks/01a28659-02b9-7d82-86bc-1210fbfba109.lock',
      'p40215',
      'f182',
      'n/Users/test/.gemini/antigravity-cli/presence/b45e7de9-5f2f-49e6-9ae7-a52a3cb28302.lock',
    ].join('\n'));
    expect(lockHolders).toEqual([
      { pid: 38799, fileName: '01a28659-02b9-7d82-86bc-1210fbfba109.lock' },
      { pid: 40215, fileName: 'b45e7de9-5f2f-49e6-9ae7-a52a3cb28302.lock' },
    ]);

    // AGY fast SQLite conversation_summaries.db scanner + resumeId exclusion
    const agyDir = join(root, '.gemini/antigravity-cli');
    mkdirSync(join(agyDir, 'conversations'), { recursive: true });
    const agyDb = new Database(join(agyDir, 'conversation_summaries.db'));
    agyDb.run(`CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, last_modified_time TEXT,
      workspace_uris TEXT, status TEXT, not_fully_idle INTEGER, killed INTEGER, parent_conversation_id TEXT
    )`);
    agyDb.run(
      'INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['a1111111-1111-1111-1111-111111111111', '活跃任务', '', '2026-12-18 00:26:00+00:00', JSON.stringify([`file://${projectA}`]), 'CASCADE_RUN_STATUS_RUNNING', 1, 0, ''],
    );
    agyDb.run(
      'INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['a2222222-2222-2222-2222-222222222222', '历史任务', '', '2026-12-17 12:00:00+00:00', JSON.stringify([`file://${projectB}`]), 'CASCADE_RUN_STATUS_IDLE', 0, 0, ''],
    );
    agyDb.close();
    const agyList = await scanHistoricalSessionsAsync('agy', {
      limit: 10,
      home: root,
      excludeResumeIds: new Set(['a1111111-1111-1111-1111-111111111111']),
      skipProcessProbe: true,
    });
    expect(agyList).toHaveLength(1);
    expect(agyList[0]).toMatchObject({
      resumeId: 'a2222222-2222-2222-2222-222222222222',
      title: '历史任务',
      cwd: projectB,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('custom usage includes archived dates, filters before totals and keeps every model without mutating accounts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'am-range-'));
  try {
    const archive = join(root, '.codex/archived_sessions');
    const claude = join(root, '.claude/projects/history');
    mkdirSync(archive, { recursive: true });
    mkdirSync(claude, { recursive: true });
    const write = (file: string, records: unknown[]) => writeFileSync(file, records.map(r => JSON.stringify(r)).join('\n'));
    write(join(archive, 'archived.jsonl'), [
      { type: 'turn_context', payload: { model: 'old' } },
      { timestamp: '2020-12-31T12:00:00', payload: { type: 'token_count',
        rate_limits: { primary: { used_percent: 100, window_minutes: 300 } },
        info: { last_token_usage: { input_tokens: 50, cached_input_tokens: 10 } } } },
    ]);
    write(join(claude, 'session.jsonl'), Array.from({ length: 13 }, (_, i) => ({
      timestamp: i === 12 ? '2021-01-02T00:00:00' : '2021-01-01T23:59:59',
      message: { id: String(i), model: i ? 'history-' + i : undefined, usage: { output_tokens: i + 1 } },
    })));
    const dirs = resolveHostDirectories(root);
    const state = loadOrInitHostState(dirs, () => [], () => [], () => []);
    const manager = new AccountAndQuotaManager(dirs, state, () => {}, root);
    const accounts = JSON.stringify(state.accounts);
    const range = { period: 'custom', start: '2020-12-31', end: '2021-01-01' } as const;
    const full = await manager.queryUsage(range);
    expect(full.availableModels).toHaveLength(13);
    expect(full.byModel).toHaveLength(10);
    expect(full.dailyBars.map(b => b.totalTokens)).toEqual([50, 78]);
    const filtered = await manager.queryUsage({ ...range, agent: 'claude', model: 'unknown' });
    expect(filtered.availableModels).toHaveLength(12);
    expect(filtered.totals).toMatchObject({ turns: 1, outputTokens: 1 });
    expect(filtered.dailyBars.map(b => b.totalTokens)).toEqual([0, 1]);
    const one = await manager.queryUsage({ ...range, selectedDate: range.start });
    expect(one.totals).toMatchObject({ turns: 1, inputTokens: 40, cacheReadTokens: 10 });
    expect(one.dailyBars).toEqual(full.dailyBars);
    expect((await manager.queryUsage({ ...range, agent: 'codex', model: 'history-1' })).totals.turns).toBe(0);
    expect(JSON.stringify(state.accounts)).toBe(accounts);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('range validation rejects inverted, imaginary and missing dates', () => {
  const check = (start?: string, end?: string) => usageQuerySchema.safeParse({ period: 'custom', start, end }).success;
  expect(check('2024-02-29', '2024-02-29')).toBe(true);
  expect(check('2025-02-29', '2025-03-01')).toBe(false);
  expect(check('2025-01-02', '2025-01-01')).toBe(false);
  expect(check()).toBe(false);
});

test('30d usage query parses multi-chunk lines, CRLF boundaries, and older sessions accurately', async () => {
  const root = mkdtempSync(join(tmpdir(), 'am-30d-'));
  try {
    const claude = join(root, '.claude/projects/huge');
    const codex = join(root, '.codex/sessions/2026/12/01');
    mkdirSync(claude, { recursive: true });
    mkdirSync(codex, { recursive: true });
    const now = new Date();
    const twentyDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 20, 12);
    const pad = 'usage '.repeat(60_000); // > 360 KiB line crossing 256 KiB chunk boundary
    writeFileSync(
      join(claude, 'large.jsonl'),
      [
        JSON.stringify({ type: 'tool_result', content: pad }),
        JSON.stringify({
          timestamp: twentyDaysAgo.toISOString(),
          cwd: root,
          message: { id: 'm-20d', model: 'claude-sonnet-4-6', usage: { input_tokens: 300, output_tokens: 50, cache_read_input_tokens: 150 } },
        }),
      ].join('\r\n'),
    );
    writeFileSync(
      join(codex, 'rollout-large.jsonl'),
      [
        JSON.stringify({ type: 'session_meta', payload: { id: 'codex-30d', cwd: root } }),
        JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5.4' } }),
        JSON.stringify({ type: 'response_item', payload: { text: pad } }),
        JSON.stringify({
          timestamp: twentyDaysAgo.toISOString(),
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: { last_token_usage: { input_tokens: 200, cached_input_tokens: 100, output_tokens: 25 }, total_token_usage: { total_tokens: 225 } },
          },
        }),
      ].join('\r\n'),
    );
    const dirs = resolveHostDirectories(root);
    const state = loadOrInitHostState(dirs, () => [], () => [], () => []);
    const manager = new AccountAndQuotaManager(dirs, state, () => {}, root);
    const month = await manager.queryUsage({ period: '30d' });
    expect(month.dailyBars).toHaveLength(30);
    expect(month.totals).toMatchObject({ turns: 2, inputTokens: 400, outputTokens: 75, cacheReadTokens: 250 });
    const bar = month.dailyBars.find((b) => b.date === dayKey(twentyDaysAgo));
    expect(bar?.totalTokens).toBe(725);
    expect((await manager.queryUsage({ period: '7d' })).totals.turns).toBe(0);
    expect((await manager.queryUsage({ period: 'today' })).totals.turns).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
