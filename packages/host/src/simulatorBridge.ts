import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomId } from '@agent-mobile/protocol';
import type {
  SimulatorAiActionOverlay,
  SimulatorDeviceItem,
  SimulatorFramePacket,
} from '@agent-mobile/protocol';
import { resolveExecutableOnHost } from './agents';

const capture = promisify(execFile);

interface ActiveSimStream {
  deviceId: string;
  platform: 'ios' | 'android';
  maxFps: number;
  maxWidth: number;
  subscribers: Set<string>;
  lastFrameHash?: string;
  seq: number;
  timer?: ReturnType<typeof setInterval>;
  capturing: boolean;
}

/**
 * 参考 stablyai/orca 的 Mobile Emulator 与 orca-emulator 技能桥接引擎：
 * 1. 支持枚举和冷启动 macOS iOS Simulator (xcrun simctl) 与 Android Emulator (adb)；
 * 2. 按需采集低带宽缩放帧并通过哈希比对实现「静止画面 0 fps 零流量」；
 * 3. 通过 am sim install-skill 安装 am-emulator SKILL.md，AI 执行 am sim tap/swipe/type 时实时向手机端广播触控涟漪轨迹。
 */
export class MobileSimulatorBridge {
  private readonly capturesDir: string;
  private readonly dashboardPort: number;
  private readonly onFrame: (mobileIds: string[], frame: SimulatorFramePacket) => void;
  private readonly onAiAction: (action: SimulatorAiActionOverlay) => void;
  private readonly streams = new Map<string, ActiveSimStream>();
  private readonly xcrunBin: string | undefined;
  private readonly adbBin: string | undefined;
  private devicesCache?: { time: number; devices: SimulatorDeviceItem[] };
  private refreshInFlight?: Promise<SimulatorDeviceItem[]>;
  private static readonly DEVICES_CACHE_TTL_MS = 30_000;

  constructor(
    capturesDir: string,
    dashboardPort: number,
    onFrame: (mobileIds: string[], frame: SimulatorFramePacket) => void,
    onAiAction: (action: SimulatorAiActionOverlay) => void,
  ) {
    this.capturesDir = capturesDir;
    this.dashboardPort = dashboardPort;
    this.onFrame = onFrame;
    this.onAiAction = onAiAction;
    this.xcrunBin = process.platform === 'darwin' ? resolveExecutableOnHost('xcrun') : undefined;
    this.adbBin = resolveExecutableOnHost('adb') ??
      resolveExecutableOnHost(join(process.env.ANDROID_HOME || join(homedir(), 'Library', 'Android', 'sdk'), 'platform-tools', 'adb'));
    // Pre-warm simulator inventory asynchronously so buildSnapshot() never blocks the event loop
    void this.refreshDevicesAsync();
  }

  get isIosSimctlAvailable(): boolean {
    return Boolean(this.xcrunBin);
  }

  get isAndroidAdbAvailable(): boolean {
    return Boolean(this.adbBin);
  }

  /**
   * Non-blocking device listing: returns cached simulators immediately and refreshes
   * asynchronously in the background when the cache is stale.
   */
  listDevices(): SimulatorDeviceItem[] {
    const now = Date.now();
    if (!this.devicesCache || now - this.devicesCache.time >= MobileSimulatorBridge.DEVICES_CACHE_TTL_MS) {
      void this.refreshDevicesAsync();
    }
    return this.devicesCache?.devices ?? [];
  }

