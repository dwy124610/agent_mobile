const button = document.getElementById('copy');
const statusLink = document.getElementById('health');
button.onclick = async () => {
  try {
    await navigator.clipboard.writeText(document.getElementById('install').textContent);
    button.textContent = '已复制';
  } catch {
    button.textContent = '请手动复制';
  }
  setTimeout(() => button.textContent = '复制命令', 2000);
};
async function check() {
  try {
    const response = await fetch('/health', { signal: AbortSignal.timeout(6000) });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error();
    statusLink.textContent = '中继在线';
    statusLink.className = 'online';
  } catch {
    statusLink.textContent = '中继暂不可用';
    statusLink.className = '';
  }
}
check();
setInterval(() => { if (!document.hidden) check(); }, 30000);
