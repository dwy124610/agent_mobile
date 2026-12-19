import { TERMINAL_THEMES, type TerminalPalette } from './palettes';

/**
 * 零外部网络依赖、100% 离线内联的高保真终端 TUI 渲染引擎（运行在 react-native-webview 内）：
 * - 完整支持 24-bit TrueColor (38;2;r;g;b / 48;2;r;g;b)、xterm 256 色与 16 色主题；
 * - 完整支持主屏幕与备用全屏缓冲区 (?1049h / ?1049l，适配 Claude Code / Codex / OpenCode / AGY / vim / htop)；
 * - 支持 DEC Mode 2026 (?2026h ... ?2026l) 同步重绘原子提交，彻底消除 TUI 状态栏与 Spinner 闪烁；
 * - 支持 Box-Drawing 无缝圆角框线对齐、CJK 双宽字符计算、双指捏合无级缩放字号、150ms 防抖自适应 cols×rows 计算，以及可选直通键盘模式。
 */
export function buildOfflineTerminalHtml(
  palette: TerminalPalette, initialFontSize = 12.5, mode: 'interactive' | 'observe' = 'interactive',
): string {
  const readOnly = mode === 'observe';
  const paletteJson = JSON.stringify(palette);
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
${readOnly ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; connect-src 'none'">` : ''}
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<style>
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    position: fixed; inset: 0;
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: ${palette.bg}; color: ${palette.fg};
    overflow: hidden;
    overscroll-behavior: none;
    font-family: "JetBrains Mono", "SF Mono", Menlo, Monaco, "Noto Sans Mono CJK SC", "PingFang SC", ui-monospace, monospace;
  }
  #viewport {
    position: absolute; inset: 0;
    width: 100%; height: 100%;
    overflow-y: auto; overflow-x: hidden;
    overscroll-behavior: contain;
    padding: 6px 8px;
    touch-action: none;
  }
  #screen {
    white-space: pre;
    font-variant-ligatures: none;
    line-height: 1.18;
    letter-spacing: 0;
    font-size: ${initialFontSize}px;
    user-select: text;
    -webkit-user-select: text;
  }
  ${readOnly ? "#grid { white-space: pre-wrap; overflow-wrap: anywhere; }" : ""}
  #readerView {
    display: none;
    white-space: pre-wrap;
    word-break: break-word;
    line-height: 1.5;
    font-size: 14px;
    padding: 4px 2px 24px 2px;
  }
  .row { height: var(--row-height, 1.18em); }
  .g1, .g2 { display: inline-block; vertical-align: top; height: inherit; }
  .g1 { width: var(--cell-width, 0.6em); }
  .g2 { width: calc(var(--cell-width, 0.6em) * 2); }
  #latest { position: absolute; z-index: 2; right: 12px; bottom: 10px; border: 0; border-radius: 15px;
    padding: 6px 12px; background: var(--term-fg, #dde3ee); color: var(--term-bg, #151923); font: inherit; }

  .cur { background: ${palette.cursor}; color: ${palette.bg}; }
  #measure {
    position: absolute; visibility: hidden; top: -9999px; left: -9999px;
    white-space: pre; line-height: 1.18; font-size: ${initialFontSize}px;
  }
  #rawInput {
    position: fixed; opacity: 0; pointer-events: none; top: 0; left: 0; width: 1px; height: 1px;
  }
</style>
</head>
<body>
  <div id="measure">MMMMMMMMMM</div>
  ${readOnly ? '' : '<input id="rawInput" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" />'}
  <div id="viewport">
    <div id="screen"><div id="scrollback"></div><div id="grid"></div></div>
    <div id="readerView"></div>
  </div>
