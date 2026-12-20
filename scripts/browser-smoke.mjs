// bun run test:browser (Chrome). Everything, including the relay, stays on loopback.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { DEFAULT_RELAY_DOMAIN, normalizeRelayEndpoints } from '@agent-mobile/protocol';
import { AgentMobileHostDaemon } from '../packages/host/src/daemon';
import { readDashboardToken } from '../packages/host/src/webDashboard';
import { startAgentMobileRelay } from '../packages/relay/src/server';
import { buildOfflineTerminalHtml } from '../apps/mobile/src/terminalHtml';
import { TERMINAL_THEMES } from '../apps/mobile/src/palettes';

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
  // Default landing tab is 设备绑定 and auto-generates the pairing QR code on load.
  await page.waitForFunction(() => document.querySelector('#qr')?.naturalWidth > 0);
  await page.locator('#mobileDownloadUrl').waitFor();
  assert.match(await page.locator('#mobileDownloadUrl').inputValue(), /^http:\/\/[^:]+:\d+\/$/);
  assert.equal(await page.locator('#copyMobileDownload').isEnabled(), true);
  assert.equal(await page.locator('#openMobileDownload').count(), 0);
  assert.equal(await page.locator('#officialEndpoint').textContent(), '官方中继（自动配置）');
  assert.doesNotMatch(await page.locator('body').innerText(), /121\.41\.12\.23/);
  if (screenshot) {
    await page.mouse.move(0, 0);
    await page.waitForTimeout(250);
    await page.screenshot({ path: screenshot });
  }
  // Test 3-mode transport switcher & tutorial dialog
  await page.click('#transportModes [data-mode=custom]');
  await page.click('#probeCustom');
  await page.locator('#customProbeStatus').getByText('测活成功', { exact: false }).waitFor();
  await page.click('[data-open-guide=custom]');
  await page.locator('#tutorialDialog[open]').waitFor();
  await page.click('#guideTabs [data-guide=lan]');
  await page.locator('[data-guide-panel=lan]:not([hidden])').waitFor();
  await page.click('#tutorialDialog [data-close]');
  await page.locator('#tutorialDialog').waitFor({ state: 'hidden' });
  await page.click('#transportModes [data-mode=lan]');
  await page.locator('[data-mode-panel=lan]:not([hidden])').waitFor();

  // Switch to 脚本工作台 for script CRUD & execution checks
  await page.locator('[data-tab=workspace]').click();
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
  assert.deepEqual(await (await fetch('http://127.0.0.1:' + relay.port + '/health')).json(), { ok: true, service: 'agent-mobile-relay' });
  const terminal = await browser.newPage({ viewport: { width: 390, height: 540 }, hasTouch: true });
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
  const observe = await browser.newPage({ viewport: { width: 390, height: 540 }, hasTouch: true });
  observe.on('pageerror', err => errors.push(err.message));
  await observe.evaluate(() => {
    window.messages = [];
    window.ReactNativeWebView = { postMessage: m => window.messages.push(JSON.parse(m)) };
  });
  await observe.setContent(buildOfflineTerminalHtml(TERMINAL_THEMES.ghostty_dark, 12.5, 'observe'));
  await observe.waitForFunction(() => window.messages.some(m => m.type === 'ready'));
  const observeBody = '│ 观察内容 <input>，不要解释为控件📌\n' + Array.from({length: 90}, (_, i) => 'keep-' + i).join('\n');
  await observe.evaluate(body => {
    for (const data of [{type:'observeSnapshot',body}, {type:'setChat',enabled:true}, {type:'setRawKeyboard',enabled:true},
      {type:'ptyChunk',dataBase64:'ZWNobw==',endOffset:4}, {type:'resize',cols:55,rows:30}]) {
      window.dispatchEvent(new MessageEvent('message',{data}));
    }
  }, observeBody);
  assert.equal(await observe.locator('#grid').textContent(), observeBody);
  assert.equal(await observe.locator('input, textarea, [contenteditable]').count(), 0);
  assert.deepEqual(await observe.evaluate(() => window.messages.map(m => m.type)), ['ready']);
  await observe.evaluate(() => { document.querySelector('#viewport').scrollTop=0; });
  await observe.waitForFunction(() => document.querySelector('#viewport').scrollTop === 0 && !document.querySelector('#latest').hidden);
  await observe.evaluate(body => window.dispatchEvent(new MessageEvent('message',{
    data:{type:'observeSnapshot',body}})), observeBody + '\nnew observation');
  assert.equal(await observe.evaluate(() => document.querySelector('#viewport').scrollTop), 0);
  await observe.close();
  const screen = terminal.locator('#screen');
  await feed('\x1b[38;2;31;128;205m╭─╮\x1b[0m');
  const chinese = Buffer.from('中文');
  await feed(chinese.subarray(0, 2));
  await feed(chinese.subarray(2));
  assert.match(await screen.textContent(), /╭─╮中文/);
  assert.match(await screen.innerHTML(), /rgb\(31,\s*128,\s*205\)/);
  await feed('\x1b[31mRED\x1b[0m');
  for (const palette of [TERMINAL_THEMES.clean_light, TERMINAL_THEMES.ghostty_dark]) {
    await terminal.evaluate((id) => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'setPalette', id },
    })), palette.id);
    const colors = await terminal.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return [root.getPropertyValue('--ansi-1'), getComputedStyle(document.body).backgroundColor];
    });
    assert.equal(colors[0], palette.ansi[1]);
    assert.equal(colors[1], palette.isDark ? 'rgb(13, 17, 23)' : 'rgb(255, 255, 255)');
    assert.match(await screen.textContent(), /中文RED/);
  }
  await feed('\x1b[?1049hALT');
  assert.match(await screen.textContent(), /ALT/);
  assert.doesNotMatch(await screen.textContent(), /中文/);
  await feed('\x1b[?1049l\x1b[?2026hPENDING');
  assert.doesNotMatch(await screen.textContent(), /PENDING/);
  await feed('\x1b[?2026l');
  assert.match(await screen.textContent(), /中文REDPENDING/);
  // The soft keyboard can take away more than half the rows during a live session.
  const lines = Array.from({ length: 25 }, (_, n) => 'output-' + String(n).padStart(2, '0'));
  await feed('\x1b[2J\x1b[H' + lines.join('\r\n'));
  for (const height of [233, 540, 310, 540]) {
    await terminal.setViewportSize({ width: 390, height });
    await terminal.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const visible = await terminal.locator('.row').evaluateAll(rows => {
      const last = rows.find(r => r.textContent.includes('output-24'));
      const bounds = last?.getBoundingClientRect();
      return !!bounds && bounds.top >= 0 && bounds.bottom <= window.innerHeight;
    });
    assert.equal(visible, true, 'the latest output must stay visible at ' + height + 'px');
    assert.equal((await screen.textContent()).match(/output-\d+/g)?.length, lines.length);
  }
  await feed('\r\n' + Array.from({ length: 120 }, (_, n) => 'scroll-history-' + n).join('\r\n'));
  await terminal.waitForFunction(() => document.querySelector('#viewport').scrollTop > 600);
  const cdp = await terminal.context().newCDPSession(terminal);
  const swipe = async (x, y, endX, endY) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 8; step++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
        x: Math.round(x + (endX - x) * step / 8), y: Math.round(y + (endY - y) * step / 8),
      }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await swipe(180, 140, 181, 445);
  await terminal.waitForFunction(() => {
    const v = document.querySelector('#viewport');
    return v.scrollHeight - v.clientHeight - v.scrollTop > 70;
  });
  assert.deepEqual(await terminal.evaluate(() => window.messages.filter(m => m.type === 'switchSession')), []);
  await swipe(320, 200, 56, 204);
  await swipe(56, 263, 320, 261);
  const touches = await terminal.evaluate(() => window.messages.filter(m => ['switchSession', 'rawKey'].includes(m.type)));
  assert.deepEqual(touches, [
    { type: 'switchSession', direction: 1 },
    { type: 'switchSession', direction: -1 },
  ]);
  await cdp.detach();
  const history = Array.from({ length: 155 }, (_, n) => '满屏历史-' + n);
  await feed('\x1b[?1049h\x1b[H' + history.join('\r\n'));
  await terminal.waitForFunction(() => document.querySelector('#viewport').scrollTop > 700);
  const replayCdp = await terminal.context().newCDPSession(terminal);
  const slide = async (a, b) => {
    await replayCdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 180, y: a }] });
    for (let n = 1; n <= 7; n++) await replayCdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x: 180, y: Math.round(a + (b - a) * n / 7) }],
    });
    await replayCdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await slide(140, 440);
  await terminal.locator('#latest').waitFor({ state: 'visible' });
  await terminal.waitForFunction(() => {
    const v = document.querySelector('#viewport');
    return v.scrollHeight - v.clientHeight - v.scrollTop > 150;
  });
  await feed('\r\n\x1b]8;;bad-link\x1b');
  await feed('\\\x1b[38:2::250:50:42m╭─╮兼容 👩🏽‍💻 e\u0301\x1bP');
  await feed('bad-secret\x1b');
  await feed('\\\x1b[0m');
  const rendered = await screen.textContent();
  assert.match(rendered, /╭─╮兼容 👩🏽‍💻 é/);
  assert.doesNotMatch(rendered, /bad-link|bad-secret|�/);
  assert.match(await screen.innerHTML(), /color:rgb\(250,50,42\)/);
  assert.ok(await terminal.locator('#latest').isVisible(), 'new output must not jump away from existing history');
  await terminal.locator('#latest').click();
  await terminal.locator('#latest').waitFor({ state: 'hidden' });
  await replayCdp.detach();
  const repaint = Array.from({ length: 20 }, (_, frame) => {
    const lines = Array.from({ length: 24 }, (_, i) =>
      '\x1b[' + (i + 1) + ';1H\x1b[2K' + 'REPAINT-' + (i + frame + 1));
    return '\x1b[?2026h' + lines.join('') + '\x1b[?2026l';
  });
  await feed('\x1b[?1049l\x1b[?1049h' + repaint.join(''));
  const capturedRepaints = await terminal.locator('#scrollback').textContent();
  assert.match(capturedRepaints, /REPAINT-1\s/);
  assert.match(capturedRepaints, /REPAINT-19\s/);
  assert.equal((capturedRepaints.match(/REPAINT-1\s/g) ?? []).length, 1);
  // Opening a long-running session can replay a bounded suffix which lacks
  // the alternate buffer entry marker. The synchronized viewport still scrolls.
  await feed('\x1b[?1049l\x1b[3J\x1b[H' + repaint.join(''));
  const boundedReplayHistory = await terminal.locator('#scrollback').textContent();
  assert.match(boundedReplayHistory, /REPAINT-1\s/);
  assert.equal((boundedReplayHistory.match(/REPAINT-1\s/g) ?? []).length, 1);
  // Chat consumes painted cells only while selected. A cursor repaint replaces
  // the previous reply and the underlying terminal remains available.
  const setChat = enabled => terminal.evaluate(enabled => window.dispatchEvent(
    new MessageEvent('message', {data: {type:'setChat', enabled}})), enabled);
  const frames = () => terminal.evaluate(() => window.messages.filter(m => m.type === 'chatFrame').map(m => m.body));
  assert.deepEqual(await frames(), []);
  await feed('\x1b[3J\x1b[2J\x1b[H› 你好\r\n• \x1b[31mWorking\x1b[0m');
  await setChat(true);
  assert.deepEqual(await frames(), ['› 你好\n• Working']);
  await feed('\x1b[?2026h\r\x1b[2K• Done\x1b[?2026l');
  await terminal.waitForFunction(() => window.messages.some(m => m.body === '› 你好\n• Done'), null, {timeout: 3000});
  await setChat(false);
  await feed('\r\x1b[2K• Next');
  await terminal.waitForTimeout(180);
  assert.equal((await frames()).length, 2);
  assert.match(await screen.textContent(), /Next/);

  // A reconnect may split a synchronized repaint over several animation frames.
  const gaps = await terminal.evaluate(async () => {
    const grid = document.querySelector('#grid');
    const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
    const push = (text, reset) => window.dispatchEvent(new MessageEvent('message', {
      data: {type:'ptyChunk', isSnapshotReset:reset, dataBase64:btoa(text), endOffset:text.length},
    }));
    let previous = 'Next';
    const gaps = [];
    for (let i = 0; i < 30; i++) {
      push('\x1b[?2026h\x1b[2J', true);
      await tick();
      if (!grid.textContent.includes(previous)) gaps.push(i);
      previous = 'ready-' + i;
      push(previous + '\x1b[?2026l', false);
      await tick();
      if (!grid.textContent.includes(previous)) throw Error('missing new terminal paint');
    }
    return gaps;
  });
  assert.deepEqual(gaps, [], 'snapshot replay must retain the last complete paint');
  const install = await browser.newPage();
  install.on('pageerror', (err) => errors.push(err.message));
  const site = normalizeRelayEndpoints(DEFAULT_RELAY_DOMAIN).httpBase;
  await install.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== site) return route.abort();
    if (url.pathname === '/health') return route.fulfill({ json: { ok: true } });
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!['index.html', 'style.css', 'site.js'].includes(file)) return route.abort();
    return route.fulfill({ path: join(import.meta.dir, '../packages/relay/site', file) });
  });
  await install.goto(site);
  await install.getByText('中继在线', { exact: true }).waitFor({ timeout: 5000 });
  const installCmd = (await install.locator('#install').textContent())?.trim() ?? '';
  assert.match(installCmd, /^npm install -g (?:agent-mobile-host|\.\/agent-mobile-host-\d+\.\d+\.\d+\.tgz)(?:\s|$)/);
  const downloadHref = await install.locator('#download-install').getAttribute('href');
  assert.match(downloadHref ?? '', /^\/releases\/agent-mobile-host-\d+\.\d+\.\d+\.tgz$/);
  assert.ok(!(await install.locator('body').textContent()).includes(new URL(site).hostname));
  assert.equal(await install.locator('a[href$=".sha256"]').getAttribute('href'), downloadHref + '.sha256');
  for (const width of [320, 390, 768, 1366]) {
    await install.setViewportSize({ width, height: 820 });
    assert.equal(await install.evaluate(() => document.documentElement.scrollWidth), width);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: dashboard, QR, Agent toggles, responsive install page and offline terminal');
} finally {
  await browser.close();
  await daemon.stop();
  await relay.stop();
  rmSync(dir, { recursive: true, force: true });
}