  async refreshDevicesAsync(force = false): Promise<SimulatorDeviceItem[]> {
    if (
      !force &&
      this.devicesCache &&
      Date.now() - this.devicesCache.time < MobileSimulatorBridge.DEVICES_CACHE_TTL_MS
    ) {
      return this.devicesCache.devices;
    }
    if (this.refreshInFlight) return this.refreshInFlight;

    this.refreshInFlight = (async () => {
      const list: SimulatorDeviceItem[] = [];
      if (this.xcrunBin) {
        try {
          const { stdout: raw } = await capture(
            this.xcrunBin,
            ['simctl', 'list', 'devices', 'available', '--json'],
            { encoding: 'utf-8', timeout: 3500, maxBuffer: 4 * 1024 * 1024 },
          );
          const parsed = JSON.parse(raw) as {
            devices?: Record<
              string,
              Array<{ udid: string; name: string; state: string; isAvailable?: boolean }>
            >;
          };
          for (const [runtime, devs] of Object.entries(parsed.devices ?? {})) {
            const osVer = runtime.split('.').pop()?.replace(/-/g, ' ') ?? 'iOS';
            for (const d of devs) {
              if (d.isAvailable === false) continue;
              if (!d.name.includes('iPhone') && !d.name.includes('iPad') && d.state !== 'Booted') {
                continue;
              }
              list.push({
                deviceId: d.udid,
                platform: 'ios',
                name: d.name,
                osVersion: osVer,
                state: d.state === 'Booted' ? 'booted' : 'shutdown',
                screenWidth: 393,
                screenHeight: 852,
              });
            }
          }
        } catch {
          // simctl not ready
        }
      }

      if (this.adbBin) {
        try {
          const { stdout: out } = await capture(this.adbBin, ['devices', '-l'], {
            encoding: 'utf-8',
            timeout: 2500,
          });
          for (const line of out.split('\n').slice(1)) {
            const trimmed = line.trim();
            if (!/^\S+\s+device\b/.test(trimmed)) continue;
            const serial = trimmed.split(/\s+/)[0]!;
            let screenWidth = 412;
            let screenHeight = 915;
            try {
              const { stdout: sizeOut } = await capture(this.adbBin, ['-s', serial, 'shell', 'wm', 'size'], {
                timeout: 1200,
                encoding: 'utf-8',
              });
              const size = sizeOut.trim().match(/(\d+)x(\d+)$/);
              if (size) {
                screenWidth = Number(size[1] || 412);
                screenHeight = Number(size[2] || 915);
              }
            } catch {
              // ignore wm size lookup failure
            }
            const modelMatch = /model:([^\s]+)/.exec(trimmed);
            list.push({
              deviceId: serial,
              platform: 'android',
              name: modelMatch?.[1]?.replace(/_/g, ' ') ?? serial,
              osVersion: 'Android',
              state: 'booted',
              screenWidth,
              screenHeight,
            });
          }
        } catch {
          // adb not running
        }
      }

      const devices = list
        .sort((a, b) => Number(b.state === 'booted') - Number(a.state === 'booted') || b.name.localeCompare(a.name))
        .slice(0, 20);
      this.devicesCache = { time: Date.now(), devices };
      return devices;
    })().finally(() => {
      this.refreshInFlight = undefined;
    });

    return this.refreshInFlight;
  }

  async bootDeviceAsync(deviceId: string, platform: 'ios' | 'android'): Promise<SimulatorDeviceItem[]> {
    const devices = await this.refreshDevicesAsync(false);
    const target = devices.find((d) => d.deviceId === deviceId && d.platform === platform);
    if (target?.state === 'booted') return devices;
    if (!target || platform !== 'ios' || !this.xcrunBin) throw new Error('设备不可用，请检查模拟器安装与启动状态');
    this.devicesCache = undefined;
    await capture(this.xcrunBin, ['simctl', 'boot', deviceId], { timeout: 8000 });
    try {
      await capture('open', ['-a', 'Simulator'], { timeout: 3000 });
    } catch {
      // A headless simulator can still stream frames.
    }
    return this.refreshDevicesAsync(true);
  }

