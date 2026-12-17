import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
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
      supportsResumeHistory: false,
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

function sessionHeader(file: string): { id?: string; cwd?: string } {
  try {
    const fd = openSync(file, 'r');
    try {
      const buffer = Buffer.alloc(64 * 1024);
      const n = readSync(fd, buffer, 0, buffer.length, 0);
      const row = JSON.parse(buffer.toString('utf8', 0, n).split('\n')[0]!);
      const meta = row.type === 'session_meta' ? row.payload : row;
      return {
        id: typeof meta.id === 'string' ? meta.id : undefined,
        cwd: typeof meta.cwd === 'string' && existsSync(meta.cwd) ? meta.cwd : undefined,
      };
    } finally { closeSync(fd); }
  } catch { return {}; }
}

export function scanHistoricalSessions(agentId: string, limit = 15, home = homedir()): HistoricalSessionEntry[] {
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
              title: `${basename(guessedCwd) || 'Project'} · ${sessionUuid.slice(0, 8)}`,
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
                title: `Codex 会话 · ${id.slice(0, 10)}`,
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

  return entries
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map(({ mtimeMs: _m, source, ...entry }) => {
      const meta = sessionHeader(source);
      if (meta.cwd) entry.cwd = meta.cwd;
      if (agentId === 'codex' && meta.id) {
        entry.resumeId = meta.id;
        entry.resumeArgs = ['resume', meta.id];
      }
      return entry;
    });
}
