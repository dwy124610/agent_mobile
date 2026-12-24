/** The download-only LAN companion. Never reverse proxy it or the host dashboard. */
import { networkInterfaces } from 'node:os';
import QRCode from 'qrcode';
import config from '../../../apps/mobile/app.json';
import { join } from 'node:path';

const { AM_DOWNLOAD_BIND: bind, AM_SUPPORT_QR: supportPath, AM_IOS_VERIFIED_BUILD: iosBuild } = process.env;
const port = Number(process.env.AM_DOWNLOAD_PORT ?? '45981');
const state = process.env.AM_MOBILE_RELEASE_DIR ?? join(import.meta.dir, '../../../dist/mobile-local');
const apkName = `agent-mobile-${config.expo.version}-${config.expo.android.versionCode}.apk`;
const privateIpv4 = /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/;
const ownAddresses = Object.values(networkInterfaces()).flat().filter(a => a?.family === 'IPv4' && !a.internal);
const loopback = bind === '127.0.0.1';
const localQA = state.split('/').includes('qa-only');
if (!bind || (!loopback && (!privateIpv4.test(bind) || !ownAddresses.some(a => a?.address === bind))) ||
    !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('AM_DOWNLOAD_BIND must be loopback or an existing private LAN IPv4 address of this Mac and the port must be 1024–65535.');
}
if (iosBuild !== undefined && !/^\d+\.\d+\.\d+ \(\d+\)$/.test(iosBuild)) {
  throw new Error('Use a verified active build in AM_IOS_VERIFIED_BUILD, e.g. 1.2.3 (45); otherwise omit it.');
}
const apk = Bun.file(join(state, apkName));
const recordedHash = Bun.file(join(state, apkName + '.sha256'));
const apkBytes = await apk.exists() && await recordedHash.exists() ? await apk.arrayBuffer() : null;
const hash = apkBytes ? new Bun.CryptoHasher('sha256').update(apkBytes).digest('hex') : null;
if (hash && (await recordedHash.text()).trim() !== hash) throw new Error('Local APK checksum does not match.');
const support = supportPath ? Bun.file(supportPath) : undefined;
const qrBytes = support ? new Uint8Array(await support.arrayBuffer()) : null;
if (qrBytes && (qrBytes.length < 4 || qrBytes.length > 5_000_000 || qrBytes[0] !== 255 || qrBytes[1] !== 216)) {
  throw new Error('AM_SUPPORT_QR must be the designated account_info customer support JPEG.');
}
const origin = `http://${bind}:${port}`;
const download = `/android/${apkName}`;
const qr = hash && !loopback ? await QRCode.toString(origin + download, { type: 'svg', errorCorrectionLevel: 'M', margin: 4 }) : null;
const headers = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Agent Mobile · 本地安装</title><link rel="stylesheet" href="/style.css"></head><body><main>
<header class="page-head"><p class="eyebrow">${loopback ? '仅此 Mac · 本地安装' : '同一局域网 · 本地安装'}</p><h1>Agent Mobile</h1><p class="intro">在手机上安装 Android 版，或申请加入 iOS TestFlight。</p></header>
<div class="grid"><section class="card"><div class="card-head"><h2>Android</h2>${hash ?
  `<span class="pill">${config.expo.version}（${config.expo.android.versionCode}）· ${localQA ? '仅供本机 QA · 测试签名，不能覆盖正式版' : '本地侧载'}</span>` : ''}</div><div class="card-body">${hash ?
  `${qr ? '<div class="qr-mat"><img class="android" src="/android/qr.svg" width="220" height="220" alt="Android APK 下载二维码"></div><p class="note">手机与 Mac 连同一 Wi‑Fi 后扫码，直接下载 APK。</p>' : '<p class="note">网页目前只在 Mac 上打开。请在可信局域网中启用手机扫码。</p>'}<a class="button" href="${download}" download>下载 APK</a><details><summary>查看 SHA‑256 校验值</summary><code>${hash}</code></details>`
  : '<p class="note" role="status">暂无已校验的 Android 安装包。</p>'}</div></section>
<section class="card"><div class="card-head"><h2>iOS</h2>${iosBuild ?
  `<span class="pill pill-ok">TestFlight ${iosBuild} · 已启用内部测试</span>` : ''}</div><div class="card-body">${iosBuild ? '' : '<p class="note" role="status">尚未核实最新 TestFlight 构建状态。</p>'}
