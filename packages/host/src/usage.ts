import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { QuotaWindowItem } from '@agent-mobile/protocol';

interface Usage {
  date: string;
  agent: 'claude' | 'codex';
  cwd: string;
  model: string;
  input: number;
  output: number;
  cached: number;
}
interface Report {
  events: Usage[];
  quota?: { at: number; windows: QuotaWindowItem[] };
}
export function dayKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
function count(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

async function parseSession(file: string, agent: Usage['agent'], modified: number) {
  const report: Report = { events: [] };
  const seen = new Map<string, number>();
  let cwd = basename(dirname(file));
  let model = 'unknown';
  let previousTotal = 0;
  const stream = createReadStream(file, { encoding: 'utf8' });
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (!/usage|rate_limits|session_meta|turn_context/.test(line)) continue;
      try {
        const obj = JSON.parse(line);
        const date = new Date(obj.timestamp ?? modified);
        if (!Number.isFinite(date.getTime())) continue;
        const payload = obj.payload;
        if (agent === 'codex' && (obj.type === 'session_meta' || obj.type === 'turn_context')) {
          if (typeof payload?.cwd === 'string') cwd = payload.cwd;
          if (typeof payload?.model === 'string') model = payload.model;
          continue;
        }
        if (agent === 'codex' && payload?.type !== 'token_count') continue;
        if (agent === 'codex' && payload.rate_limits) {
          const windows: QuotaWindowItem[] = [];
          for (const w of [payload.rate_limits.primary, payload.rate_limits.secondary]) {
            if (!w || typeof w.used_percent !== 'number') continue;
            const minutes = w.window_minutes;
            const key = minutes === 300 ? '5h' : minutes === 10080 ? 'weekly' : String(minutes) + 'm';
            windows.push({
              windowKey: key,
              label: key === '5h' ? '5 小时窗口' : key === 'weekly' ? '周窗口' : minutes + ' 分钟窗口',
              usedPercent: Math.min(100, count(w.used_percent)),
              resetsAt: w.resets_at ? new Date(w.resets_at * 1000).toISOString() : undefined,
            });
          }
          if (windows.length) report.quota = { at: date.getTime(), windows };
        }
        const usage = agent === 'claude' ? obj.message?.usage : payload.info?.last_token_usage;
        if (!usage) continue;
        const total = agent === 'codex' ? count(payload.info?.total_token_usage?.total_tokens) : 0;
        if (total && total === previousTotal) continue;
        previousTotal = total;
        const cached = agent === 'codex' ? count(usage.cached_input_tokens) : count(usage.cache_read_input_tokens);
        const input = agent === 'codex' ? Math.max(0, count(usage.input_tokens) - cached)
          : count(usage.input_tokens) + count(usage.cache_creation_input_tokens);
        const event = {
          date: dayKey(date), agent, input, output: count(usage.output_tokens), cached,
          cwd: typeof obj.cwd === 'string' ? obj.cwd : cwd,
          model: typeof obj.message?.model === 'string' ? obj.message.model : model,
        };
        const id = agent === 'claude' && obj.message?.id;
        const index = id && seen.get(id);
        if (typeof index === 'number') report.events[index] = event;
        else {
          if (id) seen.set(id, report.events.length);
          report.events.push(event);
        }
      } catch { /* The final JSONL record may still be in progress. */ }
    }
  } finally {
    stream.destroy();
  }
  return report;
}

// Keep only usage metadata. Never cache messages, prompts or raw JSONL lines.
export class UsageIndex {
  private readonly cache = new Map<string, { stamp: string; report: Promise<Report> }>();
  async collect(root: string, agent: Usage['agent'], cutoffMs: number) {
    const report: Report = { events: [] };
    const visit = async (dir: string, depth: number) => {
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const file = join(dir, entry.name);
        if (entry.isDirectory() && depth < 6) await visit(file, depth + 1);
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
        const info = await stat(file).catch(() => null);
        if (!info || info.mtimeMs < cutoffMs) continue;
        const stamp = info.size + ':' + info.mtimeMs;
        let cached = this.cache.get(file);
        if (cached?.stamp !== stamp) {
          cached = { stamp, report: parseSession(file, agent, info.mtimeMs) };
          if (this.cache.size >= 4096) this.cache.delete(this.cache.keys().next().value!);
          this.cache.set(file, cached);
        }
        try {
          const parsed = await cached.report;
          for (const event of parsed.events) report.events.push(event);
          if (parsed.quota && parsed.quota.at > (report.quota?.at ?? 0)) report.quota = parsed.quota;
        } catch {
          this.cache.delete(file);
        }
      }
    };
    await visit(root, 0);
    return report;
  }
}
