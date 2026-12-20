'use strict';
const $ = (id) => document.getElementById(id);
const paths = {
  terminal: 'M4 5l7 7-7 7M13 19h7',
  layers: 'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  phone: 'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2zM11 18h2',
  settings: 'M9 4l1-2h4l1 2 2 1 3 .3 2 3-1.5 2v3l1.5 2-2 3-3 .3-2 1-1 2h-4l-1-2-2-1-3-.3-2-3 1.5-2v-3L2 8.3l2-3L7 5zM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  computer: 'M3 4h18v13H3zM2 20h20M10 17v3M14 17v3',
  plus: 'M12 4v16M4 12h16', x: 'M6 6l12 12M18 6L6 18',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  expand: 'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',
  folder: 'M2 5h8l2 3h10v12H2z', play: 'M6 4l13 8-13 8z', stop: 'M5 5h14v14H5z',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l3 2',
  scan: 'M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M7 7h3v3H7zM14 7h3v3h-3zM7 14h3v3H7zM14 14h3v3M14 17h.1',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
  link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  edit: 'M4 16L16 4l4 4L8 20l-5 1zM13 7l4 4',
  git: 'M8 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0M8 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0M20 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0M6 7v10M18 8c0 8-12 2-12 9',
  disk: 'M2 14l4-9h12l4 9v6H2zM2 14h20M16 17h.5M19 17h.5',
  node: 'M12 2l9 5v10l-9 5-9-5V7zM8 15V9l8 6V9',
  system: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3',
  next: 'M9 5l7 7-7 7',
  refresh: 'M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z',
  network: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke-width', '1.75');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('d', paths[name] || paths.terminal);
  svg.append(path);
  return svg;
}
const el = (tag, cls, text = '') => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
};
function button(label, glyph, action, cls = 'icon') {
  const node = el('button', cls);
  node.type = 'button';
  node.title = label;
  node.setAttribute('aria-label', label);
  if (glyph) node.append(icon(glyph));
  else node.textContent = label;
  node.onclick = action;
  return node;
}
function empty(glyph, text) {
  const box = el('div', 'empty', text);
  box.prepend(icon(glyph));
  return box;
}
function formatDateTime(input) {
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function formatCountdown(seconds) {
  const total = Math.max(0, Math.ceil(seconds));
  const min = Math.floor(total / 60);
  const sec = total % 60;
  if (!min) return `${sec} 秒`;
  return sec ? `${min} 分 ${sec} 秒` : `${min} 分钟`;
}

document.querySelectorAll('[data-icon]').forEach((node) => node.prepend(icon(node.dataset.icon)));
document.querySelectorAll('[data-close]').forEach((btn) => btn.onclick = () => btn.closest('dialog').close());

const key = 'am.console';
if (location.hash) {
  sessionStorage.setItem(key, location.hash.slice(1));
  history.replaceState(null, '', '/');
}
const token = sessionStorage.getItem(key);
const main = document.querySelector('main');
let data, current, runId, offer, timer, toastTimer, busy = false, revision = 0;
let activeTab = 'devices';
let pairInFlight = false;
let autoPairBackoffUntil = 0;
let pairErrorMsg = '';
let draftMode = 'official';
let transportDirty = false;
let transportBusy = false;
let pendingTransportDraft = null;
let customProbeHint = null;

const tabs = [...document.querySelectorAll('[data-tab]')];
const nav = document.querySelector('nav');
const pill = el('span', 'nav-pill');
pill.setAttribute('aria-hidden', 'true');
nav.append(pill);
let pillPos = '';
function placePill(instant = false) {
  const btn = nav.querySelector('.selected');
  if (!btn || !btn.offsetWidth) return;
  const next = btn.offsetLeft + ':' + btn.offsetWidth;
  if (next === pillPos) return;
  pillPos = next;
  if (instant) pill.style.transition = 'none';
  pill.style.transform = 'translateX(' + btn.offsetLeft + 'px)';
  pill.style.width = btn.offsetWidth + 'px';
  if (instant) {
    pill.offsetWidth;
    pill.style.transition = '';
  }
}
placePill(true);
window.addEventListener('resize', () => placePill(true));
document.fonts?.ready?.then(() => placePill(true));
const canVT = () => Boolean(document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches);
const swap = (fn) => canVT() ? document.startViewTransition(fn) : fn();
let vtSeq = 0;
function swapExcluding(excluded, fn) {
  const id = ++vtSeq;
  main.style.viewTransitionName = '';
  $('console').style.viewTransitionName = '';
  if (canVT()) excluded.style.viewTransitionName = 'none';
  const vt = swap(fn);
  if (vt?.finished) vt.finished.catch(() => {}).finally(() => {
    if (id === vtSeq) excluded.style.viewTransitionName = '';
  });
  else excluded.style.viewTransitionName = '';
  return vt;
}
const active = (run) => ['running', 'stopping'].includes(run?.status);
const labels = { running: '运行中', stopping: '停止中', stopped: '已停止', succeeded: '已完成', failed: '运行失败' };
const time = (ms) => new Date(ms).toLocaleTimeString('zh-CN', { hour12: false });
const duration = (run) => ((run.endedAt || Date.now()) - run.startedAt) / 1000;

function notify(text) {
  const toast = $('toast');
  (document.querySelector('dialog[open]') || document.body).append(toast);
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.hidden = true, 3200);
}
function locked() {
  main.hidden = true;
  $('locked').hidden = false;
  $('relayState').textContent = '未授权';
  $('relayState').classList.remove('online');
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
}
async function api(path, body, { allowConfirm = false } = {}) {
  const res = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 401) locked();
  const result = await res.json();
  if (allowConfirm && res.status === 409 && result.confirm) return result;
  if (!result.ok) throw new Error(result.error || '请求失败');
  return result;
}
async function change(fn) {
  if (busy) return;
  busy = true;
  revision++;
  clearTimeout(timer);
  try { await fn(); }
  catch (err) { notify(err.message); }
  finally { busy = false; refresh(); }
}

