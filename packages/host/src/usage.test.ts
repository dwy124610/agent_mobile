import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { AccountAndQuotaManager } from './accounts';
import { cleanSessionTitle, parseAgyConversationsOutput, scanHistoricalSessions } from './agents';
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

test('scanHistoricalSessions extracts human-readable titles and real cwds for Claude and Codex', () => {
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

    // AGY CLI table parser
    const agyParsed = parseAgyConversationsOutput([
      'Saved conversations: 2',
      'ID                                    SIZE     MODIFIED          STATUS  TITLE',
      '49db17fc-502b-43de-8e19-e003274006be  20.4 MB  2026-12-17 23:56  active  Git Commit And Push To TF',
      'bd3814a6-a029-4a5e-8b88-764610b3806e  416 KB   2026-12-17 22:34  idle    (untitled)',
    ].join('\n'));
    expect(agyParsed).toHaveLength(2);
    expect(agyParsed[0]).toMatchObject({ id: '49db17fc-502b-43de-8e19-e003274006be', active: true, title: 'Git Commit And Push To TF' });
    expect(agyParsed[1]).toMatchObject({ id: 'bd3814a6-a029-4a5e-8b88-764610b3806e', active: false, title: undefined });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
