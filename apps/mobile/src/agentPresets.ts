import type { AgentProfileConfig } from '@agent-mobile/protocol';

export interface LaunchModePreset {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  args: string[];
}

export interface ModelPreset {
  id: string;
  label: string;
  value: string;
}

export interface CustomCommandPreset {
  id: string;
  name: string;
  command: string;
  description: string;
}

const LAUNCH_PRESETS_BY_AGENT: Record<string, LaunchModePreset[]> = {
  claude: [
    {
      id: 'default',
      label: '标准模式',
      shortLabel: '标准',
      description: '默认权限确认，安全稳妥',
      args: [],
    },
    {
      id: 'yolo',
      label: 'YOLO 全自动免确认',
      shortLabel: 'YOLO',
      description: '--dangerously-skip-permissions',
      args: ['--dangerously-skip-permissions'],
    },
    {
      id: 'plan',
      label: 'Plan 只读规划模式',
      shortLabel: 'Plan',
      description: '--permission-mode plan',
      args: ['--permission-mode', 'plan'],
    },
    {
      id: 'accept_edits',
      label: '自动接受文件编辑',
      shortLabel: '自动编辑',
      description: '--permission-mode acceptEdits',
      args: ['--permission-mode', 'acceptEdits'],
    },
    {
      id: 'continue',
      label: '自动续接上次会话',
      shortLabel: '续接上次',
      description: '--continue',
      args: ['--continue'],
    },
  ],
  codex: [
    {
      id: 'default',
      label: '标准模式',
      shortLabel: '标准',
      description: '默认审批与沙盒策略',
      args: [],
    },
    {
      id: 'yolo',
      label: 'YOLO 全自动免审批',
      shortLabel: 'YOLO',
      description: '--dangerously-bypass-approvals-and-sandbox',
      args: ['--dangerously-bypass-approvals-and-sandbox'],
    },
    {
      id: 'full_auto',
      label: 'Full Auto 沙盒自动',
      shortLabel: 'Full Auto',
      description: '--full-auto',
      args: ['--full-auto'],
    },
    {
      id: 'readonly',
      label: '只读审查模式',
      shortLabel: '只读',
      description: '--sandbox read-only',
      args: ['--sandbox', 'read-only'],
    },
  ],
  opencode: [
    {
      id: 'default',
      label: '标准模式',
      shortLabel: '标准',
      description: '默认启动方式',
      args: [],
    },
    {
      id: 'continue',
      label: '续接上次会话',
      shortLabel: '续接上次',
      description: '--continue',
      args: ['--continue'],
    },
  ],
  agy: [
    {
      id: 'default',
      label: '标准模式',
      shortLabel: '标准',
      description: '默认确认模式',
      args: [],
    },
    {
      id: 'yolo',
      label: 'YOLO 全自动',
      shortLabel: 'YOLO',
      description: '--yolo',
      args: ['--yolo'],
    },
  ],
  grok: [
    {
      id: 'default',
      label: '标准模式',
      shortLabel: '标准',
      description: '默认启动方式',
      args: [],
    },
    {
      id: 'yolo',
      label: 'YOLO 全自动',
      shortLabel: 'YOLO',
      description: '--yolo',
      args: ['--yolo'],
    },
  ],
};

