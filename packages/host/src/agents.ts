import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { Database } from 'bun:sqlite';
import type {
  AgentProfileConfig,
  HistoricalSessionEntry,
  PipelineTemplate,
  ShellSnippetItem,
} from '@agent-mobile/protocol';

const EXTRA_BIN_DIRS = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  join(homedir(), '.local', 'bin'),
  join(homedir(), '.grok', 'bin'),
  join(homedir(), '.bun', 'bin'),
  join(homedir(), '.cargo', 'bin'),
  '/usr/bin',
  '/bin',
];

export function resolveExecutableOnHost(cmdName: string): string | undefined {
  if (cmdName.includes('/')) {
    return existsSync(cmdName) ? cmdName : undefined;
  }
  const pathDirs = (process.env.PATH ?? '').split(':').filter(Boolean);
  const allDirs = Array.from(new Set([...EXTRA_BIN_DIRS, ...pathDirs]));
  for (const dir of allDirs) {
    const candidate = join(dir, cmdName);
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore unreadable path
    }
  }
  return undefined;
}

export function buildDefaultAgentProfiles(): AgentProfileConfig[] {
  const presets: Array<Omit<AgentProfileConfig, 'installedOnHost' | 'resolvedBinaryPath'>> = [
    {
      id: 'claude',
      displayName: 'Claude Code',
      shortLabel: 'Claude',
      iconKey: 'sparkles',
      accentColor: '#D97757',
      enabledInTabBar: true,
      sortOrder: 0,
      command: 'claude',
      defaultArgs: [],
      supportsResumeHistory: true,
      quickSlashCommands: ['/model', '/compact', '/resume', '/mcp', '/cost', '/clear'],
      isBuiltin: true,
    },
    {
      id: 'codex',
      displayName: 'Codex CLI',
      shortLabel: 'Codex',
      iconKey: 'terminal',
      accentColor: '#10A37F',
      enabledInTabBar: true,
      sortOrder: 1,
      command: 'codex',
      defaultArgs: [],
      supportsResumeHistory: true,
      quickSlashCommands: ['/model', '/approval', '/compact', '/diff', '/status'],
      isBuiltin: true,
    },
    {
      id: 'opencode',
      displayName: 'OpenCode (OC)',
      shortLabel: 'OC',
      iconKey: 'layers',
      accentColor: '#3B82F6',
      enabledInTabBar: true,
      sortOrder: 2,
      command: 'opencode',
      defaultArgs: [],
      supportsResumeHistory: true,
      quickSlashCommands: ['/models', '/agents', '/sessions', '/handoff', '/undo', '/new'],
      isBuiltin: true,
    },
    {
      id: 'agy',
      displayName: 'Antigravity',
      shortLabel: 'AGY',
      iconKey: 'rocket',
      accentColor: '#8B5CF6',
      enabledInTabBar: true,
      sortOrder: 3,
      command: 'agy',
      defaultArgs: [],
      supportsResumeHistory: true,
      quickSlashCommands: ['/model', '/compact', '/resume', '/skills', '/clear'],
      isBuiltin: true,
    },
    {
      id: 'grok',
      displayName: 'Grok CLI',
      shortLabel: 'Grok',
      iconKey: 'bolt',
      accentColor: '#F59E0B',
      enabledInTabBar: false,
      sortOrder: 4,
      command: 'grok',
      defaultArgs: [],
      supportsResumeHistory: true,
      quickSlashCommands: ['/model', '/clear', '/help'],
      isBuiltin: true,
    },
  ];

  return presets.map((item) => {
    const resolved = resolveExecutableOnHost(item.command);
    return {
      ...item,
      installedOnHost: Boolean(resolved),
      resolvedBinaryPath: resolved,
      enabledInTabBar: resolved ? true : item.enabledInTabBar,
    };
  });
}

const BUILTIN_RESUME_AGENTS = new Set(['claude', 'codex', 'opencode', 'agy', 'grok']);

