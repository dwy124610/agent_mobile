import type { PendingApprovalPrompt, PtyStreamChunk } from '@agent-mobile/protocol';

const DEFAULT_RING_CAPACITY = 262_144; // 256 KiB 字节偏移环形缓冲

export class ByteOffsetRingBuffer {
  private readonly capacity: number;
  private buffer: Uint8Array;
  private length = 0;
  private totalWritten = 0;

  constructor(capacity = DEFAULT_RING_CAPACITY) {
    this.capacity = capacity;
    this.buffer = new Uint8Array(capacity);
  }

  get latestOffset(): number {
    return this.totalWritten;
  }

  get earliestOffset(): number {
    return this.totalWritten - this.length;
  }

  append(chunk: Uint8Array): { startOffset: number; endOffset: number } {
    const startOffset = this.totalWritten;
    if (chunk.byteLength === 0) {
      return { startOffset, endOffset: startOffset };
    }
    if (chunk.byteLength >= this.capacity) {
      this.buffer.set(chunk.subarray(chunk.byteLength - this.capacity), 0);
      this.length = this.capacity;
      this.totalWritten += chunk.byteLength;
      return { startOffset, endOffset: this.totalWritten };
    }
    const overflow = this.length + chunk.byteLength - this.capacity;
    if (overflow > 0) {
      this.buffer.copyWithin(0, overflow, this.length);
      this.length -= overflow;
    }
    this.buffer.set(chunk, this.length);
    this.length += chunk.byteLength;
    this.totalWritten += chunk.byteLength;
    return { startOffset, endOffset: this.totalWritten };
  }

  readSince(sessionId: string, lastKnownOffset?: number, maxInitialBytes?: number): PtyStreamChunk {
    const earliest = this.earliestOffset;
    const latest = this.totalWritten;
    if (this.length === 0 || lastKnownOffset === latest) {
      return {
        sessionId,
        startOffset: latest,
        endOffset: latest,
        isSnapshotReset: false,
        dataBase64: '',
      };
    }
    if (lastKnownOffset === undefined || lastKnownOffset < earliest || lastKnownOffset > latest) {
      const cap =
        lastKnownOffset === undefined && maxInitialBytes && maxInitialBytes > 0
          ? Math.min(this.length, maxInitialBytes)
          : this.length;
      const startIndex = this.length - cap;
      const slice = this.buffer.subarray(startIndex, this.length);
      return {
        sessionId,
        startOffset: latest - cap,
        endOffset: latest,
        isSnapshotReset: lastKnownOffset !== undefined && lastKnownOffset < earliest,
        dataBase64: Buffer.from(slice).toString('base64'),
      };
    }
    const skip = lastKnownOffset - earliest;
    const slice = this.buffer.subarray(skip, this.length);
    return {
      sessionId,
      startOffset: lastKnownOffset,
      endOffset: latest,
      isSnapshotReset: false,
      dataBase64: Buffer.from(slice).toString('base64'),
    };
  }

  tailCleanText(maxBytes = 16_384): string {
    const take = Math.min(this.length, maxBytes);
    if (take === 0) return '';
    const raw = new TextDecoder('utf-8', { fatal: false }).decode(
      this.buffer.subarray(this.length - take, this.length),
    );
    return stripAnsiControlCodes(raw);
  }
}

export function stripAnsiControlCodes(input: string): string {
  return input
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[@-_]/g, '')
    .replace(/\r/g, '');
}

export function extractLastPreviewLine(cleanText: string): string {
  const lines = cleanText
    .split('\n')
    .map((l) => l.replace(/[╭╮╰╯│─━┏┓┗┛┃]+/g, ' ').trim())
    .filter((l) => l.length >= 2);
  const last = lines[lines.length - 1] ?? '';
  return last.length > 96 ? `${last.slice(0, 93)}...` : last;
}

