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
<p class="tag">${loopback ? '仅此 Mac · 本地安装' : '同一局域网 · 本地安装'}</p><h1>Agent Mobile</h1><p class="intro">在手机上安装 Android 版，或申请加入 iOS TestFlight。</p>
<div class="grid"><section><h2>Android</h2>${hash ?
  `<p class="tag">${config.expo.version}（${config.expo.android.versionCode}）· ${localQA ? '仅供本机 QA · 测试签名，不能覆盖正式版' : '本地侧载'}</p>${qr ? '<img class="android" src="/android/qr.svg" width="230" height="230" alt="Android APK 下载二维码"><p>手机与 Mac 连同一 Wi‑Fi 后扫码，直接下载 APK。</p>' : '<p>网页目前只在 Mac 上打开。请在可信局域网中启用手机扫码。</p>'}<a class="button" href="${download}" download>下载 APK</a><details><summary>查看 SHA‑256 校验值</summary><code>${hash}</code></details>`
  : '<p role="status">暂无已校验的 Android 安装包。</p>'}</section>
<section><h2>iOS</h2>${iosBuild ?
  `<p class="tag">TestFlight ${iosBuild} · 已启用内部测试</p>` :
  '<p role="status">尚未核实最新 TestFlight 构建状态。</p>'}
${qrBytes ? '<img class="support" src="/support.jpg" alt="微信客服加好友二维码"><p>用微信扫码添加客服，申请加入 TestFlight。申请后需等待确认，不会自动加入。</p>' :
'<p>客服二维码暂未配置。</p>'}</section></div></main></body></html>`;
const style = `*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,sans-serif;background:#0b101c;color:#f2f6ff}main{width:min(850px,100%);margin:auto;padding:clamp(24px,5vw,56px)}h1{font-size:clamp(34px,7vw,58px);margin:4px 0;line-height:1.1}h2{margin:0 0 10px}.tag{color:#a8c9ff;font-size:.85rem;font-weight:700}.intro{color:#becce2;margin-bottom:28px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:16px}section{background:#151f30;border:1px solid #2e4060;border-radius:20px;padding:22px}img{display:block;max-width:100%;height:auto;border-radius:10px;background:white}.support{width:min(245px,100%)}.button{display:inline-block;padding:10px 16px;border-radius:8px;background:#a8c9ff;color:#122340;font-weight:700;text-decoration:none}details{margin-top:16px;color:#c7d6ee}summary{cursor:pointer}code{display:block;overflow-wrap:anywhere}a:focus-visible,summary:focus-visible{outline:3px solid white;outline-offset:4px}`;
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