export function refreshAgentInstallStatus(agents: AgentProfileConfig[]): AgentProfileConfig[] {
  return agents
    .map((agent, idx) => {
      const bin = agent.command.trim().split(/\s+/)[0] ?? agent.command;
      const resolved = resolveExecutableOnHost(bin);
      return {
        ...agent,
        sortOrder: typeof agent.sortOrder === 'number' ? agent.sortOrder : idx,
        installedOnHost: Boolean(resolved),
        resolvedBinaryPath: resolved,
        supportsResumeHistory:
          BUILTIN_RESUME_AGENTS.has(agent.id) ? true : agent.supportsResumeHistory,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export function buildDefaultShellSnippets(): ShellSnippetItem[] {
  return [
    { id: 'snip_git_st', label: 'Git 状态', command: 'git status -sb', autoExecute: true },
    { id: 'snip_git_log', label: '最近提交', command: 'git log --oneline -n 12', autoExecute: true },
    { id: 'snip_ports', label: '监听端口', command: 'lsof -iTCP -sTCP:LISTEN -P -n | head -n 25', autoExecute: true },
    { id: 'snip_cpu', label: '进程 CPU', command: 'ps aux | head -n 15', autoExecute: true },
    { id: 'snip_disk', label: '磁盘空间', command: 'df -h', autoExecute: true },
    { id: 'snip_bun_test', label: 'Bun 测试', command: 'bun test', autoExecute: false },
  ];
}

export function buildDefaultPipelines(): PipelineTemplate[] {
  return [
    {
      pipelineId: 'pipe_claude_to_codex_review',
      name: 'Claude 编码实现 → Codex 独立审查与单测',
      description: '参考 OC/OpenClaw 链路式编排：第 1 棒由 Claude 完成方案与代码，自动提取 Handoff 摘要与 Git Diff 交由 Codex 审查补测。',
      autoAdvance: false,
      steps: [
        {
          stepIndex: 0,
          agentId: 'claude',
          roleTitle: '主程架构与实现',
          promptTemplate: '请完成以下任务并保持代码简洁可测：\n{{goal}}',
        },
        {
          stepIndex: 1,
          agentId: 'codex',
          roleTitle: '独立代码审查与测试验证',
          promptTemplate: '请仔细审查上一阶段改动，修复潜在边界缺陷并运行测试验证。',
        },
      ],
    },
    {
      pipelineId: 'pipe_oc_explore_to_claude',
      name: 'OC 快速检索定位 → Claude 深度重构',
      description: '先使用 OpenCode 快速梳理代码链路与受影响文件清单，再一键移交 Claude 执行精准重构。',
      autoAdvance: false,
      steps: [
        {
          stepIndex: 0,
          agentId: 'opencode',
          roleTitle: '代码库探索与根因定位',
          promptTemplate: '请定位以下问题涉及的核心文件、调用链路与修改建议（暂不大幅改码）：\n{{goal}}',
        },
        {
          stepIndex: 1,
          agentId: 'claude',
          roleTitle: '精准重构与验收',
          promptTemplate: '根据上一阶段的定位结论完成代码重构并验证。',
        },
      ],
    },
  ];
}

const TRIVIAL_COMMANDS = new Set(['/clear', '/compact', '/exit', '/quit', '/help', '/status', '/resume']);

export function cleanSessionTitle(raw: unknown, maxLen = 48): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let text = raw.replace(/&#x20;/gi, ' ').replace(/\\\r?\n/g, ' ');

  // Claude slash command wrapper: <command-name>/cmd</command-name> ... <command-args>actual prompt</command-args>
  const cmdNameMatch = text.match(/<command-name>\s*([^<]+?)\s*<\/command-name>/i);
  const cmdArgsMatch = text.match(/<command-args>([\s\S]*?)<\/command-args>/i);
  if (cmdNameMatch) {
    const cmdName = cmdNameMatch[1]!.trim().toLowerCase();
    const cmdArgs = (cmdArgsMatch?.[1] ?? '').trim();
    if (cmdArgs) {
      text = cmdArgs;
    } else if (TRIVIAL_COMMANDS.has(cmdName)) {
      return undefined;
    } else {
      text = text.replace(/<\/?command-(?:name|message|args)>/gi, ' ');
    }
  }

  // Grok wraps user text inside <user_query>...</user_query>
  const userQueryMatch = text.match(/<user_query>([\s\S]*?)<\/user_query>/i);
  if (userQueryMatch) {
    text = userQueryMatch[1] ?? '';
  }

  // Strip known injected XML/context boilerplate blocks
  text = text
    .replace(/<(?:environment_context|system-reminder|user_instructions|user_info|local-command-stdout|local-command-caveat)[^>]*>[\s\S]*?<\/(?:environment_context|system-reminder|user_instructions|user_info|local-command-stdout|local-command-caveat)>/gi, ' ')
    .replace(/\[Image(?:\s*#\d+|:\s*source:[^\]]*)\]/gi, ' ')
    .replace(/\[image\]/gi, ' ');

  // Skip Codex / IDE / continuation boilerplate prompts unless real user text follows
  if (/^\s*(?:#\s*AGENTS\.md|#\s*Files mentioned by the user:|<environment_context>|This session is being continued from a previous conversation)/i.test(text)) {
    const nonHeaderLine = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('<') && !l.includes('/var/folders/') && !/^This session is being continued/i.test(l));
    if (!nonHeaderLine) return undefined;
    text = nonHeaderLine;
  }

  // Strip leading slash skill/mode prefix like "/plan " or "/gemini-app " when followed by real text
  text = text.replace(/^\s*\/[a-z0-9][a-z0-9_-]{0,31}\s+/i, '');

  text = text.replace(/\s+/g, ' ').trim();
  if (!text || TRIVIAL_COMMANDS.has(text.toLowerCase())) return undefined;
  if (/^(?:\(untitled\)|untitled|started\.?)$/i.test(text)) return undefined;
  if (/^[^\p{L}\p{N}]+$/u.test(text)) return undefined;

  return text.length > maxLen ? `${text.slice(0, maxLen - 1).trimEnd()}…` : text;
}

function readHeadTailLines(file: string, headBytes = 64 * 1024, tailBytes = 128 * 1024): string[] {
  try {
    const fd = openSync(file, 'r');
    try {
      const size = fstatSync(fd).size;
      if (size <= 0) return [];
      if (tailBytes <= 0 || size <= headBytes + tailBytes) {
        const readLen = tailBytes <= 0 ? Math.min(size, headBytes) : size;
        const buf = Buffer.alloc(readLen);
        const n = readSync(fd, buf, 0, readLen, 0);
        const chunk = buf.toString('utf8', 0, n);
        const lines = chunk.split('\n');
        if (readLen < size) lines.pop();
        return lines.filter(Boolean);
      }

      const headBuf = Buffer.alloc(headBytes);
      const hn = readSync(fd, headBuf, 0, headBytes, 0);
      const headLines = headBuf.toString('utf8', 0, hn).split('\n');
      headLines.pop(); // drop potentially truncated last line

      const tailBuf = Buffer.alloc(tailBytes);
      const tn = readSync(fd, tailBuf, 0, tailBytes, size - tailBytes);
      const tailLines = tailBuf.toString('utf8', 0, tn).split('\n');
      tailLines.shift(); // drop potentially truncated first line

      return [...headLines, ...tailLines].filter(Boolean);
    } finally {
      closeSync(fd);
    }
  } catch {
    return [];
  }
}

function extractMessageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const p = part as { type?: string; text?: string };
      if ((p.type === 'text' || p.type === 'input_text') && typeof p.text === 'string') return p.text;
      return '';
    })
    .filter(Boolean)
    .join(' ');
}

function extractClaudeSessionMeta(file: string): { cwd?: string; rawCwd?: string; title?: string } {
  const lines = readHeadTailLines(file, 64 * 1024, 128 * 1024);
  let validCwd: string | undefined;
  let rawCwd: string | undefined;
  let customTitle: string | undefined;
  let aiTitle: string | undefined;
  let summaryTitle: string | undefined;
  let lastPromptTitle: string | undefined;
  let firstUserTitle: string | undefined;

  for (const line of lines) {
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (typeof row.cwd === 'string' && row.cwd.trim()) {
      const candidate = row.cwd.trim();
      if (!rawCwd) rawCwd = candidate;
      if (!validCwd && existsSync(candidate)) validCwd = candidate;
    }

    const type = row.type;
    if (type === 'custom-title') {
      const cleaned = cleanSessionTitle(row.customTitle);
      if (cleaned) customTitle = cleaned;
    } else if (type === 'ai-title') {
      const cleaned = cleanSessionTitle(row.aiTitle);
      if (cleaned) aiTitle = cleaned;
    } else if (type === 'summary') {
      const cleaned = cleanSessionTitle(row.summary);
      if (cleaned) summaryTitle = cleaned;
    } else if (type === 'last-prompt') {
      const cleaned = cleanSessionTitle(row.lastPrompt);
      if (cleaned) lastPromptTitle = cleaned;
    } else if (type === 'user' && !row.isMeta && !firstUserTitle) {
      const msg = row.message as { content?: unknown } | undefined;
      const cleaned = cleanSessionTitle(extractMessageText(msg?.content));
      if (cleaned) firstUserTitle = cleaned;
    }
  }

  return {
    cwd: validCwd,
    rawCwd,
    title: customTitle ?? aiTitle ?? summaryTitle ?? firstUserTitle ?? lastPromptTitle,
  };
}

function loadCodexSessionIndex(home: string): Map<string, string> {
  const index = new Map<string, string>();
  const indexFile = join(home, '.codex', 'session_index.jsonl');
  if (!existsSync(indexFile)) return index;
  try {
    const raw = readFileSync(indexFile, 'utf8');
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as { id?: string; thread_name?: string };
        const cleaned = cleanSessionTitle(row.thread_name);
        if (typeof row.id === 'string' && row.id && cleaned) {
          index.set(row.id, cleaned);
        }
      } catch {
        // ignore malformed index line
      }
    }
  } catch {
    // ignore unreadable index
  }
  return index;
}

function extractCodexSessionMeta(file: string): { id?: string; cwd?: string; rawCwd?: string; title?: string } {
  const lines = readHeadTailLines(file, 96 * 1024, 0);
  let id: string | undefined;
  let validCwd: string | undefined;
  let rawCwd: string | undefined;
  let title: string | undefined;

  for (const line of lines) {
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (row.type === 'session_meta') {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      if (typeof payload.id === 'string' && payload.id) id = payload.id;
      if (typeof payload.cwd === 'string' && payload.cwd.trim()) {
        rawCwd = payload.cwd.trim();
        if (existsSync(rawCwd)) validCwd = rawCwd;
      }
    } else if (!title && row.type === 'event_msg') {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      if (payload.type === 'user_message') {
        title = cleanSessionTitle(payload.message);
      }
    } else if (!title && row.type === 'response_item') {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      if (payload.role === 'user') {
        title = cleanSessionTitle(extractMessageText(payload.content));
      }
    }

    if (id && (validCwd || rawCwd) && title) break;
  }

  return { id, cwd: validCwd, rawCwd, title };
}

function parseLocalDateMinute(raw: string): number {
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/);
  if (!m) return 0;
  return new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
  ).getTime();
}

