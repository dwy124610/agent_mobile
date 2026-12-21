import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { Database } from 'bun:sqlite';
import { activityTimestamp, readClaudeTurn } from './claudeActivity';
import { readCodexTurn } from './codexActivity';
import type {
  AgentProfileConfig,
  HistoricalSessionEntry,
  PipelineTemplate,
  ShellSnippetItem,
} from '@agent-mobile/protocol';

const execFileAsync = promisify(execFile);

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
      description: '第 1 棒由 Claude 完成方案与代码，自动提取 Handoff 摘要与 Git Diff 交由 Codex 审查补测。',
      autoAdvance: false,
      isBuiltin: true,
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
      isBuiltin: true,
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
      /^([0-9a-f]{8}-[0-9a-f-]{27})\s+\S+(?:\s+\S+)?\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(active|idle)(?:\s+(.*))?$/i,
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

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

export function parseLsofLockHolders(output: string): Array<{ pid: number; fileName: string }> {
  const holders: Array<{ pid: number; fileName: string }> = [];
  let currentPid = 0;
  for (const rawLine of output.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('p')) {
      const parsed = Number(line.slice(1));
      currentPid = Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
    } else if (line.startsWith('n') && currentPid > 0) {
      const filePath = line.slice(1);
      if (filePath.endsWith('.lock')) {
        holders.push({ pid: currentPid, fileName: basename(filePath) });
      }
    }
  }
  return holders;
}

export async function listLockHoldersAsync(
  dir: string,
  targetPids?: number[],
): Promise<Array<{ pid: number; fileName: string }>> {
  if (!existsSync(dir)) return [];
  if (targetPids && targetPids.length === 0) return [];

  const lockFiles: Array<{ path: string; mtimeMs: number }> = [];
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.lock') || name.startsWith('.')) continue;
      const full = join(dir, name);
      try {
        lockFiles.push({ path: full, mtimeMs: statSync(full).mtimeMs });
      } catch {
        // ignore vanished lock file
      }
    }
  } catch {
    return [];
  }
  if (lockFiles.length === 0) return [];
  const recentPaths = lockFiles
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, 60)
    .map((f) => f.path);

  const lsofArgs =
    targetPids && targetPids.length > 0
      ? ['-Fn', '-n', '-P', '-a', '-p', targetPids.join(','), '--', ...recentPaths]
      : ['-Fn', '-n', '-P', '--', ...recentPaths];

  return readLockHolders(lsofArgs);
}

const waitMs = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// Presence files survive shutdown and their mtimes need not change on resume.
// Ask lsof about the directory for these PIDs, including locks outside the newest 60.
async function listAgyLockHolders(home: string, pids: number[]) {
  const dir = join(home, '.gemini', 'antigravity-cli', 'presence');
  if (!pids.length || !existsSync(dir)) return [];
  const args = ['-Fn', '-n', '-P', '-a', '-p', pids.join(','), '+d', dir];
  const first = await readLockHolders(args);
  if (first.length > 0) return first;
  await waitMs(60);
  return readLockHolders(args);
}

async function readLockHolders(lsofArgs: string[]) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { stdout } = await execFileAsync('lsof', lsofArgs, {
        encoding: 'utf8',
        timeout: 2000,
        maxBuffer: 2 * 1024 * 1024,
      });
      return parseLsofLockHolders(stdout);
    } catch (err) {
      // lsof exits with code 1 when no open files match; parse any partial stdout safely
      const e = err as { stdout?: unknown; code?: unknown; killed?: unknown };
      const stdout = typeof e?.stdout === 'string' ? e.stdout : '';
      if (stdout) return parseLsofLockHolders(stdout);
      if (attempt === 0 && (e?.killed === true || e?.code !== 1)) {
        await waitMs(60);
        continue;
      }
      return [];
    }
  }
  return [];
}

let cachedProcs: { time: number; list: Array<{ pid: number; args: string }> } | undefined;
let procsInFlight: Promise<Array<{ pid: number; args: string }>> | undefined;

async function listProcessesAsync(): Promise<Array<{ pid: number; args: string }>> {
  if (cachedProcs && Date.now() - cachedProcs.time < 1500) return cachedProcs.list;
  if (procsInFlight) return procsInFlight;
  procsInFlight = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,args='], {
          encoding: 'utf8',
          timeout: 2000,
          maxBuffer: 4 * 1024 * 1024,
        });
        const result: Array<{ pid: number; args: string }> = [];
        for (const line of stdout.split('\n')) {
          const m = line.match(/^\s*(\d+)\s+(.*)$/);
          if (!m) continue;
          const pid = Number(m[1]);
          if (Number.isInteger(pid) && pid > 0) {
            result.push({ pid, args: m[2]! });
          }
        }
        cachedProcs = { time: Date.now(), list: result };
        return result;
      } catch {
        if (attempt === 0) {
          await waitMs(60);
          continue;
        }
        return [];
      }
    }
    return [];
  })().finally(() => {
    procsInFlight = undefined;
  });
  return procsInFlight;
}

