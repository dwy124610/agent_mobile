import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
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
  welcomePayloadSchema,
} from '@agent-mobile/protocol';
import type {
  HandoffBriefDraft,
  HostSystemSnapshot,
  PtyStreamChunk,
  SimulatorAiActionOverlay,
  TerminalSessionSummary,
} from '@agent-mobile/protocol';
import { startAgentMobileRelay } from '../packages/relay/src/server';
import { readDashboardToken } from '../packages/host/src/webDashboard';
import { AgentMobileHostDaemon } from '../packages/host/src/daemon';

describe('Agent Mobile full-stack E2EE relay + host harness', () => {
  test('pairs mobile over E2EE relay, runs PTY session, replays ring buffer, executes OC Handoff, Hot-Swaps accounts, and broadcasts simulator AI actions', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'am-e2e-'));
    execFileSync('git', ['init', '-q'], { cwd: tmpDir });
    const relay = process.env.AM_TEST_PUBLIC === '1' ? null : startAgentMobileRelay({ hostname: '127.0.0.1', port: 0 });
    const relayAddr = relay ? `127.0.0.1:${relay.port}` : DEFAULT_RELAY_DOMAIN;

    const daemon = new AgentMobileHostDaemon({
      customStateRootDir: tmpDir,
      relayOverride: relayAddr,
      dashboardPortOverride: 0,
      disableWebDashboard: false,
    });
    daemon.start();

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
      const parsedUri = parsePairingUri(offer.uri);
      expect(parsedUri.hostId).toBe(daemon.state.hostId);

      const mobKem = generateX25519KeyPair();
      const mobileId = `mob_${randomId().slice(0, 12)}`;
      const claimToken = relayClaimTokenFromSecret(parsedUri.secret);
      const proof = createPairProof(parsedUri.secret, parsedUri.hostId, {
        mobileId,
        mobilePubKey: mobKem.publicKey,
        deviceName: 'Test iPhone 16 Pro',
      });

      const ep = normalizeRelayEndpoints(relayAddr);
      const claimRes = await fetch(`${ep.httpBase}/pair/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: parsedUri.hostId,
          otp: claimToken,
          mobileId,
          deviceName: 'Test iPhone 16 Pro',
          mobilePubKey: mobKem.publicKey,
          proof,
        }),
      });
      expect(claimRes.status).toBe(200);
      const claimBody = (await claimRes.json()) as { encryptedWelcome: unknown };
      const sessionKey = deriveSessionKey(
        mobKem.privateKey,
        parsedUri.pub,
        parsedUri.hostId,
        mobileId,
      );
      const welcome = welcomePayloadSchema.parse(
        decryptEnvelope(
          sessionKey,
          envelopeSchema.parse(claimBody.encryptedWelcome),
          parsedUri.hostId,
          mobileId,
        ),
      );
      expect(welcome.hostId).toBe(daemon.state.hostId);

      // 2. 模拟手机连接加密 WebSocket 通道
      let ws: WebSocket;
      let channelId = '';
      let seq = 0;
      const pendingCalls = new Map<string, (res: unknown) => void>();
      const receivedPtyChunks: PtyStreamChunk[] = [];
      const receivedSimActions: SimulatorAiActionOverlay[] = [];
      let latestSnapshot: HostSystemSnapshot | null = null;

      const connect = async () => {
        ws = new WebSocket(`${ep.wsBase}/ws/mobile/${parsedUri.hostId}`);
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('mobile ws auth timeout')), 8000);
          ws.onopen = () => {
            ws.send(
              JSON.stringify({
                type: 'mobile.auth',
                mobileId,
                accessToken: welcome.relayAccessToken,
              }),
            );
          };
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
              }
            }
          };
        });
      };
      await connect();
      const bindMs = Math.round(performance.now() - claimStart);
      console.log('OTP to encrypted host.ready', bindMs, 'ms');
      expect(bindMs).toBeLessThan(3000);

      // 重复使用同一 OTP 必须返回 409
      const replayRes = await fetch(`${ep.httpBase}/pair/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: parsedUri.hostId,
          otp: claimToken,
          mobileId: `mob_${randomId().slice(0, 12)}`,
          deviceName: 'Replay Attacker',
          mobilePubKey: mobKem.publicKey,
          proof,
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

      const snap = await callHost<HostSystemSnapshot>('host.getSnapshot');
      expect(snap.agents.length).toBeGreaterThanOrEqual(5);
      const sorted = [...snap.agents].reverse().map((a, sortOrder) => ({ ...a, sortOrder, enabledInTabBar: sortOrder !== 1 }));
      await callHost('config.saveAgents', { agents: sorted });
      const refreshed = await callHost<HostSystemSnapshot>('host.getSnapshot');
      expect(refreshed.agents.map((a) => a.id)).toEqual(sorted.map((a) => a.id));
      expect(refreshed.agents[1]?.enabledInTabBar).toBe(false);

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

      const disconnected = new Promise<void>((resolve) => { ws.onclose = () => resolve(); });
      expect((await local('revoke', { mobileId })).status).toBe(200);
      await disconnected;
      expect(daemon.state.pairedDevices).toHaveLength(0);
      const denied = new WebSocket(ep.wsBase + '/ws/mobile/' + parsedUri.hostId);
      const deniedCode = await new Promise<number>((resolve) => {
        denied.onopen = () => denied.send(JSON.stringify({ type: 'mobile.auth', mobileId, accessToken: welcome.relayAccessToken }));
        denied.onclose = (ev) => resolve(ev.code);
      });
      expect(deniedCode).toBe(1008);
    } finally {
      await daemon.stop();
      await relay?.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 40_000);
});
