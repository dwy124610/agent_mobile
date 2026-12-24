import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readRelayPlan, relayDeviceLimit, writeRelayEntitlement } from './entitlements';

const dirs: string[] = [];

afterEach(() => {
  // Temporary directories are intentionally left to the OS cleanup policy.
  dirs.length = 0;
});

describe('relay entitlements', () => {
  test('fails closed to one free device when the entitlement file is absent or invalid', () => {
    expect(readRelayPlan('/path/does/not/exist', 'host_123')).toBe('free');
    expect(relayDeviceLimit('free')).toBe(1);
    expect(relayDeviceLimit('pro')).toBe(3);
  });

  test('grants three devices only while a pro entitlement is valid', () => {
    const dir = mkdtempSync(join(tmpdir(), 'am-entitlement-'));
    dirs.push(dir);
    const file = join(dir, 'entitlements.json');
    writeFileSync(file, JSON.stringify({
      host_pro: { plan: 'pro', expiresAt: '2030-01-01T00:00:00.000Z' },
      host_expired: { plan: 'pro', expiresAt: '2020-01-01T00:00:00.000Z' },
    }));
    expect(readRelayPlan(file, 'host_pro', 'free', Date.parse('2029-01-01'))).toBe('pro');
    expect(readRelayPlan(file, 'host_expired', 'free', Date.parse('2029-01-01'))).toBe('free');
    expect(readRelayPlan(file, 'missing', 'free')).toBe('free');
  });

  test('atomically writes a verified entitlement and preserves other hosts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'am-entitlement-write-'));
    const file = join(dir, 'nested', 'entitlements.json');
    writeRelayEntitlement(file, 'host_a', { plan: 'pro', expiresAt: '2030-01-01T00:00:00.000Z' });
    writeRelayEntitlement(file, 'host_b', { plan: 'free' });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      host_a: { plan: 'pro', expiresAt: '2030-01-01T00:00:00.000Z' },
      host_b: { plan: 'free' },
    });
  });
});
