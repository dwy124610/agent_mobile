import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SimulatorFramePacket } from '@agent-mobile/protocol';
import { MobileSimulatorBridge } from '../packages/host/src/simulatorBridge';

const id = process.env.AM_TEST_SIM_ID;
assert(id, 'Set AM_TEST_SIM_ID to a booted simulator showing a still image');
const dir = mkdtempSync(join(tmpdir(), 'am-screen-'));
const frames: SimulatorFramePacket[] = [];
const bridge = new MobileSimulatorBridge(dir, 0, (_, frame) => frames.push(frame), () => {});
try {
  const device = bridge.listDevices().find((d) => d.deviceId === id);
  assert(device?.state === 'booted');
  bridge.subscribeStream('smoke-test', id, device.platform, 3, 360);
  for (let i = 0; !frames.length && i < 50; i++) await Bun.sleep(100);
  assert(frames[0], 'No frames');
  const first = frames[0];
  const meta = await new Bun.Image(Buffer.from(first.imageBase64, 'base64')).metadata();
  assert.equal(meta.width, first.width);
  assert.equal(meta.height, first.height);
  await Bun.sleep(1800);
  bridge.unsubscribeMobile('smoke-test');
  const capture = bridge.captureHighResForSession({
    deviceId: id, platform: device.platform, highlightNormRect: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
  });
  const { PNG } = await import('pngjs');
  const png = PNG.sync.read(readFileSync(capture.savedPath));
  assert.equal(png.data.readUInt32BE((Math.round(png.height / 2) * png.width + Math.round(png.width * 0.75)) * 4), 0xff4136ff);
  assert(capture.promptSnippet.startsWith('@' + capture.savedPath));
  console.log(device.name, first.width, first.height, 'frames over 1.8s:', frames.length, 'annotated capture:', png.width, png.height);
  assert.equal(frames.length, 1, 'The device screen changed or duplicate frames were sent');
} finally {
  bridge.stopAll();
  rmSync(dir, { recursive: true, force: true });
}
