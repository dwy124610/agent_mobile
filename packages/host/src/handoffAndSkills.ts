import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { randomId } from '@agent-mobile/protocol';
import type {
  AgentProfileConfig,
  ExtractedSkillDraft,
  HandoffBriefDraft,
  HandoffFileManifestItem,
  PipelineRunState,
  PipelineTemplate,
  TerminalSessionSummary,
} from '@agent-mobile/protocol';
import type { PtySessionManager } from './ptyManager';

function gitLines(cwd: string, args: string[]): string[] {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    })
      .trimEnd()
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function estimateFileTokens(cwd: string, relPath: string): number {
  const full = join(cwd, relPath);
  try {
    if (existsSync(full) && statSync(full).isFile()) {
      return Math.max(12, Math.ceil(statSync(full).size / 4));
    }
  } catch {
    // ignore
  }
  return 64;
}

export function computeHandoffTotalTokens(
  summaryText: string,
  nextGoal: string,
  files: HandoffFileManifestItem[],
): number {
  let total = Math.ceil((summaryText.length + nextGoal.length) / 3) + 120;
  for (const f of files) {
    if (f.mode === 'include_content') total += f.estimatedTokens;
    else if (f.mode === 'path_only') total += 18;
  }
  return total;
}

/**
 * 参考 OC (opencode-handoff & OpenClaw) 的一键跨 Agent 会话转移、SKILL.md 提取同步与双棒流水线编排引擎
 */
export class OcOrchestrationEngine {
  private readonly ptyMgr: PtySessionManager;
  private readonly getAgents: () => AgentProfileConfig[];
  private readonly getPipelines: () => PipelineTemplate[];
  private readonly onPipelineUpdated: (state: PipelineRunState) => void;
  private readonly activePipelines = new Map<string, PipelineRunState>();

  constructor(
    ptyMgr: PtySessionManager,
    getAgents: () => AgentProfileConfig[],
    getPipelines: () => PipelineTemplate[],
    onPipelineUpdated: (state: PipelineRunState) => void,
    private readonly skillHome = homedir(),
  ) {
    this.ptyMgr = ptyMgr;
    this.getAgents = getAgents;
    this.getPipelines = getPipelines;
    this.onPipelineUpdated = onPipelineUpdated;
  }

  listActivePipelines(): PipelineRunState[] {
    return Array.from(this.activePipelines.values());
  }

  prepareHandoff(sourceSessionId: string, nextGoal?: string): HandoffBriefDraft {
    const managed = this.ptyMgr.getSession(sourceSessionId);
    if (!managed) throw new Error(`源会话不存在: ${sourceSessionId}`);
    const { summary } = managed;
    const cleanTranscript = this.ptyMgr.getSessionCleanTranscript(sourceSessionId, 16_000);
    const tailLines = cleanTranscript
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 2)
      .slice(-28);

    const statusRows = gitLines(summary.cwd, ['status', '--porcelain']);
    const files: HandoffFileManifestItem[] = [];
    const seen = new Set<string>();

    for (const row of statusRows.slice(0, 20)) {
      const gitStatus = row.slice(0, 2).trim() || 'M';
      const relPath = row.slice(3).trim();
      if (!relPath || seen.has(relPath)) continue;
      seen.add(relPath);
      const tok = estimateFileTokens(summary.cwd, relPath);
      files.push({
        filePath: relPath,
        gitStatus,
        estimatedTokens: tok,
        mode: tok <= 1800 && files.length < 3 ? 'include_content' : 'path_only',
        note: gitStatus === 'A' || gitStatus === '??' ? '本次新增文件' : '本次修改文件',
      });
    }

    // 补充从终端输出中提及的 @path 或常见源码路径
    const pathMatches = cleanTranscript.match(/[A-Za-z0-9_./-]+\.(?:ts|tsx|js|py|rs|go|md|json)/g) ?? [];
    for (const candidate of pathMatches) {
      if (files.length >= 24) break;
      if (!seen.has(candidate) && existsSync(join(summary.cwd, candidate))) {
        seen.add(candidate);
        files.push({
          filePath: candidate,
          estimatedTokens: estimateFileTokens(summary.cwd, candidate),
          mode: 'path_only',
          note: '会话中引用的上下文文件',
        });
      }
    }

    const completedSummary =
      tailLines.length > 0
        ? `源会话 (${summary.title}) 最近进展摘要：\n- ` + tailLines.slice(-8).join('\n- ')
        : `已在 ${summary.cwd} 中完成前一阶段终端操作，准备交接下一阶段工作。`;

    const resolvedGoal =
      nextGoal?.trim() || '基于上一阶段进展继续推进任务，验证边界条件并确保测试通过。';

    const constraints = [
      '保持与现有工程代码风格和目录规范一致',
      '不要回滚或覆盖上一阶段已完成的未提交有效改动',
    ];