export function parseAgyConversationsOutput(output: string): Array<{
  id: string;
  modifiedMs: number;
  active: boolean;
  title?: string;
}> {
  const rows: Array<{ id: string; modifiedMs: number; active: boolean; title?: string }> = [];
  for (const line of output.split('\n')) {
    const match = line.match(
      /^([0-9a-f]{8}-[0-9a-f-]{27})\s+\S+\s+\S+\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(active|idle)\s+(.*)$/i,
    );
    if (!match) continue;
    const id = match[1]!;
    const modifiedMs = parseLocalDateMinute(match[2]!);
    const active = match[3]!.toLowerCase() === 'active';
    const title = cleanSessionTitle(match[4]);
    rows.push({ id, modifiedMs, active, title });
  }
  return rows;
}

function extractAgyConversationCwd(dbPath: string): string | undefined {
  if (!existsSync(dbPath)) return undefined;
  let db: Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true });
    const row = db.query('SELECT data FROM trajectory_metadata_blob LIMIT 1').get() as
      | { data?: Uint8Array }
      | null;
    if (!row?.data) return undefined;
    const text = Buffer.from(row.data).toString('utf8');
    const matches = text.match(/file:\/\/(\/[^\x00-\x1f\x7f"'<>|?*`\\]+)/g);
    if (!matches) return undefined;
    for (const rawUri of matches) {
      const candidate = decodeURIComponent(rawUri.slice('file://'.length)).replace(/\/+$/, '');
      if (candidate && existsSync(candidate)) {
        try {
          if (statSync(candidate).isDirectory()) return candidate;
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore locked or unreadable db
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
  return undefined;
}

function fallbackSessionTitle(cwd: string, home: string, agentLabel: string): string {
  const normalizedCwd = cwd.replace(/\/+$/, '');
  const normalizedHome = home.replace(/\/+$/, '');
  if (!normalizedCwd || normalizedCwd === normalizedHome) return `${agentLabel} 会话`;
  const name = basename(normalizedCwd);
  return name ? `${name} 会话` : `${agentLabel} 会话`;
}

function scanAgySessions(limit: number, home: string): HistoricalSessionEntry[] {
  const convDir = join(home, '.gemini', 'antigravity-cli', 'conversations');
  if (!existsSync(convDir)) return [];

  const agyBin = resolveExecutableOnHost('agy');
  if (!agyBin) return [];

  let stdout = '';
  try {
    stdout = execFileSync(agyBin, ['conversations', 'list', '--sort', 'age', '--limit', '0'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 4000,
      env: { ...process.env, HOME: home },
    });
  } catch {
    return [];
  }

  const parsed = parseAgyConversationsOutput(stdout);
  const sorted = parsed
    .sort((a, b) => Number(b.active) - Number(a.active) || b.modifiedMs - a.modifiedMs)
    .slice(0, limit);

  return sorted.map((row) => {
    const dbPath = join(convDir, `${row.id}.db`);
    let mtimeMs = row.modifiedMs;
    try {
      if (existsSync(dbPath)) mtimeMs = Math.max(mtimeMs, statSync(dbPath).mtimeMs);
    } catch {
      // ignore
    }
    const cwd = extractAgyConversationCwd(dbPath) ?? home;
    return {
      resumeId: row.id,
      agentId: 'agy',
      title: row.title ?? fallbackSessionTitle(cwd, home, 'AGY'),
      cwd,
      updatedAt: new Date(mtimeMs || Date.now()).toISOString(),
      resumeArgs: ['--resume', row.id],
      externallyActive: row.active ? true : undefined,
    };
  });
}

function scanOpenCodeSessions(limit: number, home: string): HistoricalSessionEntry[] {
  const dbPath = join(home, '.local', 'share', 'opencode', 'opencode.db');
  if (!existsSync(dbPath)) return [];

  let db: Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true });
    const tables = (
      db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
    ).map((t) => t.name);
    const tableName = tables.includes('session_v2')
      ? 'session_v2'
      : tables.includes('session')
        ? 'session'
        : undefined;
    if (!tableName) return [];

    const rows = db
      .query(
        `SELECT id, title, directory, time_updated FROM ${tableName}
         WHERE parent_id IS NULL
           AND time_archived IS NULL
         ORDER BY time_updated DESC
         LIMIT ?`,
      )
      .all(limit * 4) as Array<{
      id: string;
      title: string | null;
      directory: string | null;
      time_updated: number;
    }>;

    const results: HistoricalSessionEntry[] = [];
    for (const r of rows) {
      if (results.length >= limit) break;
      const cleanedTitle = cleanSessionTitle(r.title);
      const rawDir = typeof r.directory === 'string' && r.directory.trim() ? r.directory.trim() : undefined;
      const isEphemeralProbeDir =
        Boolean(rawDir) && /^(?:\/private)?\/(?:var\/folders|tmp)\//.test(rawDir!);
      if (!cleanedTitle && (!rawDir || rawDir === home || isEphemeralProbeDir)) continue;
      const cwd = rawDir && existsSync(rawDir) ? rawDir : home;
      const updatedMs = typeof r.time_updated === 'number' && r.time_updated > 0 ? r.time_updated : Date.now();
      results.push({
        resumeId: r.id,
        agentId: 'opencode',
        title: cleanedTitle ?? fallbackSessionTitle(rawDir ?? cwd, home, 'OC'),
        cwd,
        updatedAt: new Date(updatedMs).toISOString(),
        resumeArgs: ['--session', r.id],
      });
    }
    return results;
  } catch {
    return [];
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

function loadGrokActiveIds(home: string): Set<string> {
  const activeSet = new Set<string>();
  const activeFile = join(home, '.grok', 'active_sessions.json');
  if (!existsSync(activeFile)) return activeSet;
  try {
    const parsed = JSON.parse(readFileSync(activeFile, 'utf8')) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item) activeSet.add(item);
        else if (item && typeof item === 'object') {
          const obj = item as { session_id?: string; sessionId?: string; id?: string };
          const id = obj.session_id ?? obj.sessionId ?? obj.id;
          if (typeof id === 'string' && id) activeSet.add(id);
        }
      }
    }
  } catch {
    // ignore
  }
  return activeSet;
}

function extractGrokSessionTitle(chatFile: string): string | undefined {
  const lines = readHeadTailLines(chatFile, 64 * 1024, 0);
  for (const line of lines) {
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (row.type !== 'user') continue;
    const raw = extractMessageText(row.content);
    if (!raw.includes('<user_query>') && raw.includes('<user_info>')) continue;
    const cleaned = cleanSessionTitle(raw);
    if (cleaned) return cleaned;
  }
  return undefined;
}

function scanGrokSessions(limit: number, home: string): HistoricalSessionEntry[] {
  const sessionsRoot = join(home, '.grok', 'sessions');
  if (!existsSync(sessionsRoot)) return [];

  const activeIds = loadGrokActiveIds(home);
  const candidates: Array<{
    id: string;
    cwd: string;
    rawCwd: string;
    chatFile: string;
    mtimeMs: number;
    active: boolean;
  }> = [];

  try {
    for (const encodedDir of readdirSync(sessionsRoot)) {
      const projFull = join(sessionsRoot, encodedDir);
      let st;
      try {
        st = statSync(projFull);
      } catch {
        continue;
      }
      if (!st.isDirectory()) continue;
      let decodedCwd = home;
      try {
        decodedCwd = decodeURIComponent(encodedDir);
      } catch {
        decodedCwd = home;
      }
      const validCwd = existsSync(decodedCwd) ? decodedCwd : home;

      for (const sessDir of readdirSync(projFull)) {
        const chatFile = join(projFull, sessDir, 'chat_history.jsonl');
        if (!existsSync(chatFile)) continue;
        try {
          const chatSt = statSync(chatFile);
          candidates.push({
            id: sessDir,
            cwd: validCwd,
            rawCwd: decodedCwd,
            chatFile,
            mtimeMs: chatSt.mtimeMs,
            active: activeIds.has(sessDir),
          });
        } catch {
          // ignore
        }
      }
    }
  } catch {
    return [];
  }

  return candidates
    .sort((a, b) => Number(b.active) - Number(a.active) || b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map((item) => {
      const title = extractGrokSessionTitle(item.chatFile);
      return {
        resumeId: item.id,
        agentId: 'grok',
        title: title ?? fallbackSessionTitle(item.rawCwd, home, 'Grok'),
        cwd: item.cwd,
        updatedAt: new Date(item.mtimeMs).toISOString(),
        resumeArgs: ['--resume', item.id],
        externallyActive: item.active ? true : undefined,
      };
    });
}

export function scanHistoricalSessions(agentId: string, limit = 15, home = homedir()): HistoricalSessionEntry[] {
  if (agentId === 'agy') return scanAgySessions(limit, home);
  if (agentId === 'opencode') return scanOpenCodeSessions(limit, home);
  if (agentId === 'grok') return scanGrokSessions(limit, home);

  const entries: Array<HistoricalSessionEntry & { mtimeMs: number; source: string }> = [];

  if (agentId === 'claude') {
    const projectsRoot = join(home, '.claude', 'projects');
    if (existsSync(projectsRoot)) {
      try {
        for (const projDir of readdirSync(projectsRoot)) {
          const fullProj = join(projectsRoot, projDir);
          if (!statSync(fullProj).isDirectory()) continue;
          const guessedCwd = projDir.startsWith('-') ? projDir.replace(/-/g, '/') : home;
          for (const file of readdirSync(fullProj)) {
            if (!file.endsWith('.jsonl')) continue;
            const sessionUuid = basename(file, '.jsonl');
            const st = statSync(join(fullProj, file));
            entries.push({
              source: join(fullProj, file),
              resumeId: sessionUuid,
              agentId: 'claude',
              title: `${basename(guessedCwd) || 'Claude'} 会话`,
              cwd: existsSync(guessedCwd) ? guessedCwd : home,
              updatedAt: st.mtime.toISOString(),
              resumeArgs: ['--resume', sessionUuid],
              mtimeMs: st.mtimeMs,
            });
          }
        }
      } catch {
        // ignore scan permission errors
      }
    }
  } else if (agentId === 'codex') {
    const codexSessions = join(home, '.codex', 'sessions');
    if (existsSync(codexSessions)) {
      try {
        const walk = (dir: string, depth = 0) => {
          if (depth > 3) return;
          for (const item of readdirSync(dir)) {
            const p = join(dir, item);
            const st = statSync(p);
            if (st.isDirectory()) walk(p, depth + 1);
            else if (item.endsWith('.jsonl')) {
              const id = basename(item, '.jsonl').replace(/^rollout-.*?([0-9a-f]{8}-[0-9a-f-]{27})$/i, '$1');
              entries.push({
                source: p,
                resumeId: id,
                agentId: 'codex',
                title: 'Codex 会话',
                cwd: home,
                updatedAt: st.mtime.toISOString(),
                resumeArgs: ['resume', id],
                mtimeMs: st.mtimeMs,
              });
            }
          }
        };
        walk(codexSessions);
      } catch {
        // ignore
      }
    }
  }

  const codexIndex = agentId === 'codex' ? loadCodexSessionIndex(home) : undefined;

  return entries
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map(({ mtimeMs: _m, source, ...entry }) => {
      if (agentId === 'claude') {
        const meta = extractClaudeSessionMeta(source);
        if (meta.cwd) entry.cwd = meta.cwd;
        entry.title = meta.title ?? fallbackSessionTitle(meta.cwd ?? meta.rawCwd ?? entry.cwd, home, 'Claude');
      } else if (agentId === 'codex') {
        const meta = extractCodexSessionMeta(source);
        if (meta.cwd) entry.cwd = meta.cwd;
        if (meta.id) {
          entry.resumeId = meta.id;
          entry.resumeArgs = ['resume', meta.id];
        }
        const indexedTitle = codexIndex?.get(entry.resumeId);
        entry.title = indexedTitle ?? meta.title ?? fallbackSessionTitle(meta.cwd ?? meta.rawCwd ?? entry.cwd, home, 'Codex');
      }
      return entry;
    });
}
