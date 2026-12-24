import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { transportIdSchema } from '@agent-mobile/protocol';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i];
  const value = process.argv[i + 1];
  if (!key?.startsWith('--') || value === undefined) throw new Error('用法: bun scripts/set-relay-entitlement.ts --file FILE --host-id HOST_ID --plan free|pro [--expires-at ISO]');
  args.set(key.slice(2), value);
}

const file = args.get('file');
const hostId = args.get('host-id');
const plan = args.get('plan');
const expiresAt = args.get('expires-at');
if (!file || !hostId || !['free', 'pro'].includes(plan ?? '')) {
  throw new Error('需要 --file、--host-id 和 --plan free|pro');
}
if (!transportIdSchema.safeParse(hostId).success) throw new Error('hostId 格式无效');
if (plan === 'pro' && (!expiresAt || !Number.isFinite(Date.parse(expiresAt)))) {
  throw new Error('pro 计划必须提供有效的 --expires-at ISO 时间');
}

let data: Record<string, unknown> = {};
if (existsSync(file)) {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('授权文件必须是 JSON 对象');
  data = parsed as Record<string, unknown>;
}
data[hostId] = plan === 'pro' ? { plan, expiresAt } : { plan: 'free' };
mkdirSync(dirname(file), { recursive: true, mode: 0o750 });
const temp = `${file}.tmp.${process.pid}.${Date.now()}`;
writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o640 });
chmodSync(temp, 0o640);
renameSync(temp, file);
console.log(`已更新 ${hostId} 为 ${plan}${expiresAt ? `，到期 ${expiresAt}` : ''}`);
