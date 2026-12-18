import type { AgentTurnActivity, HistoricalSessionEntry } from '@agent-mobile/protocol';

export type SessionAlert = { id: string; kind: 'completed' | 'interrupted'; source: 'desktop' | 'mobile' };

export class SessionAlertGate {
  private sample = new Map<string, AgentTurnActivity>();
  private scope = '';
  private sampledAt = 0;
  private seen = new Set<string>();

  reset() { this.sample.clear(); this.scope = ''; this.sampledAt = 0; }

  accept(alert: SessionAlert): boolean {
    if (this.seen.has(alert.id)) return false;
    this.seen.add(alert.id);
    if (this.seen.size > 240) this.seen.delete(this.seen.values().next().value!);
    return true;
  }

  ingest(scope: string, rows: readonly HistoricalSessionEntry[], now = Date.now()): SessionAlert[] {
    const hasBaseline = this.scope === scope && now >= this.sampledAt && now - this.sampledAt < 16_000;
    const sample = new Map<string, AgentTurnActivity>();
    const alerts: SessionAlert[] = [];
    for (const row of rows) {
      const next = row.agentActivity;
      if (!row.externallyActive || !row.observationId || !next) continue;
      const session = row.resumeId + ':' + row.observationId;
      sample.set(session, next);
      if (!hasBaseline || !next.eventId || (next.state !== 'completed' && next.state !== 'interrupted')) continue;
      const prior = this.sample.get(session);
      if (!prior || prior.state !== 'running' || !prior.observedAt || next.observedAt <= prior.observedAt) continue;
      const alert: SessionAlert = { id: scope.split('/')[0] + ':' + next.eventId, kind: next.state, source: 'desktop' };
      if (this.accept(alert)) alerts.push(alert);
    }
    this.sample = sample;
    this.scope = scope;
    this.sampledAt = now;
    return alerts;
  }
}
