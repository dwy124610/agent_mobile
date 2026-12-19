import { useEffect, useState } from 'react';
import { modelCatalogSchema, type AgentProfileConfig, type ModelCatalog } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';

export function useAgentModels(agent: AgentProfileConfig, open: boolean, accountSlotId?: string) {
  const host = useAgentMobileStore(s => s.activeHostId);
  const online = useAgentMobileStore(s => s.hostOnline);
  const call = useAgentMobileStore(s => s.callRpc);
  const dynamic = agent.isBuiltin && agent.command === agent.id &&
    ['codex', 'agy', 'opencode', 'claude', 'grok'].includes(agent.id);
  const [attempt, retry] = useState(0);
  const key = JSON.stringify([host, online, agent.id, accountSlotId, attempt]);
  const [result, setResult] = useState<{ key: string; data: ModelCatalog }>();
  useEffect(() => {
    if (!open || !dynamic || !online) return;
    let active = true;
    void call('agent.modelCatalog', { agentId: agent.id, accountSlotId, refresh: attempt > 0 })
      .then(r => modelCatalogSchema.parse(r))
      .catch((): ModelCatalog => ({ status: 'unavailable', choices: [] }))
      .then(data => { if (active) setResult({ key, data }); });
    return () => { active = false; };
  }, [key, open, dynamic, online, call, agent.id, accountSlotId, attempt]);
  const data = result?.key === key ? result.data : undefined;
  const choices = data?.choices ?? [];
  const presets = [{ id: 'default', label: '跟随默认模型', value: '' },
    ...choices.map(m => ({ id: m.id, label: m.label, value: m.id }))];
  return {
    dynamic, presets,
    loading: dynamic && online && !data,
    unavailable: dynamic && (!online || data?.status === 'unavailable'),
    refresh: () => retry(n => n + 1),
  };
}