const version = new Map();
function changed(id, value) {
  const next = JSON.stringify(value);
  if (version.get(id) === next) return false;
  version.set(id, next);
  return true;
}

function transportModeBadgeText(t) {
  if (!t) return '官方中继';
  if (t.mode === 'official') return '官方中继';
  if (t.mode === 'lan') return '局域网 · ' + t.displayHost;
  return '自定义中继 · ' + t.displayHost;
}

function setBanner(node, tone, text) {
  if (!text) {
    node.hidden = true;
    node.textContent = '';
    return;
  }
  node.hidden = false;
  node.className = 'banner ' + (tone === 'ok' ? 'banner-ok' : tone === 'warn' ? 'banner-warn' : 'banner-err');
  node.textContent = text;
}

async function requestPair(isAuto = false) {
  if (pairInFlight || !data?.relayConnected) return;
  pairInFlight = true;
  pairErrorMsg = '';
  revision++;
  clearTimeout(timer);
  renderPairArea();
  try {
    const res = await api('pair', {});
    const now = Date.now();
    const end = Date.parse(res.expiresAt);
    offer = { ...res, start: now, end, totalMs: Math.max(1000, end - now) };
    if (data) data.activeOffer = res.activeOffer;
    $('qr').src = res.qr;
    $('pairLinkInput').value = res.uri;
    autoPairBackoffUntil = 0;
  } catch (err) {
    pairErrorMsg = err instanceof Error ? err.message : '配对码生成失败';
    if (isAuto) autoPairBackoffUntil = Date.now() + 6000;
    else notify(pairErrorMsg);
  } finally {
    pairInFlight = false;
    renderPairArea();
    if (!document.hidden && $('locked').hidden) {
      timer = setTimeout(refresh, offer ? 950 : 2400);
    }
  }
}