  bootDevice(deviceId: string, platform: 'ios' | 'android'): void {
    const target = this.listDevices().find((d) => d.deviceId === deviceId && d.platform === platform);
    if (target?.state === 'booted') return;
    if (platform !== 'ios' || !this.xcrunBin) throw new Error('设备不可用，请检查模拟器安装与启动状态');
    this.devicesCache = undefined;
    execFileSync(this.xcrunBin, ['simctl', 'boot', deviceId], { stdio: 'ignore', timeout: 8000 });
    try {
      execFileSync('open', ['-a', 'Simulator'], { stdio: 'ignore' });
    } catch {
      // A headless simulator can still stream frames.
    }
  }

  subscribeStream(
    mobileId: string,
    deviceId: string,
    platform: 'ios' | 'android',
    maxFps = 8,
    maxWidth = 360,
  ): void {
    this.unsubscribeMobile(mobileId);
    let stream = this.streams.get(deviceId);
    if (!stream) {
      const intervalMs = Math.max(80, Math.round(1000 / Math.min(15, Math.max(1, maxFps))));
      stream = {
        deviceId,
        platform,
        maxFps,
        maxWidth,
        subscribers: new Set([mobileId]),
        seq: 0,
        capturing: false,
      };
      stream.timer = setInterval(() => this.captureFrameTick(deviceId), intervalMs);
      this.streams.set(deviceId, stream);
      // 立即捕获首帧发给新打开面板的手机
      setTimeout(() => this.captureFrameTick(deviceId, true), 10);
    } else {
      stream.subscribers.add(mobileId);
      stream.lastFrameHash = undefined; // 强制推送最新一帧给新订阅者
    }
  }

  unsubscribeMobile(mobileId: string, deviceId?: string): void {
    for (const [id, st] of this.streams.entries()) {
      if (deviceId && id !== deviceId) continue;
      st.subscribers.delete(mobileId);
      if (st.subscribers.size === 0) {
        if (st.timer) clearInterval(st.timer);
        this.streams.delete(id);
      }
    }
  }

  private async captureFrameTick(deviceId: string, forceSend = false): Promise<void> {
    const st = this.streams.get(deviceId);
    if (!st || st.capturing || st.subscribers.size === 0) return;
    st.capturing = true;
    const tmp = join(this.capturesDir, '.live_' + randomId() + '.jpg');
    try {
      // Keep simulator capture off the PTY/RPC event loop.
      let source: Buffer;
      if (st.platform === 'ios' && this.xcrunBin) {
        await capture(this.xcrunBin, ['simctl', 'io', deviceId, 'screenshot', '--type=jpeg', tmp], { timeout: 3000 });
        source = await Bun.file(tmp).bytes().then((b) => Buffer.from(b));
      } else if (st.platform === 'android' && this.adbBin) {
        source = (await capture(this.adbBin, ['-s', deviceId, 'exec-out', 'screencap', '-p'], {
          encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: 3000,
        })).stdout;
      } else return;
      const image = new Bun.Image(source);
      const { width, height } = await image.metadata();
      const scale = Math.min(1, st.maxWidth / width, st.maxWidth * 2.5 / height);
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      const bytes = await image.resize(w, h).jpeg({ quality: 62 }).buffer();
      if (this.streams.get(deviceId) !== st) return;
      const hash = createHash('sha256').update(bytes).digest('hex');
      if (!forceSend && hash === st.lastFrameHash) return;
      st.lastFrameHash = hash;
      this.onFrame([...st.subscribers], {
        deviceId, platform: st.platform, seq: ++st.seq, capturedAt: new Date().toISOString(),
        mimeType: 'image/jpeg', width: w, height: h, imageBase64: bytes.toString('base64'),
      });
    } catch {
      // A booting device can temporarily report no screen.
    } finally {
      try { unlinkSync(tmp); } catch { /* Already removed or captured in memory. */ }
      st.capturing = false;
    }
  }

