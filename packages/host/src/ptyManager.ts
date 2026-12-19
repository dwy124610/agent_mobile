import { selectedModel } from './liveModels';
import { cleanModelId } from '@agent-mobile/protocol';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { planModelArguments, randomId, type ModelRoutes } from '@agent-mobile/protocol';
import { createHash } from 'node:crypto';
import { readClaudeModelSample } from './modelRouting';

const execFileAsync = promisify(execFile);
import type {
  AgentProfileConfig,
  DirectoryListing,
  GitDiffFileItem,
  PendingApprovalPrompt,
  PtyStreamChunk,
  SessionStatus,
  TerminalSessionSummary,
} from '@agent-mobile/protocol';
import type { AccountAndQuotaManager } from './accounts';
import { cleanSessionTitle, resolveExecutableOnHost, interactiveAgents, scanHistoricalSessionsAsync } from './agents';
import {
  ByteOffsetRingBuffer,
  PtyFrameCoalescer,
  detectApprovalPromptFromTail,
  extractLastPreviewLine,
} from './ringBuffer';

interface ManagedSession {
  summary: TerminalSessionSummary;
  routeProject?: string;
  claudeConfig?: string;
  confirmedClaudeSession?: string;
  proc: ReturnType<typeof Bun.spawn>;
  ring: ByteOffsetRingBuffer;
  coalescer: PtyFrameCoalescer;
  subscribers: Map<string, { ack: number; sent: number }>;
  stopRequested?: boolean;
  promptTimer?: ReturnType<typeof setTimeout>;
  pendingEchoAckId?: string;
  idleTimer?: ReturnType<typeof setTimeout>;
}

export interface PtyManagerCallbacks {
  onPtyChunk: (mobileIds: string[], chunk: PtyStreamChunk) => void;
  onStatusChanged: (summary: TerminalSessionSummary) => void;
  onAgentFailure?: () => void;
  onSessionListChanged: () => void;
}

function runGitSafe(cwd: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trimEnd();
  } catch {
    return undefined;
  }
}

async function runGitSafeAsync(cwd: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      encoding: 'utf-8',
      timeout: 3000,
    });
    return stdout.trimEnd();
  } catch {
    return undefined;
  }
}

function hasVisibleSubdir(dirPath: string): boolean {
  try {
    for (const name of readdirSync(dirPath)) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      try {
        if (statSync(join(dirPath, name)).isDirectory()) return true;
      } catch {
        // ignore unreadable child
      }
    }
  } catch {
    // ignore permission error
  }
  return false;
}

export class PtySessionManager {
  private readonly hostId: string;
  private readonly dashboardPort: number;
  private readonly accountMgr: AccountAndQuotaManager;
  private readonly callbacks: PtyManagerCallbacks;
  private readonly sessions = new Map<string, ManagedSession>();
  private readonly tmuxBin: string | undefined;
  private modelRefresh?: Promise<void>;
  private modelRefreshedAt = 0;
  private rssTimer?: ReturnType<typeof setInterval>;

  constructor(
    hostId: string,
    dashboardPort: number,
    accountMgr: AccountAndQuotaManager,
    callbacks: PtyManagerCallbacks,
  ) {
    this.hostId = hostId;
    this.dashboardPort = dashboardPort;
    this.accountMgr = accountMgr;
    this.callbacks = callbacks;
    this.tmuxBin = resolveExecutableOnHost('tmux');
    this.rssTimer = setInterval(() => {
      void this.refreshMemoryMetricsAsync();
      void this.refreshModelRoutes();
    }, 10_000);
  }

  get isTmuxAvailable(): boolean {
    return Boolean(this.tmuxBin);
  }

