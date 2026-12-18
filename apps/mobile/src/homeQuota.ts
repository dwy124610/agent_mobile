import type { QuotaWindowItem } from '@agent-mobile/protocol';

const WINDOWS = [
  { key: '5h', label: '5 小时' },
  { key: 'weekly', label: '周额度' },
] as const;

export function getHomeQuotaBadges(windows: readonly QuotaWindowItem[] | undefined, now = Date.now()) {
  return WINDOWS.flatMap(({ key, label }) => {
    const window = windows?.find(item => item.windowKey === key &&
      Number.isFinite(item.usedPercent) && item.usedPercent >= 0 && item.usedPercent <= 100 &&
      (!item.resetsAt || Date.parse(item.resetsAt) > now));
    return window ? [{ key, label, remaining: Math.round(100 - window.usedPercent) }] : [];
  });
}