function renderPairArea() {
  const t = data?.transport;
  $('pairModeBadge').textContent = transportModeBadgeText(t);
  if (offer && (offer.activeOffer !== data?.activeOffer || !data?.relayConnected || Date.now() >= offer.end)) {
    offer = null;
    $('qr').removeAttribute('src');
    $('pairLinkWrap').hidden = true;
  }
  const hasQr = Boolean(offer);
  $('qr').hidden = !hasQr;
  $('copyLink').hidden = !hasQr;
  $('toggleLink').hidden = !hasQr;
  $('placeholder').hidden = hasQr;
  $('qrProgress').hidden = !hasQr;
  $('generate').disabled = !data?.relayConnected || pairInFlight;
  $('generate').lastChild.textContent = pairInFlight ? '生成中…' : hasQr ? '刷新配对码' : '生成配对码';

  if (hasQr) {
    const remainMs = Math.max(0, offer.end - Date.now());
    const totalSec = Math.round(offer.totalMs / 1000);
    const remainSec = Math.ceil(remainMs / 1000);
    $('qrProgress').max = totalSec;
    $('qrProgress').value = remainSec;
    $('expiry').textContent = '仅限一次 · ' + formatCountdown(remainSec) + '后失效';
  } else if (pairInFlight) {
    $('qrStateTitle').textContent = '正在生成配对二维码…';
    $('qrStateDetail').textContent = '正在向中继注册一次性加密配对凭证';
    $('expiry').textContent = '请稍候';
  } else if (!data?.relayConnected) {
    $('qrStateTitle').textContent = '等待中继连接';
    $('qrStateDetail').textContent = t?.issue || '连接成功后将自动展示一次性配对二维码';
    $('expiry').textContent = t?.mode === 'lan' ? '等待本机局域网中继就绪' : '正在连接中继服务器';
  } else if (pairErrorMsg) {
    $('qrStateTitle').textContent = '暂未生成配对码';
    $('qrStateDetail').textContent = pairErrorMsg;
    $('expiry').textContent = '请检查连接方式或点下方「生成配对码」重试';
  } else {
    $('qrStateTitle').textContent = '正在准备配对码';
    $('qrStateDetail').textContent = '连接就绪后自动生成一次性二维码';
    $('expiry').textContent = '配对码 5 分钟内有效';
  }
}

const modeButtons = [...document.querySelectorAll('#transportModes [data-mode]')];
const modePanels = [...document.querySelectorAll('[data-mode-panel]')];

function renderTransport() {
  const t = data?.transport;
  if (!t) return;
  if (!transportDirty) {
    draftMode = t.mode;
    $('customRelayUrl').value = t.customUrl || '';
    $('lanPort').value = String(t.lanPort || 18790);
  }
  $('officialEndpoint').textContent = t.defaultRelay;

  const select = $('lanHost');
  const prevChoice = transportDirty ? select.value : (t.lanHost || '');
  const options = t.lanHosts.length ? t.lanHosts : [''];
  if (JSON.stringify([...select.options].map((o) => o.value)) !== JSON.stringify(options)) {
    select.replaceChildren(...options.map((host) => new Option(host || '未检测到局域网 IPv4', host)));
  }
  select.value = options.includes(prevChoice) ? prevChoice : options[0];

  for (const btn of modeButtons) {
    const selected = btn.dataset.mode === draftMode;
    btn.setAttribute('aria-pressed', String(selected));
    btn.classList.toggle('active', selected);
    btn.disabled = transportBusy;
  }
  for (const panel of modePanels) {
    panel.hidden = panel.dataset.modePanel !== draftMode;
  }

  const isOfficialActive = t.mode === 'official' && !transportDirty;
  $('saveOfficial').disabled = transportBusy || isOfficialActive;
  $('saveOfficial').textContent = isOfficialActive ? '当前已启用官方中继' : '切换为官方中继';

  $('probeCustom').disabled = transportBusy;
  $('saveCustom').disabled = transportBusy;
  $('customRelayUrl').disabled = transportBusy;
  $('lanHost').disabled = transportBusy || !t.lanHosts.length;
  $('lanPort').disabled = transportBusy;
  $('refreshLan').disabled = transportBusy;
  $('saveLan').disabled = transportBusy || !t.lanHosts.length;
  $('saveLan').textContent = (t.mode === 'lan' && !transportDirty) ? '重新应用局域网设置' : '启动并切换局域网';

  if (customProbeHint) {
    $('customProbeStatus').textContent = customProbeHint.text;
    $('customProbeStatus').className = 'probe-status small ' + customProbeHint.cls;
  } else if (t.mode === 'custom' && !transportDirty) {
    const bits = [data.relayConnected ? '中继在线' : '正在连接中继'];
    if (t.customLatencyMs != null) bits.push(t.customLatencyMs + ' ms');
    bits.push('已保存');
    $('customProbeStatus').textContent = bits.join(' · ');
    $('customProbeStatus').className = 'probe-status small ' + (data.relayConnected ? 'online' : 'muted');
  } else {
    $('customProbeStatus').textContent = '保存前会自动检测 /health 连通性与延迟。';
    $('customProbeStatus').className = 'probe-status small muted';
  }

  if (t.issue) {
    setBanner($('transportIssue'), 'warn', t.issue);
  } else {
    setBanner($('transportIssue'), 'warn', '');
  }
}

