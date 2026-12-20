import { open, readdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { cleanModelId, type QuotaWindowItem } from '@agent-mobile/protocol';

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

const CHUNK_SIZE = 256 * 1024;
const NL = 10;
const CR = 13;
const CLAUDE_NEEDLES = [Buffer.from('"usage"')];
const CODEX_NEEDLES = [
  Buffer.from('"token_count"'),
  Buffer.from('"session_meta"'),
  Buffer.from('"turn_context"'),
];

function bufferHasNeedle(buf: Buffer, needles: readonly Buffer[]) {
  for (let i = 0; i < needles.length; i++) {
    if (buf.indexOf(needles[i]!) !== -1) return true;
  }
  return false;
}

async function parseSession(file: string, agent: Usage['agent'], modified: number) {
  const report: Report = { events: [] };
  const seen = new Map<string, number>();
  let cwd = basename(dirname(file));
  let model = 'unknown';
  let previousTotal = 0;
  const needles = agent === 'claude' ? CLAUDE_NEEDLES : CODEX_NEEDLES;

  const processLine = (raw: Buffer) => {
    const end = raw.length > 0 && raw[raw.length - 1] === CR ? raw.length - 1 : raw.length;
    if (end === 0) return;
    const buf = end === raw.length ? raw : raw.subarray(0, end);
    if (!bufferHasNeedle(buf, needles)) return;
    try {
      const obj = JSON.parse(buf.toString('utf8'));
      const date = new Date(obj.timestamp ?? modified);
      if (!Number.isFinite(date.getTime())) return;
      const payload = obj.payload;
      if (agent === 'codex' && (obj.type === 'session_meta' || obj.type === 'turn_context')) {
        if (typeof payload?.cwd === 'string') cwd = payload.cwd;
        if (typeof payload?.model === 'string') model = payload.model;
        return;
      }
      if (agent === 'codex' && payload?.type !== 'token_count') return;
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
      if (!usage) return;
      const total = agent === 'codex' ? count(payload.info?.total_token_usage?.total_tokens) : 0;
      if (total && total === previousTotal) return;
      previousTotal = total;
      const cached = agent === 'codex' ? count(usage.cached_input_tokens) : count(usage.cache_read_input_tokens);
      const input = agent === 'codex' ? Math.max(0, count(usage.input_tokens) - cached)
        : count(usage.input_tokens) + count(usage.cache_creation_input_tokens);
      const event = {
        date: dayKey(date), agent, input, output: count(usage.output_tokens), cached,
        cwd: typeof obj.cwd === 'string' ? obj.cwd : cwd,
        model: cleanModelId(obj.message?.model ?? model) ?? 'unknown',
      };
      const id = agent === 'claude' && obj.message?.id;
      const index = id && seen.get(id);
      if (typeof index === 'number') report.events[index] = event;
      else {
        if (id) seen.set(id, report.events.length);
        report.events.push(event);
      }
    } catch { /* The final JSONL record may still be in progress. */ }
  };

  const fh = await open(file, 'r');
  try {
    const readBuf = Buffer.allocUnsafe(CHUNK_SIZE);
    let carryParts: Buffer[] = [];
    for (;;) {
      const { bytesRead } = await fh.read(readBuf, 0, CHUNK_SIZE, null);
      if (bytesRead === 0) break;
      const chunk = readBuf.subarray(0, bytesRead);
      let start = 0;
      for (;;) {
        const nl = chunk.indexOf(NL, start);
        if (nl === -1) break;
        const slice = chunk.subarray(start, nl);
        if (carryParts.length > 0) {
          if (slice.length > 0) carryParts.push(slice);
          const combined = Buffer.concat(carryParts);
          carryParts = [];
          processLine(combined);
        } else if (slice.length > 0) {
          processLine(slice);
        }
        start = nl + 1;
      }
      if (start < bytesRead) {
        carryParts.push(Buffer.from(chunk.subarray(start, bytesRead)));
      }
    }
    if (carryParts.length > 0) {
      processLine(carryParts.length === 1 ? carryParts[0]! : Buffer.concat(carryParts));
    }
  } finally {
    await fh.close();
  }
  return report;
}

// Keep only usage metadata. Never cache messages, prompts or raw JSONL lines.
export class UsageIndex {
  private readonly cache = new Map<string, { stamp: string; report: Promise<Report> }>();

  async collect(root: string, agent: Usage['agent'], cutoffMs: number) {
    const report: Report = { events: [] };
    const matchedFiles: Array<{ file: string; size: number; mtimeMs: number }> = [];

    const visit = async (dir: string, depth: number): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      if (entries.length === 0) return;

      const subdirs: Promise<void>[] = [];
      const jsonlFiles: string[] = [];

      for (const entry of entries) {
        const file = join(dir, entry.name);
        if (entry.isDirectory() && depth < 6) {
          subdirs.push(visit(file, depth + 1));
        } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
          jsonlFiles.push(file);
        }
      }

      const statTasks = jsonlFiles.map(async (file) => {
        const info = await stat(file).catch(() => null);
        if (info && info.mtimeMs >= cutoffMs) {
          matchedFiles.push({ file, size: info.size, mtimeMs: info.mtimeMs });
        }
      });

      await Promise.all([...subdirs, ...statTasks]);
    };

    await visit(root, 0);

    const CONCURRENCY = 6;
    const parsedList: Array<Report | null> = new Array(matchedFiles.length).fill(null);
    let cursor = 0;

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, matchedFiles.length) }, async () => {
        for (;;) {
          const idx = cursor++;
          const entry = matchedFiles[idx];
          if (!entry) return;
          const { file, size, mtimeMs } = entry;
          const stamp = `${size}:${mtimeMs}`;
          let cached = this.cache.get(file);
          if (cached?.stamp !== stamp) {
            cached = { stamp, report: parseSession(file, agent, mtimeMs) };
            if (this.cache.size >= 4096) this.cache.delete(this.cache.keys().next().value!);
            this.cache.set(file, cached);
          }
          try {
            parsedList[idx] = await cached.report;
          } catch {
            if (this.cache.get(file) === cached) this.cache.delete(file);
            parsedList[idx] = null;
          }
        }
      }),
    );

    for (const parsed of parsedList) {
      if (!parsed) continue;
      for (const event of parsed.events) report.events.push(event);
      if (parsed.quota && parsed.quota.at > (report.quota?.at ?? 0)) report.quota = parsed.quota;
    }

    return report;
  }
}
