import {
  copyFileSync,
  existsSync,
  mkdirSync,
  chmodSync,
  symlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { dayKey, UsageIndex } from './usage';
import { randomId } from '@agent-mobile/protocol';
import type {
  AccountPoolPolicy,
  AgentAccountSlot,
  UsageAnalyticsOverview,
  UsagePeriod,
  UsageQuery,
} from '@agent-mobile/protocol';
import type { HostDirectories, HostPersistedState, StoredAccountSecret } from './paths';

function trySymlinkShared(src: string, dst: string): void {
  try {
    if (existsSync(src) && !existsSync(dst)) {
      symlinkSync(src, dst);
    }
  } catch {
    // 忽略已存在或跨设备软链警告
  }
}

/**
 * 参考 stablyai/orca 的多账号免登热切 (Hot-Swap) 与按会话独立绑号引擎：
 * 为每个账号建立独立隔离配置目录，按会话注入 CLAUDE_CONFIG_DIR / CODEX_HOME，实现零重登切号与多会话多账号并发。
 */
export class AccountAndQuotaManager {
  private readonly dirs: HostDirectories;
  private readonly state: HostPersistedState;
  private readonly saveState: () => void;

  private readonly usage = new UsageIndex();
  private usageSnapshotCache?: {
    collectedAt: number;
    events: Array<{ date: string; agent: 'claude' | 'codex'; cwd: string; model: string; input: number; output: number; cached: number }>;
  };
  private usageSnapshotInFlight?: Promise<Array<{ date: string; agent: 'claude' | 'codex'; cwd: string; model: string; input: number; output: number; cached: number }>>;

  constructor(dirs: HostDirectories, state: HostPersistedState, saveState: () => void, private readonly home = homedir()) {
    this.dirs = dirs;
    this.state = state;
    this.saveState = saveState;
    // Quota windows are live telemetry. Ignore estimates persisted by older builds.
    for (const account of this.state.accounts) account.quotaWindows = [];
    this.bootstrapDefaultSystemAccounts();
  }

  private bootstrapDefaultSystemAccounts(): void {
    const home = this.home;
    const candidates: Array<{ agentId: string; checkPath: string; label: string }> = [
      { agentId: 'claude', checkPath: join(home, '.claude'), label: '系统默认 Claude 账号' },
      { agentId: 'codex', checkPath: join(home, '.codex'), label: '系统默认 Codex 账号' },
      { agentId: 'opencode', checkPath: join(home, '.config', 'opencode'), label: '系统默认 OpenCode 账号' },
    ];
    let changed = false;
    for (const c of candidates) {
      const hasAny = this.state.accounts.some((a) => a.agentId === c.agentId);
      if (!hasAny && existsSync(c.checkPath)) {
        const slotId = `${c.agentId}_sys_default`;
        this.state.accounts.push({
          slotId,
          agentId: c.agentId,
          label: c.label,
          authType: 'isolated_cli_profile',
          accountHint: c.checkPath.replace(home, '~'),
          isDefaultActive: true,
          enabledInAutoPool: true,
          poolPriority: 1,
          healthStatus: 'ok',
          pinnedSessionCount: 0,
          quotaWindows: [],
        });
        changed = true;
      }
    }
    if (changed) this.saveState();
  }

  importCurrentSystemAuth(agentId: string, label: string): AgentAccountSlot {
    const home = this.home;
    if (agentId !== 'claude' && agentId !== 'codex') throw new Error('仅支持导入 Claude 和 Codex 文件凭证');
    const authPath = agentId === 'claude' ? join(home, '.claude', '.credentials.json') : join(home, '.codex', 'auth.json');
    if (!existsSync(authPath)) throw new Error('未检测到可复制的文件凭证，系统钥匙串登录请使用默认账号');
    const slotId = `${agentId}_${randomId().slice(0, 8)}`;
    const slotDir = join(this.dirs.accountsDir, agentId, slotId);
    mkdirSync(slotDir, { recursive: true, mode: 0o700 });
    const copyPrivate = (src: string, dst: string) => {
      copyFileSync(src, dst);
      chmodSync(dst, 0o600);
    };

    if (agentId === 'claude') {
      const sysClaudeDir = join(home, '.claude');
      const sysClaudeJson = join(home, '.claude.json');
      if (existsSync(sysClaudeJson)) {
        copyPrivate(sysClaudeJson, join(slotDir, '.claude.json'));
      }
      if (existsSync(join(sysClaudeDir, '.credentials.json'))) {
        copyPrivate(join(sysClaudeDir, '.credentials.json'), join(slotDir, '.credentials.json'));
      }
      trySymlinkShared(join(sysClaudeDir, 'skills'), join(slotDir, 'skills'));
      trySymlinkShared(join(sysClaudeDir, 'CLAUDE.md'), join(slotDir, 'CLAUDE.md'));
    } else if (agentId === 'codex') {
      const sysCodexDir = join(home, '.codex');
      if (existsSync(join(sysCodexDir, 'auth.json'))) {
        copyPrivate(join(sysCodexDir, 'auth.json'), join(slotDir, 'auth.json'));
      }
      if (existsSync(join(sysCodexDir, 'config.toml'))) {
        copyPrivate(join(sysCodexDir, 'config.toml'), join(slotDir, 'config.toml'));
      }
      trySymlinkShared(join(sysCodexDir, 'skills'), join(slotDir, 'skills'));
    }

    const isFirst = !this.state.accounts.some((a) => a.agentId === agentId);
    const priority = this.state.accounts.filter((a) => a.agentId === agentId).length + 1;
    const slot: AgentAccountSlot = {
      slotId,
      agentId,
      label,
      authType: 'isolated_cli_profile',
      accountHint: `隔离槽位 #${priority}`,
      isDefaultActive: isFirst,
      enabledInAutoPool: true,
      poolPriority: priority,
      healthStatus: 'ok',
      pinnedSessionCount: 0,
      quotaWindows: [],
    };
    this.state.accounts.push(slot);
    this.state.accountSecrets.push({ slotId, agentId, profileDir: slotDir });
    this.saveState();
    return slot;
  }

  addApiKeySlot(agentId: string, label: string, apiKey: string, baseUrl?: string): AgentAccountSlot {
    const slotId = `${agentId}_key_${randomId().slice(0, 8)}`;
    if (!['claude', 'codex', 'grok'].includes(agentId) || !apiKey.trim()) throw new Error('此 Agent 不支持 API Key 槽位或密钥为空');
    const masked =
      apiKey.length > 8 ? `${apiKey.slice(0, 4)}****${apiKey.slice(-4)}` : '****';
    const isFirst = !this.state.accounts.some((a) => a.agentId === agentId);
    const priority = this.state.accounts.filter((a) => a.agentId === agentId).length + 1;

    const slot: AgentAccountSlot = {
      slotId,
      agentId,
      label,
      authType: 'api_key_env',
      accountHint: masked,
      baseUrl: baseUrl?.trim() || undefined,
      isDefaultActive: isFirst,
      enabledInAutoPool: true,
      poolPriority: priority,
      healthStatus: 'ok',
      pinnedSessionCount: 0,
      quotaWindows: [],
    };
    this.state.accounts.push(slot);
    this.state.accountSecrets.push({
      slotId,
      agentId,
      apiKey: apiKey.trim(),
      baseUrl: baseUrl?.trim() || undefined,
    });
    this.saveState();
    return slot;
  }

  removeSlot(slotId: string): void {
    const target = this.state.accounts.find((a) => a.slotId === slotId);
    this.state.accounts = this.state.accounts.filter((a) => a.slotId !== slotId);
    this.state.accountSecrets = this.state.accountSecrets.filter((s) => s.slotId !== slotId);
    if (target?.isDefaultActive) {
      const next = this.state.accounts.find((a) => a.agentId === target.agentId);
      if (next) next.isDefaultActive = true;
    }
    this.saveState();
  }

  hotSwapDefault(agentId: string, slotId: string): AgentAccountSlot {
    const target = this.state.accounts.find((a) => a.agentId === agentId && a.slotId === slotId);
    if (!target) throw new Error(`未找到账号槽位: ${slotId}`);
    for (const acc of this.state.accounts) {
      if (acc.agentId === agentId) {
        acc.isDefaultActive = acc.slotId === slotId;
      }
    }
    this.saveState();
    return target;
  }

  setPoolPolicy(agentId: string, autoFallbackOnLimit: boolean, orderedSlotIds: string[]): AccountPoolPolicy {
    const policy: AccountPoolPolicy = { agentId, autoFallbackOnLimit, orderedSlotIds };
    const idx = this.state.poolPolicies.findIndex((p) => p.agentId === agentId);
    if (idx >= 0) this.state.poolPolicies[idx] = policy;
    else this.state.poolPolicies.push(policy);

    orderedSlotIds.forEach((id, index) => {
      const slot = this.state.accounts.find((a) => a.slotId === id);
      if (slot && slot.agentId === agentId) slot.poolPriority = index + 1;
    });
    this.saveState();
    return policy;
  }

  resolveSlotForSession(agentId: string, requestedSlotId?: string): {
    slot?: AgentAccountSlot;
    env: Record<string, string>;
  } {
    const slot = requestedSlotId
      ? this.state.accounts.find((a) => a.slotId === requestedSlotId && a.agentId === agentId)
      : this.state.accounts.find((a) => a.agentId === agentId && a.isDefaultActive);
    if (requestedSlotId && !slot) throw new Error('账号不存在或不属于所选 Agent');
    if (!slot) return { env: {} };

    const secret: StoredAccountSecret | undefined = this.state.accountSecrets.find(
      (s) => s.slotId === slot.slotId,
    );
    const env: Record<string, string> = {
      AM_ACCOUNT_SLOT_ID: slot.slotId,
      AM_ACCOUNT_LABEL: slot.label,
    };

    if (slot.authType === 'isolated_cli_profile' && secret?.profileDir) {
      if (agentId === 'claude') env.CLAUDE_CONFIG_DIR = secret.profileDir;
      else if (agentId === 'codex') env.CODEX_HOME = secret.profileDir;
      else if (agentId === 'opencode') env.XDG_CONFIG_HOME = secret.profileDir;
    } else if (slot.authType === 'api_key_env' && secret?.apiKey) {
      if (agentId === 'claude') {
        env.ANTHROPIC_API_KEY = secret.apiKey;
        if (secret.baseUrl) env.ANTHROPIC_BASE_URL = secret.baseUrl;
      } else if (agentId === 'codex') {
        env.OPENAI_API_KEY = secret.apiKey;
        if (secret.baseUrl) env.OPENAI_BASE_URL = secret.baseUrl;
      } else if (agentId === 'grok') {
        env.XAI_API_KEY = secret.apiKey;
      }
    }
    return { slot, env };
  }

  pickNextHealthyFallbackSlot(agentId: string, exhaustedSlotId?: string): AgentAccountSlot | undefined {
    const policy = this.state.poolPolicies.find((p) => p.agentId === agentId);
    if (!policy?.autoFallbackOnLimit) return undefined;
    const candidates = this.state.accounts
      .filter(
        (a) =>
          a.agentId === agentId &&
          a.enabledInAutoPool &&
          a.slotId !== exhaustedSlotId &&
          a.healthStatus !== 'rate_limited' &&
          a.healthStatus !== 'auth_expired',
      )
      .sort((a, b) => a.poolPriority - b.poolPriority);
    return candidates[0];
  }

  // Change only the default for subsequent sessions. An existing process is
  // always pinned to its original environment until an explicit handoff.
  markRateLimited(agentId: string, slotId: string): boolean {
    const slot = this.state.accounts.find((a) => a.slotId === slotId && a.agentId === agentId);
    if (!slot || slot.healthStatus === 'rate_limited') return false;
    slot.healthStatus = 'rate_limited';
    slot.cooldownUntil = slot.quotaWindows.find((w) => w.usedPercent >= 100)?.resetsAt;
    const next = slot.isDefaultActive && this.pickNextHealthyFallbackSlot(agentId, slotId);
    if (next) this.hotSwapDefault(agentId, next.slotId);
    else this.saveState();
    return true;
  }

  probeSlot(slotId: string): { ok: boolean; latencyMs: number; slot: AgentAccountSlot } {
    const start = performance.now();
    const slot = this.state.accounts.find((a) => a.slotId === slotId);
    if (!slot) throw new Error(`账号不存在: ${slotId}`);
    const secret = this.state.accountSecrets.find((s) => s.slotId === slotId);
    let ok = Boolean(slot.accountHint && existsSync(slot.accountHint.replace(/^~/, this.home)));
    if (slot.authType === 'isolated_cli_profile' && secret?.profileDir) {
      ok = existsSync(secret.profileDir);
    } else if (slot.authType === 'api_key_env') {
      ok = Boolean(secret?.apiKey);
    }
    const latencyMs = Math.round(performance.now() - start);
    slot.lastProbeLatencyMs = latencyMs;
    if (!ok) slot.healthStatus = 'auth_expired';
    else if (slot.healthStatus === 'auth_expired') slot.healthStatus = 'ok';
    this.saveState();
    return { ok, latencyMs, slot };
  }

  invalidateUsageCache(): void {
    this.usageSnapshotCache = undefined;
  }

  private async collectAllRecentUsageEvents(forceRefresh = false) {
    const CACHE_TTL_MS = 15_000;
    if (!forceRefresh && this.usageSnapshotCache && Date.now() - this.usageSnapshotCache.collectedAt < CACHE_TTL_MS) {
      return this.usageSnapshotCache.events;
    }
    if (!forceRefresh && this.usageSnapshotInFlight) {
      return this.usageSnapshotInFlight;
    }

    const task = (async () => {
      const now = new Date();
      const cutoff30dMs = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29).getTime();
      const tasks: Array<Promise<Array<{ date: string; agent: 'claude' | 'codex'; cwd: string; model: string; input: number; output: number; cached: number }>>> = [];

      for (const agent of ['claude', 'codex'] as const) {
        const dirs = new Map([[join(this.home, '.' + agent), agent + '_sys_default']]);
        for (const secret of this.state.accountSecrets) {
          if (secret.agentId === agent && secret.profileDir) dirs.set(secret.profileDir, secret.slotId);
        }
        for (const [dir, slotId] of dirs) {
          const root = join(dir, agent === 'codex' ? 'sessions' : 'projects');
          tasks.push(
            this.usage.collect(root, agent, cutoff30dMs).then(({ events, quota }) => {
              const slot = this.state.accounts.find((item) => item.slotId === slotId);
              if (slot) {
                slot.quotaWindows = (quota?.windows ?? []).filter((w) => !w.resetsAt || Date.parse(w.resetsAt) > Date.now());
                if (slot.quotaWindows.some((w) => w.usedPercent >= 100)) this.markRateLimited(agent, slotId);
                else if (slot.healthStatus === 'rate_limited' && (slot.quotaWindows.length ||
                  (slot.cooldownUntil && Date.parse(slot.cooldownUntil) < Date.now()))) {
                  slot.healthStatus = 'ok';
                  slot.cooldownUntil = undefined;
                  this.saveState();
                }
              }
              return events;
            }),
          );
        }
      }

      const nested = await Promise.all(tasks);
      const merged = nested.flat();
      this.usageSnapshotCache = { collectedAt: Date.now(), events: merged };
      return merged;
    })().finally(() => {
      if (this.usageSnapshotInFlight === task) this.usageSnapshotInFlight = undefined;
    });

    this.usageSnapshotInFlight = task;
    return task;
  }

  // Historical queries never update the current quota windows or switch accounts.
  async queryUsage(query: UsageQuery): Promise<UsageAnalyticsOverview> {
    const now = new Date();
    const offset = query.period === 'today' ? 0 : query.period === '7d' ? 6 : 29;
    // Custom dates include restored archives even if their original timestamp is old.
    const cutoff = query.period === 'custom'
      ? -Infinity
      : new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset).getTime() - 3_600_000;
    const tasks = [];
    for (const agent of ['codex', 'claude'] as const) {
      if (query.agent && query.agent !== agent) continue;
      const dirs = new Set([join(this.home, '.' + agent)]);
      for (const secret of this.state.accountSecrets) {
        if (secret.agentId === agent && secret.profileDir) dirs.add(secret.profileDir);
      }
      for (const dir of dirs) {
        for (const folder of agent === 'codex' ? ['sessions', 'archived_sessions'] : ['projects']) {
          tasks.push(this.usage.collect(join(dir, folder), agent, cutoff));
        }
      }
    }
    const reports = await Promise.all(tasks);
    return this.aggregateUsage(query, reports.flatMap(r => r.events));
  }

  async computeUsageAnalytics(period: UsagePeriod, selectedDate?: string, forceRefresh = false): Promise<UsageAnalyticsOverview> {
    return this.aggregateUsage({ period, selectedDate }, await this.collectAllRecentUsageEvents(forceRefresh));
  }

  private aggregateUsage(query: UsageQuery, allEvents: Awaited<ReturnType<UsageIndex['collect']>>['events']): UsageAnalyticsOverview {
    const { period, selectedDate } = query;
    const now = new Date();
    const offset = period === 'today' ? 0 : period === '7d' ? 6 : 29;
    const start = query.start ?? dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset));
    const end = query.end ?? dayKey(now);
    // Keys already represent host calendar days. Iterate in UTC to avoid DST jumps.
    const from = Date.parse(start + 'T00:00:00Z');
    const until = Date.parse(end + 'T00:00:00Z');
    const dayKeys: string[] = [];
    if (until - from > 3660 * 86400000) {
      // Avoid exceeding the relay frame limit with decades of empty days.
      dayKeys.push(...new Set(allEvents.filter(e => e.date >= start && e.date <= end).map(e => e.date)));
      dayKeys.sort();
    } else {
      for (let t = from; t <= until; t += 86400000) dayKeys.push(new Date(t).toISOString().slice(0, 10));
    }

    const dailyMap = new Map<
      string,
      { totalTokens: number; cacheReadTokens: number; equivalentCostUsd: number; turns: number }
    >();
    for (const k of dayKeys) {
      dailyMap.set(k, { totalTokens: 0, cacheReadTokens: 0, equivalentCostUsd: 0, turns: 0 });
    }

    const agentAgg = new Map<string, { tokens: number; costUsd: number }>();
    const projAgg = new Map<string, { projectName: string; cwd: string; tokens: number; costUsd: number }>();
    const modelAgg = new Map<string, { tokens: number; costUsd: number }>();

    let totalTurns = 0;
    let totalIn = 0;
    let totalOut = 0;
    let totalCache = 0;
    let totalCost = 0;

    const recordEvent = (
      dateStr: string,
      agentId: string,
      projectCwd: string,
      model: string,
      inTok: number,
      outTok: number,
      cacheTok: number,
    ) => {
      const dayBucket = dailyMap.get(dateStr);
      if (!dayBucket) return;
      const sumTok = inTok + outTok + cacheTok;
      // 等价 API 公开均价估算: Input $3/1M, Output $15/1M, Cache Read $0.30/1M
      const cost = (inTok * 3 + outTok * 15 + cacheTok * 0.3) / 1_000_000;
      dayBucket.totalTokens += sumTok;
      dayBucket.cacheReadTokens += cacheTok;
      dayBucket.equivalentCostUsd += cost;
      dayBucket.turns += 1;
      if (selectedDate && dateStr !== selectedDate) return;

      totalTurns += 1;
      totalIn += inTok;
      totalOut += outTok;
      totalCache += cacheTok;
      totalCost += cost;

      const ag = agentAgg.get(agentId) ?? { tokens: 0, costUsd: 0 };
      ag.tokens += sumTok;
      ag.costUsd += cost;
      agentAgg.set(agentId, ag);

      const projName = basename(projectCwd) || projectCwd;
      const pr = projAgg.get(projectCwd) ?? { projectName: projName, cwd: projectCwd, tokens: 0, costUsd: 0 };
      pr.tokens += sumTok;
      pr.costUsd += cost;
      projAgg.set(projectCwd, pr);

      const md = modelAgg.get(model) ?? { tokens: 0, costUsd: 0 };
      md.tokens += sumTok;
      md.costUsd += cost;
      modelAgg.set(model, md);
    };

    const availableModels = new Set<string>();
    for (const event of allEvents) {
      if (!dailyMap.has(event.date) || (query.agent && event.agent !== query.agent)) continue;
      availableModels.add(event.model);
      if (query.model && query.model !== event.model) continue;
      recordEvent(event.date, event.agent, event.cwd, event.model, event.input, event.output, event.cached);
    }

    const totalPromptSide = totalIn + totalCache;
    const cacheHitRatePercent =
      totalPromptSide > 0 ? Math.round((totalCache / totalPromptSide) * 1000) / 10 : 0;
    const grandTotalTokens = totalIn + totalOut + totalCache;

    return {
      period,
      availableModels: [...availableModels].sort(),
      selectedDate,
      totals: {
        turns: totalTurns,
        inputTokens: totalIn,
        outputTokens: totalOut,
        cacheReadTokens: totalCache,
        cacheHitRatePercent,
        equivalentCostUsd: Math.round(totalCost * 100) / 100,
      },
      dailyBars: dayKeys.map((date) => {
        const b = dailyMap.get(date)!;
        return {
          date,
          totalTokens: b.totalTokens,
          cacheReadTokens: b.cacheReadTokens,
          equivalentCostUsd: Math.round(b.equivalentCostUsd * 100) / 100,
          turns: b.turns,
        };
      }),
      byAgent: Array.from(agentAgg.entries())
        .map(([agentId, v]) => ({
          agentId,
          displayName:
            this.state.agents.find((a) => a.id === agentId)?.displayName ?? agentId.toUpperCase(),
          tokens: v.tokens,
          costUsd: Math.round(v.costUsd * 100) / 100,
          sharePercent:
            grandTotalTokens > 0 ? Math.round((v.tokens / grandTotalTokens) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.tokens - a.tokens),
      byProject: Array.from(projAgg.values())
        .map((p) => ({ ...p, costUsd: Math.round(p.costUsd * 100) / 100 }))
        .sort((a, b) => b.tokens - a.tokens)
        .slice(0, 10),
      byModel: Array.from(modelAgg.entries())
        .map(([model, v]) => ({
          model,
          tokens: v.tokens,
          costUsd: Math.round(v.costUsd * 100) / 100,
        }))
        .sort((a, b) => b.tokens - a.tokens)
        .slice(0, 10),
    };
  }
}