function mobileDownloadUrl() {
  const port = data?.mobileDownloadPort || 45981;
  const hosts = data?.transport?.lanHosts || [];
  const configured = data?.transport?.lanHost;
  const host = configured && hosts.includes(configured) ? configured : hosts[0];
  return host ? `http://${host}:${port}/` : '';
}

function renderMobileDownload() {
  const url = mobileDownloadUrl();
  const input = $('mobileDownloadUrl');
  const hint = $('mobileDownloadHint');
  input.value = url || '未检测到局域网 IPv4';
  $('copyMobileDownload').disabled = !url;
  $('openMobileDownload').disabled = !url;
  hint.textContent = url
    ? '手机和 Mac 需连接同一 Wi‑Fi。下载页必须已在该局域网接口启动。'
    : '未检测到局域网 IPv4，请连接 Wi‑Fi 或以太网后刷新。';
}

function buildDraftFor(mode) {
  if (mode === 'official') return { mode: 'official' };
  if (mode === 'custom') return { mode: 'custom', customUrl: $('customRelayUrl').value.trim() };
  return {
    mode: 'lan',
    lanHost: $('lanHost').value || undefined,
    lanPort: $('lanPort').valueAsNumber,
  };
}

async function submitTransport(draft) {
  if (transportBusy || !data) return;
  transportBusy = true;
  setBanner($('transportFeedback'), 'warn', '');
  if (draft.mode === 'custom') {
    customProbeHint = { text: '正在检测自定义中继 /health…', cls: 'muted' };
  }
  renderTransport();
  try {
    const res = await api('transport', draft, { allowConfirm: true });
    if (res.confirm) {
      pendingTransportDraft = draft;
      $('confirmCount').textContent = String(res.pairedCount);
      $('transportConfirm').showModal();
      return;
    }
    transportDirty = false;
    customProbeHint = res.latencyMs != null
      ? { text: `测活通过 · ${res.latencyMs} ms · 已保存`, cls: 'online' }
      : null;
    if (res.switched) {
      offer = null;
      $('qr').removeAttribute('src');
      $('pairLinkWrap').hidden = true;
      autoPairBackoffUntil = 0;
      setBanner($('transportFeedback'), 'ok', '连接方式已切换，请使用上方新生成的二维码重新扫码绑定。');
      notify('连接方式已切换');
    } else {
      setBanner($('transportFeedback'), 'ok', '连接设置已保存。');
      notify('连接设置已保存');
    }
    await refresh();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '保存失败';
    if (draft.mode === 'custom') {
      customProbeHint = { text: '检测失败 · ' + msg, cls: 'failed' };
    }
    setBanner($('transportFeedback'), 'err', msg);
    notify(msg);
  } finally {
    transportBusy = false;
    renderTransport();
  }
}

