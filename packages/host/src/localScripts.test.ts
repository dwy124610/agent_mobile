import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { AgentMobileHostDaemon } from './daemon';
import { LocalScripts } from './localScripts';
import { readDashboardToken } from './webDashboard';

test('management API requires local bearer and same origin; never returns host secrets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'am-dashboard-'));
  const daemon = new AgentMobileHostDaemon({ customStateRootDir: dir, dashboardPortOverride: 0 });
  const base = 'http://127.0.0.1:' + daemon.dashboardPort;
  const headers = {
    Authorization: 'Bearer ' + readDashboardToken(daemon.dirs.configDir, daemon.dashboardPort),
    'Content-Type': 'application/json',
  };
  const post = (path: string, body: object) => fetch(base + '/api/' + path, {
    method: 'POST', headers, body: JSON.stringify(body),
  });
  try {
    daemon.state.agents[0]!.envOverrides = { TEST_KEY: 'private-env-credential' };
    const index = await fetch(base);
    const html = await index.text();
    expect(html).toContain('脚本工作台');
    expect(html).not.toContain(headers.Authorization.slice(7));
    expect(index.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect((await fetch(base + '/api/status')).status).toBe(401);
    expect((await fetch(base + '/api/scripts/run', {
      headers: { ...headers, Origin: 'https://other.invalid' }, method: 'POST', body: '{"id":"system"}',
    })).status).toBe(403);
    expect((await fetch(base + '/api/status', { headers: { ...headers, Host: 'other.invalid' } })).status).toBe(403);
    const status = await (await fetch(base + '/api/status', { headers })).text();
    expect(status).not.toContain('private-env-credential');
    expect(status).not.toContain(daemon.state.kemKeys.privateKey);
    expect(status).not.toContain(daemon.state.signingKeys.privateKey);
    expect(status).toContain('"runs":[]');
    expect((await post('relay', { relayEndpoint: 'http://user:pass@example.org/debug' })).status).toBe(400);
    expect((await post('pair', {})).status).toBe(503);
    expect((await post('scripts/save', { name: 'bad', command: 'pwd', cwd: '../' })).status).toBe(400);
    const saved = await post('scripts/save', { name: 'Smoke', command: 'printf 中文; exit 7', cwd: dir });
    const { script } = await saved.json() as { script: { id: string } };
    const run = await post('scripts/run', { id: script.id, command: 'echo unexpected' });
    const { runId } = await run.json() as { runId: string };
    for (let i = 0; i < 50; i++) {
      const res = await fetch(base + '/api/run?id=' + runId, { headers });
      const { run } = await res.json() as { run: { status: string; output: string; exitCode: number } };
      if (run.status === 'running') { await Bun.sleep(20); continue; }
      expect(run.exitCode).toBe(7);
      expect(run.output).toBe('中文');
      expect(run.status).toBe('failed');
      expect((await post('scripts/delete', { id: script.id })).status).toBe(200);
      return;
    }
    throw new Error('script never completed');
  } finally {
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('script edits persist, stop terminates a running process group, output stays bounded', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'am-scripts-'));
  const scripts = new LocalScripts(dir);
  try {
    const first = scripts.save({ name: 'long', cwd: dir, command: 'sleep 60' });
    const id = scripts.start(first.id);
    expect(() => scripts.start(first.id)).toThrow();
    expect(() => scripts.remove(first.id)).toThrow();
    scripts.stop(id);
    await scripts.shutdown();
    expect(scripts.details(id).status).toBe('stopped');
    const next = scripts.save({ ...first, command: 'printf "%070000d" 1' });
    expect(statSync(join(dir, 'scripts.json')).mode & 0o777).toBe(0o600);
    expect(new LocalScripts(dir).snapshot().scripts.at(-1)).toEqual(next);
    const done = scripts.start(next.id);
    for (let i = 0; i < 50 && scripts.details(done).status === 'running'; i++) await Bun.sleep(20);
    expect(scripts.details(done).status).toBe('succeeded');
    expect(scripts.details(done).output.length).toBeLessThanOrEqual(65536);
    expect(scripts.details(done).truncated).toBe(true);
    scripts.remove(next.id);
    expect(scripts.snapshot().scripts.some((s) => s.id === next.id)).toBe(false);
  } finally {
    await scripts.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
});
