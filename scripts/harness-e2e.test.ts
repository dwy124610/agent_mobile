import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { authenticateMobileSocket, claimHost, openMobileSocket, preparePairingSocket } from '../apps/mobile/src/pairing';
import {
  DEFAULT_RELAY_DOMAIN,
  createPairProof,
  decryptEnvelope,
  deriveSessionKey,
  encryptEnvelope,
  envelopeSchema,
  generateX25519KeyPair,
  normalizeRelayEndpoints,
  parsePairingUri,
  peerPayloadSchema,
  randomId,
  relayClaimTokenFromSecret,
  defaultRandomBytes,
} from '@agent-mobile/protocol';
import type {
  DesktopObservationFrame,
  DesktopObservationList,
  HandoffBriefDraft,
  HostSystemSnapshot,
  PtyStreamChunk,
  SimulatorAiActionOverlay,
  TerminalSessionSummary,
} from '@agent-mobile/protocol';
import { startAgentMobileRelay } from '../packages/relay/src/server';
import { readDashboardToken } from '../packages/host/src/webDashboard';
import { AgentMobileHostDaemon } from '../packages/host/src/daemon';
import { DesktopObservation } from '../packages/host/src/desktopObservation';

describe('Agent Mobile full-stack E2EE relay + host harness', () => {
  test('pairs mobile over E2EE relay, runs PTY session, replays ring buffer, executes OC Handoff, Hot-Swaps accounts, and broadcasts simulator AI actions', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'am-e2e-'));
    execFileSync('git', ['init', '-q'], { cwd: tmpDir });
    const relay = process.env.AM_TEST_PUBLIC === '1' ? null : startAgentMobileRelay({ hostname: '127.0.0.1', port: 0 });
    const relayAddr = relay ? `127.0.0.1:${relay.port}` : DEFAULT_RELAY_DOMAIN;

    let observationEnabled = false;
    const captured: string[] = [];
    const observation = new DesktopObservation(() => observationEnabled, async args => {
      if (args[1] === 'list') return {
        ok: true,
        result: {
          hostScope: { hostIds: ['local'] },
          terminals: ['term_a', 'term_b', 'term_remote'].map(handle => ({
            handle, title: handle, connected: true, executionHostId: handle === 'term_remote' ? 'ssh:remote' : 'local',
          })),
        },
      };
      if (args[1] !== 'read' || !args.includes('--screen')) throw new Error('Unexpected desktop action');
      const handle = args[5]!;
      captured.push(handle);
      return { ok: true, result: { terminal: { handle, status: 'running', source: 'screen', tail: [handle], draft: 'not shared' } } };
    });
    const daemon = new AgentMobileHostDaemon({
      customStateRootDir: tmpDir,
      relayOverride: relayAddr,
      dashboardPortOverride: 0,
      disableWebDashboard: false,
      desktopObservation: observation,
    });
    daemon.start();
    let prepared: WebSocket | undefined;

    try {
      // 等待宿主机完成 Ed25519 中继鉴权
      for (let i = 0; i < 180 && !daemon.isRelayAuthenticated; i++) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(daemon.isRelayAuthenticated).toBe(true);

      // 1. 生成一次性配对链接并校验二次重放拦截
      const local = (route: string, body: object) => fetch('http://127.0.0.1:' + daemon.dashboardPort + '/api/' + route, {
        method: 'POST', headers: {
          Authorization: 'Bearer ' + readDashboardToken(daemon.dirs.configDir, daemon.dashboardPort),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (relay) {
        const original = parsePairingUri((await daemon.createPairingOffer()).uri);
        const device = { mobileId: randomId(), deviceName: 'Test phone', mobilePubKey: generateX25519KeyPair().publicKey };
        const tampered = await fetch('http://' + relayAddr + '/pair/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...device,
            hostId: original.hostId,
            otp: relayClaimTokenFromSecret(original.secret),
            proof: createPairProof(original.secret, original.hostId, device),
            deviceName: 'Changed after signing',
          }),
        });
        expect(tampered.status).toBe(409);
        expect(daemon.state.pairedDevices).toHaveLength(0);
      }
      const offer = await (await local('pair', {})).json() as { uri: string; qr: string };
      expect(offer.qr.startsWith('data:image/png;base64,')).toBe(true);
      const claimStart = performance.now();
      const image = PNG.sync.read(Buffer.from(offer.qr.split(',')[1]!, 'base64'));
      const decoded = jsQR(new Uint8ClampedArray(image.data), image.width, image.height)?.data;
      expect(decoded === offer.uri).toBe(true);
      const parsedUri = parsePairingUri(decoded!);
      expect(parsedUri.hostId).toBe(daemon.state.hostId);
      expect(parsedUri.relay).toBe(relayAddr);
      const ep = normalizeRelayEndpoints(relayAddr);
      prepared = preparePairingSocket(decoded!);
      const deviceName = 'Test iPhone 16 Pro';
      const phone = await claimHost(decoded!, deviceName, defaultRandomBytes);
      const { mobileId, mobilePubKey } = phone;
      expect(phone.hostId).toBe(daemon.state.hostId);
      expect(daemon.state.pairedDevices[0]?.mobileId).toBe(mobileId);
      const sessionKey = deriveSessionKey(phone.mobilePrivKey, parsedUri.pub, parsedUri.hostId, mobileId);

      // 2. 模拟手机连接加密 WebSocket 通道
      let ws: WebSocket;
      let channelId = '';
      let seq = 0;
      const pendingCalls = new Map<string, (res: unknown) => void>();
      const receivedPtyChunks: PtyStreamChunk[] = [];
      const receivedSimActions: SimulatorAiActionOverlay[] = [];
      const failureEvents: Array<{channelId: string; eventId: string}> = [];
      let latestSnapshot: HostSystemSnapshot | null = null;

      const connect = async (socket?: WebSocket) => {
        ws = openMobileSocket(`${ep.wsBase}/ws/mobile/${parsedUri.hostId}`, socket);
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('mobile ws auth timeout')), 8000);
          ws.onmessage = (ev) => {
            const msg = JSON.parse(String(ev.data));
            if (msg.type === 'relay.authenticated') {
              return;
            }
            const envCheck = envelopeSchema.safeParse(msg);
            if (envCheck.success) {
              const plain = peerPayloadSchema.parse(
                decryptEnvelope(sessionKey, envCheck.data, parsedUri.hostId, mobileId),
              );
              if (plain.kind === 'rpc.res') {
                pendingCalls.get(plain.id)?.(plain.result);
                pendingCalls.delete(plain.id);
              } else if (plain.kind === 'rpc.evt') {
                if (plain.event === 'host.ready') {
                  channelId = plain.data.channelId;
                  seq = 0;
                  clearTimeout(t);
                  resolve();
                }
                if (plain.event === 'host.snapshot') latestSnapshot = plain.data;
                if (plain.event === 'pty.data') receivedPtyChunks.push(plain.data);
                if (plain.event === 'sim.aiAction') receivedSimActions.push(plain.data);
                if (plain.event === 'session.agentFailure') failureEvents.push(plain.data);
              }
            }
          };
          authenticateMobileSocket(ws, phone);
        });
      };
      await connect(prepared);
      const bindMs = Math.round(performance.now() - claimStart);
      console.log('QR PNG to encrypted host.ready', bindMs, 'ms');
      expect(bindMs).toBeLessThan(3000);

      // 重复使用同一 OTP 必须返回 409
      const replayRes = await fetch(`${ep.httpBase}/pair/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: parsedUri.hostId,
          otp: relayClaimTokenFromSecret(parsedUri.secret),
          mobileId, mobilePubKey, deviceName,
          proof: createPairProof(parsedUri.secret, parsedUri.hostId, { mobileId, mobilePubKey, deviceName }),
        }),
      });
      expect(replayRes.status).toBe(409);
      expect(await replayRes.json()).toEqual({ ok: false, error: 'INVALID_OTP' });

      const callHost = <T>(method: string, params: Record<string, unknown> = {}) =>
        new Promise<T>((resolve) => {
          const id = `r_${randomId().slice(0, 10)}`;
          pendingCalls.set(id, (v) => resolve(v as T));
          const frame = JSON.stringify(encryptEnvelope(sessionKey, mobileId, parsedUri.hostId, {
            kind: 'rpc.req', channelId, seq: ++seq, id, method, params,
          }));
          ws.send(frame);
          if (method === 'session.create') ws.send(frame); // a duplicated ciphertext must not launch twice
        });

      expect(await callHost('observe.list')).toEqual({ status: 'disabled', panes: [] });
      expect(await callHost('observe.frame', { id: '0'.repeat(64) })).toEqual({ status: 'unavailable' });
      observationEnabled = true;
      const desktop = await callHost<DesktopObservationList>('observe.list');
      expect(desktop).toEqual({ status: 'ready', panes: [] });
      // An opaque ID from the real local inventory is not authority to read it.
      const unscoped = await observation.list();
      expect(unscoped.panes.length).toBeGreaterThan(0);
      expect(await callHost<DesktopObservationFrame>('observe.frame', { id: unscoped.panes[0]!.id }))
        .toEqual({ status: 'unavailable' });
      expect(captured).toHaveLength(0);
      observationEnabled = false;
      expect(daemon.ptyMgr.listSummaries()).toHaveLength(0);
      const snap = await callHost<HostSystemSnapshot>('host.getSnapshot');
      expect(snap.agents.length).toBeGreaterThanOrEqual(5);
      const sorted = [...snap.agents].reverse().map((a, sortOrder) => ({ ...a, sortOrder, enabledInTabBar: sortOrder !== 1 }));
      await callHost('config.saveAgents', { agents: sorted });
      const refreshed = await callHost<HostSystemSnapshot>('host.getSnapshot');
      expect(refreshed.agents.map((a) => a.id)).toEqual(sorted.map((a) => a.id));
      expect(refreshed.agents[1]?.enabledInTabBar).toBe(false);

      const snippets = refreshed.shellSnippets;
      const custom = { id: 'fixture_shortcut', label: '测试条目', command: 'printf harmless', autoExecute: false };
      const arranged = [snippets[1]!, snippets[0]!, ...snippets.slice(2), custom];
      expect(await callHost('config.manageSnippets', { previous: snippets, snippets: arranged })).toEqual({ snippets: arranged });
      expect(await callHost('config.manageSnippets', { previous: snippets, snippets })).toBeUndefined();
      expect(await callHost('config.manageSnippets', { previous: arranged, snippets: arranged.slice(1) })).toBeUndefined();
      expect(await callHost('config.manageSnippets', { previous: arranged, snippets: [ ...arranged, custom ] })).toBeUndefined();
      const reordered = arranged.slice(0, -1);
      expect(await callHost('config.manageSnippets', { previous: arranged, snippets: reordered })).toEqual({ snippets: reordered });
      expect(JSON.parse(readFileSync(daemon.dirs.stateFile, 'utf8')).shellSnippets).toEqual(reordered);
      const previous = refreshed.pipelines;
      const draft = { ...previous[0]!, pipelineId: 'fixture-template', name: '测试模板', isBuiltin: false };
      const savedTemplates = [...previous, draft];
      expect(await callHost('config.savePipelines', { previous, pipelines: savedTemplates })).toEqual({ pipelines: savedTemplates });
      expect(await callHost('config.savePipelines', { previous, pipelines: previous })).toBeUndefined();
      expect(JSON.parse(readFileSync(daemon.dirs.stateFile, 'utf8')).pipelines).toEqual(savedTemplates);

      // 3. 创建通用 Mac Shell 会话并测试中文指令与实时 PTY 输出回流
      const created = await callHost<{ session: TerminalSessionSummary }>('session.create', {
        agentId: 'shell',
        cwd: tmpDir,
        cols: 76,
        rows: 28,
      });
      await callHost('pty.attach', { sessionId: created.session.sessionId });
      expect(daemon.ptyMgr.listSummaries()).toHaveLength(1);
      await callHost('pty.input', {
        sessionId: created.session.sessionId,
        text: 'printf "你好_AgentMobile_TUI_OK\\n"',
        submit: true,
        bracketedPaste: false,
      });

      for (let i = 0; i < 30; i++) {
        const joined = receivedPtyChunks
          .map((c) => Buffer.from(c.dataBase64, 'base64').toString('utf-8'))
          .join('');
        if (joined.includes('你好_AgentMobile_TUI_OK')) break;
        await new Promise((r) => setTimeout(r, 60));
      }
      const allOutput = receivedPtyChunks
        .map((c) => Buffer.from(c.dataBase64, 'base64').toString('utf-8'))
        .join('');
      expect(allOutput).toContain('你好_AgentMobile_TUI_OK');

      const sid = created.session.sessionId;
      const lastKnownOffset = receivedPtyChunks.at(-1)!.endOffset;
      await new Promise<void>((resolve) => {
        ws.onclose = () => resolve();
        ws.close();
      });
      daemon.ptyMgr.sendInput(sid, { text: "printf 'replay_%s\\n' '补帧成功'", submit: true, bracketedPaste: false });
      for (let i = 0; i < 80 && !daemon.ptyMgr.getSessionCleanTranscript(sid).includes('replay_补帧成功'); i++) {
        await Bun.sleep(50);
      }
      const previousChannel = channelId;
      await connect();
      expect(channelId).not.toBe(previousChannel);
      const replay = await callHost<{ replayChunk: PtyStreamChunk }>('pty.attach', { sessionId: sid, lastKnownOffset });
      const chunk = replay.replayChunk;
      expect(chunk.startOffset).toBe(lastKnownOffset);
      expect(chunk.isSnapshotReset).toBe(false);
      const bytes = Buffer.from(chunk.dataBase64, 'base64');
      expect(bytes.length).toBe(chunk.endOffset - lastKnownOffset);
      expect(bytes.toString()).toContain('replay_补帧成功');
      await callHost('pty.ack', { sessionId: sid, ackOffset: chunk.endOffset });

      const lines = Array.from({ length: 30 }, (_, index) => '    第' + (index + 1) + '行').join('\n');
      await callHost('pty.input', {
        sessionId: sid, text: "printf '%s\\n' '" + lines + "' | wc -l | xargs printf 'PASTE_%s_END\\n'",
        submit: true, bracketedPaste: true,
      });
      for (let i = 0; i < 60 && !daemon.ptyMgr.getSessionCleanTranscript(sid).includes('PASTE_30_END'); i++) {
        await Bun.sleep(50);
      }
      expect(daemon.ptyMgr.getSessionCleanTranscript(sid)).toContain('PASTE_30_END');
      const uploaded = await callHost<{ savedPath: string }>('file.upload', {
        sessionId: sid, fileName: '中文.txt', dataBase64: Buffer.from('附件测试').toString('base64'),
      });
      expect(await Bun.file(uploaded.savedPath).text()).toBe('附件测试');
      expect(statSync(uploaded.savedPath).mode & 0o777).toBe(0o600);

      // 4. 测试 Orca 式多账号添加与一键免登 Hot-Swap
      const slotRes = await callHost<{ slot: { slotId: string } }>('account.addApiKeySlot', {
        agentId: 'claude',
        label: '测试热切备用号',
        apiKey: 'sk-ant-testkey123456',
      });
      const swapRes = await callHost<{ slot: { isDefaultActive: boolean } }>(
        'account.hotSwapDefault',
        {
          agentId: 'claude',
          slotId: slotRes.slot.slotId,
        },
      );
      expect(swapRes.slot.isDefaultActive).toBe(true);

      // 5. 测试 OC 式一键会话转移 (Handoff)
      const prep = await callHost<{ draft: HandoffBriefDraft }>('handoff.prepare', {
        sourceSessionId: created.session.sessionId,
        nextGoal: '接力完成自动化验证',
      });
      expect(prep.draft.totalEstimatedTokens).toBeGreaterThan(50);

      const handedOff = await callHost<{ newSession: TerminalSessionSummary; handoffFilePath: string }>('handoff.execute', {
        draft: prep.draft,
        targetAgentId: 'shell',
        hibernateSource: false,
        cols: 76,
        rows: 28,
      });
      expect(handedOff.newSession.sessionId).not.toBe(created.session.sessionId);

      expect(handedOff.handoffFilePath.startsWith(join(tmpDir, '.git', 'agent-mobile-handoff-')) ||
        handedOff.handoffFilePath.includes('/.git/agent-mobile-handoff-')).toBe(true);
      expect(statSync(handedOff.handoffFilePath).mode & 0o777).toBe(0o600);
      expect(execFileSync('git', ['status', '--porcelain', '--', '*.md'], { cwd: tmpDir }).length).toBe(0);

      // 6. 测试 Orca 式模拟器 AI 操控轨迹实时广播
      daemon.simBridge.recordAndBroadcastAiAction({
        deviceId: 'sim_iphone_16',
        kind: 'tap',
        normX: 0.48,
        normY: 0.72,
        caption: '点击「登录」按钮',
      });
      for (let i = 0; i < 20 && receivedSimActions.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(receivedSimActions[0]?.caption).toBe('点击「登录」按钮');
      expect(latestSnapshot).not.toBeNull();

      // Real local PTY process-exit evidence, without treating quiet output as completion.
      const crash = await callHost<{ session: TerminalSessionSummary }>('session.create', {
        agentId: 'claude', cwd: tmpDir, customCommand: 'exit 7', cols: 76, rows: 28,
      });
      expect(crash.session.agentId).toBe('claude');
      for (let i=0;i<35 && !failureEvents.length;i++) await Bun.sleep(50);
      expect(failureEvents).toHaveLength(1);
      expect(failureEvents[0]?.channelId).toBe(channelId);
      expect(Object.keys(failureEvents[0]!).sort()).toEqual(['channelId','eventId']);
      const clean = await callHost<{ session: TerminalSessionSummary }>('session.create', {
        agentId: 'claude', cwd: tmpDir, customCommand: 'exit 0', cols: 76, rows: 28,
      });
      for(let i=0;i<35 && daemon.ptyMgr.listSummaries().find(s=>s.sessionId===clean.session.sessionId)?.status!=='exited';i++) await Bun.sleep(50);
      expect(failureEvents).toHaveLength(1);

      const disconnected = new Promise<void>((resolve) => { ws.onclose = () => resolve(); });
      expect((await local('revoke', { mobileId })).status).toBe(200);
      await disconnected;
      expect(daemon.state.pairedDevices).toHaveLength(0);
      const denied = new WebSocket(ep.wsBase + '/ws/mobile/' + parsedUri.hostId);
      const deniedCode = await new Promise<number>((resolve) => {
        denied.onopen = () => denied.send(JSON.stringify({ type: 'mobile.auth', mobileId, accessToken: phone.relayAccessToken }));
        denied.onclose = (ev) => resolve(ev.code);
      });
      expect(deniedCode).toBe(1008);
    } finally {
      prepared?.close();
      await daemon.stop();
      await relay?.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 40_000);
});