for (const btn of modeButtons) {
  btn.onclick = () => {
    draftMode = btn.dataset.mode;
    transportDirty = draftMode !== data?.transport?.mode;
    customProbeHint = null;
    setBanner($('transportFeedback'), 'ok', '');
    renderTransport();
  };
}
$('customRelayUrl').oninput = () => {
  transportDirty = true;
  customProbeHint = null;
  renderTransport();
};
$('lanHost').onchange = $('lanPort').oninput = () => {
  transportDirty = true;
  renderTransport();
};
$('saveOfficial').onclick = () => submitTransport(buildDraftFor('official'));
$('saveCustom').onclick = () => submitTransport(buildDraftFor('custom'));
$('saveLan').onclick = () => submitTransport(buildDraftFor('lan'));
$('refreshLan').onclick = () => {
  notify('已刷新本机网卡列表');
  refresh();
};
$('probeCustom').onclick = async () => {
  const customUrl = $('customRelayUrl').value.trim();
  if (!customUrl) {
    customProbeHint = { text: '请先填写自定义中继地址，例如 wss://relay.example.com', cls: 'failed' };
    renderTransport();
    return;
  }
  transportBusy = true;
  customProbeHint = { text: '正在测活 /health…', cls: 'muted' };
  renderTransport();
  try {
    const res = await api('transport/probe', { customUrl });
    customProbeHint = { text: `测活成功 · ${res.displayHost} · ${res.latencyMs} ms（点击「保存并切换」生效）`, cls: 'online' };
    setBanner($('transportFeedback'), 'ok', '');
  } catch (err) {
    const msg = err instanceof Error ? err.message : '测活失败';
    customProbeHint = { text: '测活失败 · ' + msg, cls: 'failed' };
  } finally {
    transportBusy = false;
    renderTransport();
  }
};

$('confirmCancel').onclick = () => {
  pendingTransportDraft = null;
  $('transportConfirm').close();
};
$('confirmProceed').onclick = () => {
  const draft = pendingTransportDraft;
  pendingTransportDraft = null;
  $('transportConfirm').close();
  if (draft) void submitTransport({ ...draft, confirmed: true });
};

function openGuide(section = 'official') {
  const guideTabs = [...document.querySelectorAll('#guideTabs [data-guide]')];
  const guidePanels = [...document.querySelectorAll('[data-guide-panel]')];
  const show = (id) => {
    for (const tab of guideTabs) tab.setAttribute('aria-selected', String(tab.dataset.guide === id));
    for (const panel of guidePanels) panel.hidden = panel.dataset.guidePanel !== id;
  };
  for (const tab of guideTabs) tab.onclick = () => show(tab.dataset.guide);
  show(section);
  if (!$('tutorialDialog').open) $('tutorialDialog').showModal();
}
$('openGuide').onclick = $('guideHeaderBtn').onclick = () => openGuide(draftMode || data?.transport?.mode || 'official');
document.querySelectorAll('[data-open-guide]').forEach((btn) => {
  btn.onclick = () => openGuide(btn.dataset.openGuide);
});
document.querySelectorAll('[data-copy-target]').forEach((btn) => {
  btn.onclick = () => {
    const target = $(btn.dataset.copyTarget);
    if (target) void copy(target.textContent);
  };
});
$('copyMobileDownload').onclick = () => {
  const url = mobileDownloadUrl();
  if (url) void copy(url);
};
$('openMobileDownload').onclick = () => {
  const url = mobileDownloadUrl();
  if (url) window.open(url, '_blank', 'noopener,noreferrer');
};

