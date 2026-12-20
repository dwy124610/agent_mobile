import type { HistoricalSessionEntry, TerminalSessionSummary } from '@agent-mobile/protocol';
import type { AppIconName } from './components/AppIcons';
import type { UiColors } from './palettes';

export type SessionVisualKind = 'waiting' | 'interrupted' | 'completed' | 'running' | 'ready' | 'unknown';
export type AttentionKind = 'waiting' | 'interrupted' | 'completed';

export type AttentionTarget =
  | { source: 'mobile'; agentId: string; sessionId: string }
  | { source: 'desktop'; agentId: string; resumeId: string; observationId?: string };

export interface AttentionSummary {
  waiting: number;
  interrupted: number;
  completed: number;
  total: number;
  highest: AttentionKind | null;
  firstTarget: Partial<Record<AttentionKind, AttentionTarget>>;
}

export interface StatusVisualMeta {
  kind: SessionVisualKind;
  label: string;
  shortLabel: string;
  color: string;
  softBg: string;
  icon: AppIconName | null;
  pulse: boolean;
  accentBar: boolean;
}

export function isVisibleMobileSession(sess: TerminalSessionSummary): boolean {
  return sess.status !== 'exited' || (sess.exitCode ?? 0) !== 0;
}

export function getMobileSessionKind(
  sess: TerminalSessionSummary,
  completedIds: Readonly<Record<string, boolean>>,
): SessionVisualKind {
  if (sess.status === 'waiting_input') return 'waiting';
  if (sess.status === 'exited') return (sess.exitCode ?? 0) !== 0 ? 'interrupted' : 'unknown';
  if (sess.status === 'working') return 'running';
  if (sess.status === 'idle') return completedIds[sess.sessionId] ? 'completed' : 'ready';
  return 'unknown';
}

export function getDesktopSessionKind(entry: HistoricalSessionEntry): SessionVisualKind {
  return entry.agentActivity?.state ?? 'unknown';
}

const SORT_WEIGHT: Record<SessionVisualKind, number> = {
  waiting: 0,
  interrupted: 1,
  completed: 2,
  running: 3,
  ready: 4,
  unknown: 5,
};

export function sessionSortWeight(kind: SessionVisualKind): number {
  return SORT_WEIGHT[kind];
}

export function getStatusVisualMeta(
  kind: SessionVisualKind,
  ui: UiColors,
  opts?: { exitCode?: number; origin?: 'mobile' | 'desktop' },
): StatusVisualMeta {
  switch (kind) {
    case 'waiting':
      return {
        kind,
        label: opts?.origin === 'desktop' ? '待用户审核' : '待审核',
        shortLabel: '待审核',
        color: ui.warning,
        softBg: ui.warningSoft,
        icon: 'alertTriangle',
        pulse: true,
        accentBar: true,
      };
    case 'interrupted':
      return {
        kind,
        label: opts?.exitCode ? `异常 · 退出码 ${opts.exitCode}` : '异常中断',
        shortLabel: '异常',
        color: ui.danger,
        softBg: ui.dangerSoft,
        icon: 'alertCircle',
        pulse: false,
        accentBar: true,
      };
    case 'completed':
      return {
        kind,
        label: opts?.origin === 'desktop' ? '已完成一轮' : '已完成',
        shortLabel: '已完成',
        color: ui.success,
        softBg: ui.successSoft,
        icon: 'checkCircle',
        pulse: false,
        accentBar: true,
      };
    case 'running':
      return {
        kind,
        label: '执行中',
        shortLabel: '执行中',
        color: ui.primary,
        softBg: ui.primarySoft,
        icon: null,
        pulse: true,
        accentBar: false,
      };
    case 'ready':
      return {
        kind,
        label: opts?.origin === 'desktop' ? '待输入' : '终端就绪',
        shortLabel: '就绪',
        color: ui.textSecondary,
        softBg: ui.surfaceElevated,
        icon: null,
        pulse: false,
        accentBar: false,
      };
    default:
      return {
        kind: 'unknown',
        label: '状态未知',
        shortLabel: '未知',
        color: ui.textMuted,
        softBg: ui.surfaceElevated,
        icon: null,
        pulse: false,
        accentBar: false,
      };
  }
}

export function summarizeAttentionCounts(
  sessions: readonly TerminalSessionSummary[],
  historyByAgent: Readonly<Record<string, readonly HistoricalSessionEntry[]>>,
  completedIds: Readonly<Record<string, boolean>>,
  filterAgentId?: string,
  hostOnline = true,
): AttentionSummary {
  const counts: Record<AttentionKind, number> = { waiting: 0, interrupted: 0, completed: 0 };
  const firstTarget: Partial<Record<AttentionKind, AttentionTarget>> = {};
  const activeResumeIds = new Set<string>();

  for (const sess of sessions) {
    if (sess.agentId === 'shell') continue;
    if (filterAgentId && sess.agentId !== filterAgentId) continue;
    if (!isVisibleMobileSession(sess)) continue;
    if (sess.resumeToken) activeResumeIds.add(sess.resumeToken);
    const kind = getMobileSessionKind(sess, completedIds);
    if (kind === 'waiting' || kind === 'interrupted' || kind === 'completed') {
      counts[kind] += 1;
      if (!firstTarget[kind]) {
        firstTarget[kind] = { source: 'mobile', agentId: sess.agentId, sessionId: sess.sessionId };
      }
    }
  }

  if (hostOnline) {
    for (const [agentId, rows] of Object.entries(historyByAgent)) {
      if (filterAgentId && agentId !== filterAgentId) continue;
      for (const row of rows) {
        if (!row.externallyActive || activeResumeIds.has(row.resumeId)) continue;
        const kind = getDesktopSessionKind(row);
        if (kind === 'waiting' || kind === 'interrupted' || kind === 'completed') {
          counts[kind] += 1;
          if (!firstTarget[kind]) {
            firstTarget[kind] = {
              source: 'desktop',
              agentId: row.agentId || agentId,
              resumeId: row.resumeId,
              observationId: row.observationId,
            };
          }
        }
      }
    }
  }

  const total = counts.waiting + counts.interrupted + counts.completed;
  const highest: AttentionKind | null =
    counts.interrupted > 0 ? 'interrupted' : counts.waiting > 0 ? 'waiting' : counts.completed > 0 ? 'completed' : null;
  return { ...counts, total, highest, firstTarget };
}

export function formatAttentionNote(summary: Pick<AttentionSummary, 'interrupted' | 'waiting' | 'completed'>): string | undefined {
  const parts: string[] = [];
  if (summary.interrupted > 0) parts.push(`${summary.interrupted} 异常`);
  if (summary.waiting > 0) parts.push(`${summary.waiting} 待审核`);
  if (summary.completed > 0) parts.push(`${summary.completed} 已完成`);
  return parts.length ? parts.join(' · ') : undefined;
}