const APPROVAL_PATTERNS: Array<{
  regex: RegExp;
  yesKey: string;
  alwaysKey?: string;
  noKey: string;
}> = [
  {
    regex: /(?:Do you want to proceed|Allow\s+\w+|Permission required|Approve this command)/i,
    yesKey: '1\r',
    alwaysKey: '2\r',
    noKey: '\x1b',
  },
  {
    regex: /(?:\(y\/n\)|\[Y\/n\]|\[y\/N\]|Allow once|Yes,\s*allow)/i,
    yesKey: 'y\r',
    noKey: 'n\r',
  },
];

export function detectApprovalPromptFromTail(cleanTail: string): PendingApprovalPrompt | undefined {
  const tailLines = cleanTail
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-10);
  if (tailLines.length === 0) return undefined;
  const windowText = tailLines.join(' | ');
  for (const rule of APPROVAL_PATTERNS) {
    if (rule.regex.test(windowText)) {
      const summaryLine =
        tailLines.find((l) => /(?:Bash|Edit|Write|Run|Allow|Command|proceed|\(y\/n\))/i.test(l)) ??
        tailLines[tailLines.length - 1]!;
      const actions: PendingApprovalPrompt['quickActions'] = [
        { label: '✓ 允许本次', keysToSend: rule.yesKey, style: 'primary' },
      ];
      if (rule.alwaysKey) {
        actions.push({ label: '始终允许', keysToSend: rule.alwaysKey, style: 'secondary' });
      }
      actions.push({ label: '✕ 拒绝', keysToSend: rule.noKey, style: 'danger' });
      return {
        promptId: `heur_${Date.now()}`,
        detectedBy: 'screen_heuristic',
        summary: summaryLine.slice(0, 120),
        quickActions: actions,
      };
    }
  }
  return undefined;
}

const DEC_SYNC_START = '\x1b[?2026h';
const DEC_SYNC_END = '\x1b[?2026l';

/**
 * 16ms 终端输出帧合并器 + DEC Mode 2026 同步重绘边界保护（防止 TUI 状态栏与 Spinner 撕裂闪烁）
 */
export class PtyFrameCoalescer {
  private chunks: Uint8Array[] = [];
  private queuedBytes = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private syncGraceUsed = false;
  private readonly intervalMs: number;
  private readonly maxBatchBytes: number;
  private readonly onFlush: (merged: Uint8Array) => void;

  constructor(onFlush: (merged: Uint8Array) => void, intervalMs = 16, maxBatchBytes = 16_384) {
    this.onFlush = onFlush;
    this.intervalMs = intervalMs;
    this.maxBatchBytes = maxBatchBytes;
  }

  push(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    this.chunks.push(new Uint8Array(chunk));
    this.queuedBytes += chunk.byteLength;
    if (this.queuedBytes >= this.maxBatchBytes) {
      this.flushNow();
      return;
    }
    if (!this.timer) {
      this.timer = setTimeout(() => this.onTimer(), this.intervalMs);
    }
  }

  private onTimer(): void {
    this.timer = undefined;
    if (this.chunks.length === 0) return;
    const preview = new TextDecoder('utf-8', { fatal: false }).decode(this.peekMerged());
    const lastStart = preview.lastIndexOf(DEC_SYNC_START);
    const lastEnd = preview.lastIndexOf(DEC_SYNC_END);
    if (lastStart > lastEnd && !this.syncGraceUsed) {
      // TUI 正在原子绘制半帧，额外宽限 8ms 等待闭合序列 \x1b[?2026l
      this.syncGraceUsed = true;
      this.timer = setTimeout(() => this.flushNow(), 8);
      return;
    }
    this.flushNow();
  }

  private peekMerged(): Uint8Array {
    if (this.chunks.length === 1) return this.chunks[0]!;
    const out = new Uint8Array(this.queuedBytes);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }

  flushNow(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.syncGraceUsed = false;
    if (this.chunks.length === 0) return;
    const merged = this.peekMerged();
    this.chunks = [];
    this.queuedBytes = 0;
    this.onFlush(merged);
  }
}