${qrBytes ? '<div class="qr-mat"><img class="support" src="/support.jpg" alt="微信客服加好友二维码"></div><p class="note">用微信扫码添加客服，申请加入 TestFlight。申请后需等待确认，不会自动加入。</p>' :
'<p class="note">客服二维码暂未配置。</p>'}</div></section></div></main></body></html>`;
const style = `*{box-sizing:border-box}:root{color-scheme:light;--bg:#fff;--panel:#fff;--muted-bg:#f4f7fb;--line:#dce3ee;--divider:#e8edf5;--ink:#0f172a;--muted:#475569;--primary:#1d5bff;--primary-hover:#1546db;--primary-soft:#eef4ff;--primary-border:#b7d0ff;--ok:#047857;--ok-soft:#ecfdf5;--ok-border:#86e7bc;--shadow:0 1px 2px rgb(15 23 42 / 3%);--sans:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace}body{margin:0;font:14px/1.6 var(--sans);background:var(--bg);color:var(--ink);-webkit-font-smoothing:antialiased}main{width:min(860px,100%);margin:auto;padding:clamp(24px,5vw,48px) clamp(16px,4vw,24px)}.page-head{margin-bottom:20px}.eyebrow{display:inline-flex;margin:0 0 8px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;color:var(--primary);background:var(--primary-soft);border:1px solid var(--primary-border)}h1{font-size:clamp(24px,4vw,32px);font-weight:700;letter-spacing:-.022em;margin:0;line-height:1.25}.intro{color:var(--muted);font-size:14px;margin:6px 0 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:16px;align-items:start}.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);overflow:hidden;animation:enter 220ms cubic-bezier(0,0,.2,1) both}.card:nth-child(2){animation-delay:35ms}.card-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:12px 16px;border-bottom:1px solid var(--divider)}.card-head h2{margin:0;font-size:16px;font-weight:600;display:flex;align-items:center;gap:8px}.card-head h2::before{content:"";width:3.5px;height:16px;border-radius:999px;background:linear-gradient(180deg,#1d5bff,#7fa8ff)}.pill{display:inline-flex;font-size:12px;font-weight:600;padding:2px 9px;border-radius:999px;color:var(--primary);background:var(--primary-soft);border:1px solid var(--primary-border);font-variant-numeric:tabular-nums}.pill-ok{color:var(--ok);background:var(--ok-soft);border-color:var(--ok-border)}.card-body{padding:16px;display:grid;gap:12px}.qr-mat{display:grid;place-items:center;padding:12px;border-radius:10px;background:var(--muted-bg);border:1px solid var(--divider)}img{display:block;max-width:100%;height:auto;border-radius:8px;background:#fff;border:1px solid var(--line)}.support{width:min(220px,100%)}.note{margin:0;color:var(--muted);font-size:13.5px;line-height:1.6}.button{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 16px;border-radius:8px;background:var(--primary);color:#fff;font-weight:600;text-decoration:none;width:max-content;transition:background-color 120ms ease,transform 80ms ease}.button:hover{background:var(--primary-hover)}.button:active{transform:scale(.98)}details{color:var(--muted);font-size:13px;padding:10px 12px;border-radius:8px;background:var(--muted-bg);border:1px solid var(--divider)}summary{cursor:pointer;font-weight:600;color:var(--ink)}code{display:block;margin-top:8px;font:12px/1.6 var(--mono);color:var(--ink);overflow-wrap:anywhere}a:focus-visible,summary:focus-visible{outline:2px solid var(--primary);outline-offset:2px}@keyframes enter{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){.card{animation:none}.button{transition:none}}`;
function respond(body: BodyInit | null, type: string, status = 200, extra = {}) {
  return new Response(body, { status, headers: { ...headers, ...extra, 'Content-Type': type } });
}
Bun.serve({ hostname: bind, port, fetch(req, server) {
  if (localQA && !loopback && server.requestIP(req)?.address !== bind) return respond(null, 'text/plain', 403);
  if (req.headers.get('host') !== `${bind}:${port}`) return respond(null, 'text/plain', 421);
  if (req.method !== 'GET' && req.method !== 'HEAD') return respond(null, 'text/plain', 405, { Allow: 'GET, HEAD' });
  const path = new URL(req.url).pathname;
  const body = (value: BodyInit) => req.method === 'GET' ? value : null;
  if (path === '/') return respond(body(html), 'text/html; charset=utf-8');
  if (path === '/style.css') return respond(body(style), 'text/css; charset=utf-8');
  if (path === '/support.jpg' && qrBytes) return respond(body(qrBytes), 'image/jpeg');
  if (path === '/android/qr.svg' && qr) return respond(body(qr), 'image/svg+xml');
  if (path === download + '.sha256' && hash) return respond(body(`${hash}  ${apkName}\n`), 'text/plain');
  if (path === download && apkBytes) return respond(body(apkBytes), 'application/vnd.android.package-archive', 200, {
    'Content-Disposition': `attachment; filename="${apkName}"`,
    'Content-Length': String(apkBytes.byteLength),
  });
  return respond(null, 'text/plain', 404);
} });
console.log(`Agent Mobile local downloads: ${origin}/`);