<button id="latest" type="button" hidden>回到底部</button>
<script>
(function() {
  const readOnly = ${readOnly};
  const palettes = ${JSON.stringify(TERMINAL_THEMES)};
  let PAL = ${paletteJson};
  const ansi = PAL.ansi.map((_, i) => 'var(--ansi-' + i + ')');
  function applyPalette(next) {
    PAL = next;
    for (const el of [document.documentElement, document.body]) {
      el.style.backgroundColor = PAL.bg;
      el.style.color = PAL.fg;
    }
    PAL.ansi.forEach((value, i) => document.documentElement.style.setProperty('--ansi-' + i, value));
  }
  applyPalette(PAL);
  let fontSize = ${initialFontSize};
  let cols = 72, rows = 28;
  let readerMode = false;
  let rawKeyboardEnabled = false;
  let inSyncFrame = false;
  let renderPending = false;
  let followResize = false;
  let totalAckedBytes = 0;
  let unackedBytes = 0;

  const viewportEl = document.getElementById('viewport');
  const latestButton = document.getElementById('latest');
  const nearLatest = () => viewportEl.scrollHeight - viewportEl.scrollTop - viewportEl.clientHeight <= 3;
  const updateLatestButton = () => { latestButton.hidden = nearLatest(); };
  let desktopSnapshot = '';
  let desktopFollow = true;
  let desktopSavedY = 0;
  let desktopPaint = 0;
  let desktopApplying = false;
  viewportEl.addEventListener('scroll', () => {
    if (readOnly && desktopSnapshot && !desktopApplying) {
      desktopFollow = nearLatest();
      desktopSavedY = viewportEl.scrollTop;
    }
    updateLatestButton();
  }, { passive: true });
  latestButton.addEventListener('click', () => {
    if (readOnly) desktopFollow = true;
    viewportEl.scrollTop = viewportEl.scrollHeight;
    updateLatestButton();
  });
  const screenEl = document.getElementById('screen');
  const scrollbackEl = document.getElementById('scrollback');
  const gridEl = document.getElementById('grid');
  const readerEl = document.getElementById('readerView');
  const measureEl = document.getElementById('measure');
  const rawInputEl = document.getElementById('rawInput');
  let fullDomRebuild = true;
  let renderedScrollbackCount = 0;
  let lastCursorRow = -1;
  let lastCursorCol = -1;

  function postRN(msg) {
    if (readOnly && msg.type !== 'ready' && msg.type !== 'switchSession') return;
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    }
  }

  function color256(idx) {
    if (idx < 16) return ansi[idx];
    if (idx < 232) {
      const n = idx - 16;
      const r = Math.floor(n / 36), g = Math.floor((n % 36) / 6), b = n % 6;
      const conv = (v) => (v === 0 ? 0 : 55 + v * 40);
      return 'rgb(' + conv(r) + ',' + conv(g) + ',' + conv(b) + ')';
    }
    const gray = 8 + (idx - 232) * 10;
    return 'rgb(' + gray + ',' + gray + ',' + gray + ')';
  }

  function charWidth(cp) {
    if (cp < 32) return 0;
    if (
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f1e6 && cp <= 0x1f1ff) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd)
    ) return 2;
    return 1;
  }

  function makeEmptyRow(width) {
    const arr = new Array(width);
    for (let i = 0; i < width; i++) arr[i] = { ch: ' ', fg: null, bg: null, b: 0, u: 0, inv: 0, widePad: false };
    arr._dirty = true;
    return arr;
  }

  function createBuffer(w, h, keepScrollback) {
    const grid = [];
    for (let r = 0; r < h; r++) grid.push(makeEmptyRow(w));
    return {
      grid,
      scrollback: keepScrollback ? [] : null,
      pendingScrollback: keepScrollback ? [] : null,
      explicitScroll: 0,
      cx: 0,
      cy: 0,
      savedCx: 0,
      savedCy: 0,
      scrollTop: 0,
      scrollBottom: h - 1,
    };
  }

  let mainBuf = createBuffer(cols, rows, true);
  let altBuf = createBuffer(cols, rows, true);
  let useAlt = false;
  let attr = { fg: null, bg: null, b: 0, u: 0, inv: 0 };
  let escState = 'normal';
  let escBuf = '';
  let controlString = '';
  let controlEscaped = false;
  let decLineDrawing = false;
  const decGraphics = { j:'┘', k:'┐', l:'┌', m:'└', n:'┼', q:'─', t:'├', u:'┤', v:'┴', w:'┬', x:'│' };
  let lastGlyph;
  const zeroWidth = glyph => /[\\p{Mark}\\u200c\\u200d\\ufeff]/u.test(glyph) ||
    (glyph.codePointAt(0) >= 0x1f3fb && glyph.codePointAt(0) <= 0x1f3ff);

  function activeBuf() { return useAlt ? altBuf : mainBuf; }

  function resizeBuffers(newCols, newRows) {
    if (newCols === cols && newRows === rows) return;
    const adapt = (buf) => {
      // Keep the shell prompt in view when the keyboard opens. Rows above it
      // move to scrollback and can be pulled back when the viewport grows.
      if (buf === mainBuf && buf.scrollback) {
        const shift = Math.max(0, buf.cy + 1 - newRows);
        if (shift) {
          buf.scrollback.push(...buf.grid.splice(0, shift));
          if (buf.scrollback.length > 2500) buf.scrollback.splice(0, buf.scrollback.length - 2500);
          buf.cy -= shift;
          buf.savedCy = Math.max(0, buf.savedCy - shift);
        } else if (newRows > rows) {
          const count = Math.min(newRows - rows, buf.scrollback.length);
          const restored = buf.scrollback.splice(buf.scrollback.length - count, count);
          buf.grid.unshift(...restored);
          buf.cy += count;
          buf.savedCy += count;
        }
      }
      const nextGrid = [];
      for (let r = 0; r < newRows; r++) {
        const oldRow = buf.grid[r];
        const row = makeEmptyRow(newCols);
        if (oldRow) {
          const lim = Math.min(oldRow.length, newCols);
          for (let c = 0; c < lim; c++) row[c] = oldRow[c];
        }
        nextGrid.push(row);
      }
      buf.grid = nextGrid;
      buf.cx = Math.min(buf.cx, newCols - 1);
      buf.cy = Math.min(buf.cy, newRows - 1);
      buf.savedCx = Math.min(buf.savedCx, newCols - 1);
      buf.savedCy = Math.min(buf.savedCy, newRows - 1);
      buf.scrollTop = 0;
      buf.scrollBottom = newRows - 1;
    };
    adapt(mainBuf);
    adapt(altBuf);
    cols = newCols;
    rows = newRows;
    fullDomRebuild = true;
    scheduleRender();
  }

  function saveHistoryRows(buf, batch) {
    if (!buf.scrollback || !batch.length) return;
    buf.scrollback.push(...batch);
    if (buf.scrollback.length > 2500) buf.scrollback.splice(0, buf.scrollback.length - 2500);
    if (buf.pendingScrollback) buf.pendingScrollback.push(...batch);
  }

  // Full-screen agents often paint at fixed coordinates instead of scrolling
  // the PTY. When a stable run of old rows can be located higher in two frames,
  // retain the rows that actually left the viewport. Do not stack spinners,
  // redraws, headers or unrelated frames, or infer history from timing alone.
  let repaintFrame = null;
  const rowSignature = row => row.map(cell => cell.widePad ? '' : cell.ch).join('').trim();
  function preserveRepaintHistory(synchronized = false) {
    // The bounded attach replay can start after DECSET 1049; a synchronized
    // repaint still supplies an explicit frame boundary in the main buffer.
    if (!useAlt && !synchronized) return;
    const buf = activeBuf();
    const keys = buf.grid.map(rowSignature);
    const prior = repaintFrame;
    if (prior && prior.keys.length === keys.length && prior.cols === cols &&
        prior.explicitScroll === buf.explicitScroll && !prior.keys.every((key, i) => key === keys[i])) {
      let head = 0;
      while (head < Math.min(10, keys.length - 5) && prior.keys[head] === keys[head]) head++;
      let chosen = 0;
      let score = 0;
      let tie = false;
      for (let shift = 1; shift <= Math.min(32, keys.length - head - 5); shift++) {
        let contiguous = 0;
        const distinct = new Set();
        for (let i = head; i + shift < keys.length && keys[i] === prior.keys[i + shift]; i++) {
          contiguous++;
          if (keys[i]) distinct.add(keys[i]);
        }
        if (contiguous < 5 || distinct.size < 4) continue;
        if (contiguous > score) { chosen = shift; score = contiguous; tie = false; }
        else if (contiguous === score) tie = true;
      }
      if (chosen && !tie && prior.keys.slice(head, head + chosen).some(Boolean)) {
        saveHistoryRows(buf, prior.rows.slice(head, head + chosen));
      }
    }
    // Copy only once per stable frame. Subsequent ANSI writes must not mutate
    // any of the rows later restored into history.
    repaintFrame = prior && prior.cols === cols && prior.keys.length === keys.length && prior.explicitScroll === buf.explicitScroll &&
      prior.keys.every((key, i) => key === keys[i])
      ? prior
      : { keys, cols, explicitScroll: buf.explicitScroll, rows: buf.grid.map(row => row.map(cell => ({ ...cell }))) };
  }

  function scrollUp(buf) {
    const top = buf.scrollTop;
    const bot = Math.min(buf.scrollBottom, rows - 1);
    const removed = buf.grid.splice(top, 1)[0];
    buf.explicitScroll++;
    if (top === 0 && removed) saveHistoryRows(buf, [removed]);
    buf.grid.splice(bot, 0, makeEmptyRow(cols));
    for (let r = top; r <= bot; r++) {
      if (buf.grid[r]) buf.grid[r]._dirty = true;
    }
  }

  function scrollDown(buf) {
    const top = buf.scrollTop;
    const bot = Math.min(buf.scrollBottom, rows - 1);
    buf.grid.splice(bot, 1);
    buf.grid.splice(top, 0, makeEmptyRow(cols));
    for (let r = top; r <= bot; r++) {
      if (buf.grid[r]) buf.grid[r]._dirty = true;
    }
  }

  function lineFeed(buf) {
    if (buf.cy === buf.scrollBottom) scrollUp(buf);
    else if (buf.cy < rows - 1) buf.cy++;
  }

  function applySgr(params) {
    if (params.length === 0) params = [0];
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      if (p === 0) attr = { fg: null, bg: null, b: 0, u: 0, inv: 0 };
      else if (p === 1) attr.b = 1;
      else if (p === 22) attr.b = 0;
      else if (p === 4) attr.u = 1;
      else if (p === 24) attr.u = 0;
      else if (p === 7) attr.inv = 1;
      else if (p === 27) attr.inv = 0;
      else if (p >= 30 && p <= 37) attr.fg = ansi[p - 30 + (attr.b ? 8 : 0)];
      else if (p === 39) attr.fg = null;
      else if (p >= 40 && p <= 47) attr.bg = ansi[p - 40];
      else if (p === 49) attr.bg = null;
      else if (p >= 90 && p <= 97) attr.fg = ansi[p - 90 + 8];
      else if (p >= 100 && p <= 107) attr.bg = ansi[p - 100 + 8];
      else if (p === 38 || p === 48) {
        const isFg = p === 38;
        const mode = params[i + 1];
        if (mode === 5 && i + 2 < params.length) {
          const col = color256(params[i + 2]);
          if (isFg) attr.fg = col; else attr.bg = col;
          i += 2;
        } else if (mode === 2 && i + 4 < params.length) {
          const col = 'rgb(' + params[i + 2] + ',' + params[i + 3] + ',' + params[i + 4] + ')';
          if (isFg) attr.fg = col; else attr.bg = col;
          i += 4;
        }
      }
    }
  }

  function handleCsi(seq, finalChar) {
    const buf = activeBuf();
    const priv = seq.startsWith('?');
    const body = priv ? seq.slice(1) : seq;
    if (body.length > 128) return;
    const normalized = finalChar === 'm'
      ? body.replace(/(38|48|58):2::/g, '$1;2;').replace(/:/g, ';') : body;
    const parts = normalized.length ? normalized.split(';').map((x) => parseInt(x || '0', 10)) : [];
    const n1 = parts[0] || 1;
    const n2 = parts[1] || 1;

    if (priv) {
      if (finalChar === 'h' || finalChar === 'l') {
        const on = finalChar === 'h';
        for (const code of parts) {
          if (code === 1049 || code === 47 || code === 1047) {
            if (on && !useAlt) {
              mainBuf.savedCx = mainBuf.cx; mainBuf.savedCy = mainBuf.cy;
              altBuf = createBuffer(cols, rows, true);
              repaintFrame = null;
              useAlt = true;
              fullDomRebuild = true;
              followResize = true;
            } else if (!on && useAlt) {
              useAlt = false;
              repaintFrame = null;
              mainBuf.cx = Math.min(mainBuf.savedCx, cols - 1);
              mainBuf.cy = Math.min(mainBuf.savedCy, rows - 1);
              fullDomRebuild = true;
              followResize = true;
            }
          } else if (code === 2026) {
            inSyncFrame = on;
            if (!on) { preserveRepaintHistory(true); scheduleRender(); }
          }
        }
      }
      return;
    }

    switch (finalChar) {
      case 'm': applySgr(parts); break;
      case 'A': buf.cy = Math.max(0, buf.cy - n1); break;
      case 'B': buf.cy = Math.min(rows - 1, buf.cy + n1); break;
      case 'C': buf.cx = Math.min(cols - 1, buf.cx + n1); break;
      case 'D': buf.cx = Math.max(0, buf.cx - n1); break;
      case 'G': case '\\x60': buf.cx = Math.min(cols - 1, Math.max(0, n1 - 1)); break;
      case 'd': buf.cy = Math.min(rows - 1, Math.max(0, n1 - 1)); break;
      case 'H': case 'f':
        buf.cy = Math.min(rows - 1, Math.max(0, (parts[0] || 1) - 1));
        buf.cx = Math.min(cols - 1, Math.max(0, (parts[1] || 1) - 1));
        break;
      case 'J': {
        const mode = parts[0] || 0;
        if (mode === 2 || mode === 3) {
          for (let r = 0; r < rows; r++) buf.grid[r] = makeEmptyRow(cols);
          if (mode === 3 && buf.scrollback) {
            buf.scrollback = [];
            repaintFrame = null;
            if (buf.pendingScrollback) buf.pendingScrollback = [];
            fullDomRebuild = true;
          }
        } else if (mode === 0) {
          for (let c = buf.cx; c < cols; c++) buf.grid[buf.cy][c] = { ch: ' ', fg: null, bg: null, b: 0, u: 0, inv: 0, widePad: false };
          if (buf.grid[buf.cy]) buf.grid[buf.cy]._dirty = true;
          for (let r = buf.cy + 1; r < rows; r++) buf.grid[r] = makeEmptyRow(cols);
        } else if (mode === 1) {
          for (let r = 0; r < buf.cy; r++) buf.grid[r] = makeEmptyRow(cols);
          for (let c = 0; c <= buf.cx; c++) buf.grid[buf.cy][c] = { ch: ' ', fg: null, bg: null, b: 0, u: 0, inv: 0, widePad: false };
          if (buf.grid[buf.cy]) buf.grid[buf.cy]._dirty = true;
        }
        break;
      }
      case 'K': {
        const mode = parts[0] || 0;
        const row = buf.grid[buf.cy];
        if (!row) break;
        const s = mode === 0 ? buf.cx : 0;
        const e = mode === 1 ? buf.cx + 1 : cols;
        for (let c = s; c < e; c++) row[c] = { ch: ' ', fg: null, bg: null, b: 0, u: 0, inv: 0, widePad: false };
        row._dirty = true;
        break;
      }
      case 'L': {
        for (let i = 0; i < Math.min(rows, n1); i++) {
          buf.grid.splice(buf.scrollBottom, 1);
          buf.grid.splice(buf.cy, 0, makeEmptyRow(cols));
        }
        for (let r = buf.cy; r <= buf.scrollBottom; r++) if (buf.grid[r]) buf.grid[r]._dirty = true;
        break;
      }
      case 'M': {
        for (let i = 0; i < Math.min(rows, n1); i++) {
          const [removed] = buf.grid.splice(buf.cy, 1);
          buf.explicitScroll++;
          if (removed && buf.cy === buf.scrollTop && buf.scrollTop === 0) saveHistoryRows(buf, [removed]);
          buf.grid.splice(buf.scrollBottom, 0, makeEmptyRow(cols));
        }
        for (let r = buf.cy; r <= buf.scrollBottom; r++) if (buf.grid[r]) buf.grid[r]._dirty = true;
        break;
      }
      case 'r': {
        buf.scrollTop = Math.max(0, (parts[0] || 1) - 1);
        buf.scrollBottom = Math.min(rows - 1, (parts[1] || rows) - 1);
        buf.cx = 0; buf.cy = 0;
        break;
      }
      case '@': case 'P': case 'X': {
        const row = buf.grid[buf.cy];
        if (!row) break;
        const count = Math.min(cols - buf.cx, Math.max(1, n1));
        const blanks = makeEmptyRow(count);
        if (finalChar === '@') { row.splice(buf.cx, 0, ...blanks); row.length = cols; }
        else if (finalChar === 'P') { row.splice(buf.cx, count); row.push(...blanks); }
        else row.splice(buf.cx, count, ...blanks);
        row._dirty = true;
        break;
      }
      case 'S': for (let i = 0; i < Math.min(rows, n1); i++) scrollUp(buf); break;
      case 'T': for (let i = 0; i < Math.min(rows, n1); i++) scrollDown(buf); break;
      case 's': buf.savedCx = buf.cx; buf.savedCy = buf.cy; break;
      case 'u': buf.cx = buf.savedCx; buf.cy = buf.savedCy; break;
    }
  }

  function feedText(str) {
    for (let i = 0; i < str.length; i++) {
      // A single PTY frame can contain both a screen switch and text.
      const buf = activeBuf();
      const ch = str[i];
      const cp = str.codePointAt(i);
      if (cp > 0xffff) i++;
      const glyph = String.fromCodePoint(cp);

      if (controlString) {
        if (cp === 0x9c || (controlString === 'osc' && cp === 7) ||
            (controlEscaped && cp === 0x5c) || cp === 0x18 || cp === 0x1a) {
          controlString = '';
          controlEscaped = false;
        } else controlEscaped = cp === 0x1b;
        continue;
      }
      if (escState === 'charset') {
        decLineDrawing = ch === '0';
        escState = 'normal';
        continue;
      }
      if (escState === 'esc') {
        if (ch === '[') { escState = 'csi'; escBuf = ''; }
        else if (ch === ']' || 'PX^_'.includes(ch)) {
          controlString = ch === ']' ? 'osc' : 'other';
          escState = 'normal';
        }
        else if (ch === '(' || ch === ')') { escState = 'charset'; }
        else if (cp >= 0x20 && cp <= 0x2f) { escState = 'escIntermediate'; }
        else if (ch === 'M') {
          if (buf.cy === buf.scrollTop) scrollDown(buf);
          else if (buf.cy > 0) buf.cy--;
          escState = 'normal';
        } else if (ch === 'D' || ch === 'E') {
          if (ch === 'E') buf.cx = 0;
          lineFeed(buf);
          escState = 'normal';
        } else if (ch === '7') { buf.savedCx = buf.cx; buf.savedCy = buf.cy; escState = 'normal'; }
        else if (ch === '8') { buf.cx = buf.savedCx; buf.cy = buf.savedCy; escState = 'normal'; }
        else { escState = 'normal'; }
        continue;
      }
      if (escState === 'escIntermediate') {
        if (cp < 0x20 || cp >= 0x30) escState = 'normal';
        continue;
      }
      if (escState === 'csi') {
        if (cp === 0x1b) { escState = 'esc'; }
        else if (cp === 0x18 || cp === 0x1a) { escState = 'normal'; }
        else if (cp >= 0x40 && cp <= 0x7e) {
          handleCsi(escBuf, ch);
          escState = 'normal';
        } else if (escBuf.length <= 128 && cp >= 0x20) {
          escBuf += ch;
        }
        continue;
      }

      if (cp === 0x1b) { escState = 'esc'; continue; }
      if (cp === 0x9b) { escState = 'csi'; escBuf = ''; continue; }
      if (cp === 0x9d || cp === 0x90 || cp === 0x98 || cp === 0x9e || cp === 0x9f) {
        controlString = cp === 0x9d ? 'osc' : 'other';
        continue;
      }
      if (cp === 13) { buf.cx = 0; lastGlyph = undefined; continue; }
      if (cp === 10 || cp === 11 || cp === 12) { lineFeed(buf); lastGlyph = undefined; continue; }
      if (cp === 8) { if (buf.cx > 0) buf.cx--; lastGlyph = undefined; continue; }
      if (cp === 9) { buf.cx = Math.min(cols - 1, (Math.floor(buf.cx / 8) + 1) * 8); lastGlyph = undefined; continue; }
      if (cp < 32 || (cp >= 0x7f && cp <= 0x9f)) continue;

      const textGlyph = decLineDrawing && decGraphics[glyph] ? decGraphics[glyph] : glyph;
      const join = lastGlyph && lastGlyph.buf === buf && lastGlyph.row === buf.grid[buf.cy] &&
        (zeroWidth(glyph) || lastGlyph.cell.ch.endsWith(String.fromCodePoint(0x200d)) ||
          (cp >= 0x1f1e6 && cp <= 0x1f1ff && Array.from(lastGlyph.cell.ch).length === 1 &&
            lastGlyph.cell.ch.codePointAt(0) >= 0x1f1e6 && lastGlyph.cell.ch.codePointAt(0) <= 0x1f1ff));
      if (join) {
        lastGlyph.cell.ch += glyph;
        lastGlyph.row._dirty = true;
        continue;
      }
      if (zeroWidth(glyph)) continue;
      const w = charWidth(cp);
      if (buf.cx + w > cols) {
        buf.cx = 0;
        lineFeed(buf);
      }
      const row = buf.grid[buf.cy];
      if (row) {
        const blank = () => makeEmptyRow(1)[0];
        const clearWideAt = (index) => {
          if (row[index]?.widePad && index > 0) row[index - 1] = blank();
          if (row[index + 1]?.widePad) row[index + 1] = blank();
        };
        clearWideAt(buf.cx);
        if (w === 2) clearWideAt(buf.cx + 1);
        const cell = { ch: textGlyph, fg: attr.fg, bg: attr.bg, b: attr.b, u: attr.u, inv: attr.inv, widePad: false, w };
        row[buf.cx] = cell;
        if (w === 2 && buf.cx + 1 < cols) {
          row[buf.cx + 1] = { ch: '', fg: null, bg: null, b: 0, u: 0, inv: 0, widePad: true };
        }
        lastGlyph = { buf, row, cell };
        row._dirty = true;
      }
      buf.cx += w;
    }
    if (!inSyncFrame) scheduleRender();
  }

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderRowInnerHtml(row, isCursorRow, cursorX) {
    let html = '';
    let curStyle = '';
    let spanText = '';
    for (let c = 0; c < row.length; c++) {
      const cell = row[c];
      if (cell.widePad) continue;
      const isCur = isCursorRow && c === cursorX;
      let fg = cell.inv ? (cell.bg || PAL.bg) : cell.fg;
      let bg = cell.inv ? (cell.fg || PAL.fg) : cell.bg;
      if (isCur) { fg = PAL.bg; bg = PAL.cursor; }
      let st = '';
      if (fg) st += 'color:' + fg + ';';
      if (bg) st += 'background:' + bg + ';';
      if (cell.b) st += 'font-weight:700;';
      if (cell.u) st += 'text-decoration:underline;';
      if (st !== curStyle) {
        if (spanText) {
          html += curStyle ? '<span style="' + curStyle + '">' + escapeHtml(spanText) + '</span>' : escapeHtml(spanText);
          spanText = '';
        }
        curStyle = st;
      }
      if (cell.ch && (cell.w === 2 || cell.ch.length > 1 || cell.ch.codePointAt(0) > 0x7e)) {
        if (spanText) html += curStyle ? '<span style="' + curStyle + '">' + escapeHtml(spanText) + '</span>' : escapeHtml(spanText);
        spanText = '';
        html += '<span class="g' + (cell.w === 2 ? '2' : '1') + '" style="' + curStyle + '">' + escapeHtml(cell.ch) + '</span>';
      } else spanText += cell.ch || ' ';
    }
    if (spanText) {
      html += curStyle ? '<span style="' + curStyle + '">' + escapeHtml(spanText) + '</span>' : escapeHtml(spanText);
    }
    return html;
  }

  function renderDesktopSnapshot() {
    if (desktopPaint) cancelAnimationFrame(desktopPaint);
    desktopApplying = true;
    const lines = desktopSnapshot ? desktopSnapshot.split('\\n') : [];
    while (gridEl.childNodes.length > lines.length) gridEl.lastChild.remove();
    lines.forEach((line, i) => {
      const row = gridEl.childNodes[i] || gridEl.appendChild(document.createTextNode(''));
      const content = line + (i < lines.length - 1 ? '\\n' : '');
      if (row.data !== content) row.data = content;
    });
    if (desktopSnapshot) viewportEl.scrollTop = desktopFollow ? viewportEl.scrollHeight : desktopSavedY;
    updateLatestButton();
    desktopPaint = requestAnimationFrame(() => {
      desktopPaint = 0;
      if (desktopSnapshot && desktopFollow) viewportEl.scrollTop = viewportEl.scrollHeight;
      desktopApplying = false;
      updateLatestButton();
    });
  }

  // Sample the painted buffer only while the native chat surface is visible.
  // Keep terminal rendering, scroll position, replay and ACKs independent of it.
  let chatEnabled = false;
  let chatTimer;
  let lastChatFrame;
  function publishChat() {
    chatTimer = undefined;
    if (!chatEnabled || inSyncFrame) return;
    const buf = activeBuf();
    const body = (buf.scrollback || []).slice(-400).concat(buf.grid)
      .map(row => row.map(c => c.widePad ? '' : c.ch).join('').trimEnd())
      .join('\\n').trimEnd().slice(-32000);
    if (body === lastChatFrame) return;
    lastChatFrame = body;
    postRN({ type: 'chatFrame', body });
  }

  function flushRender() {
    renderPending = false;
    if (inSyncFrame) return;
    if (readOnly) { renderDesktopSnapshot(); return; }
    const buf = activeBuf();
    const wasAtBottom = nearLatest();
    if (!inSyncFrame) preserveRepaintHistory();
    if (chatEnabled && !chatTimer && !inSyncFrame) chatTimer = setTimeout(publishChat, 100);

    if (readerMode) {
      const allRows = (buf.scrollback || []).concat(buf.grid);
      const lines = allRows.map((r) => r.map((c) => (c.widePad ? '' : c.ch)).join('').replace(/\\s+$/, ''));
      readerEl.textContent = lines.filter((l, idx) => l.length > 0 || idx === lines.length - 1).join('\\n');
    } else {
      if (fullDomRebuild || gridEl.childElementCount !== buf.grid.length) {
        fullDomRebuild = false;
        if (buf.scrollback) {
          const sb = buf.scrollback;
          const start = Math.max(0, sb.length - 400);
          const sbParts = [];
          for (let i = start; i < sb.length; i++) {
            sbParts.push('<div class="row">' + renderRowInnerHtml(sb[i], false, -1) + '</div>');
          }
          scrollbackEl.innerHTML = sbParts.join('');
          renderedScrollbackCount = sb.length - start;
          if (buf.pendingScrollback) buf.pendingScrollback = [];
        } else {
          scrollbackEl.innerHTML = '';
          renderedScrollbackCount = 0;
        }
        const gParts = [];
        for (let r = 0; r < buf.grid.length; r++) {
          buf.grid[r]._dirty = false;
          gParts.push('<div class="row">' + renderRowInnerHtml(buf.grid[r], r === buf.cy, buf.cx) + '</div>');
        }
        gridEl.innerHTML = gParts.join('');
        lastCursorRow = buf.cy;
        lastCursorCol = buf.cx;
      } else {
        if (buf.pendingScrollback && buf.pendingScrollback.length > 0) {
          const batch = buf.pendingScrollback;
          buf.pendingScrollback = [];
          const frag = document.createDocumentFragment();
          for (let i = 0; i < batch.length; i++) {
            const div = document.createElement('div');
            div.className = 'row';
            div.innerHTML = renderRowInnerHtml(batch[i], false, -1);
            frag.appendChild(div);
          }
          scrollbackEl.appendChild(frag);
          renderedScrollbackCount += batch.length;
          while (renderedScrollbackCount > 400 && scrollbackEl.firstChild) {
            scrollbackEl.removeChild(scrollbackEl.firstChild);
            renderedScrollbackCount--;
          }
        }
        if (lastCursorRow !== buf.cy || lastCursorCol !== buf.cx) {
          if (lastCursorRow >= 0 && lastCursorRow < buf.grid.length) buf.grid[lastCursorRow]._dirty = true;
          if (buf.cy >= 0 && buf.cy < buf.grid.length) buf.grid[buf.cy]._dirty = true;
        }
        const gridNodes = gridEl.children;
        for (let r = 0; r < buf.grid.length; r++) {
          const row = buf.grid[r];
          if (!row._dirty) continue;
          row._dirty = false;
          const node = gridNodes[r];
          if (node) node.innerHTML = renderRowInnerHtml(row, r === buf.cy, buf.cx);
        }
        lastCursorRow = buf.cy;
        lastCursorCol = buf.cx;
      }
    }
    if (wasAtBottom || followResize) {
      viewportEl.scrollTop = viewportEl.scrollHeight;
    }
    followResize = false;
    updateLatestButton();
  }

  function scheduleRender() {
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(flushRender);
  }

  let resizeTimer = null;
  let readyReported = false;
  let lastHeight = viewportEl.clientHeight;
  function measureAndFit(forceSync) {
    if (document.hidden) return;
    if (viewportEl.clientWidth < 80 || viewportEl.clientHeight < 60) return;
    if (forceSync) {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
    const nearBottom = viewportEl.scrollHeight - viewportEl.scrollTop - lastHeight < 42;
    lastHeight = viewportEl.clientHeight;
    measureEl.style.fontSize = fontSize + 'px';
    screenEl.style.fontSize = fontSize + 'px';
    // WebKit can round an inline measurement and a block line box differently.
    const ch = Math.ceil(fontSize * 1.2);
    screenEl.style.setProperty('--row-height', ch + 'px');
    screenEl.style.lineHeight = ch + 'px';
    const rect = measureEl.getBoundingClientRect();
    const cw = (rect.width / 10) || (fontSize * 0.6);
    screenEl.style.setProperty('--cell-width', cw + 'px');
    const availW = Math.max(120, viewportEl.clientWidth - 16);
    const availH = Math.max(80, viewportEl.clientHeight - 12);
    const nextCols = Math.max(28, Math.min(220, Math.floor(availW / cw)));
    const nextRows = Math.max(10, Math.min(120, Math.floor(availH / ch)));
    if (readOnly) {
      updateLatestButton();
      if (!readyReported) { readyReported = true; postRN({ type: 'ready' }); }
      return;
    }
    const changed = nextCols !== cols || nextRows !== rows;
    if (changed) {
      followResize = followResize || nearBottom;
      resizeBuffers(nextCols, nextRows);
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        postRN({ type: 'resize', cols: nextCols, rows: nextRows, fontSize });
      }, 150);
    } else if (forceSync) {
      followResize = followResize || nearBottom;
      flushRender();
    }
    if (!readyReported) {
      readyReported = true;
      postRN({ type: 'ready', cols: nextCols, rows: nextRows, fontSize });
    }
  }

  new ResizeObserver(() => measureAndFit(false)).observe(viewportEl);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) setTimeout(() => measureAndFit(true), 60);
  });
  requestAnimationFrame(() => measureAndFit(false));

  // 双指捏合无级缩放终端字号 + 单指轻点视口通知宿主收起底部键盘
  let pinchStartDist = 0;
  let pinchStartSize = fontSize;
  let tapStartX = 0;
  let tapStartY = 0;
  let tapStartTime = 0;
  let axis = '';
  let startScroll = 0;
  let singleTouch = false;
  let glide = 0;
  let moveTs = 0;
  let lastY = 0;
  let velocity = 0;
  const stopGlide = () => { if (glide) cancelAnimationFrame(glide); glide = 0; };
  viewportEl.addEventListener('touchstart', (e) => {
    stopGlide();
    singleTouch = e.touches.length === 1;
    if (e.touches.length === 2) {
      axis = 'pinch';
      pinchStartDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY);
      pinchStartSize = fontSize;
    } else if (singleTouch) {
      tapStartX = e.touches[0].clientX;
      lastY = tapStartY = e.touches[0].clientY;
      moveTs = tapStartTime = Date.now();
      startScroll = viewportEl.scrollTop;
      velocity = 0;
      axis = '';
    }
  }, { passive: true });
  viewportEl.addEventListener('touchmove', (e) => {
    if (e.touches.length === 1 && singleTouch) {
      const x = e.touches[0].clientX, y = e.touches[0].clientY;
      const dx = x - tapStartX, dy = y - tapStartY;
      if (!axis && Math.hypot(dx, dy) > 8) axis = Math.abs(dx) > Math.abs(dy) * 1.45 ? 'x' : 'y';
      if (axis === 'y') {
        const now = Date.now();
        velocity = Math.max(-52, Math.min(52, (lastY - y) * 16 / Math.max(8, now - moveTs)));
        lastY = y;
        moveTs = now;
        viewportEl.scrollTop = startScroll - dy;
        if (e.cancelable) e.preventDefault();
      }
    } else if (e.touches.length === 2 && pinchStartDist > 10) {
      const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY);
      const next = Math.round(Math.min(18, Math.max(9, pinchStartSize * dist / pinchStartDist)) * 2) / 2;
      if (next !== fontSize) { fontSize = next; measureAndFit(false); }
      if (e.cancelable) e.preventDefault();
    }
  }, { passive: false });
  viewportEl.addEventListener('touchcancel', () => { singleTouch = false; stopGlide(); }, { passive: true });
  viewportEl.addEventListener('touchend', (e) => {
    if (!singleTouch || e.changedTouches.length !== 1) return;
    singleTouch = false;
    const dx = e.changedTouches[0].clientX - tapStartX;
    const dy = e.changedTouches[0].clientY - tapStartY;
    const selected = window.getSelection && window.getSelection().toString();
    if (!selected && axis === 'x' && !rawKeyboardEnabled && Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      postRN({ type: 'switchSession', direction: dx < 0 ? 1 : -1 });
    } else if (axis === 'y' && Date.now() - moveTs < 70) {
      const tick = () => {
        const before = viewportEl.scrollTop;
        viewportEl.scrollTop += velocity;
        velocity *= 0.86;
        if (Math.abs(velocity) >= 1 && before !== viewportEl.scrollTop) glide = requestAnimationFrame(tick);
        else glide = 0;
      };
      glide = requestAnimationFrame(tick);
    } else if (!axis && !selected && !rawKeyboardEnabled && Date.now() - tapStartTime < 350) {
      postRN({ type: 'tapViewport' });
    }
  }, { passive: true });

  // 直通全键盘模式 (用于通用终端 vim / htop)
  rawInputEl?.addEventListener('keydown', (e) => {
    if (!rawKeyboardEnabled) return;
    const map = {
      Enter: '\\r', Backspace: '\\x7f', Tab: '\\t', Escape: '\\x1b',
      ArrowUp: '\\x1b[A', ArrowDown: '\\x1b[B', ArrowRight: '\\x1b[C', ArrowLeft: '\\x1b[D',
    };
    if (e.ctrlKey && e.key.length === 1) {
      const code = e.key.toUpperCase().charCodeAt(0) - 64;
      if (code > 0 && code < 32) {
        e.preventDefault();
        postRN({ type: 'rawKey', sequence: String.fromCharCode(code) });
        return;
      }
    }
    if (map[e.key]) {
      e.preventDefault();
      postRN({ type: 'rawKey', sequence: map[e.key] });
    }
  });
  rawInputEl?.addEventListener('input', () => {
    if (!rawKeyboardEnabled) { rawInputEl.value = ''; return; }
    const val = rawInputEl.value;
    rawInputEl.value = '';
    if (val) postRN({ type: 'rawKey', sequence: val });
  });

  let decoder = new TextDecoder('utf-8');
  let ackTimer;
  function acknowledge() {
    clearTimeout(ackTimer);
    if (!unackedBytes) return;
    unackedBytes = 0;
    postRN({ type: 'ack', ackOffset: totalAckedBytes });
  }

  function resetTerminal(replay = false) {
    clearTimeout(ackTimer);
    unackedBytes = 0;
    decoder = new TextDecoder('utf-8');
    escState = 'normal';
    escBuf = '';
    controlString = '';
    controlEscaped = false;
    decLineDrawing = false;
    lastGlyph = undefined;
    attr = { fg: null, bg: null, b: 0, u: 0, inv: 0 };
    inSyncFrame = false;
    repaintFrame = null;
    mainBuf = createBuffer(cols, rows, true);
    altBuf = createBuffer(cols, rows, true);
    useAlt = false;
    fullDomRebuild = true;
    if (!replay) flushRender();
  }

  function decodeB64Utf8(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { text: decoder.decode(bytes, { stream: true }), byteLen: bytes.byteLength };
  }

  function handleHostCommand(cmd) {
    if (!cmd || typeof cmd !== 'object') return;
    if (readOnly) {
      if (cmd.type === 'observeSnapshot' && typeof cmd.body === 'string') {
        if (desktopSnapshot === cmd.body) return;
        desktopSnapshot = cmd.body.slice(-32000);
        renderDesktopSnapshot();
      } else if (cmd.type === 'setPalette' && Object.prototype.hasOwnProperty.call(palettes, cmd.id)) {
        applyPalette(palettes[cmd.id]);
      }
      return; // Cannot feed PTY bytes, enable input, resize a host, or ACK.
    }
    if (cmd.type === 'ptyChunk') {
      if (cmd.isSnapshotReset) resetTerminal(Boolean(cmd.dataBase64));
      if (cmd.dataBase64) {
        const decoded = decodeB64Utf8(cmd.dataBase64);
        feedText(decoded.text);
        unackedBytes += decoded.byteLen;
        totalAckedBytes = cmd.endOffset;
        clearTimeout(ackTimer);
        if (unackedBytes >= 65536) acknowledge();
        else ackTimer = setTimeout(acknowledge, 120);
      }
    } else if (cmd.type === 'setPalette' && Object.prototype.hasOwnProperty.call(palettes, cmd.id)) {
      applyPalette(palettes[cmd.id]);
      fullDomRebuild = true;
      scheduleRender();
    } else if (cmd.type === 'setChat') {
      clearTimeout(chatTimer);
      chatEnabled = Boolean(cmd.enabled);
      lastChatFrame = undefined;
      publishChat();
    } else if (cmd.type === 'setReaderMode') {
      fullDomRebuild = true;
      readerMode = Boolean(cmd.enabled);
      screenEl.style.display = readerMode ? 'none' : 'block';
      readerEl.style.display = readerMode ? 'block' : 'none';
      flushRender();
    } else if (cmd.type === 'setRawKeyboard') {
      rawKeyboardEnabled = Boolean(cmd.enabled);
      if (rawKeyboardEnabled) {
        rawInputEl.style.pointerEvents = 'auto';
        rawInputEl.focus();
      } else {
        rawInputEl.blur();
      }
    } else if (cmd.type === 'setFontSize') {
      fontSize = cmd.fontSize;
      measureAndFit(false);
    } else if (cmd.type === 'resyncViewport') {
      measureAndFit(true);
    } else if (cmd.type === 'reset') {
      resetTerminal();
    }
  }

  if (readOnly) {
    document.addEventListener('paste', event => event.preventDefault());
    document.addEventListener('drop', event => event.preventDefault());
  }
  window.addEventListener('message', (ev) => {
    try { handleHostCommand(typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data); } catch {}
  });
  document.addEventListener('message', (ev) => {
    try { handleHostCommand(typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data); } catch {}
  });
})();
</script>
</body>
</html>`;
}
