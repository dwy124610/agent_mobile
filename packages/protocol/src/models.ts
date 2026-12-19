import { modelLaunchSchema } from './modelRouting';
import { z } from 'zod';

// 1. 可配置动态 Agent 菜单配置模型
export const agentProfileConfigSchema = z.object({
  id: z.string().min(1).max(48),
  displayName: z.string().min(1).max(32),
  shortLabel: z.string().min(1).max(12),
  iconKey: z.string().min(1).max(32),
  accentColor: z.string().min(4).max(16),
  enabledInTabBar: z.boolean(),
  sortOrder: z.number().int().min(0),
  command: z.string().min(1).max(256),
  defaultArgs: z.array(z.string()),
  defaultModel: z.string().max(128).optional(),
  defaultLaunchPreset: z.string().max(48).optional(),
  envOverrides: z.record(z.string(), z.string()).optional(),
  installedOnHost: z.boolean(),
  resolvedBinaryPath: z.string().optional(),
  detectedVersion: z.string().optional(),
  supportsResumeHistory: z.boolean(),
  quickSlashCommands: z.array(z.string()),
  isBuiltin: z.boolean(),
});
export type AgentProfileConfig = z.infer<typeof agentProfileConfigSchema>;

// 2. Mac 通用终端快捷运维命令芯片
export const shellSnippetSchema = z.object({
  id: z.string().min(1).max(48),
  label: z.string().min(1).max(32),
  command: z.string().min(1).max(512),
  autoExecute: z.boolean(),
});
export type ShellSnippetItem = z.infer<typeof shellSnippetSchema>;
export const BUILTIN_SHELL_SNIPPET_IDS = [
  'snip_git_st', 'snip_git_log', 'snip_ports', 'snip_cpu', 'snip_disk', 'snip_bun_test',
] as const;
export const isBuiltinShellSnippet = (id: string) =>
  (BUILTIN_SHELL_SNIPPET_IDS as readonly string[]).includes(id);

export const sameShellSnippet = (a: ShellSnippetItem, b: ShellSnippetItem) =>
  a.id === b.id && a.label === b.label && a.command === b.command && a.autoExecute === b.autoExecute;


// 3. 会话注意力状态与待审批悬浮提示模型
export const sessionStatusSchema = z.enum(['waiting_input', 'working', 'idle', 'exited']);
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

export const pendingApprovalPromptSchema = z.object({
  promptId: z.string(),
  detectedBy: z.enum(['hook', 'screen_heuristic']),
  toolName: z.string().optional(),
  summary: z.string(),
  quickActions: z.array(
    z.object({
      label: z.string(),
      keysToSend: z.string(),
      style: z.enum(['primary', 'secondary', 'danger']),
    }),
  ),
});
export type PendingApprovalPrompt = z.infer<typeof pendingApprovalPromptSchema>;

export const terminalSessionSummarySchema = z.object({
  sessionId: z.string(),
  backend: z.enum(['tmux', 'bun_pty']),
  tmuxSessionName: z.string().optional(),
  hostId: z.string(),
  title: z.string(),
  agentId: z.string(), // 对应 AgentProfileConfig.id 或 "shell"
  command: z.string(),
  cwd: z.string(),
  gitBranch: z.string().optional(),
  isWorktree: z.boolean(),
  pinnedAccountSlotId: z.string().optional(),
  pinnedAccountLabel: z.string().optional(),
  status: sessionStatusSchema,
  pendingApproval: pendingApprovalPromptSchema.optional(),
  lastLinePreview: z.string(),
  memoryRssMb: z.number().nonnegative(),
  cols: z.number().int().min(20).max(400),
  rows: z.number().int().min(8).max(200),
  latestOffset: z.number().int().nonnegative(),
  startedAt: z.string(),
  updatedAt: z.string(),
  exitCode: z.number().int().optional(),
  resumeToken: z.string().optional(),
  modelLaunch: modelLaunchSchema.optional(),
});
export type TerminalSessionSummary = z.infer<typeof terminalSessionSummarySchema>;