const MODEL_PRESETS_BY_AGENT: Record<string, ModelPreset[]> = {
  claude: [
    { id: 'default', label: '跟随默认模型', value: '' },
    { id: 'sonnet-4-6', label: 'Claude Sonnet 4.6', value: 'claude-sonnet-4-6' },
    { id: 'opus-4-6', label: 'Claude Opus 4.6', value: 'claude-opus-4-6' },
    { id: 'haiku-4-5', label: 'Claude Haiku 4.5', value: 'claude-haiku-4-5' },
  ],
  codex: [
    { id: 'default', label: '跟随默认模型', value: '' },
    { id: 'gpt-5.4', label: 'GPT-5.4', value: 'gpt-5.4' },
    { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex', value: 'gpt-5.3-codex' },
    { id: 'o3', label: 'o3', value: 'o3' },
    { id: 'o4-mini', label: 'o4-mini', value: 'o4-mini' },
  ],
  opencode: [
    { id: 'default', label: '跟随默认模型', value: '' },
    { id: 'oc-sonnet', label: 'Anthropic Sonnet 4.6', value: 'anthropic/claude-sonnet-4-6' },
    { id: 'oc-opus', label: 'Anthropic Opus 4.6', value: 'anthropic/claude-opus-4-6' },
    { id: 'oc-gpt54', label: 'OpenAI GPT-5.4', value: 'openai/gpt-5.4' },
  ],
  agy: [
    { id: 'default', label: '跟随默认模型', value: '' },
    { id: 'gemini-3-pro', label: 'Gemini 3 Pro', value: 'gemini-3-pro' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', value: 'gemini-2.5-pro' },
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', value: 'claude-sonnet-4-6' },
  ],
  grok: [
    { id: 'default', label: '跟随默认模型', value: '' },
    { id: 'grok-4', label: 'Grok 4', value: 'grok-4' },
    { id: 'grok-3', label: 'Grok 3', value: 'grok-3' },
  ],
};

export const COMMON_CUSTOM_COMMAND_PRESETS: CustomCommandPreset[] = [
  {
    id: 'claude_yolo',
    name: 'Claude YOLO',
    command: 'claude --dangerously-skip-permissions',
    description: '免权限确认全自动执行',
  },
  {
    id: 'codex_yolo',
    name: 'Codex YOLO',
    command: 'codex --dangerously-bypass-approvals-and-sandbox',
    description: 'Codex 免审批全自动',
  },
  {
    id: 'codex_full_auto',
    name: 'Codex Full Auto',
    command: 'codex --full-auto',
    description: 'Codex 沙盒全自动',
  },
  {
    id: 'agy_yolo',
    name: 'AGY YOLO',
    command: 'agy --yolo',
    description: 'Antigravity 全自动模式',
  },
  {
    id: 'claude_plan',
    name: 'Claude Plan',
    command: 'claude --permission-mode plan',
    description: '只读规划模式',
  },
];

export function getLaunchPresetsForAgent(agentId: string): LaunchModePreset[] {
  return (
    LAUNCH_PRESETS_BY_AGENT[agentId] ?? [
      { id: 'default', label: '标准模式', shortLabel: '标准', description: '默认启动方式', args: [] },
      { id: 'yolo', label: 'YOLO 全自动', shortLabel: 'YOLO', description: '--yolo', args: ['--yolo'] },
    ]
  );
}

export function getModelPresetsForAgent(agentId: string): ModelPreset[] {
  return MODEL_PRESETS_BY_AGENT[agentId] ?? [{ id: 'default', label: '跟随默认模型', value: '' }];
}

export function detectLaunchPresetId(agentId: string, args: string[], storedPreset?: string): string {
  const presets = getLaunchPresetsForAgent(agentId);
  if (storedPreset && presets.some((p) => p.id === storedPreset)) {
    const matched = presets.find((p) => p.id === storedPreset);
    if (matched && JSON.stringify(matched.args) === JSON.stringify(args)) {
      return storedPreset;
    }
  }
  const exact = presets.find((p) => JSON.stringify(p.args) === JSON.stringify(args));
  return exact ? exact.id : 'custom';
}

export function formatLaunchSummary(agent: AgentProfileConfig): string {
  const presets = getLaunchPresetsForAgent(agent.id);
  const presetId = detectLaunchPresetId(agent.id, agent.defaultArgs, agent.defaultLaunchPreset);
  const preset = presets.find((p) => p.id === presetId);
  const modeText = preset ? preset.shortLabel : agent.defaultArgs.join(' ');
  const modelText = agent.defaultModel?.trim();
  if (modelText && modeText !== '标准') return `${modeText} · ${modelText}`;
  if (modelText) return modelText;
  return modeText;
}

export function formatModelLabel(agentId: string, model?: string): string {
  const trimmed = model?.trim();
  if (!trimmed) return '默认模型';
  const found = getModelPresetsForAgent(agentId).find((m) => m.value === trimmed);
  return found ? found.label : trimmed;
}
