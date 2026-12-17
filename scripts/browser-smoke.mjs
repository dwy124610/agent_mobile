// bun run test:browser (Chrome). Everything, including the relay, stays on loopback.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { AgentMobileHostDaemon } from '../packages/host/src/daemon';
import { readDashboardToken } from '../packages/host/src/webDashboard';
import { startAgentMobileRelay } from '../packages/relay/src/server';
import { buildOfflineTerminalHtml } from '../apps/mobile/src/terminalHtml';
import { TERMINAL_THEMES } from '../apps/mobile/src/theme';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const dir = mkdtempSync(join(tmpdir(), 'am-browser-'));
const screenshot = process.env.AM_DOCS_SCREENSHOT;
if (screenshot) process.chdir('/tmp');
const relay = startAgentMobileRelay({ port: 0 });
const daemon = new AgentMobileHostDaemon({
  dashboardPortOverride: 0, customStateRootDir: dir, relayOverride: '127.0.0.1:' + relay.port,
});
if (screenshot) daemon.state.hostName = '示例主机';
daemon.start();
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(8000);
  const base = 'http://127.0.0.1:' + daemon.dashboardPort;
  await page.goto(base);
  await page.locator('#locked').waitFor();
  await page.goto('about:blank');
  await page.goto(base + '/#' + readDashboardToken(daemon.dirs.configDir, daemon.dashboardPort));
  await page.locator('main').waitFor();
  assert.equal(new URL(page.url()).hash, '');
  if (screenshot) {
    await page.getByLabel('运行 Node 环境', { exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('退出码 0'));
    await page.mouse.move(0, 0);
    await page.waitForTimeout(200);
    await page.screenshot({ path: screenshot });
  }
  await page.click('#create');
  await page.fill('[name=name]', '浏览器验收');
  await page.fill('[name=command]', "printf '输出正常\\n'; sleep 60");
  await page.click('#editor .primary');
  await page.getByLabel('运行 浏览器验收', { exact: true }).click();
  await page.locator('#log').getByText('输出正常').waitFor();
  await page.getByLabel('停止 浏览器验收', { exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('已停止'));
  await page.getByLabel('编辑 浏览器验收', { exact: true }).click();
  await page.fill('[name=command]', "printf '修改后'");
  await page.click('#editor .primary');
  await page.locator('#cmd').getByText('修改后', { exact: false }).waitFor();
  await page.locator('#run').click();
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('退出码 0'));
  assert.equal(await page.locator('#log').textContent(), '修改后');
  await page.getByLabel('编辑 浏览器验收', { exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.click('#remove');
  await page.locator('#editor').waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 375, height: 812 });
  for (const tab of ['devices', 'agents', 'workspace']) {
    await page.locator('[data-tab=' + tab + ']').click();
    if (tab === 'devices') {
      await page.click('#generate');
      await page.waitForFunction(() => document.querySelector('#qr').naturalWidth > 0);
    }
    if (tab === 'agents') {
      const first = page.getByRole('switch').first();
      const before = await first.getAttribute('aria-checked');
      await first.click();
      await page.waitForFunction((v) => document.querySelector('[role=switch]').getAttribute('aria-checked') !== v, before);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  }
  const terminal = await browser.newPage({ viewport: { width: 390, height: 540 } });
  terminal.on('pageerror', (err) => errors.push(err.message));
  await terminal.evaluate(() => {
    window.messages = [];
    window.ReactNativeWebView = { postMessage: (m) => window.messages.push(JSON.parse(m)) };
  });
  await terminal.setContent(buildOfflineTerminalHtml(TERMINAL_THEMES.ghostty_dark));
  await terminal.waitForFunction(() => window.messages.some((m) => m.type === 'resize'), null, { timeout: 3000 });
  let offset = 0;
  const feed = async (text) => {
    const bytes = Buffer.from(text);
    offset += bytes.length;
    await terminal.evaluate((data) => window.dispatchEvent(new MessageEvent('message', { data })), {
      type: 'ptyChunk', dataBase64: bytes.toString('base64'), endOffset: offset,
    });
    await terminal.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  };
  const screen = terminal.locator('#screen');
  await feed('\x1b[38;2;31;128;205m╭─╮\x1b[0m');
  const chinese = Buffer.from('中文');
  await feed(chinese.subarray(0, 2));
  await feed(chinese.subarray(2));
  assert.match(await screen.textContent(), /╭─╮中文/);
  assert.match(await screen.innerHTML(), /rgb\(31,\s*128,\s*205\)/);
  await feed('\x1b[?1049hALT');
  assert.match(await screen.textContent(), /ALT/);
  assert.doesNotMatch(await screen.textContent(), /中文/);
  await feed('\x1b[?1049l\x1b[?2026hPENDING');
  assert.doesNotMatch(await screen.textContent(), /PENDING/);
  await feed('\x1b[?2026l');
  assert.match(await screen.textContent(), /中文PENDING/);
  assert.deepEqual(errors, []);
  console.log('PASS: dashboard lifecycle, QR, Agent toggles, mobile layout and offline terminal');
} finally {
  await browser.close();
  await daemon.stop();
  await relay.stop();
  rmSync(dir, { recursive: true, force: true });
}
