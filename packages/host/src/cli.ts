#!/usr/bin/env bun
import { editPolicy, desktopObservationAllowed, setDesktopObservationAllowed } from './desktopObservation';
import { readDashboardToken } from './webDashboard';
import QRCode from 'qrcode';
import { startAgentMobileRelay } from '@agent-mobile/relay';
import { AgentMobileHostDaemon } from './daemon';
import { MobileSimulatorBridge } from './simulatorBridge';
import { resolveHostDirectories } from './paths';

const HTTP_LOCAL_PREFIX = ['http', '127.0.0.1'].join(':' + '//');

async function main() {
  const [subcmd = 'start', ...args] = process.argv.slice(2);
  const dashboardPort = Number(process.env.AM_DASHBOARD_PORT ?? '45880');

  if (!Number.isInteger(dashboardPort) || dashboardPort < 1 || dashboardPort > 65535) {
    throw new Error('AM_DASHBOARD_PORT 端口无效');
  }
  const base = HTTP_LOCAL_PREFIX + ':' + dashboardPort;
  const token = () => readDashboardToken(resolveHostDirectories().configDir, dashboardPort);
  const api = (path: string, body?: object) => fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  const openConsole = async () => {
    const url = base + '/#' + token();
    if (args.includes('--print')) {
      console.log(url);
      return;
    }
    const opener = Bun.which(process.platform === 'darwin' ? 'open' : 'xdg-open');
    if (opener) {
      const child = Bun.spawn([opener, url], { stdio: ['ignore', 'ignore', 'ignore'] });
      if ((await child.exited) === 0) return;
    }
    console.error('无法自动打开浏览器。请在本机运行 am open --print 获取私密控制台链接。');
  };
  if (subcmd === 'edit') {
    const [action] = args;
    if (args.length !== 1 || !['enable','disable','status'].includes(action ?? '')) throw Error('用法：am edit enable|disable|status');
    const enabled = editPolicy(resolveHostDirectories().configDir, action === 'status' ? undefined : action === 'enable');
    console.log(enabled ? '已允许已配对手机编辑可观察的电脑终端。' : '电脑终端编辑已关闭。');
    return;
  }
  if (subcmd === 'observe') {
    const [action] = args;
    if (args.length !== 1 || !['enable', 'disable', 'status'].includes(action ?? '')) {
      throw new Error('用法：am observe <enable|disable|status>');
    }
    const { configDir } = resolveHostDirectories();
    if (action === 'enable' || action === 'disable') {
      setDesktopObservationAllowed(configDir, action === 'enable');
    }
    console.log(desktopObservationAllowed(configDir)
      ? '已允许本机已配对设备只读查看本地 Orca 终端画面。'
      : '未允许已配对设备查看本地 Orca 终端画面。');
    return;
  }

  if (subcmd === 'relay') {
    let hostname = process.env.AM_RELAY_HOST ?? '0.0.0.0';
    let port = Number(process.env.AM_RELAY_PORT ?? '8790');
    let siteDir = process.env.AM_SITE_DIR || undefined;
    for (let i = 0; i < args.length; i++) {
      const flag = args[i];
      if (flag === '--host' && args[i + 1]) {
        hostname = args[++i]!;
      } else if (flag === '--port' && args[i + 1]) {
        port = Number(args[++i]);
      } else if (flag === '--site-dir' && args[i + 1]) {
        siteDir = args[++i];
      } else if (flag === '--help' || flag === '-h') {
        console.log('用法: am relay [--host 0.0.0.0] [--port 8790] [--site-dir <dir>]');
        return;
      } else {
        throw new Error('未知参数: ' + flag + '（用法：am relay [--host 0.0.0.0] [--port 8790]）');
      }
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('中继端口无效，请使用 1–65535 的整数');
    }
    const relay = startAgentMobileRelay({ hostname, port, siteDir });
    console.log(`[agent-mobile-relay] 加密中继已启动: http://${relay.hostname}:${relay.port}`);
    console.log(`[agent-mobile-relay] 健康检查地址: http://${relay.hostname === '0.0.0.0' ? '127.0.0.1' : relay.hostname}:${relay.port}/health`);
    console.log('建议在公网服务器前置 Caddy 或 Nginx 启用 HTTPS/WSS，按 Ctrl+C 停止服务。');
    const shutdown = async () => {
      console.log('\n[agent-mobile-relay] stopping relay...');
      await relay.stop(true);
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  if (subcmd === 'open') {
    if (!(await api('/api/status')).ok) throw new Error('本机控制台不可用');
    return openConsole();
  }
  if (subcmd === 'daemon' || subcmd === 'start') {
    const autoOpen = subcmd === 'start' && process.env.AM_NO_OPEN !== '1' && !args.includes('--no-open');
    try {
      if ((await api('/api/status')).ok) {
        console.log('Agent Mobile 已在运行 ' + base);
        if (autoOpen) await openConsole();
        return;
      }
    } catch { /* No running instance */ }
    const daemon = new AgentMobileHostDaemon({
      relayOverride: process.env.AM_RELAY_ENDPOINT,
      dashboardPortOverride: dashboardPort,
    });
    daemon.start();
    const transport = daemon.getTransportStatus();
    const modeName = transport.mode === 'official' ? '官方中继' : transport.mode === 'lan' ? '局域网' : '自定义中继';
    console.log(`[agent-mobile-host] Host ID: ${daemon.state.hostId} (${daemon.state.hostName})`);
    console.log(`[agent-mobile-host] Transport Mode: ${modeName} (${transport.pairRelay})`);
    console.log(`[agent-mobile-host] Local Pairing Console: ${HTTP_LOCAL_PREFIX}:${daemon.dashboardPort}`);

    const shutdown = async () => {
      console.log('\n[agent-mobile-host] stopping daemon...');
      await daemon.stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    console.log('使用 am open 打开管理页，按 Ctrl+C 停止服务。');
    if (autoOpen) await openConsole();
    return;
  }

  if (subcmd === 'pair') {
    // 优先请求本机正在运行的守护进程生成一次性配对码
    try {
      const res = await api('/api/pair', {});
      const data = (await res.json()) as { ok: boolean; uri?: string; expiresAt?: string; error?: string };
      if (!data.ok || !data.uri) {
        console.error(`[am pair] 生成失败: ${data.error ?? '未知错误'}`);
        process.exit(1);
      }
      const qrTerm = await QRCode.toString(data.uri, { type: 'terminal', small: true });
      console.log('\n请打开手机 Agent Mobile App 扫描下方二维码（5 分钟内一次有效）：\n');
      console.log(qrTerm);
      console.log(`配对链接: ${data.uri}`);
      console.log(`过期时间: ${data.expiresAt}\n`);
      return;
    } catch {
      console.error('[am pair] 未检测到正在运行的本机守护进程，请先运行 `am start` 启动守护服务。');
      process.exit(1);
    }
  }

  if (subcmd === 'status') {
    const res = await api('/api/status');
    const { scripts, runs, ...status } = await res.json() as Record<string, unknown>;
    console.log(JSON.stringify(status, null, 2));
    return;
  }

  // am sim 子命令：供终端内 AI Agent 调用并实时在手机模拟器面板显示触控轨迹
  if (subcmd === 'sim') {
    const [simAction, ...simArgs] = args;
    const dirs = resolveHostDirectories();
    const bridge = new MobileSimulatorBridge(
      dirs.capturesDir,
      dashboardPort,
      () => {},
      () => {},
    );

    const notifyOverlay = async (payload: Record<string, unknown>) => {
      try {
        await api('/api/sim-action', { sessionId: process.env.AM_SESSION_ID, ...payload });
      } catch {
        // daemon offline ignore
      }
    };

    if (simAction === 'install-skill') {
      bridge.installEmulatorSkill();
      console.log('已安装 am-emulator');
      return;
    }
    if (simAction === 'button' && simArgs[0]) {
      const [deviceId, button] = simArgs;
      if (button !== 'home' && button !== 'back' && button !== 'lock') throw new Error('请选择 home、back 或 lock');
      const dev = bridge.listDevices().find((d) => d.deviceId === deviceId);
      if (!dev) throw new Error('未找到设备');
      bridge.interactFromMobile({ deviceId, platform: dev.platform, kind: 'button', button });
      await notifyOverlay({ deviceId, kind: 'button', caption: button });
      return;
    }
    if (simAction === 'list') {
      console.log(JSON.stringify(bridge.listDevices(), null, 2));
      return;
    }
    if (simAction === 'boot' && simArgs[0]) {
      const dev = bridge.listDevices().find((d) => d.deviceId === simArgs[0]);
      bridge.bootDevice(simArgs[0], dev?.platform ?? 'ios');
      console.log(JSON.stringify({ ok: true, deviceId: simArgs[0] }));
      return;
    }
    if (simAction === 'tap' && simArgs.length >= 3) {
      const [deviceId, nxStr, nyStr, caption = 'AI 点击'] = simArgs;
      const normX = Number(nxStr);
      const normY = Number(nyStr);
      const dev = bridge.listDevices().find((d) => d.deviceId === deviceId);
      const platform = dev?.platform ?? 'ios';
      bridge.interactFromMobile({ deviceId: deviceId!, platform, kind: 'tap', normX, normY });
      await notifyOverlay({ deviceId, kind: 'tap', normX, normY, caption });
      console.log(JSON.stringify({ ok: true, action: 'tap', normX, normY, caption }));
      return;
    }
    if (simAction === 'swipe' && simArgs.length >= 5) {
      const [deviceId, x1, y1, x2, y2, caption = 'AI 滑动'] = simArgs;
      const dev = bridge.listDevices().find((d) => d.deviceId === deviceId);
      const platform = dev?.platform ?? 'ios';
      bridge.interactFromMobile({
        deviceId: deviceId!,
        platform,
        kind: 'swipe',
        normX: Number(x1),
        normY: Number(y1),
        endNormX: Number(x2),
        endNormY: Number(y2),
      });
      await notifyOverlay({
        deviceId,
        kind: 'swipe',
        normX: Number(x1),
        normY: Number(y1),
        endNormX: Number(x2),
        endNormY: Number(y2),
        caption,
      });
      console.log(JSON.stringify({ ok: true, action: 'swipe', caption }));
      return;
    }
    if (simAction === 'type' && simArgs.length >= 2) {
      const [deviceId, text] = simArgs;
      const dev = bridge.listDevices().find((d) => d.deviceId === deviceId);
      bridge.interactFromMobile({
        deviceId: deviceId!,
        platform: dev?.platform ?? 'ios',
        kind: 'type',
        text,
      });
      await notifyOverlay({ deviceId, kind: 'type', normX: 0.5, normY: 0.5, caption: `输入: ${text}` });
      console.log(JSON.stringify({ ok: true, action: 'type', text }));
      return;
    }
    if (simAction === 'screenshot' && simArgs[0]) {
      const deviceId = simArgs[0];
      const dev = bridge.listDevices().find((d) => d.deviceId === deviceId);
      const res = bridge.captureHighResForSession({
        deviceId,
        platform: dev?.platform ?? 'ios',
      });
      await notifyOverlay({ deviceId, kind: 'screenshot', caption: 'AI 截取模拟器验收画面' });
      console.log(JSON.stringify(res));
      return;
    }
  }

  console.log('用法: am [start [--no-open] | daemon | open [--print] | pair | status | relay [--host 0.0.0.0] [--port 8790] | edit enable|disable|status | observe enable|disable|status | sim list|boot|tap|swipe|type|button|screenshot|install-skill]');
  if (!['help', '--help', '-h'].includes(subcmd)) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[agent-mobile]', err?.code === 'ENOENT' || err?.code === 'ECONNREFUSED'
    ? '未找到本机服务，请先运行 am start' : err.message);
  process.exit(1);
});