  interactFromMobile(opts: {
    deviceId: string;
    platform: 'ios' | 'android';
    kind: 'tap' | 'swipe' | 'type' | 'button';
    normX?: number;
    normY?: number;
    endNormX?: number;
    endNormY?: number;
    text?: string;
    button?: 'home' | 'back' | 'rotate' | 'lock';
  }): void {
    const dev = this.listDevices().find((d) => d.deviceId === opts.deviceId);
    if (!dev || dev.state !== 'booted') throw new Error('未找到运行中的模拟器');
    for (const n of [opts.normX, opts.normY, opts.endNormX, opts.endNormY]) {
      if (n !== undefined && (!Number.isFinite(n) || n < 0 || n > 1)) throw new Error('触控坐标应在 0 到 1 之间');
    }
    const w = dev.screenWidth - 1;
    const h = dev.screenHeight - 1;
    const x = Math.round((opts.normX ?? 0.5) * w);
    const y = Math.round((opts.normY ?? 0.5) * h);
    const ex = Math.round((opts.endNormX ?? opts.normX ?? 0.5) * w);
    const ey = Math.round((opts.endNormY ?? opts.normY ?? 0.5) * h);

    if (opts.platform === 'android' && this.adbBin) {
      if (opts.kind === 'tap') {
        execFileSync(this.adbBin, ['-s', opts.deviceId, 'shell', 'input', 'tap', String(x), String(y)]);
      } else if (opts.kind === 'swipe') {
        execFileSync(this.adbBin, [
          '-s',
          opts.deviceId,
          'shell',
          'input',
          'swipe',
          String(x),
          String(y),
          String(ex),
          String(ey),
          '260',
        ]);
      } else if (opts.kind === 'type' && opts.text) {
        execFileSync(this.adbBin, ['-s', opts.deviceId, 'shell', 'input', 'text', opts.text.replace(/\s/g, '%s')]);
      } else if (opts.kind === 'button') {
        const keycode = opts.button === 'home' ? '3' : opts.button === 'back' ? '4' : '26';
        execFileSync(this.adbBin, ['-s', opts.deviceId, 'shell', 'input', 'keyevent', keycode]);
      }
    } else if (opts.platform === 'ios' && this.xcrunBin) {
      const idbBin = resolveExecutableOnHost('idb');
      if (idbBin && opts.kind === 'tap') {
        execFileSync(idbBin, ['ui', 'tap', '--udid', opts.deviceId, String(x), String(y)]);
      } else if (idbBin && opts.kind === 'swipe') {
        execFileSync(idbBin, ['ui', 'swipe', '--udid', opts.deviceId, String(x), String(y), String(ex), String(ey)]);
      } else if (idbBin && opts.kind === 'type' && opts.text) {
        execFileSync(idbBin, ['ui', 'text', '--udid', opts.deviceId, opts.text]);
      } else if (opts.kind === 'button' && opts.button === 'home') {
        try {
          execFileSync('osascript', [
            '-e',
            'tell application "Simulator" to activate',
            '-e',
            'tell application "System Events" to keystroke "h" using {command down, shift down}',
          ]);
        } catch {
          throw new Error('无法发送 Home 按键，请检查辅助功能权限');
        }
      } else {
        throw new Error('iOS 触控需要 idb，或当前按键不受支持');
      }
    } else {
      throw new Error('当前设备缺少操控工具');
    }

    // 操控后立即强制刷新一帧给手机反馈最新界面
    setTimeout(() => this.captureFrameTick(opts.deviceId, true), 180);
  }

