import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type RelayPlan = 'free' | 'pro';

export interface RelayEntitlement {
  plan: RelayPlan;
  /** ISO timestamp. Pro access is expired when this is in the past. */
  expiresAt?: string;
  /** Stable StoreKit account binding, used by server notifications. */
  appAccountToken?: string;
}

type EntitlementMap = Record<string, RelayEntitlement>;

export function readRelayPlan(
  file: string | undefined,
  hostId: string,
  fallback: RelayPlan = 'free',
  now = Date.now(),
): RelayPlan {
  if (!file || !existsSync(file)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    const value = (parsed as EntitlementMap)[hostId];
    if (!value || value.plan !== 'pro') return 'free';
    if (value.expiresAt !== undefined) {
      const expires = Date.parse(value.expiresAt);
      if (!Number.isFinite(expires) || expires <= now) return 'free';
    }
    return 'pro';
  } catch {
    // A broken entitlement file must fail closed to the free plan.
    return 'free';
  }
}

export function relayDeviceLimit(
  plan: RelayPlan,
  freeDeviceLimit = 1,
  paidDeviceLimit = 3,
): number {
  return plan === 'pro' ? paidDeviceLimit : freeDeviceLimit;
}

/** Persist a server-verified entitlement with an atomic replace. */
export function writeRelayEntitlement(
  file: string,
  hostId: string,
  entitlement: RelayEntitlement,
): void {
  let current: EntitlementMap = {};
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        current = parsed as EntitlementMap;
      }
    } catch {
      // Replace a corrupt file with a clean, verified map.
    }
  }
  current[hostId] = entitlement;
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(current, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, file);
}

export function hostIdForAppAccountToken(file: string | undefined, token: string): string | undefined {
  if (!file || !existsSync(file)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    for (const [hostId, value] of Object.entries(parsed as EntitlementMap)) {
      if (value?.appAccountToken === token) return hostId;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
