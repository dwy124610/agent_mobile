import { describe, expect, test } from 'bun:test';
import { getHomeQuotaBadges } from './homeQuota';

describe('home quota badges', () => {
  test('picks the real hourly and weekly windows in display order, including zero', () => {
    expect(getHomeQuotaBadges([
      { windowKey: 'weekly', label: 'weekly', usedPercent: 0 },
      { windowKey: 'monthly', label: 'month', usedPercent: 20 },
      { windowKey: '5h', label: 'hourly', usedPercent: 100 },
    ])).toEqual([
      { key: '5h', label: '5 小时', remaining: 0 },
      { key: 'weekly', label: '周额度', remaining: 100 },
    ]);
  });

  test('weekly-only, expired, unknown and missing windows never produce placeholders', () => {
    expect(getHomeQuotaBadges([
      { windowKey: '5h', label: 'expired', usedPercent: 0, resetsAt: '2026-12-01T00:00:00Z' },
      { windowKey: 'weekly', label: 'current', usedPercent: 40, resetsAt: '2027-01-01T00:00:00Z' },
      { windowKey: 'monthly', label: 'unrelated', usedPercent: 50 },
    ], Date.parse('2026-12-18T00:00:00Z'))).toEqual([{ key: 'weekly', label: '周额度', remaining: 60 }]);
    expect(getHomeQuotaBadges(undefined)).toEqual([]);
    expect(getHomeQuotaBadges([])).toEqual([]);
    expect(getHomeQuotaBadges([{ windowKey: '5h', label: 'invalid', usedPercent: Number.NaN }])).toEqual([]);
  });
});