function parseAgyWorkspaceUris(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  let uris: string[] = [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      uris = parsed.filter((x): x is string => typeof x === 'string');
    } else if (typeof parsed === 'string') {
      uris = [parsed];
    }
  } catch {
    uris = raw.match(/file:\/\/\/[^\s"',\]]+/g) ?? [];
  }
  for (const uri of uris) {
    const stripped = uri.startsWith('file://') ? uri.slice('file://'.length) : uri;
    try {
      const candidate = decodeURIComponent(stripped).replace(/\/+$/, '');
      if (candidate && existsSync(candidate) && statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {
      // ignore invalid URI encoding
    }
  }
  return undefined;
}

function parseAgyTimestampMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const normalized = raw.trim().replace(' ', 'T');
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms) || ms < Date.UTC(2000, 0, 1)) return 0;
  return ms;
}

function getAgyConversationMtimeMs(convDir: string, id: string): number {
  let latest = 0;
  for (const suffix of ['.db-wal', '.db']) {
    const p = join(convDir, `${id}${suffix}`);
    try {
      if (existsSync(p)) {
        const st = statSync(p);
        if (st.size > 0 || suffix === '.db') {
          latest = Math.max(latest, st.mtimeMs);
        }
      }
    } catch {
      // ignore
    }
  }
  return latest;
}

function extractAgyConversationCwd(dbPath: string): string | undefined {
  if (!existsSync(dbPath)) return undefined;
  let db: Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true });
    db.run('PRAGMA busy_timeout = 1000');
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

interface AgySummaryRow {
  conversation_id: string;
  title: string | null;
  preview: string | null;
  last_modified_time: string | null;
  workspace_uris: string | null;
  status: string | null;
  not_fully_idle: number | boolean | null;
}

const agySummaryQuery = `SELECT conversation_id, title, preview, last_modified_time, workspace_uris, status, not_fully_idle
                         FROM conversation_summaries
                         WHERE (parent_conversation_id IS NULL OR parent_conversation_id = '')
                           AND (killed IS NULL OR killed = 0)`;

function agyTurnState(row: AgySummaryRow) {
  if (row.status === 'CASCADE_RUN_STATUS_RUNNING') return 'running';
  if (row.not_fully_idle === 1 || row.not_fully_idle === true) return 'waiting';
  return undefined;
}

