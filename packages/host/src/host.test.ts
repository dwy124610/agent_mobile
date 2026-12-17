import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { AccountAndQuotaManager } from './accounts';
import { buildDefaultAgentProfiles, buildDefaultPipelines, buildDefaultShellSnippets } from './agents';
import { computeHandoffTotalTokens } from './handoffAndSkills';
import { loadOrInitHostState, resolveHostDirectories } from './paths';
import { ByteOffsetRingBuffer, PtyFrameCoalescer, detectApprovalPromptFromTail } from './ringBuffer';

describe('@agent-mobile/host core subsystems', () => {
  test('ByteOffsetRingBuffer handles incremental delta replay and snapshot rollover cleanly', () => {
    const ring = new ByteOffsetRingBuffer(32);
    const r1 = ring.append(new TextEncoder().encode('hello-world-1234')); // 16B [0..16]
    expect(r1).toEqual({ startOffset: 0, endOffset: 16 });

    const delta = ring.readSince('s1', 6);
    expect(delta.isSnapshotReset).toBe(false);
    expect(Buffer.from(delta.dataBase64, 'base64').toString('utf-8')).toBe('world-1234');

    // 写入超出 32B 容量触发环形覆盖
    ring.append(new TextEncoder().encode('ABCDEFGHIJKLMNOPQRSTUVWXYZ')); // +26B => total 42B, earliest 10
    const resetChunk = ring.readSince('s1', 4);
    expect(resetChunk.isSnapshotReset).toBe(true);
    expect(resetChunk.endOffset).toBe(42);
  });

  test('detects TUI permission approval prompts and respects DEC 2026 atomic frame coalescing', async () => {
    const approval = detectApprovalPromptFromTail(
      'Bash(rm -rf dist && bun run build)\nDo you want to proceed?\n❯ 1. Yes\n  2. Yes, and always allow',
    );
    expect(approval).toBeDefined();
    expect(approval?.quickActions[0]?.keysToSend).toBe('1\r');

    const flushed: string[] = [];
    const coalescer = new PtyFrameCoalescer((merged) => {
      flushed.push(new TextDecoder().decode(merged));
    }, 10);

    coalescer.push(new TextEncoder().encode('\x1b[?2026hframe-part-1'));
    coalescer.push(new TextEncoder().encode('-part-2\x1b[?2026l'));
    await new Promise((r) => setTimeout(r, 35));
    expect(flushed).toEqual(['\x1b[?2026hframe-part-1-part-2\x1b[?2026l']);
  });

  test('Orca-style AccountAndQuotaManager isolates per-session credentials and supports Hot-Swap', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'am-host-test-'));
    try {
      const dirs = resolveHostDirectories(tmpRoot);
      const state = loadOrInitHostState(
        dirs,
        buildDefaultAgentProfiles,
        buildDefaultShellSnippets,
        buildDefaultPipelines,
      );
      const mgr = new AccountAndQuotaManager(dirs, state, () => {});
      const slotA = mgr.addApiKeySlot('claude', 'Work Slot A', 'sk-ant-work11112222', '');
      const slotB = mgr.addApiKeySlot('claude', 'Personal Slot B', 'sk-ant-pers99998888', '');

      mgr.hotSwapDefault('claude', slotB.slotId);
      const defaultResolved = mgr.resolveSlotForSession('claude');
      expect(defaultResolved.slot?.slotId).toBe(slotB.slotId);
      expect(defaultResolved.env.ANTHROPIC_API_KEY).toBe('sk-ant-pers99998888');

      // 并行会话显式绑定 slotA 时互不干扰
      const pinnedResolved = mgr.resolveSlotForSession('claude', slotA.slotId);
      expect(pinnedResolved.slot?.slotId).toBe(slotA.slotId);
      expect(pinnedResolved.env.ANTHROPIC_API_KEY).toBe('sk-ant-work11112222');

      const tokTotal = computeHandoffTotalTokens('已完成模块拆分', '继续编写测试', [
        { filePath: 'src/a.ts', estimatedTokens: 500, mode: 'include_content' },
        { filePath: 'src/b.ts', estimatedTokens: 900, mode: 'path_only' },
        { filePath: 'src/c.ts', estimatedTokens: 1200, mode: 'omit' },
      ]);
      expect(tokTotal).toBeGreaterThan(600);
      expect(tokTotal).toBeLessThan(800);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