  recordAndBroadcastAiAction(payload: Omit<SimulatorAiActionOverlay, 'actionId' | 'timestamp'>): SimulatorAiActionOverlay {
    const event: SimulatorAiActionOverlay = {
      ...payload,
      actionId: `sim_act_${randomId().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
    };
    this.onAiAction(event);
    setTimeout(() => this.captureFrameTick(payload.deviceId, true), 150);
    return event;
  }

  captureHighResForSession(opts: {
    deviceId: string;
    platform: 'ios' | 'android';
    note?: string;
    highlightNormRect?: { x: number; y: number; w: number; h: number };
  }): { savedPath: string; promptSnippet: string } {
    mkdirSync(this.capturesDir, { recursive: true });
    const fileName = `sim_${opts.platform}_${Date.now()}.png`;
    const savedPath = join(this.capturesDir, fileName);

    if (opts.platform === 'ios' && this.xcrunBin) {
      execFileSync(this.xcrunBin, ['simctl', 'io', opts.deviceId, 'screenshot', savedPath], {
        stdio: 'ignore',
        timeout: 4000,
      });
    } else if (opts.platform === 'android' && this.adbBin) {
      const png = execFileSync(this.adbBin, ['-s', opts.deviceId, 'exec-out', 'screencap', '-p'], {
        maxBuffer: 15 * 1024 * 1024,
        timeout: 4000,
      });
      writeFileSync(savedPath, png);
    } else {
      throw new Error('当前宿主机未检测到对应模拟器截图工具');
    }

    if (opts.highlightNormRect) {
      const rect = opts.highlightNormRect;
      const png = PNG.sync.read(readFileSync(savedPath));
      const cx = (rect.x + rect.w / 2) * png.width;
      const cy = (rect.y + rect.h / 2) * png.height;
      const rx = Math.max(10, rect.w * png.width / 2);
      const ry = Math.max(10, rect.h * png.height / 2);
      const stroke = Math.max(2, Math.round(png.width / 300));
      for (let angle = 0; angle < Math.PI * 2; angle += 0.5 / Math.max(rx, ry)) {
        const x = Math.round(cx + rx * Math.cos(angle));
        const y = Math.round(cy + ry * Math.sin(angle));
        for (let j = Math.max(0, y - stroke); j <= Math.min(png.height - 1, y + stroke); j++) {
          for (let i = Math.max(0, x - stroke); i <= Math.min(png.width - 1, x + stroke); i++) {
            png.data.writeUInt32BE(0xff4136ff, (j * png.width + i) * 4);
          }
        }
      }
      writeFileSync(savedPath, PNG.sync.write(png));
    }
    const regionHint = opts.highlightNormRect
      ? `（重点关注画面归一化区域 x=${Math.round(opts.highlightNormRect.x * 100)}%, y=${Math.round(opts.highlightNormRect.y * 100)}%）`
      : '';
    const promptSnippet = `@${savedPath} ${regionHint}${opts.note ? ` ${opts.note}` : ' 请检查并修复模拟器当前界面中的问题。'}`.trim();
    return { savedPath, promptSnippet };
  }

  installEmulatorSkill(): void {
    const skillDir = join(homedir(), '.agents', 'skills', 'am-emulator');
    mkdirSync(skillDir, { recursive: true });
    const content = [
      '---',
      'name: am-emulator',
      'description: 通过 Agent Mobile (am sim) 操控本机 iOS Simulator 与 Android Emulator，并在用户手机终端面板上实时回显你的点击与验收轨迹。',
      '---',
      '# Agent Mobile Emulator (`am sim`)',
      '',
      '当需要验证移动端 UI、点击按钮、输入文本或截取模拟器证据时，优先调用 `am sim` 命令（手机端会同步实时显示你的点击涟漪轨迹）：',
      '',
      '- 列出设备：`am sim list`',
      '- 启动设备：`am sim boot <deviceId>`',
      '- 点击坐标：`am sim tap <deviceId> <normX:0..1> <normY:0..1> "按钮描述"`',
      '- 滑动屏幕：`am sim swipe <deviceId> <x1> <y1> <x2> <y2> "滑动说明"`',
      '- 输入文本：`am sim type <deviceId> "文本内容"`',
      '- 高清截图：`am sim screenshot <deviceId>`',
      '',
    ].join('\n');
    writeFileSync(join(skillDir, 'SKILL.md'), content, { flag: 'wx', mode: 0o600 });
  }

  stopAll(): void {
    for (const st of this.streams.values()) {
      if (st.timer) clearInterval(st.timer);
    }
    this.streams.clear();
  }
}