export async function verifyAgyTurn(home: string, id: string, pids: number[]): Promise<boolean> {
  if (pids.length !== 1) return false;
  const holders = await listAgyLockHolders(home, pids);
  if (holders.length !== 1 || holders[0]?.pid !== pids[0] || holders[0]?.fileName !== id + '.lock') return false;
  let db: Database | undefined;
  try {
    db = new Database(join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db'), { readonly: true });
    const row = db.query(agySummaryQuery + ' AND conversation_id = ? LIMIT 1').get(id) as AgySummaryRow | null;
    return Boolean(row && agyTurnState(row));
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

function scanAgyFromSummariesDb(
  limit: number,
  home: string,
  externalActiveIds: Set<string>,
  excludeIds: Set<string>,
  includeIdle = false,
  onError?: (err: unknown) => void,
): HistoricalSessionEntry[] | null {
  const agyRoot = join(home, '.gemini', 'antigravity-cli');
  const summariesDb = join(agyRoot, 'conversation_summaries.db');
  const convDir = join(agyRoot, 'conversations');
  if (!existsSync(summariesDb)) return null;

  let db: Database | undefined;
  try {
    db = new Database(summariesDb, { readonly: true });
    db.run('PRAGMA busy_timeout = 1500');
    const queryLimit = Math.max(limit * 4, 60);
    const rows = db.query(agySummaryQuery + ' ORDER BY last_modified_time DESC LIMIT ?').all(queryLimit) as AgySummaryRow[];
    const byId = new Map(rows.map(row => [row.conversation_id, row]));

    // A lock alone must never resurrect a killed, nested or deleted conversation.
    const fetchOne = db.query(agySummaryQuery + ' AND conversation_id = ? LIMIT 1');
    for (const id of externalActiveIds) {
      if (excludeIds.has(id) || byId.has(id)) continue;
      const row = fetchOne.get(id) as AgySummaryRow | null;
      if (row) byId.set(id, row);
    }

    const candidates: Array<HistoricalSessionEntry & { mtimeMs: number; active: boolean }> = [];
    for (const row of byId.values()) {
      const id = row.conversation_id;
      if (!id || excludeIds.has(id)) continue;
      const dbPath = join(convDir, `${id}.db`);
      const fileMtimeMs = getAgyConversationMtimeMs(convDir, id);
      const summaryMtimeMs = parseAgyTimestampMs(row.last_modified_time);
      const mtimeMs = Math.max(summaryMtimeMs, fileMtimeMs);
      // A still-open idle CLI holds its lock. Conversely, a crashed CLI can leave RUNNING behind.
      const state = externalActiveIds.has(id)
        ? agyTurnState(row) ?? (includeIdle ? 'ready' : undefined)
        : undefined;
      const active = Boolean(state);

      // Skip empty abandoned conversations unless currently active
      if (!active && summaryMtimeMs === 0 && !cleanSessionTitle(row.title) && !cleanSessionTitle(row.preview)) {
        continue;
      }

      const cwd =
        parseAgyWorkspaceUris(row.workspace_uris) ??
        (existsSync(dbPath) ? extractAgyConversationCwd(dbPath) : undefined) ??
        home;
      const title =
        cleanSessionTitle(row.title) ??
        cleanSessionTitle(row.preview) ??
        fallbackSessionTitle(cwd, home, 'AGY');

      const agyEventMs = Math.floor(summaryMtimeMs || mtimeMs);
      const agyObservedAt = Math.floor(mtimeMs || Date.now());
      const agyEventId =
        (state === 'waiting' || state === 'ready') && agyEventMs > 0
          ? createHash('sha256').update(JSON.stringify(['agy', id, state, agyEventMs])).digest('hex')
          : undefined;
      candidates.push({
        resumeId: id,
        agentId: 'agy',
        title,
        cwd,
        updatedAt: new Date(agyObservedAt).toISOString(),
        resumeArgs: ['--resume', id],
        externallyActive: active ? true : undefined,
        agentActivity: state ? { state, observedAt: agyObservedAt, ...(agyEventId ? { eventId: agyEventId } : {}) } : undefined,
        mtimeMs,
        active,
      });
    }

    const sorted = candidates.sort((a, b) => Number(b.active) - Number(a.active) || b.mtimeMs - a.mtimeMs);
    const activeCount = sorted.reduce((n, item) => n + (item.active ? 1 : 0), 0);
    return sorted
      .slice(0, Math.max(limit, activeCount))
      .map(({ mtimeMs: _m, active: _a, ...entry }) => entry);
  } catch (err) {
    onError?.(err);
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

const agyHistoryCache = new Map<string, HistoricalSessionEntry[]>();

export async function scanAgySessionsAsync(
  limit: number,
  home: string,
  excludeResumeIds: Set<string>,
  excludePids: Set<number>,
  lockHolders: Array<{ pid: number; fileName: string }>,
  observationPids?: ObservationPids,
  includeIdle = false,
): Promise<HistoricalSessionEntry[]> {
  const agyRoot = join(home, '.gemini', 'antigravity-cli');
  const convDir = join(agyRoot, 'conversations');
  if (!existsSync(convDir) && !existsSync(join(agyRoot, 'conversation_summaries.db'))) {
    agyHistoryCache.delete(home);
    return [];
  }

  const managedIds = new Set(excludeResumeIds);
  const externalActiveIds = new Set<string>();
  for (const holder of lockHolders) {
    const id = basename(holder.fileName, '.lock');
    if (!id) continue;
    if (excludePids.has(holder.pid)) {
      managedIds.add(id);
    } else {
      externalActiveIds.add(id);
    }
  }

  const summariesDb = join(agyRoot, 'conversation_summaries.db');
  const hasSummariesDb = existsSync(summariesDb);
  let fromDb: HistoricalSessionEntry[] | null = null;
  let lastDbErr: unknown;
  if (hasSummariesDb) {
    // WAL checkpoints from active AGY processes can transiently raise SQLITE_CANTOPEN/BUSY on readonly open.
    for (let attempt = 0; attempt < 3; attempt++) {
      lastDbErr = undefined;
      fromDb = scanAgyFromSummariesDb(limit, home, externalActiveIds, managedIds, includeIdle, (err) => {
        lastDbErr = err;
      });
      if (fromDb !== null) break;
      if (attempt < 2) await waitMs(60 * (attempt + 1));
    }
    if (fromDb === null && lastDbErr) {
      const code = (lastDbErr as { code?: unknown })?.code ?? 'UNKNOWN';
      console.warn(`[agent-mobile-host] agy summaries db unavailable after retries (code=${String(code)})`);
    }
  }
  if (fromDb !== null) {
    if (observationPids) {
      const active = new Set(fromDb.filter(row => row.externallyActive).map(row => row.resumeId));
      for (const holder of lockHolders) {
        const id = basename(holder.fileName, '.lock');
        if (active.has(id)) collectObservationPid(observationPids, id, holder.pid);
      }
    }
    // A failed rescan must not revive a previous turn, including after an empty scan.
    agyHistoryCache.set(home, fromDb.filter(row => !row.externallyActive));
    return fromDb;
  }

  const cached = () => (agyHistoryCache.get(home) ?? []).filter(row => !managedIds.has(row.resumeId)).slice(0, limit);
  const agyBin = resolveExecutableOnHost('agy');
  if (!agyBin) return cached();

  let stdout = '';
  try {
    const res = await execFileAsync(agyBin, ['conversations', 'list', '--sort', 'age', '--limit', '0'], {
      encoding: 'utf8',
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, HOME: home },
    });
    stdout = res.stdout;
  } catch {
    return cached();
  }

  const entries = agyCliHistory(stdout, limit, home, managedIds);
  agyHistoryCache.set(home, entries);
  return entries;
}

// CLI "active" reports presence, even for completely idle terminals. It cannot
// prove a running turn without the summary database.
function agyCliHistory(stdout: string, limit: number, home: string, excludeIds: Set<string>): HistoricalSessionEntry[] {
  const convDir = join(home, '.gemini', 'antigravity-cli', 'conversations');
  return parseAgyConversationsOutput(stdout)
    .filter(row => !excludeIds.has(row.id))
    .sort((a, b) => b.modifiedMs - a.modifiedMs)
    .slice(0, limit)
    .map(row => {
      const cwd = extractAgyConversationCwd(join(convDir, `${row.id}.db`)) ?? home;
      const mtimeMs = Math.max(row.modifiedMs, getAgyConversationMtimeMs(convDir, row.id));
      return {
        resumeId: row.id,
        agentId: 'agy',
        title: row.title ?? fallbackSessionTitle(cwd, home, 'AGY'),
        cwd,
        updatedAt: new Date(mtimeMs || Date.now()).toISOString(),
        resumeArgs: ['--resume', row.id],
      };
    });
}

function scanAgySessionsSync(limit: number, home: string, excludeIds = new Set<string>()): HistoricalSessionEntry[] {
  const fromDb = scanAgyFromSummariesDb(limit, home, new Set(), excludeIds);
  if (fromDb !== null) return fromDb;

  const convDir = join(home, '.gemini', 'antigravity-cli', 'conversations');
  if (!existsSync(convDir)) return [];

  const agyBin = resolveExecutableOnHost('agy');
  if (!agyBin) return [];

  let stdout = '';
  try {
    stdout = execFileSync(agyBin, ['conversations', 'list', '--sort', 'age', '--limit', '0'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 6000,
      env: { ...process.env, HOME: home },
    });
  } catch {
    return [];
  }

  return agyCliHistory(stdout, limit, home, excludeIds);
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

type ObservationPids = Map<string, Set<number>>;
function collectObservationPid(target: ObservationPids | undefined, sessionId: string, pid: number) {
  if (!target || !Number.isSafeInteger(pid) || pid <= 1) return;
  const set = target.get(sessionId) ?? new Set<number>();
  set.add(pid);
  target.set(sessionId, set);
}

interface ClaudeActiveMeta {
  sessionId: string;
  cwd?: string;
  updatedAtMs: number;
  name?: string;
  status?: string;
  statusAtMs?: number;
  startedAtMs?: number;
}

function collectClaudeActiveSessions(
  home: string,
  excludePids: Set<number>,
  procs: Array<{ pid: number; args: string }>,
  aliveCheck: (pid: number) => boolean = isPidAlive,
  observePids?: ObservationPids,
): { externalActive: Map<string, ClaudeActiveMeta>; managedSessionIds: Set<string> } {
  const externalActive = new Map<string, ClaudeActiveMeta>();
  const managedSessionIds = new Set<string>();
  const pidsWithSessionFile = new Set<number>();
  const sessionsDir = join(home, '.claude', 'sessions');

  if (existsSync(sessionsDir)) {
    try {
      for (const file of readdirSync(sessionsDir)) {
        if (!file.endsWith('.json')) continue;
        try {
          const parsed = JSON.parse(readFileSync(join(sessionsDir, file), 'utf8')) as {
            pid?: number;
            sessionId?: string;
            cwd?: string;
            status?: string;
            statusUpdatedAt?: number | string;
            updatedAt?: number;
            startedAt?: number;
            name?: string;
            entrypoint?: string;
          };
          const pid = Number(parsed.pid);
          const sessionId = typeof parsed.sessionId === 'string' ? parsed.sessionId.trim() : '';
          if (!sessionId || !Number.isInteger(pid) || pid <= 0) continue;
          if (!aliveCheck(pid)) continue;
          pidsWithSessionFile.add(pid);
          if (excludePids.has(pid)) {
            managedSessionIds.add(sessionId);
            continue;
          }
          // Skip headless root-dir SDK sidecars (e.g. editor background plugins with cwd="/")
          const cwd = typeof parsed.cwd === 'string' ? parsed.cwd.trim() : undefined;
          if (parsed.entrypoint === 'sdk-ts' && (!cwd || cwd === '/')) continue;
          collectObservationPid(observePids, sessionId, pid);
          const updatedAtMs = Math.max(
            typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
            typeof parsed.startedAt === 'number' ? parsed.startedAt : 0,
          );
          const prev = externalActive.get(sessionId);
          if (!prev || updatedAtMs >= prev.updatedAtMs) {
            externalActive.set(sessionId, {
              sessionId,
              cwd: cwd && existsSync(cwd) ? cwd : undefined,
              updatedAtMs,
              name: typeof parsed.name === 'string' ? parsed.name : undefined,
              status: typeof parsed.status === 'string' ? parsed.status : undefined,
              statusAtMs: activityTimestamp(parsed.statusUpdatedAt),
              startedAtMs: activityTimestamp(parsed.startedAt),
            });
          }
        } catch {
          // ignore malformed session json
        }
      }
    } catch {
      // ignore unreadable sessions dir
    }
  }

  // Fallback: detect live `claude ... --resume <uuid>` CLI processes lacking a sessions/<pid>.json file
  for (const proc of procs) {
    if (pidsWithSessionFile.has(proc.pid)) continue;
    if (!/(?:^|\/)claude(?:\s|$)/.test(proc.args)) continue;
    const m = proc.args.match(/--resume\s+([0-9a-f]{8}-[0-9a-f-]{27})/i);
    if (!m) continue;
    const sid = m[1]!;
    if (excludePids.has(proc.pid)) {
      managedSessionIds.add(sid);
    } else {
      collectObservationPid(observePids, sid, proc.pid);
      if (!externalActive.has(sid)) externalActive.set(sid, { sessionId: sid, updatedAtMs: Date.now() });
    }
  }

  return { externalActive, managedSessionIds };
}

interface CodexDbThread {
  id: string;
  cwd: string;
  title?: string;
  updatedAtMs: number;
  rolloutPath?: string;
}

function readCodexStateDbThreads(home: string, limit: number): Map<string, CodexDbThread> {
  const result = new Map<string, CodexDbThread>();
  const codexRoot = join(home, '.codex');
  if (!existsSync(codexRoot)) return result;

  // Prefer highest numbered state_*.sqlite (e.g. state_5.sqlite)
  let dbPath: string | undefined;
  try {
    const candidates = readdirSync(codexRoot)
      .filter((f) => /^state_\d+\.sqlite$/.test(f))
      .sort((a, b) => Number(b.match(/\d+/)?.[0] ?? 0) - Number(a.match(/\d+/)?.[0] ?? 0));
    if (candidates[0]) dbPath = join(codexRoot, candidates[0]);
  } catch {
    return result;
  }
  if (!dbPath || !existsSync(dbPath)) return result;

  let db: Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true });
    db.run('PRAGMA busy_timeout = 1500');
    const rows = db
      .query(
        `SELECT id, rollout_path, cwd, title, first_user_message, updated_at, updated_at_ms
         FROM threads
         WHERE archived = 0
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(Math.max(limit * 4, 60)) as Array<{
      id: string;
      rollout_path: string | null;
      cwd: string | null;
      title: string | null;
      first_user_message: string | null;
      updated_at: number | null;
      updated_at_ms: number | null;
    }>;

    for (const r of rows) {
      if (!r.id) continue;
      const updatedMs =
        typeof r.updated_at_ms === 'number' && r.updated_at_ms > 1e12
          ? r.updated_at_ms
          : typeof r.updated_at === 'number' && r.updated_at > 0
            ? r.updated_at * 1000
            : 0;
      const rawCwd = typeof r.cwd === 'string' && r.cwd.trim() ? r.cwd.trim() : home;
      const validCwd = existsSync(rawCwd) ? rawCwd : home;
      const cleanedTitle = cleanSessionTitle(r.title) ?? cleanSessionTitle(r.first_user_message);
      result.set(r.id, {
        id: r.id,
        cwd: validCwd,
        title: cleanedTitle,
        updatedAtMs: updatedMs,
        rolloutPath: typeof r.rollout_path === 'string' && r.rollout_path ? r.rollout_path : undefined,
      });
    }
  } catch {
    // ignore sqlite version/schema differences and fall back to JSONL scan
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
  return result;
}

function scanClaudeSessionsInternal(
  limit: number,
  home: string,
  excludeResumeIds: Set<string>,
  excludePids: Set<number>,
  procs: Array<{ pid: number; args: string }>,
  aliveCheck: (pid: number) => boolean,
  observePids?: ObservationPids,
): HistoricalSessionEntry[] {
  const { externalActive, managedSessionIds } = collectClaudeActiveSessions(
    home,
    excludePids,
    procs,
    aliveCheck,
    observePids,
  );
  const allExcluded = new Set<string>([...excludeResumeIds, ...managedSessionIds]);

  const byId = new Map<
    string,
    HistoricalSessionEntry & { mtimeMs: number; source?: string; active: boolean }
  >();

  const projectsRoot = join(home, '.claude', 'projects');
  if (existsSync(projectsRoot)) {
    try {
      for (const projDir of readdirSync(projectsRoot)) {
        const fullProj = join(projectsRoot, projDir);
        let projStat;
        try {
          projStat = statSync(fullProj);
        } catch {
          continue;
        }
        if (!projStat.isDirectory()) continue;
        const guessedCwd = projDir.startsWith('-') ? projDir.replace(/-/g, '/') : home;
        for (const file of readdirSync(fullProj)) {
          if (!file.endsWith('.jsonl')) continue;
          const sessionUuid = basename(file, '.jsonl');
          if (allExcluded.has(sessionUuid)) continue;
          let st;
          try {
            st = statSync(join(fullProj, file));
          } catch {
            continue;
          }
          const activeMeta = externalActive.get(sessionUuid);
          const isActive = Boolean(activeMeta);
          const mtimeMs = Math.max(st.mtimeMs, activeMeta?.updatedAtMs ?? 0);
          const prev = byId.get(sessionUuid);
          if (prev && prev.mtimeMs > mtimeMs) continue;
          byId.set(sessionUuid, {
            source: join(fullProj, file),
            resumeId: sessionUuid,
            agentId: 'claude',
            title: `${basename(guessedCwd) || 'Claude'} 会话`,
            cwd: activeMeta?.cwd ?? (existsSync(guessedCwd) ? guessedCwd : home),
            updatedAt: new Date(mtimeMs).toISOString(),
            resumeArgs: ['--resume', sessionUuid],
            externallyActive: isActive ? true : undefined,
            mtimeMs,
            active: isActive,
          });
        }
      }
    } catch {
      // ignore scan permission errors
    }
  }

  // Synthesize any live external Claude sessions whose JSONL hasn't been created yet
  for (const [sid, meta] of externalActive) {
    if (allExcluded.has(sid) || byId.has(sid)) continue;
    const cwd = meta.cwd ?? home;
    byId.set(sid, {
      resumeId: sid,
      agentId: 'claude',
      title: cleanSessionTitle(meta.name) ?? fallbackSessionTitle(cwd, home, 'Claude'),
      cwd,
      updatedAt: new Date(meta.updatedAtMs || Date.now()).toISOString(),
      resumeArgs: ['--resume', sid],
      externallyActive: true,
      mtimeMs: meta.updatedAtMs || Date.now(),
      active: true,
    });
  }

  return Array.from(byId.values())
    .sort((a, b) => Number(b.active) - Number(a.active) || b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map(({ mtimeMs: _m, source, active: _a, ...entry }) => {
      if (source) {
        const meta = extractClaudeSessionMeta(source);
        if (meta.cwd) entry.cwd = meta.cwd;
        entry.title = meta.title ?? fallbackSessionTitle(meta.cwd ?? meta.rawCwd ?? entry.cwd, home, 'Claude');
      }
      const live = entry.externallyActive ? externalActive.get(entry.resumeId) : undefined;
      if (live) entry.agentActivity = readClaudeTurn(live, source);
      return entry;
    });
}

function scanCodexSessionsInternal(
  limit: number,
  home: string,
  excludeResumeIds: Set<string>,
  excludePids: Set<number>,
  lockHolders: Array<{ pid: number; fileName: string }>,
  procs: Array<{ pid: number; args: string }>,
  observePids?: ObservationPids,
): HistoricalSessionEntry[] {
  const managedIds = new Set<string>(excludeResumeIds);
  const externalActiveIds = new Set<string>();

  for (const holder of lockHolders) {
    const threadId = basename(holder.fileName, '.lock');
    if (!threadId || threadId.startsWith('.')) continue;
    if (excludePids.has(holder.pid)) {
      managedIds.add(threadId);
    } else {
      externalActiveIds.add(threadId);
      collectObservationPid(observePids, threadId, holder.pid);
    }
  }
  for (const proc of procs) {
    if (!/(?:^|\/)codex(?:\s|$)/.test(proc.args)) continue;
    const m = proc.args.match(/\bresume\s+([0-9a-f]{8}-[0-9a-f-]{27})/i);
    if (!m) continue;
    const tid = m[1]!;
    if (excludePids.has(proc.pid)) {
      managedIds.add(tid);
    } else {
      externalActiveIds.add(tid);
      collectObservationPid(observePids, tid, proc.pid);
    }
  }

  const codexIndex = loadCodexSessionIndex(home);
  const dbThreads = readCodexStateDbThreads(home, limit);
  const byId = new Map<
    string,
    HistoricalSessionEntry & { mtimeMs: number; source?: string; active: boolean; dbTitle?: string }
  >();

  // Seed from state_*.sqlite threads table (captures active/recent Codex app & CLI threads cleanly)
  for (const t of dbThreads.values()) {
    if (managedIds.has(t.id)) continue;
    const isActive = externalActiveIds.has(t.id);
    byId.set(t.id, {
      resumeId: t.id,
      agentId: 'codex',
      title: codexIndex.get(t.id) ?? t.title ?? fallbackSessionTitle(t.cwd, home, 'Codex'),
      cwd: t.cwd,
      updatedAt: new Date(t.updatedAtMs || Date.now()).toISOString(),
      resumeArgs: ['resume', t.id],
      externallyActive: isActive ? true : undefined,
      mtimeMs: t.updatedAtMs,
      source: t.rolloutPath && existsSync(t.rolloutPath) ? t.rolloutPath : undefined,
      active: isActive,
      dbTitle: t.title,
    });
  }

  const codexSessions = join(home, '.codex', 'sessions');
  if (existsSync(codexSessions)) {
    try {
      const walk = (dir: string, depth = 0) => {
        if (depth > 3) return;
        for (const item of readdirSync(dir)) {
          const p = join(dir, item);
          let st;
          try {
            st = statSync(p);
          } catch {
            continue;
          }
          if (st.isDirectory()) walk(p, depth + 1);
          else if (item.endsWith('.jsonl')) {
            const id = basename(item, '.jsonl').replace(/^rollout-.*?([0-9a-f]{8}-[0-9a-f-]{27})$/i, '$1');
            if (managedIds.has(id)) continue;
            const isActive = externalActiveIds.has(id);
            const existing = byId.get(id);
            if (existing) {
              existing.mtimeMs = Math.max(existing.mtimeMs, st.mtimeMs);
              existing.updatedAt = new Date(existing.mtimeMs).toISOString();
              if (!existing.source) existing.source = p;
              if (isActive) {
                existing.active = true;
                existing.externallyActive = true;
              }
            } else {
              byId.set(id, {
                source: p,
                resumeId: id,
                agentId: 'codex',
                title: 'Codex 会话',
                cwd: home,
                updatedAt: st.mtime.toISOString(),
                resumeArgs: ['resume', id],
                externallyActive: isActive ? true : undefined,
                mtimeMs: st.mtimeMs,
                active: isActive,
              });
            }
          }
        }
      };
      walk(codexSessions);
    } catch {
      // ignore
    }
  }

  // Synthesize any active locked thread not yet found in DB or JSONL
  for (const tid of externalActiveIds) {
    if (managedIds.has(tid) || byId.has(tid)) continue;
    byId.set(tid, {
      resumeId: tid,
      agentId: 'codex',
      title: codexIndex.get(tid) ?? 'Codex 会话',
      cwd: home,
      updatedAt: new Date().toISOString(),
      resumeArgs: ['resume', tid],
      externallyActive: true,
      mtimeMs: Date.now(),
      active: true,
    });
  }

  const sortedCodex = Array.from(byId.values()).sort((a, b) => Number(b.active) - Number(a.active) || b.mtimeMs - a.mtimeMs);
  const activeCodexCount = sortedCodex.reduce((n, item) => n + (item.active ? 1 : 0), 0);
  return sortedCodex
    .slice(0, Math.max(limit, activeCodexCount))
    .map(({ mtimeMs, source, active: _a, dbTitle, ...entry }) => {
      const meta = source ? extractCodexSessionMeta(source) : {};
      if (meta.cwd) entry.cwd = meta.cwd;
      if (meta.id && !managedIds.has(meta.id)) {
        entry.resumeId = meta.id;
        entry.resumeArgs = ['resume', meta.id];
      }
      const indexedTitle = codexIndex.get(entry.resumeId);
      entry.title =
        indexedTitle ??
        dbTitle ??
        meta.title ??
        fallbackSessionTitle(meta.cwd ?? meta.rawCwd ?? entry.cwd, home, 'Codex');
      if (entry.externallyActive) {
        entry.agentActivity = readCodexTurn(entry.resumeId, source, mtimeMs);
      }
      return entry;
    })
    .filter((entry) => !managedIds.has(entry.resumeId));
}

export interface ScanHistoryOptions {
  limit?: number;
  home?: string;
  excludeResumeIds?: Set<string>;
  excludePids?: Set<number>;
  isPidAliveFn?: (pid: number) => boolean;
  skipProcessProbe?: boolean;
  includeIdle?: boolean;
  observationPids?: ObservationPids;
}

export async function scanHistoricalSessionsAsync(
  agentId: string,
  opts: ScanHistoryOptions = {},
): Promise<HistoricalSessionEntry[]> {
  const limit = opts.limit ?? 15;
  const home = opts.home ?? homedir();
  const excludeResumeIds = opts.excludeResumeIds ?? new Set<string>();
  const excludePids = opts.excludePids ?? new Set<number>();
  const aliveCheck = opts.isPidAliveFn ?? isPidAlive;

  const procs = opts.skipProcessProbe ? [] : await listProcessesAsync();

  if (agentId === 'agy') {
    const agyPids = procs.filter(p => /(?:^|\/)(?:agy|antigravity-cli)(?:\s|$)/.test(p.args)).map(p => p.pid);
    const holders = await listAgyLockHolders(home, agyPids);
    return scanAgySessionsAsync(limit, home, excludeResumeIds, excludePids, holders, opts.observationPids, opts.includeIdle);
  } else if (agentId === 'claude') {
    return scanClaudeSessionsInternal(limit, home, excludeResumeIds, excludePids, procs, aliveCheck, opts.observationPids);
  } else if (agentId === 'codex') {
    const codexPids = procs
      .filter((p) => /(?:^|\/)codex(?:\s|$)/i.test(p.args))
      .map((p) => p.pid);
    const lockHolders = opts.skipProcessProbe
      ? []
      : await listLockHoldersAsync(
          join(home, '.codex', 'thread-writer-locks'),
          codexPids.length > 0 ? codexPids : undefined,
        );
    return scanCodexSessionsInternal(limit, home, excludeResumeIds, excludePids, lockHolders, procs, opts.observationPids);
  } else if (agentId === 'opencode') {
    return scanOpenCodeSessions(limit, home).filter((e) => !excludeResumeIds.has(e.resumeId));
  } else if (agentId === 'grok') {
    return scanGrokSessions(limit, home).filter((e) => !excludeResumeIds.has(e.resumeId));
  } else {
    return [];
  }
}

export function scanHistoricalSessions(agentId: string, limit = 15, home = homedir()): HistoricalSessionEntry[] {
  if (agentId === 'agy') return scanAgySessionsSync(limit, home);
  if (agentId === 'opencode') return scanOpenCodeSessions(limit, home);
  if (agentId === 'grok') return scanGrokSessions(limit, home);
  if (agentId === 'claude') {
    return scanClaudeSessionsInternal(limit, home, new Set(), new Set(), [], isPidAlive);
  }
  if (agentId === 'codex') {
    return scanCodexSessionsInternal(limit, home, new Set(), new Set(), [], []);
  }
  return [];
}

// These CLIs do not expose a thread lock. Only report a same-user interactive
// process with a verified foreground terminal, never infer activity from history.
export async function interactiveAgents() {
  const result: Array<{agentId:string;pid:number;cwd:string;selected?:string}>=[];
  if (typeof process.getuid !== 'function') return result;
  try {
    const {stdout}=await execFileAsync('ps',['-axo','uid=,pid=,stat=,args='],{timeout:1500,maxBuffer:4194304});
    const candidates=new Map<number,{agentId:string;selected?:string}>();
    for(const line of stdout.split('\n')){
      const m=line.match(/^\s*(\d+)\s+(\d+)\s+\S*\+\S*\s+(?:\S*\/)?(opencode|grok)(?:\s+(.+))?$/);
      if(!m || Number(m[1])!==process.getuid() || /^(?:serve|web|run|auth|mcp|version|--help)\b/.test(m[4]??'')) continue;
      candidates.set(Number(m[2]),{agentId:m[3]!,selected:(m[4]??'').match(/(?:^|\s)(?:--model[= ]|-m )([^\s]+)/)?.[1]});
    }
    if(!candidates.size) return result;
    const cwd=await execFileAsync('lsof',['-a','-p',[...candidates.keys()].join(','),'-d','cwd','-Fpn'],{timeout:1500});
    let pid=0;
    for(const line of cwd.stdout.split('\n')){
      if(line.startsWith('p')) pid=Number(line.slice(1));
      const item=candidates.get(pid);
      if(item && line.startsWith('n/')) result.push({...item,pid,cwd:line.slice(1)});
    }
  } catch { /* No reliable process inventory available. */ }
  return result;
}