    return {
      draftId: `hoff_${randomId().slice(0, 10)}`,
      sourceSessionId,
      sourceAgentId: summary.agentId,
      cwd: summary.cwd,
      gitBranch: summary.gitBranch,
      objective: summary.title,
      completedSummary,
      constraints,
      nextGoal: resolvedGoal,
      files,
      totalEstimatedTokens: computeHandoffTotalTokens(completedSummary, resolvedGoal, files),
    };
  }

  executeHandoff(opts: {
    draft: HandoffBriefDraft;
    targetAgentId: string;
    targetModel?: string;
    targetLaunchArgs?: string[];
    targetAccountSlotId?: string;
    worktreeBranch?: string;
    hibernateSource: boolean;
    cols: number;
    rows: number;
  }): { newSession: TerminalSessionSummary; handoffFilePath: string } {
    const { draft } = opts;
    const gitDir = gitLines(draft.cwd, ['rev-parse', '--absolute-git-dir'])[0];
    const handoffStorageDir = gitDir || join(homedir(), '.local', 'share', 'agent-mobile', 'handoffs');
    mkdirSync(handoffStorageDir, { recursive: true, mode: 0o700 });
    const handoffFilePath = join(handoffStorageDir, `agent-mobile-handoff-${randomId()}.md`);

    const sections: string[] = [
      `# Session Handoff Brief (${draft.sourceAgentId} -> ${opts.targetAgentId})`,
      '',
      `## 1. 原始任务背景 (Objective)`,
      draft.objective,
      '',
      `## 2. 上一阶段已完成进展 (Completed Summary)`,
      draft.completedSummary,
      '',
      `## 3. 约束条件 (Constraints)`,
      ...draft.constraints.map((c) => `- ${c}`),
      '',
      `## 4. 本阶段你的目标 (Next Goal)`,
      draft.nextGoal,
    ];

    const activeFiles = draft.files.filter((f) => f.mode !== 'omit');
    if (activeFiles.length > 0) {
      sections.push('', '## 5. 涉及文件清单 (File Manifest)');
      for (const f of activeFiles) {
        sections.push(
          `- \`${f.filePath}\`${f.gitStatus ? ` [${f.gitStatus}]` : ''}${f.note ? ` — ${f.note}` : ''}`,
        );
      }
    }

    for (const f of activeFiles.filter((x) => x.mode === 'include_content')) {
      const full = join(draft.cwd, f.filePath);
      if (existsSync(full) && statSync(full).isFile() && statSync(full).size <= 48_000) {
        const content = readFileSync(full, 'utf-8');
        sections.push('', `### 附带文件内容: \`${f.filePath}\``, '```', content, '```');
      }
    }

    writeFileSync(handoffFilePath, sections.join('\n') + '\n', { mode: 0o600, flag: 'wx' });

    const agentProfile = this.getAgents().find((a) => a.id === opts.targetAgentId);
    const bootstrapPrompt =
      opts.targetAgentId === 'shell'
        ? `head -n 40 '${handoffFilePath.replaceAll("'", "'\\''")}'`
        : `请先读取交接文档 @${handoffFilePath} 了解上一阶段进展与涉及文件清单，然后直接围绕其中的「4. 本阶段你的目标」开始执行：${draft.nextGoal}`;

    const newSession = this.ptyMgr.createSession({
      agentProfile,
      agentId: opts.targetAgentId,
      cwd: draft.cwd,
      title: `接力: ${basename(draft.cwd)} (${opts.targetAgentId})`,
      model: opts.targetModel,
      launchArgs: opts.targetLaunchArgs,
      accountSlotId: opts.targetAccountSlotId,
      worktreeBranch: opts.worktreeBranch,
      initialPrompt: bootstrapPrompt,
      cols: opts.cols,
      rows: opts.rows,
    });

    if (opts.hibernateSource) {
      this.ptyMgr.killSession(draft.sourceSessionId, true);
    }

    return { newSession, handoffFilePath };
  }

  extractSkillFromSession(sessionId: string, hintName?: string): ExtractedSkillDraft {
    const managed = this.ptyMgr.getSession(sessionId);
    if (!managed) throw new Error(`会话不存在: ${sessionId}`);
    const { summary } = managed;
    const transcript = this.ptyMgr.getSessionCleanTranscript(sessionId, 12_000);
    const commandLines = transcript
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^(\$|❯|>|bun |npm |git |xcrun |adb |am |curl |docker )/.test(l))
      .slice(-12);

    const baseSlug = (hintName?.trim() || `${basename(summary.cwd)}-workflow`)
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'reusable-session-skill';

    const stepsMd =
      commandLines.length > 0
        ? commandLines.map((cmd, idx) => `${idx + 1}. \`${cmd.replace(/^[$❯>]\s*/, '')}\``).join('\n')
        : `1. 进入项目目录 \`${summary.cwd}\`\n2. 执行标准构建与校验步骤\n3. 核对输出无回归后提交`;

    const markdownContent = [
      '---',
      `name: ${baseSlug}`,
      `description: 从会话 "${summary.title}" 提炼的可复用自动化工作流技能。`,
      '---',
      `# ${baseSlug}`,
      '',
      '## 适用场景',
      `当需要在 \`${basename(summary.cwd)}\` 或同类工程中复现本次验证通过的工作流时调用本技能。`,
      '',
      '## 标准执行步骤',
      stepsMd,
      '',
      '## 注意事项',
      '- 执行前先运行 `git status -sb` 确认工作区状态干净。',
      '- 若命令返回非零退出码，先定位根因再继续下一步，严禁盲目覆盖文件。',
      '',
    ].join('\n');

    const installedAgentIds = this.getAgents()
      .filter((a) => a.installedOnHost && ['claude', 'codex', 'opencode', 'agy'].includes(a.id))
      .map((a) => a.id);

    return {
      skillSlug: baseSlug,
      displayTitle: baseSlug,
      scope: 'global_user',
      cwd: summary.cwd,
      targetAgents: installedAgentIds.length > 0 ? installedAgentIds : ['claude', 'codex', 'opencode'],
      markdownContent,
    };
  }

  installSkill(draft: ExtractedSkillDraft): { installedPaths: string[] } {
    const home = this.skillHome;
    const installedPaths: string[] = [];

    if (draft.scope === 'project_repo' && draft.cwd) {
      const repoSkillFile = join(draft.cwd, '.agents', 'skills', draft.skillSlug, 'SKILL.md');
      mkdirSync(join(draft.cwd, '.agents', 'skills', draft.skillSlug), { recursive: true });
      writeFileSync(repoSkillFile, draft.markdownContent, { mode: 0o600, flag: 'wx' });
      return { installedPaths: [repoSkillFile] };
    }

    const agentSkillRoots: Record<string, string> = {
      claude: join(home, '.claude', 'skills'),
      codex: join(home, '.codex', 'skills'),
      opencode: join(home, '.config', 'opencode', 'skills'),
      agy: join(home, '.agents', 'skills'),
    };

    for (const agentId of new Set(draft.targetAgents)) {
      const root = Object.hasOwn(agentSkillRoots, agentId) ? agentSkillRoots[agentId]! : join(home, '.agents', 'skills');
      const dir = join(root, draft.skillSlug);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, 'SKILL.md');
      if (installedPaths.includes(file)) continue;
      writeFileSync(file, draft.markdownContent, { mode: 0o600, flag: 'wx' });
      installedPaths.push(file);
    }
    return { installedPaths };
  }

  startPipeline(pipelineId: string, cwd: string, initialGoal: string): PipelineRunState {
    const tpl = this.getPipelines().find((p) => p.pipelineId === pipelineId);
    if (!tpl) throw new Error(`未找到编排模板: ${pipelineId}`);
    const firstStep = tpl.steps[0]!;
    const agentProfile = this.getAgents().find((a) => a.id === firstStep.agentId);
    const prompt = firstStep.promptTemplate.replace('{{goal}}', initialGoal);

    const session = this.ptyMgr.createSession({
      agentProfile,
      agentId: firstStep.agentId,
      cwd,
      title: `[1/${tpl.steps.length}] ${firstStep.roleTitle}`,
      model: firstStep.model,
      launchArgs: firstStep.launchArgs,
      initialPrompt: prompt,
      cols: 72,
      rows: 30,
    });

    const runState: PipelineRunState = {
      runId: `pipe_${randomId().slice(0, 8)}`,
      pipelineId: tpl.pipelineId,
      pipelineName: tpl.name,
      cwd: session.cwd,
      currentStepIndex: 0,
      totalSteps: tpl.steps.length,
      status: 'running_step',
      activeSessionId: session.sessionId,
      stepHistory: [
        {
          stepIndex: 0,
          agentId: firstStep.agentId,
          sessionId: session.sessionId,
          state: 'running',
        },
      ],
    };
    this.activePipelines.set(runState.runId, runState);
    this.onPipelineUpdated(runState);
    return runState;
  }

  advancePipeline(runId: string): PipelineRunState {
    const run = this.activePipelines.get(runId);
    if (!run) throw new Error(`流水线不存在: ${runId}`);
    const tpl = this.getPipelines().find((p) => p.pipelineId === run.pipelineId);
    if (!tpl) throw new Error(`流水线模板缺失`);

    const prevEntry = run.stepHistory[run.stepHistory.length - 1];
    if (prevEntry) prevEntry.state = 'done';

    const nextIdx = run.currentStepIndex + 1;
    const nextStep = tpl.steps[nextIdx];
    if (!nextStep || !run.activeSessionId) {
      run.status = 'completed';
      this.onPipelineUpdated({ ...run });
      return { ...run };
    }

    const draft = this.prepareHandoff(run.activeSessionId, nextStep.promptTemplate);
    const { newSession } = this.executeHandoff({
      draft,
      targetAgentId: nextStep.agentId,
      targetModel: nextStep.model,
      targetLaunchArgs: nextStep.launchArgs,
      hibernateSource: false,
      cols: 72,
      rows: 30,
    });

    run.currentStepIndex = nextIdx;
    run.activeSessionId = newSession.sessionId;
    run.status = 'running_step';
    run.stepHistory.push({
      stepIndex: nextIdx,
      agentId: nextStep.agentId,
      sessionId: newSession.sessionId,
      state: 'running',
    });
    this.onPipelineUpdated({ ...run });
    return { ...run };
  }
}