function library() {
  const q = $('search').value.toLowerCase().trim();
  const scripts = data.scripts.filter((s) => (s.name + ' ' + s.command).toLowerCase().includes(q));
  const running = data.runs.filter(active);
  if (!changed('library', [scripts, current, running])) return;
  $('count').textContent = data.scripts.length;
  const list = $('library');
  const libKey = JSON.stringify([scripts, running]);
  if (!scripts.length) {
    list.dataset.key = '';
    return list.replaceChildren(empty('terminal', q ? '没有匹配的脚本' : '暂无脚本'));
  }
  if (list.dataset.key === libKey && list.children.length === scripts.length) {
    for (const item of list.children) item.classList.toggle('active', item.dataset.id === current);
    return;
  }
  list.dataset.key = libKey;
  list.replaceChildren(...scripts.map((s) => {
    const item = el('div', 'item' + (s.id === current ? ' active' : ''));
    item.dataset.id = s.id;
    const live = running.find((r) => r.scriptId === s.id);
    const pick = button('查看 ' + s.name, null, () => select(s.id), 'pick');
    const badge = el('span', 'symbol ' + s.id);
    badge.append(icon(s.id));
    const desc = el('span', 'detail');
    desc.append(el('strong', '', s.name), el('code', '', s.command));
    pick.replaceChildren(badge, desc);
    const edit = button('编辑 ' + s.name, 'edit', () => editor(s));
    edit.disabled = !!live;
    item.append(pick, edit, live
      ? button('停止 ' + s.name, 'stop', () => stop(live.id), 'icon danger')
      : button('运行 ' + s.name, 'play', () => start(s), 'icon go'));
    return item;
  }));
}
function historyList() {
  if (!changed('records', data.runs)) return;
  if (!data.runs.length) return $('records').replaceChildren(empty('history', '暂无运行记录'));
  $('records').replaceChildren(...data.runs.map((run) => {
    const row = el('button', 'record');
    row.type = 'button';
    row.append(el('span', '', run.name), el('span', run.status, labels[run.status]),
      el('span', 'small duration', active(run) ? '—' : duration(run).toFixed(2) + ' s'),
      el('span', 'small', time(run.startedAt)), icon('next'));
    row.onclick = () => select(run.scriptId, run.id);
    return row;
  }));
}
function select(id, record) {
  current = id;
  runId = record;
  library();
  refresh();
}
function start(script) {
  if (!script) return;
  change(async () => {
    const result = await api('scripts/run', { id: script.id });
    current = script.id;
    runId = result.runId;
  });
}
function stop(id) {
  change(() => api('scripts/stop', { id }));
}
function terminal(run) {
  const saved = data.scripts.find((s) => s.id === current);
  const script = run?.script || saved;
  const pane = document.querySelector('.terminal');
  const atEnd = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 40;
  const switched = changed('selection', [current, runId]);
  $('cmd').textContent = script?.command || '';
  $('cwd').textContent = script?.cwd || data.defaultCwd;
  const output = (run?.truncated ? '… 仅保留最近 64K 字符 …\n' : '') + (run?.output || '');
  if ($('log').textContent !== output) $('log').textContent = output;
  if (atEnd || switched) pane.scrollTop = pane.scrollHeight;
  $('copy').disabled = !script;
  $('cursor').hidden = !!run && !active(run);
  $('status').className = run?.status || '';
  $('status').textContent = !run ? (script ? '准备就绪' : '请先选择脚本') :
    labels[run.status] + ' · ' + duration(run).toFixed(2) + ' s' + (run.exitCode != null ? ' · 退出码 ' + run.exitCode : '');
  const live = data.runs.find((r) => r.scriptId === current && active(r));
  $('console').classList.toggle('live', !!live);
  const btn = $('run');
  const old = run && saved && (saved.command !== run.script.command || saved.cwd !== run.script.cwd);
  btn.disabled = !saved || live?.status === 'stopping';
  btn.className = live ? 'danger outline' : 'primary';
  btn.replaceChildren(icon(live ? 'stop' : 'play'), live ? '停止运行' : old ? '返回当前脚本' : '运行脚本');
  btn.onclick = () => live ? stop(live.id) : old ? select(saved.id) : start(saved);
}
function deviceList() {
  const devices = data.pairedDevices;
  if (changed('devices', devices)) {
    $('deviceCount').textContent = devices.length;
    $('deviceList').replaceChildren(...devices.map((device) => {
      const entry = el('div', 'entry');
      const detail = el('span', 'detail');
      detail.append(el('strong', '', device.deviceName), el('span', 'small', '绑定于 ' + formatDateTime(device.pairedAt)));
      entry.append(icon('phone'), detail, el('span', device.online ? 'online' : 'muted', device.online ? '在线' : '离线'),
        button('解绑', null, () => {
          if (confirm('立即撤销「' + device.deviceName + '」的访问权限？')) {
            change(() => api('revoke', { mobileId: device.mobileId }));
          }
        }, 'danger'));
      return entry;
    }));
    if (!devices.length) $('deviceList').append(empty('phone', '暂无绑定设备，请扫描上方二维码'));
  }
  renderPairArea();
  if (
    activeTab === 'devices' &&
    data.relayConnected &&
    !offer &&
    !pairInFlight &&
    Date.now() >= autoPairBackoffUntil
  ) {
    void requestPair(true);
  }
}
function agentList() {
  if (!changed('agents', data.agents)) return;
  const list = $('agentList');
  const ids = data.agents.map((a) => a.id).join(',');
  if (list.dataset.ids === ids && list.children.length === data.agents.length) {
    data.agents.forEach((agent, i) => {
      const entry = list.children[i];
      const status = entry.children[2];
      const toggle = entry.children[3];
      status.className = agent.installedOnHost ? 'online small' : 'small';
      status.textContent = agent.installedOnHost ? '已安装' : '未检测到';
      toggle.setAttribute('aria-checked', String(agent.enabledInTabBar));
    });
    return;
  }
  list.dataset.ids = ids;
  list.replaceChildren(...data.agents.map((agent) => {
    const entry = el('div', 'entry');
    const detail = el('span', 'detail');
    detail.append(el('strong', '', agent.displayName), el('code', '', agent.command));
    const toggle = button('显示 ' + agent.displayName, null, () =>
      change(() => api('agents', { id: agent.id, enabled: toggle.getAttribute('aria-checked') !== 'true' })), 'toggle');
    toggle.replaceChildren();
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-checked', String(agent.enabledInTabBar));
    entry.append(icon('terminal'), detail, el('span', agent.installedOnHost ? 'online small' : 'small', agent.installedOnHost ? '已安装' : '未检测到'), toggle);
    return entry;
  }));
}