export const agentTurnActivitySchema = z.object({
  state: z.enum(['running', 'completed', 'ready', 'waiting', 'interrupted', 'unknown']),
  observedAt: z.number().int().nonnegative(),
  eventId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
export type AgentTurnActivity = z.infer<typeof agentTurnActivitySchema>;

export const observationBlockSchema = z.enum([
  'disabled', 'unavailable', 'no_process', 'ambiguous', 'no_local_pane',
]);
export type ObservationBlock = z.infer<typeof observationBlockSchema>;

export const historicalSessionEntrySchema = z.object({
  resumeId: z.string(),
  agentId: z.string(),
  title: z.string(),
  cwd: z.string(),
  updatedAt: z.string(),
  resumeArgs: z.array(z.string()),
  externallyActive: z.boolean().optional(),
  observationId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  observationBlock: observationBlockSchema.optional(),
  agentActivity: agentTurnActivitySchema.optional(),
});
export type HistoricalSessionEntry = z.infer<typeof historicalSessionEntrySchema>;

export const ptyStreamChunkSchema = z.object({
  sessionId: z.string(),
  startOffset: z.number().int().nonnegative(),
  endOffset: z.number().int().nonnegative(),
  isSnapshotReset: z.boolean(),
  dataBase64: z.string(),
  echoAckId: z.string().optional(),
});
export type PtyStreamChunk = z.infer<typeof ptyStreamChunkSchema>;

// 4. 参考 OC (OpenCode / OpenClaw) 的会话转移 (Handoff) 与技能编排模型
export const handoffFileModeSchema = z.enum(['include_content', 'path_only', 'omit']);
export type HandoffFileMode = z.infer<typeof handoffFileModeSchema>;

export const handoffFileManifestItemSchema = z.object({
  filePath: z.string(),
  gitStatus: z.string().optional(),
  estimatedTokens: z.number().int().nonnegative(),
  mode: handoffFileModeSchema,
  note: z.string().optional(),
});
export type HandoffFileManifestItem = z.infer<typeof handoffFileManifestItemSchema>;

export const handoffBriefDraftSchema = z.object({
  draftId: z.string(),
  sourceSessionId: z.string(),
  sourceAgentId: z.string(),
  cwd: z.string(),
  gitBranch: z.string().optional(),
  objective: z.string(),
  completedSummary: z.string(),
  constraints: z.array(z.string()),
  nextGoal: z.string(),
  files: z.array(handoffFileManifestItemSchema),
  totalEstimatedTokens: z.number().int().nonnegative(),
});
export type HandoffBriefDraft = z.infer<typeof handoffBriefDraftSchema>;

export const extractedSkillDraftSchema = z.object({
  skillSlug: z.string().regex(/^[a-z0-9][a-z0-9-_]{1,62}$/),
  displayTitle: z.string(),
  scope: z.enum(['global_user', 'project_repo']),
  cwd: z.string().optional(),
  targetAgents: z.array(z.string()).min(1),
  markdownContent: z.string().min(20),
});
export type ExtractedSkillDraft = z.infer<typeof extractedSkillDraftSchema>;

export const pipelineStepSchema = z.object({
  stepIndex: z.number().int().nonnegative(),
  agentId: z.string(),
  model: z.string().max(128).optional(),
  launchArgs: z.array(z.string()).optional(),
  roleTitle: z.string(),
  promptTemplate: z.string(),
});

export const pipelineTemplateSchema = z.object({
  pipelineId: z.string(),
  name: z.string(),
  description: z.string(),
  autoAdvance: z.boolean(),
  isBuiltin: z.boolean().optional(),
  steps: z.array(pipelineStepSchema).min(2).max(5),
});
export type PipelineTemplate = z.infer<typeof pipelineTemplateSchema>;

export const pipelineRunStateSchema = z.object({
  runId: z.string(),
  pipelineId: z.string(),
  pipelineName: z.string(),
  cwd: z.string(),
  currentStepIndex: z.number().int().nonnegative(),
  totalSteps: z.number().int().positive(),
  status: z.enum(['running_step', 'awaiting_handoff_confirm', 'completed', 'cancelled']),
  activeSessionId: z.string().optional(),
  stepHistory: z.array(
    z.object({
      stepIndex: z.number().int(),
      agentId: z.string(),
      sessionId: z.string(),
      state: z.enum(['running', 'done']),
    }),
  ),
});
export type PipelineRunState = z.infer<typeof pipelineRunStateSchema>;

// 5. 参考 Orca 的多账号免登热切 (Hot-Swap) 与额度消耗分析模型
export const quotaWindowItemSchema = z.object({
  windowKey: z.string(), // "5h" | "weekly" | "monthly"
  label: z.string(),
  usedPercent: z.number().min(0).max(100),
  displayText: z.string().optional(),
  resetsAt: z.string().optional(),
});
export type QuotaWindowItem = z.infer<typeof quotaWindowItemSchema>;

export const agentAccountSlotSchema = z.object({
  slotId: z.string(),
  agentId: z.string(),
  label: z.string(),
  authType: z.enum(['isolated_cli_profile', 'api_key_env']),
  accountHint: z.string().optional(),
  baseUrl: z.string().optional(),
  isDefaultActive: z.boolean(),
  enabledInAutoPool: z.boolean(),
  poolPriority: z.number().int().nonnegative(),
  healthStatus: z.enum(['ok', 'near_limit', 'rate_limited', 'auth_expired']),
  cooldownUntil: z.string().optional(),
  pinnedSessionCount: z.number().int().nonnegative(),
  lastProbeLatencyMs: z.number().int().optional(),
  quotaWindows: z.array(quotaWindowItemSchema),
});
export type AgentAccountSlot = z.infer<typeof agentAccountSlotSchema>;

export const accountPoolPolicySchema = z.object({
  agentId: z.string(),
  autoFallbackOnLimit: z.boolean(),
  orderedSlotIds: z.array(z.string()),
});
export type AccountPoolPolicy = z.infer<typeof accountPoolPolicySchema>;

export const usagePeriodSchema = z.enum(['today', '7d', '30d', 'custom']);
export type UsagePeriod = z.infer<typeof usagePeriodSchema>;

const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(day => {
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
});
export const usageQuerySchema = z.object({
  period: usagePeriodSchema,
  start: calendarDay.optional(),
  end: calendarDay.optional(),
  selectedDate: calendarDay.optional(),
  agent: z.enum(['codex', 'claude']).optional(),
  model: z.string().min(1).max(256).optional(),
}).strict().refine(q => q.period === 'custom'
  ? !!q.start && !!q.end && q.start <= q.end && (!q.selectedDate || (q.start <= q.selectedDate && q.selectedDate <= q.end))
  : !q.start && !q.end);
export type UsageQuery = z.infer<typeof usageQuerySchema>;

export const usageAnalyticsOverviewSchema = z.object({
  period: usagePeriodSchema,
  availableModels: z.array(z.string()).optional(),
  selectedDate: z.string().optional(),
  totals: z.object({
    turns: z.number().int().nonnegative(),
    inputTokens: z.number().nonnegative(),
    outputTokens: z.number().nonnegative(),
    cacheReadTokens: z.number().nonnegative(),
    cacheHitRatePercent: z.number().min(0).max(100),
    equivalentCostUsd: z.number().nonnegative(),
  }),
  dailyBars: z.array(
    z.object({
      date: z.string(),
      totalTokens: z.number().nonnegative(),
      cacheReadTokens: z.number().nonnegative(),
      equivalentCostUsd: z.number().nonnegative(),
      turns: z.number().int().nonnegative(),
    }),
  ),
  byAgent: z.array(
    z.object({
      agentId: z.string(),
      displayName: z.string(),
      tokens: z.number().nonnegative(),
      costUsd: z.number().nonnegative(),
      sharePercent: z.number().min(0).max(100),
    }),
  ),
  byProject: z.array(
    z.object({
      projectName: z.string(),
      cwd: z.string(),
      tokens: z.number().nonnegative(),
      costUsd: z.number().nonnegative(),
    }),
  ),
  byModel: z.array(
    z.object({
      model: z.string(),
      tokens: z.number().nonnegative(),
      costUsd: z.number().nonnegative(),
    }),
  ),
});
export type UsageAnalyticsOverview = z.infer<typeof usageAnalyticsOverviewSchema>;

// 6. 参考 Orca Mobile Emulator 的终端内嵌远程手机模拟器模型
export const simulatorDeviceItemSchema = z.object({
  deviceId: z.string(),
  platform: z.enum(['ios', 'android']),
  name: z.string(),
  osVersion: z.string().optional(),
  state: z.enum(['booted', 'shutdown']),
  screenWidth: z.number().int().positive(),
  screenHeight: z.number().int().positive(),
});
export type SimulatorDeviceItem = z.infer<typeof simulatorDeviceItemSchema>;

export const simulatorFramePacketSchema = z.object({
  deviceId: z.string(),
  platform: z.enum(['ios', 'android']),
  seq: z.number().int().nonnegative(),
  capturedAt: z.string(),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  imageBase64: z.string(),
});
export type SimulatorFramePacket = z.infer<typeof simulatorFramePacketSchema>;

export const simulatorAiActionOverlaySchema = z.object({
  actionId: z.string(),
  timestamp: z.string(),
  sessionId: z.string().optional(),
  deviceId: z.string(),
  kind: z.enum(['tap', 'double_tap', 'long_press', 'swipe', 'type', 'button', 'screenshot', 'a11y_scan']),
  normX: z.number().min(0).max(1).optional(),
  normY: z.number().min(0).max(1).optional(),
  endNormX: z.number().min(0).max(1).optional(),
  endNormY: z.number().min(0).max(1).optional(),
  caption: z.string(),
});
export type SimulatorAiActionOverlay = z.infer<typeof simulatorAiActionOverlaySchema>;

// 7. Git Diff 审查与目录浏览模型
export const gitDiffFileItemSchema = z.object({
  filePath: z.string(),
  status: z.string(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  patch: z.string(),
});
export type GitDiffFileItem = z.infer<typeof gitDiffFileItemSchema>;

export const directoryListingSchema = z.object({
  currentPath: z.string(),
  parentPath: z.string().optional(),
  isGitRepo: z.boolean(),
  currentBranch: z.string().optional(),
  branches: z.array(z.string()),
  subdirs: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      isGitRepo: z.boolean(),
      hasSubdirs: z.boolean().optional(),
    }),
  ),
});
export type DirectoryListing = z.infer<typeof directoryListingSchema>;

// 8. 宿主机全局状态快照
export const hostSystemSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  revision: z.number().int().nonnegative(),
  capturedAt: z.string(),
  hostInfo: z.object({
    hostId: z.string(),
    hostname: z.string(),
    platform: z.enum(['darwin', 'linux', 'win32']),
    arch: z.string(),
    relayDomain: z.string(),
    tmuxAvailable: z.boolean(),
    iosSimctlAvailable: z.boolean(),
    androidAdbAvailable: z.boolean(),
    totalMemMb: z.number().nonnegative(),
    freeMemMb: z.number().nonnegative(),
  }),
  agents: z.array(agentProfileConfigSchema),
  shellSnippets: z.array(shellSnippetSchema),
  sessions: z.array(terminalSessionSummarySchema),
  accounts: z.array(agentAccountSlotSchema),
  poolPolicies: z.array(accountPoolPolicySchema),
  simulators: z.array(simulatorDeviceItemSchema),
  pipelines: z.array(pipelineTemplateSchema),
  activePipelines: z.array(pipelineRunStateSchema),
  recentDirs: z.array(z.string()),
});
export type HostSystemSnapshot = z.infer<typeof hostSystemSnapshotSchema>;
