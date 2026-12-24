document.documentElement.classList.add('js');

const nav = document.getElementById('nav');
const hero = document.getElementById('top');
const story = document.getElementById('story');
const heroTerm = document.getElementById('hero-term');
const button = document.getElementById('copy');
const statusLink = document.getElementById('health');
const installCode = document.getElementById('install');
const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

let copyTimer = 0;
button.onclick = async () => {
  clearTimeout(copyTimer);
  try {
    await navigator.clipboard.writeText(installCode.textContent);
    button.textContent = '已复制';
    button.classList.add('done');
  } catch {
    button.textContent = '请手动复制';
    button.classList.remove('done');
  }
  copyTimer = setTimeout(() => {
    button.textContent = '复制命令';
    button.classList.remove('done');
  }, 2000);
};

async function check() {
  try {
    const response = await fetch('/health', { signal: AbortSignal.timeout(6000) });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error();
    statusLink.textContent = '中继在线';
    statusLink.classList.toggle('online', true);
  } catch {
    statusLink.textContent = '中继暂不可用';
    statusLink.classList.toggle('online', false);
  }
}

check();
setInterval(() => {
  if (!document.hidden) check();
}, 30000);

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/* Cache layout geometry on resize -> zero getBoundingClientRect() reflow during scroll */
let metrics = { heroHeight: 1, storyTop: 0, storySpan: 0, wide: false };
function measureLayout() {
  const sy = window.scrollY;
  metrics.wide = window.innerWidth > 750;
  metrics.heroHeight = Math.max(1, hero ? hero.offsetHeight : 1);
  if (story) {
    const rect = story.getBoundingClientRect();
    metrics.storyTop = rect.top + sy;
    metrics.storySpan = rect.height - window.innerHeight;
  }
}

let scrollScheduled = false;
let lastNavScrolled = false;
function updateScroll() {
  scrollScheduled = false;
  const sy = window.scrollY;
  const scrolled = sy > 8;
  if (nav && scrolled !== lastNavScrolled) {
    lastNavScrolled = scrolled;
    nav.classList.toggle('scrolled', scrolled);
  }
  if (!hero || !story) return;

  if (motionQuery.matches) {
    hero.style.setProperty('--p', '0');
    story.style.setProperty('--p', '0');
    story.dataset.step = '0';
    return;
  }

  const heroP = clamp01(sy / metrics.heroHeight);
  hero.style.setProperty('--p', heroP.toFixed(4));

  if (metrics.storySpan > 0 && metrics.wide) {
    const storyP = clamp01((sy - metrics.storyTop) / metrics.storySpan);
    story.style.setProperty('--p', storyP.toFixed(4));
    const step = String(Math.min(2, Math.floor(storyP * 3)));
    if (story.dataset.step !== step) story.dataset.step = step;
  } else {
    story.style.setProperty('--p', '0');
    story.dataset.step = '0';
  }
}

function scheduleScroll() {
  if (scrollScheduled) return;
  scrollScheduled = true;
  requestAnimationFrame(updateScroll);
}

measureLayout();
window.addEventListener('scroll', scheduleScroll, { passive: true });
window.addEventListener('resize', () => {
  measureLayout();
  scheduleScroll();
}, { passive: true });
updateScroll();

const reveals = document.querySelectorAll('.reveal');
if (motionQuery.matches || !('IntersectionObserver' in window)) {
  reveals.forEach((el) => el.classList.add('in'));
} else {
  const revealObserver = new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in');
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });

  reveals.forEach((el) => revealObserver.observe(el));
}

const termLines = [
  { prefix: '$', prefixCls: 'term-p term-mint', text: 'am start', textCls: 'term-t', speed: 52, pause: 300 },
  { prefix: '✓', prefixCls: 'term-p term-mint', text: '中继已连接', textCls: 'term-t term-ok', speed: 34, pause: 420 },
  { prefix: '$', prefixCls: 'term-p term-mint', text: 'claude', textCls: 'term-t', speed: 56, pause: 300 },
  { prefix: '>', prefixCls: 'term-p term-dim', text: '正在运行测试…', textCls: 'term-t term-muted', speed: 44, pause: 2000 },
];

let termTimer = 0;
let termVisible = false;
let lineIndex = 0;
let charIndex = 0;
let rowNodes = [];

function renderStaticTerm() {
  if (!heroTerm) return;
  clearTimeout(termTimer);
  heroTerm.textContent = '';
  for (const item of termLines) {
    const row = document.createElement('div');
    row.className = 'term-line';
    const p = document.createElement('span');
    p.className = item.prefixCls;
    p.textContent = item.prefix;
    const t = document.createElement('span');
    t.className = item.textCls;
    t.textContent = item.text;
    row.append(p, t);
    heroTerm.appendChild(row);
  }
}

function initAnimatedRows() {
  heroTerm.textContent = '';
  rowNodes = termLines.map(() => {
    const row = document.createElement('div');
    row.className = 'term-line';
    const p = document.createElement('span');
    const t = document.createElement('span');
    row.append(p, t);
    heroTerm.appendChild(row);
    return { row, p, t };
  });
}

const cursor = document.createElement('span');
cursor.className = 'term-cur';

function stepTerm() {
  if (!heroTerm || motionQuery.matches || !termVisible || document.hidden) return;
  if (rowNodes.length !== termLines.length) initAnimatedRows();

  if (lineIndex === 0 && charIndex === 0) {
    for (const node of rowNodes) {
      node.p.className = '';
      node.p.textContent = '';
      node.t.className = '';
      node.t.textContent = '';
    }
  }

  const spec = termLines[lineIndex];
  const node = rowNodes[lineIndex];
  if (charIndex === 0) {
    node.p.className = spec.prefixCls;
    node.p.textContent = spec.prefix;
    node.t.className = spec.textCls;
  }

  charIndex += 1;
  node.t.textContent = spec.text.slice(0, charIndex);
  node.row.appendChild(cursor);

  if (charIndex < spec.text.length) {
    termTimer = setTimeout(stepTerm, spec.speed);
    return;
  }

  const delay = spec.pause;
  lineIndex += 1;
  charIndex = 0;
  if (lineIndex >= termLines.length) lineIndex = 0;
  termTimer = setTimeout(stepTerm, delay);
}

function syncTermPlayback() {
  clearTimeout(termTimer);
  if (!heroTerm) return;
  if (motionQuery.matches) {
    renderStaticTerm();
    return;
  }
  if (termVisible && !document.hidden) {
    termTimer = setTimeout(stepTerm, 220);
  }
}

if (heroTerm) {
  if ('IntersectionObserver' in window) {
    const termObserver = new IntersectionObserver((entries) => {
      termVisible = entries.some((e) => e.isIntersecting);
      syncTermPlayback();
    }, { threshold: 0.1 });
    termObserver.observe(heroTerm);
  } else {
    termVisible = true;
    syncTermPlayback();
  }
}

document.addEventListener('visibilitychange', syncTermPlayback);
if (typeof motionQuery.addEventListener === 'function') {
  motionQuery.addEventListener('change', () => {
    reveals.forEach((el) => el.classList.add('in'));
    measureLayout();
    scheduleScroll();
    syncTermPlayback();
  });
}