async function refresh() {
  if (!token) return locked();
  clearTimeout(timer);
  const seq = ++revision;
  try {
    const fresh = await api('status');
    if (seq !== revision) return;
    data = fresh;
    if (!runId || !data.runs.some((r) => r.id === runId)) {
      if (!data.scripts.some((s) => s.id === current)) current = data.scripts[0]?.id;
      const saved = data.scripts.find((s) => s.id === current);
      const sameVersion = data.runs.find((r) => r.scriptId === current && r.command === saved?.command && r.cwd === saved?.cwd);
      runId = sameVersion?.id;
    }
    const run = runId ? (await api('run?id=' + encodeURIComponent(runId))).run : null;
    if (seq !== revision) return;
    $('locked').hidden = true;
    main.hidden = false;
    $('host').replaceChildren(icon('computer'), data.hostName);
    $('os').textContent = (data.platform === 'darwin' ? 'macOS' : 'Linux') + ' / ' + data.arch;
    const runningCount = data.runs.filter(active).length;
    $('summary').textContent = activeTab === 'workspace'
      ? runningCount + ' 个运行中'
      : '已绑定 ' + data.pairedDevices.length + ' 台设备';
    const modeLabel = transportModeBadgeText(data.transport);
    $('relayState').textContent = data.relayConnected ? modeLabel + ' · 在线' : '中继离线';
    $('relayState').classList.toggle('online', data.relayConnected);
    renderMobileDownload();
    placePill(true);
    $('endpoint').replaceChildren(icon('link'), modeLabel + ' (' + data.relayEndpoint + ')');
    library();
    terminal(run);
    historyList();
    renderTransport();
    deviceList();
    agentList();
  } catch {
    if (seq !== revision) return;
    $('relayState').textContent = '服务已断开';
    $('relayState').classList.remove('online');
    if (!data) locked();
    else {
      $('status').textContent = '本机服务已断开，正在重试';
      $('run').disabled = true;
      $('generate').disabled = true;
      $('qr').hidden = $('copyLink').hidden = $('toggleLink').hidden = true;
    }
  } finally {
    if (seq === revision && !document.hidden && $('locked').hidden) {
      timer = setTimeout(refresh, data?.runs.some(active) ? 500 : offer ? 950 : 2400);
    }
  }
}

