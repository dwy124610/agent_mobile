import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { AgentMobileHostDaemon } from './daemon';
import { OcOrchestrationEngine } from './handoffAndSkills';

test('isolated skill installs and confirmed pipeline handoff between two PTY processes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'am-flow-'));
  const host = new AgentMobileHostDaemon({ customStateRootDir: root, disableWebDashboard: true });
  try {
    execFileSync('git', ['init', '-q'], { cwd: root });
    const template = host.state.pipelines[0]!;
    const agents = template.steps.map((step, i) => {
      step.agentId = 'test-' + i;
      return { ...host.state.agents[i]!, id: step.agentId, command: 'cat', resolvedBinaryPath: '/bin/cat' };
    });
    const engine = new OcOrchestrationEngine(host.ptyMgr, () => agents, () => [template], () => {}, root);
    const first = engine.startPipeline(template.pipelineId, root, 'isolated smoke test');
    const original = first.activeSessionId!;
    const draft = engine.extractSkillFromSession(original, 'smoke-test');
    draft.targetAgents = ['claude', 'codex', 'opencode'];
    const { installedPaths } = engine.installSkill(draft);
    expect(installedPaths).toHaveLength(3);
    for (const file of installedPaths) {
      expect(file.startsWith(root)).toBe(true);
      expect(readFileSync(file, 'utf8')).toContain('name: smoke-test');
    }
    expect(() => engine.installSkill(draft)).toThrow();
    const next = engine.advancePipeline(first.runId);
    expect(next.activeSessionId).not.toBe(original);
    expect(next.stepHistory[0]?.state).toBe('done');
    expect(next.stepHistory[1]?.agentId).toBe('test-1');
    expect(engine.advancePipeline(first.runId).status).toBe('completed');
  } finally {
    await host.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
