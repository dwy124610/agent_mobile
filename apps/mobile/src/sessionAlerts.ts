import type { AgentTurnActivity, HistoricalSessionEntry, SessionStatus } from '@agent-mobile/protocol';

export type SessionAlertKind = 'completed' | 'waiting' | 'interrupted';

export type SessionAlert = {
  id: string;
  kind: SessionAlertKind;
  source: 'desktop' | 'mobile';
  agentId?: string;
  sessionId?: string;
  observationId?: string;
  resumeId?: string;
  title?: string;
  createdAt?: number;
};

export function evaluateMobileSessionAlert(input: {
  hostId: string;
  agentId: string;
  sessionId: string;
  title?: string;
  prevStatus?: SessionStatus;
  nextStatus: SessionStatus;
  hasPendingApproval?: boolean;
  exitCode?: number;
  now?: number;
}): SessionAlert | null {
  const { hostId, agentId, sessionId, title, prevStatus, nextStatus, hasPendingApproval, exitCode, now = Date.now() } = input;
  if (!agentId || agentId === 'shell' || prevStatus === nextStatus) return null;
  if (nextStatus === 'waiting_input') {
    return {
      id: `${hostId}:mobile:waiting:${sessionId}:${now}`,
      kind: 'waiting',
      source: 'mobile',
      agentId,
      sessionId,
      title,
      createdAt: now,
    };
  }
  if (prevStatus === 'working' && nextStatus === 'idle' && !hasPendingApproval) {
    return {
      id: `${hostId}:mobile:completed:${sessionId}:${now}`,
      kind: 'completed',
      source: 'mobile',
      agentId,
      sessionId,
      title,
      createdAt: now,
    };
  }
  if (nextStatus === 'exited' && (exitCode ?? 0) !== 0) {
    return {
      id: `${hostId}:mobile:interrupted:${sessionId}:${exitCode}`,
      kind: 'interrupted',
      source: 'mobile',
      agentId,
      sessionId,
      title,
      createdAt: now,
    };
  }
  return null;
}

export class SessionAlertGate {
  private sample = new Map<string, AgentTurnActivity>();
  private scope = '';
  private sampledAt = 0;
  private seen = new Set<string>();

  reset() {
    this.sample.clear();
    this.scope = '';
    this.sampledAt = 0;
  }

  accept(alert: SessionAlert): boolean {
    if (this.seen.has(alert.id)) return false;
    this.seen.add(alert.id);
    if (this.seen.size > 240) this.seen.delete(this.seen.values().next().value!);
    return true;
  }

  ingest(scope: string, rows: readonly HistoricalSessionEntry[], now = Date.now()): SessionAlert[] {
    const hasBaseline = this.scope === scope && now >= this.sampledAt && now - this.sampledAt < 120_000;
    const sample = new Map<string, AgentTurnActivity>();
    const alerts: SessionAlert[] = [];
    for (const row of rows) {
      const next = row.agentActivity;
      if (!row.externallyActive || !next) continue;
      const session = row.resumeId + ':' + (row.observationId ?? 'local');
      sample.set(session, next);
      if (!hasBaseline || !next.eventId) continue;
      const prior = this.sample.get(session);
      if (!prior || !prior.observedAt || next.observedAt <= prior.observedAt) continue;
      const alertKind: SessionAlertKind | null =
        next.state === 'completed' || next.state === 'waiting' || next.state === 'interrupted'
          ? next.state
          : next.state === 'ready' && prior.state === 'running'
            ? 'completed'
            : null;
      if (!alertKind) continue;
      const validTransition =
        alertKind === 'completed'
          ? prior.state === 'running'
          : alertKind === 'waiting'
            ? prior.state !== 'waiting' || prior.eventId !== next.eventId
            : prior.state === 'running' || prior.state === 'waiting';
      if (!validTransition) continue;
      const alert: SessionAlert = {
        id: scope.split('/')[0] + ':' + next.eventId,
        kind: alertKind,
        source: 'desktop',
        agentId: row.agentId,
        observationId: row.observationId,
        resumeId: row.resumeId,
        title: row.title,
        createdAt: now,
      };
      if (this.accept(alert)) alerts.push(alert);
    }
    this.sample = sample;
    this.scope = scope;
    this.sampledAt = now;
    return alerts;
  }
}