function editor(script) {
  const fields = $('editor').querySelector('form').elements;
  for (const name of ['id', 'name', 'cwd', 'command']) {
    fields.namedItem(name).value = script?.[name] || (name === 'cwd' ? data.defaultCwd : '');
  }
  $('editorTitle').textContent = script ? '编辑脚本' : '新建脚本';
  $('remove').hidden = !script;
  $('remove').onclick = () => {
    if (confirm('删除脚本「' + script.name + '」？')) change(async () => {
      await api('scripts/delete', { id: script.id });
      $('editor').close();
      if (current === script.id) current = runId = null;
    });
  };
  $('editor').showModal();
  fields.namedItem('name').focus();
}
$('editor').querySelector('form').onsubmit = (e) => {
  e.preventDefault();
  const values = Object.fromEntries(new FormData(e.target));
  if (!values.id) delete values.id;
  change(async () => {
    const { script } = await api('scripts/save', values);
    current = script.id;
    runId = null;
    $('editor').close();
    $('search').value = '';
    notify('脚本已保存');
  });
};
$('create').onclick = () => editor();
$('search').oninput = library;
$('generate').onclick = () => {
  autoPairBackoffUntil = 0;
  void requestPair(false);
};
async function copy(text) {
  try { await navigator.clipboard.writeText(text); notify('已复制到剪贴板'); }
  catch { notify('浏览器未授权访问剪贴板，请手动复制'); }
}
$('copyLink').onclick = () => offer && copy(offer.uri);
$('toggleLink').onclick = () => {
  const box = $('pairLinkWrap');
  box.hidden = !box.hidden;
  if (!box.hidden) {
    $('pairLinkInput').select();
  }
};
$('copy').onclick = () => copy($('cmd').textContent + '\n' + $('log').textContent);
$('expand').onclick = () => swapExcluding(main, () => $('console').classList.toggle('full'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('console').classList.contains('full') && !document.querySelector('dialog[open]')) {
    swapExcluding(main, () => $('console').classList.remove('full'));
  }
});

function switchTab(targetTab) {
  const btn = tabs.find((b) => b.dataset.tab === targetTab);
  if (!data || !btn || btn.classList.contains('selected')) return;
  activeTab = targetTab;
  const useVT = canVT();
  swapExcluding($('console'), () => {
    for (const tab of tabs) {
      const selected = tab === btn;
      tab.classList.toggle('selected', selected);
      tab.setAttribute('aria-pressed', String(selected));
      $(tab.dataset.tab).hidden = !selected;
    }
    $('pageTitle').textContent = btn.textContent;
    $('create').hidden = targetTab !== 'workspace';
    $('guideHeaderBtn').hidden = targetTab !== 'devices';
    placePill(useVT);
  });
  refresh();
}
tabs.forEach((btn) => btn.onclick = () => switchTab(btn.dataset.tab));

function jumpToTransport() {
  if (!data) return;
  if (activeTab !== 'devices') switchTab('devices');
  $('transportCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
$('settings').onclick = $('endpoint').onclick = $('relayStateBtn').onclick = jumpToTransport;

$('retry').onclick = refresh;
document.addEventListener('visibilitychange', () => {
  clearTimeout(timer);
  if (!document.hidden) refresh();
});
refresh();
