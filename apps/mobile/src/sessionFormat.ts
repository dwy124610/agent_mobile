function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function isHomeDirectoryPath(cwd?: string): boolean {
  if (!cwd) return true;
  const trimmed = cwd.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '~') return true;
  return /^\/(?:Users|home)\/[^/]+$/.test(trimmed);
}

export function formatProjectLabel(cwd?: string): string {
  if (!cwd || isHomeDirectoryPath(cwd)) return '主目录';
  const parts = cwd.trim().replace(/\/+$/, '').split('/').filter(Boolean);
  return parts[parts.length - 1] || '主目录';
}

export function formatShortPath(cwd?: string): string {
  if (!cwd) return '~';
  const trimmed = cwd.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '~') return '~';
  return trimmed.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
}

const LEGACY_UUID_SUFFIX = /\s*[·•-]\s*[0-9a-f]{6,12}(?:-[0-9a-f]{1,4})?$/i;

export function formatReadableSessionTitle(
  rawTitle?: string,
  cwd?: string,
  fallbackAgentLabel?: string,
): string {
  const project = formatProjectLabel(cwd);
  const cleaned = (rawTitle ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return project !== '主目录' ? `${project} 会话` : `${fallbackAgentLabel || 'Agent'} 会话`;
  }

  // Handle legacy host titles like "erp · e160f84f" or "Codex 会话 · 01a283b4-1"
  if (LEGACY_UUID_SUFFIX.test(cleaned)) {
    const base = cleaned.replace(LEGACY_UUID_SUFFIX, '').trim();
    if (!base || /^project$/i.test(base) || /会话$/.test(base)) {
      if (project !== '主目录') return `${project} 历史会话`;
      return `${fallbackAgentLabel || 'Agent'} 历史会话`;
    }
    if (project !== '主目录' && project.toLowerCase().endsWith(base.toLowerCase())) {
      return `${project} 历史会话`;
    }
    return `${base} 历史会话`;
  }

  return cleaned;
}