  async getActiveSessionRefs(agentFilter?: string, owners = new Map<number,string>()): Promise<{ resumeIds: Set<string>; pids: Set<number> }> {
    const resumeIds = new Set<string>();
    const rootPids = new Set<number>();
    for (const s of this.sessions.values()) {
      if (s.summary.status === 'exited') continue;
      if (agentFilter && s.summary.agentId !== agentFilter) continue;
      if (s.summary.resumeToken) resumeIds.add(s.summary.resumeToken);
      let pid = s.proc.pid;
      if (s.summary.tmuxSessionName && this.tmuxBin) {
        try {
          const {stdout} = await execFileAsync(this.tmuxBin,['list-panes','-t','='+s.summary.tmuxSessionName,'-F','#{pane_pid}'],{timeout:700});
          if (/^\d+$/.test(stdout.trim())) pid = Number(stdout.trim());
        } catch { /* A session may have closed. */ }
      }
      if (pid && pid > 0) {rootPids.add(pid); owners.set(pid,s.summary.sessionId);}
    }
    const allPids = new Set<number>(rootPids);
    if (rootPids.size > 0) {
      try {
        const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid='], {
          encoding: 'utf-8',
          timeout: 1500,
        });
        const childrenByParent = new Map<number, number[]>();
        for (const line of stdout.split('\n')) {
          const m = line.match(/^\s*(\d+)\s+(\d+)\s*$/);
          if (!m) continue;
          const pid = Number(m[1]);
          const ppid = Number(m[2]);
          const list = childrenByParent.get(ppid) ?? [];
          list.push(pid);
          childrenByParent.set(ppid, list);
        }
        const queue = Array.from(rootPids);
        while (queue.length > 0) {
          const cur = queue.shift()!;
          for (const child of childrenByParent.get(cur) ?? []) {
            if (!allPids.has(child)) {
              allPids.add(child);
              owners.set(child,owners.get(cur)!);
              queue.push(child);
            }
          }
        }
      } catch {
        // ignore ps failure
      }
    }
    return { resumeIds, pids: allPids };
  }

  listSummaries(agentFilter?: string): TerminalSessionSummary[] {
    const all = Array.from(this.sessions.values()).map((s) => ({
      ...s.summary,
      latestOffset: s.ring.latestOffset,
    }));
    const filtered = agentFilter ? all.filter((s) => s.agentId === agentFilter) : all;
    const rank = (st: SessionStatus) =>
      st === 'waiting_input' ? 0 : st === 'working' ? 1 : st === 'idle' ? 2 : 3;
    return filtered.sort(
      (a, b) => rank(a.status) - rank(b.status) || b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  private routeScan?: Promise<ModelRoutes>;
  private lastRoutesAt = 0;
  listModelRoutes(): Promise<ModelRoutes> {
    if (!this.routeScan || Date.now()-this.lastRoutesAt>2400) {
      this.lastRoutesAt=Date.now();
      this.routeScan=this.collectRoutes();
    }
    return this.routeScan;
  }

  private async collectRoutes(): Promise<ModelRoutes> {
    await this.refreshModelRoutes();
    const owners = new Map<number,string>();
    await this.getActiveSessionRefs(undefined,owners);
    const hash = (value:string) => createHash('sha256').update(this.hostId+'\0'+value).digest('hex');
    const projectInfo = (project:string) => {
      const raw = project === homedir() ? '主目录' : basename(project);
      const label = raw.replace(/[\\/\u0000-\u001f\u007f]/g,'').trim().slice(0,64);
      return {projectKey:hash(project).slice(0,24),
        projectLabel:label && !/(?:\d{1,3}\.){3}\d{1,3}|^(?:sk[-_]|gh[pousr]_|ya29\.)|^[a-z0-9_+-]{32,}$/i.test(label) ? label : '未命名项目'};
    };
    const desktop = new Map<string,ModelRoutes['routes'][number]>();
    const interactive = interactiveAgents();
    let changed=false;
    await Promise.all(['agy','codex','claude'].map(async agentId=>{
      const bindings = new Map<string,Set<number>>();
      const rows = await scanHistoricalSessionsAsync(agentId,{limit:80,observationPids:bindings,includeIdle:true}).catch(()=>[]);
      for (const h of rows) {
        if (!h.externallyActive) continue;
        const pids = Array.from(bindings.get(h.resumeId) ?? []);
        const matching = Array.from(this.sessions.values()).filter(({summary:s})=>s.status!=='exited' &&
          s.agentId===agentId && (s.resumeToken===h.resumeId || pids.some(pid=>owners.get(pid)===s.sessionId)));
        const selected = selectedModel(agentId,h.resumeId);
        if(matching.length) {
          const session = matching[0]!.summary;
          if(matching.length===1 && selected && session.modelLaunch && session.modelLaunch.selected!==selected) {
            session.modelLaunch={...session.modelLaunch,selected};
            changed=true;
          }
          continue;
        }
        const sample = agentId==='claude' && pids.length===1 ?
          readClaudeModelSample(join(homedir(),'.claude'),pids[0]!,h.cwd,1) : undefined;
        const confirmed = sample?.sessionId===h.resumeId ? sample.confirmed : undefined;
        const sessionId = hash(agentId+'\0'+h.resumeId);
        desktop.set(sessionId,{agentId,sessionId,...projectInfo(h.cwd),origin:'desktop',
          activity:h.agentActivity?.state==='running'?'working':h.agentActivity?.state==='waiting'?'waiting_input':'idle',
          model:{source:'provider',confirmed,selected}});
      }
    }));
    for(const item of await interactive) {
      if(owners.has(item.pid)) continue;
      const sessionId=hash(item.agentId+'\0'+item.pid);
      desktop.set(sessionId,{sessionId,agentId:item.agentId,...projectInfo(item.cwd),origin:'desktop',
        model:{source:'arguments',configured:cleanModelId(item.selected)}});
    }
    if(changed) this.callbacks.onSessionListChanged();
    const routes:ModelRoutes['routes']=[];
    for(const {summary:s,routeProject} of this.sessions.values()){
      if(s.agentId==='shell'||s.status==='exited')continue;
      routes.push({sessionId:s.sessionId,agentId:s.agentId,...projectInfo(routeProject??s.cwd),
        origin:'mobile',activity:s.status,model:s.modelLaunch});
    }
    routes.push(...Array.from(desktop.values()).sort((a,b)=>a.agentId.localeCompare(b.agentId)));
    return {routes:routes.slice(0,80),omitted:Math.max(0,routes.length-80)};
  }

  private refreshModelRoutes(): Promise<void> {
    if (this.modelRefresh) return this.modelRefresh;
    if (Date.now() - this.modelRefreshedAt < 2400) return Promise.resolve();
    const pending = (async () => {
      let changed = false;
      for (const row of Array.from(this.sessions.values()).slice(-80)) {
        const summary = row.summary;
        if (!row.claudeConfig || !summary.modelLaunch || summary.status === 'exited') continue;
        let pid: number | undefined = row.proc.pid;
        if (summary.tmuxSessionName && this.tmuxBin) {
          try {
            const { stdout } = await execFileAsync(this.tmuxBin, [
              'list-panes', '-t', '=' + summary.tmuxSessionName, '-F', '#{pane_pid}',
            ], { encoding: 'utf8', timeout: 700, maxBuffer: 8192 });
            pid = /^\d+$/.test(stdout.trim()) ? Number(stdout.trim()) : undefined;
          } catch { pid = undefined; }
        }
        const sample = pid ? readClaudeModelSample(row.claudeConfig, pid, summary.cwd, Date.parse(summary.startedAt)) : undefined;
        const prior = summary.modelLaunch.confirmed;
        const stillSame = sample?.sessionId && row.confirmedClaudeSession === sample.sessionId;
        const confirmed = !stillSame ? sample?.confirmed :
          sample?.confirmed && sample.confirmed.observedAt >= (prior?.observedAt ?? 0) ? sample.confirmed : prior;
        row.confirmedClaudeSession = sample?.sessionId;
        if (prior?.id !== confirmed?.id || prior?.observedAt !== confirmed?.observedAt) {
          summary.modelLaunch = { ...summary.modelLaunch, confirmed };
          changed = true;
        }
      }
      if (changed) this.callbacks.onSessionListChanged();
    })().finally(() => { this.modelRefreshedAt = Date.now(); this.modelRefresh = undefined; });
    this.modelRefresh = pending;
    return pending;
  }

  getSession(sessionId: string): ManagedSession | undefined {
    return this.sessions.get(sessionId);
  }

  getSessionCleanTranscript(sessionId: string, maxBytes = 24_000): string {
    const s = this.sessions.get(sessionId);
    return s ? s.ring.tailCleanText(maxBytes) : '';
  }

  createSession(opts: {
    agentProfile?: AgentProfileConfig;
    agentId: string;
    cwd: string;
    title?: string;
    customCommand?: string;
    launchArgs?: string[];
    model?: string;
    extraArgs?: string[];
    accountSlotId?: string;
    worktreeBranch?: string;
    initialPrompt?: string;
    cols: number;
    rows: number;
    resumeToken?: string;
  }): TerminalSessionSummary {
    const commandArgs = [...(opts.launchArgs ?? opts.agentProfile?.defaultArgs ?? []), ...(opts.extraArgs ?? [])];
    const modelPlan = opts.customCommand || opts.agentId === 'shell' ? undefined :
      planModelArguments(opts.agentId, commandArgs, opts.model, opts.agentProfile?.defaultModel);
    if (modelPlan?.invalid) throw new Error('模型编号无效，请重新选择模型。');
    let targetCwd = resolve(opts.cwd.replace(/^~(?=$|\/)/, homedir()));
    if (!existsSync(targetCwd)) {
      targetCwd = homedir();
    }

    const routeProject = runGitSafe(targetCwd, ['rev-parse', '--show-toplevel']) || targetCwd;
    let isWorktree = false;
    if (opts.worktreeBranch && opts.worktreeBranch.trim()) {
      const branch = opts.worktreeBranch.trim().replace(/[^A-Za-z0-9._/-]/g, '-');
      const repoRoot = routeProject === targetCwd ? runGitSafe(targetCwd, ['rev-parse', '--show-toplevel']) : routeProject;
      if (repoRoot) {
        const wtParent = join(dirname(repoRoot), `${basename(repoRoot)}-worktrees`);
        mkdirSync(wtParent, { recursive: true });
        const wtPath = join(wtParent, branch.replace(/\//g, '-'));
        if (!existsSync(wtPath)) {
          try {
            execFileSync('git', ['worktree', 'add', '-b', branch, wtPath], {
              cwd: repoRoot,
              stdio: 'ignore',
              timeout: 8000,
            });
          } catch {
            // 若分支已存在，直接检出已有分支为 worktree
            try {
              execFileSync('git', ['worktree', 'add', wtPath, branch], {
                cwd: repoRoot,
                stdio: 'ignore',
                timeout: 8000,
              });
            } catch {
              // fallback to original cwd
            }
          }
        }
        if (existsSync(wtPath)) {
          targetCwd = wtPath;
          isWorktree = true;
        }
      }
    }

    const gitBranch = runGitSafe(targetCwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const sessionId = `am_${randomId().slice(0, 10)}`;

    let executable: string;
    let cmdArgs: string[] = [];
    const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
    if (opts.customCommand) {
      executable = shell;
      cmdArgs = ['-lc', opts.customCommand];
    } else if (opts.agentId === 'shell') {
      executable = shell;
      cmdArgs = ['-l'];
    } else if (opts.agentProfile) {
      const resolvedBin =
        opts.agentProfile.resolvedBinaryPath ??
        resolveExecutableOnHost(opts.agentProfile.command) ??
        opts.agentProfile.command;
      executable = resolvedBin;
      cmdArgs = modelPlan?.args ?? commandArgs;
    } else {
      executable = resolveExecutableOnHost(opts.agentId) ?? opts.agentId;
      cmdArgs = modelPlan?.args ?? commandArgs;
    }

    const { slot, env: accountEnv } = this.accountMgr.resolveSlotForSession(
      opts.agentId,
      opts.accountSlotId,
    );

    const extraPath = [
      '/opt/homebrew/bin',
      '/usr/local/bin',
      join(homedir(), '.local', 'bin'),
      join(homedir(), '.grok', 'bin'),
      join(homedir(), '.bun', 'bin'),
      process.env.PATH ?? '/usr/bin:/bin',
    ].join(':');

    const childEnv: Record<string, string> = {
      ...(process.env as Record<string, string>),
      ...(opts.agentProfile?.envOverrides ?? {}),
      ...accountEnv,
      PATH: extraPath,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      LANG: process.env.LANG || 'en_US.UTF-8',
      AM_SESSION_ID: sessionId,
      AM_HOST_ID: this.hostId,
      AM_DASHBOARD_PORT: String(this.dashboardPort),
    };

    const ring = new ByteOffsetRingBuffer();
    // A shared tmux server inherits the first session's environment. Never mix account credentials.
    const useTmux = this.tmuxBin && !slot && !opts.agentProfile?.envOverrides &&
      !opts.customCommand && process.env.AM_DISABLE_TMUX !== '1';
    let tmuxSessionName: string | undefined;

    let spawnCmd = [executable, ...cmdArgs];
    if (useTmux && this.tmuxBin) {
      const quotedInner = [executable, ...cmdArgs]
        .map((part) => `'${part.replace(/'/g, `'\\''`)}' `)
        .join('')
        .trim();
      try {
        execFileSync(
          this.tmuxBin,
          ['new-session', '-d', '-s', sessionId, '-c', targetCwd, '-x', String(opts.cols), '-y', String(opts.rows), quotedInner],
          { env: childEnv, stdio: 'ignore', timeout: 4000 },
        );
        tmuxSessionName = sessionId;
        spawnCmd = [this.tmuxBin, 'attach-session', '-t', sessionId];
        execFileSync(this.tmuxBin, ['set-option', '-t', sessionId, 'status', 'off'], {
          env: childEnv,
          stdio: 'ignore',
        });
      } catch {
        // Use the native PTY when new-session failed. Never start a command twice.
      }
    }

    const nowIso = new Date().toISOString();
    const promptTitle = cleanSessionTitle(opts.initialPrompt, 40);
    const displayTitle =
      cleanSessionTitle(opts.title, 60) ||
      promptTitle ||
      `${opts.agentProfile?.shortLabel ?? (opts.agentId === 'shell' ? 'Shell' : opts.agentId)} · ${basename(targetCwd) || 'Home'}`;

    const summary: TerminalSessionSummary = {
      sessionId,
      backend: tmuxSessionName ? 'tmux' : 'bun_pty',
      tmuxSessionName,
      hostId: this.hostId,
      title: displayTitle,
      agentId: opts.agentId,
      command: [basename(executable), ...cmdArgs].join(' '),
      cwd: targetCwd,
      gitBranch,
      isWorktree,
      pinnedAccountSlotId: slot?.slotId,
      pinnedAccountLabel: slot?.label,
      status: 'idle',
      lastLinePreview: `已启动 ${displayTitle}`,
      memoryRssMb: 12,
      cols: opts.cols,
      rows: opts.rows,
      latestOffset: 0,
      startedAt: nowIso,
      updatedAt: nowIso,
      resumeToken: opts.resumeToken,
      modelLaunch: modelPlan?.model,
    };

    const coalescer = new PtyFrameCoalescer((merged) => {
      this.handleCoalescedOutput(sessionId, merged);
    });

    const proc = Bun.spawn(spawnCmd, {
      cwd: targetCwd,
      env: childEnv,
      terminal: {
        cols: opts.cols,
        rows: opts.rows,
        data(_term, data) {
          coalescer.push(data);
        },
      },
    });

    const managed: ManagedSession = {
      summary,
      routeProject,
      claudeConfig: opts.agentId === 'claude' && opts.agentProfile?.isBuiltin &&
        opts.agentProfile.command === 'claude' && !opts.customCommand
        ? resolve(targetCwd, childEnv.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) : undefined,
      proc,
      ring,
      coalescer,
      subscribers: new Map(),
    };
    this.sessions.set(sessionId, managed);

    proc.exited.then((code) => {
      clearTimeout(managed.promptTimer);
      if (this.sessions.get(sessionId) !== managed) return;
      managed.coalescer.flushNow();
      if (managed.idleTimer) clearTimeout(managed.idleTimer);
      managed.summary.status = 'exited';
      managed.summary.exitCode = code;
      if (!managed.stopRequested && managed.summary.agentId !== 'shell' && code !== 0) this.callbacks.onAgentFailure?.();
      managed.summary.pendingApproval = undefined;
      managed.summary.updatedAt = new Date().toISOString();
      this.callbacks.onStatusChanged({ ...managed.summary, latestOffset: managed.ring.latestOffset });
      this.callbacks.onSessionListChanged();
    });

    if (opts.initialPrompt && opts.initialPrompt.trim()) {
      managed.promptTimer = setTimeout(() => {
        if (this.sessions.get(sessionId) !== managed || managed.summary.status === 'exited' ||
            !proc.terminal || proc.terminal.closed) return;
        this.sendInput(sessionId, {
          text: opts.initialPrompt!.trim(),
          submit: true,
          bracketedPaste: true,
        });
      }, 650);
    }

    this.callbacks.onSessionListChanged();
    return summary;
  }

  private handleCoalescedOutput(sessionId: string, merged: Uint8Array): void {
    const s = this.sessions.get(sessionId);
    if (!s) return;
    const { startOffset, endOffset } = s.ring.append(merged);
    s.summary.latestOffset = endOffset;
    s.summary.updatedAt = new Date().toISOString();

    const tailClean = s.ring.tailCleanText(4096);
    const preview = extractLastPreviewLine(tailClean);
    if (preview) s.summary.lastLinePreview = preview;

    if (s.summary.status !== 'exited') {
      if (s.summary.status !== 'working' && !s.summary.pendingApproval) {
        s.summary.status = 'working';
        this.callbacks.onStatusChanged({ ...s.summary });
      }
      if (s.idleTimer) clearTimeout(s.idleTimer);
      s.idleTimer = setTimeout(() => this.evaluateQuietState(sessionId), 750);
    }

    // 256KB 滑动窗口流控：仅向在途未确认字节小于 256KB 的在线订阅手机推送实时流
    const readyMobiles: string[] = [];
    for (const [mobId, cursor] of s.subscribers) {
      if (cursor.sent !== startOffset || endOffset - cursor.ack > 262_144) {
        // Wait for an ACK before resuming. An oversized first frame has no outstanding ACK.
        if (cursor.sent === cursor.ack) this.catchUp(s, mobId, cursor);
        continue;
      }
      cursor.sent = endOffset;
      readyMobiles.push(mobId);
    }
    const echoAckId = s.pendingEchoAckId;
    s.pendingEchoAckId = undefined;

    if (readyMobiles.length > 0) {
      this.callbacks.onPtyChunk(readyMobiles, {
        sessionId,
        startOffset,
        endOffset,
        isSnapshotReset: false,
        dataBase64: Buffer.from(merged).toString('base64'),
        echoAckId,
      });
    }
  }

  private evaluateQuietState(sessionId: string): void {
    const s = this.sessions.get(sessionId);
    if (!s || s.summary.status === 'exited') return;
    const cleanTail = s.ring.tailCleanText(3072);
    if (s.summary.pinnedAccountSlotId && /^(?:api error[: ]+|http(?:\/\d(?:\.\d)?)? |status[: ]+)429\b/im.test(cleanTail)) {
      if (this.accountMgr.markRateLimited(s.summary.agentId, s.summary.pinnedAccountSlotId)) {
        this.callbacks.onSessionListChanged();
      }
    }
    const detectedPrompt =
      s.summary.agentId !== 'shell' ? detectApprovalPromptFromTail(cleanTail) : undefined;
    if (detectedPrompt) {
      s.summary.status = 'waiting_input';
      s.summary.pendingApproval = detectedPrompt;
    } else {
      s.summary.status = 'idle';
      s.summary.pendingApproval = undefined;
    }
    s.summary.updatedAt = new Date().toISOString();
    this.callbacks.onStatusChanged({ ...s.summary, latestOffset: s.ring.latestOffset });
  }

  applyHookEvent(
    sessionId: string,
    status: SessionStatus,
    approval?: PendingApprovalPrompt,
  ): void {
    const s = this.sessions.get(sessionId);
    if (!s || s.summary.status === 'exited') return;
    s.summary.status = status;
    s.summary.pendingApproval = approval;
    s.summary.updatedAt = new Date().toISOString();
    this.callbacks.onStatusChanged({ ...s.summary, latestOffset: s.ring.latestOffset });
  }

  attachMobile(
    mobileId: string,
    sessionId: string,
    lastKnownOffset?: number,
    cols?: number,
    rows?: number,
  ): { summary: TerminalSessionSummary; replayChunk: PtyStreamChunk } {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`会话不存在或已关闭: ${sessionId}`);
    if (cols && rows && (cols !== s.summary.cols || rows !== s.summary.rows)) {
      this.resizeSession(sessionId, cols, rows);
    }
    const replayChunk = s.ring.readSince(
      sessionId,
      lastKnownOffset,
      lastKnownOffset === undefined ? 131_072 : undefined,
    );
    s.subscribers.set(mobileId, { ack: replayChunk.startOffset, sent: replayChunk.endOffset });
    return {
      summary: { ...s.summary, latestOffset: s.ring.latestOffset },
      replayChunk,
    };
  }

  detachMobile(mobileId: string, sessionId?: string): void {
    if (sessionId) {
      this.sessions.get(sessionId)?.subscribers.delete(mobileId);
      return;
    }
    for (const s of this.sessions.values()) {
      s.subscribers.delete(mobileId);
    }
  }

  ackMobileOffset(mobileId: string, sessionId: string, ackOffset: number): void {
    const s = this.sessions.get(sessionId);
    if (!s || !s.subscribers.has(mobileId)) return;
    const cursor = s.subscribers.get(mobileId)!;
    if (ackOffset <= cursor.ack || ackOffset > cursor.sent) return;
    cursor.ack = ackOffset;
    if (cursor.sent === cursor.ack && cursor.sent < s.ring.latestOffset) {
      this.catchUp(s, mobileId, cursor);
    }
  }

  private catchUp(s: ManagedSession, mobileId: string, cursor: { ack: number; sent: number }): void {
    const chunk = s.ring.readSince(s.summary.sessionId, cursor.sent);
    cursor.ack = chunk.startOffset;
    cursor.sent = chunk.endOffset;
    this.callbacks.onPtyChunk([mobileId], chunk);
  }

  sendInput(
    sessionId: string,
    opts: { text: string; submit: boolean; bracketedPaste: boolean; echoAckId?: string },
  ): void {
    const s = this.sessions.get(sessionId);
    if (!s || !s.proc.terminal) throw new Error(`会话未就绪: ${sessionId}`);
    if (opts.echoAckId) s.pendingEchoAckId = opts.echoAckId;

    const normalized = opts.text.replace(/\r\n/g, '\n');
    const isMultiline = normalized.includes('\n');
    if (opts.bracketedPaste && isMultiline) {
      s.proc.terminal.write(`\x1b[200~${normalized}\x1b[201~`);
      if (opts.submit) {
        setTimeout(() => {
          try {
            s.proc.terminal?.write('\r');
          } catch {
            // ignore closed terminal
          }
        }, 35);
      }
    } else {
      s.proc.terminal.write(opts.submit ? `${normalized}\r` : normalized);
    }

    if (s.summary.pendingApproval) {
      s.summary.pendingApproval = undefined;
      s.summary.status = 'working';
      this.callbacks.onStatusChanged({ ...s.summary });
    }
  }

  sendRawKey(sessionId: string, sequence: string): void {
    const s = this.sessions.get(sessionId);
    if (!s || !s.proc.terminal) throw new Error(`会话未就绪: ${sessionId}`);
    s.proc.terminal.write(sequence);
    if (s.summary.pendingApproval) {
      s.summary.pendingApproval = undefined;
      s.summary.status = 'working';
      this.callbacks.onStatusChanged({ ...s.summary });
    }
  }

  resizeSession(sessionId: string, cols: number, rows: number): void {
    const s = this.sessions.get(sessionId);
    if (!s || !s.proc.terminal) return;
    try {
      s.proc.terminal.resize(cols, rows);
      s.summary.cols = cols;
      s.summary.rows = rows;
    } catch {
      // ignore if already exited
    }
  }

  renameSession(sessionId: string, title: string): TerminalSessionSummary {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`会话不存在: ${sessionId}`);
    s.summary.title = title.trim();
    this.callbacks.onSessionListChanged();
    return { ...s.summary };
  }

  killSession(sessionId: string, hibernateForResume = false): void {
    const s = this.sessions.get(sessionId);
    if (!s) return;
    s.stopRequested = true;
    if (s.idleTimer) clearTimeout(s.idleTimer);
    clearTimeout(s.promptTimer);
    try {
      s.proc.terminal?.close();
    } catch {
      // ignore
    }
    try {
      s.proc.kill();
    } catch {
      // ignore
    }
    if (s.summary.backend === 'tmux' && this.tmuxBin && s.summary.tmuxSessionName) {
      try {
        execFileSync(this.tmuxBin, ['kill-session', '-t', s.summary.tmuxSessionName], {
          stdio: 'ignore',
        });
      } catch {
        // ignore
      }
    }
    if (!hibernateForResume) {
      this.sessions.delete(sessionId);
    } else {
      s.summary.status = 'exited';
      s.summary.memoryRssMb = 0;
    }
    this.callbacks.onSessionListChanged();
  }

  listDirectories(basePath?: string): DirectoryListing {
    const home = homedir();
    const rawTarget = basePath ? basePath.replace(/^~(?=$|\/)/, home) : home;
    const currentPath = existsSync(rawTarget) ? resolve(rawTarget) : home;
    const parentPath = dirname(currentPath) !== currentPath ? dirname(currentPath) : undefined;
    const currentBranch = runGitSafe(currentPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const isGitRepo = Boolean(currentBranch);
    const branchesOut = isGitRepo
      ? runGitSafe(currentPath, ['branch', '--format=%(refname:short)'])
      : undefined;
    const branches = branchesOut ? branchesOut.split('\n').filter(Boolean).slice(0, 30) : [];

    const subdirs = this.scanSubdirs(currentPath);
    return { currentPath, parentPath, isGitRepo, currentBranch, branches, subdirs };
  }

  async listDirectoriesAsync(basePath?: string): Promise<DirectoryListing> {
    const home = homedir();
    const rawTarget = basePath ? basePath.replace(/^~(?=$|\/)/, home) : home;
    const currentPath = existsSync(rawTarget) ? resolve(rawTarget) : home;
    const parentPath = dirname(currentPath) !== currentPath ? dirname(currentPath) : undefined;
    const subdirs = this.scanSubdirs(currentPath);
    const currentBranch = await runGitSafeAsync(currentPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const isGitRepo = Boolean(currentBranch);
    const branchesOut = isGitRepo
      ? await runGitSafeAsync(currentPath, ['branch', '--format=%(refname:short)'])
      : undefined;
    const branches = branchesOut ? branchesOut.split('\n').filter(Boolean).slice(0, 30) : [];
    return { currentPath, parentPath, isGitRepo, currentBranch, branches, subdirs };
  }

  private scanSubdirs(currentPath: string): DirectoryListing['subdirs'] {
    const subdirs: DirectoryListing['subdirs'] = [];
    try {
      for (const name of readdirSync(currentPath)) {
        if (name.startsWith('.') || name === 'node_modules') continue;
        const subFull = join(currentPath, name);
        try {
          if (statSync(subFull).isDirectory()) {
            subdirs.push({
              name,
              path: subFull,
              isGitRepo: existsSync(join(subFull, '.git')),
              hasSubdirs: hasVisibleSubdir(subFull),
            });
          }
        } catch {
          // ignore permission error
        }
      }
    } catch {
      // ignore
    }
    subdirs.sort((a, b) => Number(b.isGitRepo) - Number(a.isGitRepo) || a.name.localeCompare(b.name));
    return subdirs.slice(0, 100);
  }

  getGitDiff(sessionId: string): GitDiffFileItem[] {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`会话不存在: ${sessionId}`);
    const statusOut = runGitSafe(s.summary.cwd, ['status', '--porcelain']);
    if (!statusOut) return [];
    const items: GitDiffFileItem[] = [];
    for (const line of statusOut.split('\n').filter(Boolean).slice(0, 25)) {
      const status = line.slice(0, 2).trim() || 'M';
      const filePath = line.slice(3).trim();
      const patch = runGitSafe(s.summary.cwd, ['diff', '--', filePath]) ?? '';
      let additions = 0;
      let deletions = 0;
      for (const pl of patch.split('\n')) {
        if (pl.startsWith('+') && !pl.startsWith('+++')) additions++;
        else if (pl.startsWith('-') && !pl.startsWith('---')) deletions++;
      }
      items.push({
        filePath,
        status,
        additions,
        deletions,
        patch: patch.slice(0, 12_000),
      });
    }
    return items;
  }

  private async refreshMemoryMetricsAsync(): Promise<void> {
    const active = Array.from(this.sessions.values()).filter(
      (s) => s.summary.status !== 'exited' && s.proc.pid && s.proc.pid > 0,
    );
    if (active.length === 0) return;
    const pids = active.map((s) => String(s.proc.pid)).join(',');
    try {
      const { stdout } = await execFileAsync('ps', ['-o', 'pid=,rss=', '-p', pids], {
        encoding: 'utf-8',
        timeout: 2000,
      });
      const rssByPid = new Map<number, number>();
      for (const line of stdout.split('\n')) {
        const m = line.match(/^\s*(\d+)\s+(\d+)\s*$/);
        if (!m) continue;
        rssByPid.set(Number(m[1]), Number(m[2]));
      }
      for (const s of active) {
        const kb = rssByPid.get(s.proc.pid);
        if (kb && Number.isFinite(kb) && kb > 0) {
          s.summary.memoryRssMb = Math.max(1, Math.round(kb / 1024));
        }
      }
    } catch {
      // ignore exited process
    }
  }

  async shutdownAll(): Promise<void> {
    if (this.rssTimer) clearInterval(this.rssTimer);
    for (const id of Array.from(this.sessions.keys())) {
      this.killSession(id, false);
    }
  }
}
