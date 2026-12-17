import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { randomId } from '@agent-mobile/protocol';
import { atomicWriteJson } from './paths';

const field = (limit: number) => z.string().trim().min(1).max(limit).refine((s) => !s.includes('\0'));
export const scriptSchema = z.object({
  id: field(64),
  name: field(64),
  command: field(8192),
  cwd: field(2048),
});
type Script = z.infer<typeof scriptSchema>;
type Run = {
  id: string;
  script: Script;
  status: 'running' | 'stopping' | 'stopped' | 'succeeded' | 'failed';
  startedAt: number;
  endedAt?: number;
  exitCode?: number | null;
  output: string;
  truncated: boolean;
};
const library = z.array(scriptSchema).max(100);
const maxLogChars = 64 * 1024;

export function workingDirectory(raw: string): string {
  const path = raw.trim().replace(/^~(?=\/|$)/, homedir());
  if (!isAbsolute(path) || !existsSync(path) || !statSync(path).isDirectory()) {
    throw new Error('工作目录不存在，请填写绝对路径或以 ~/ 开头的目录');
  }
  return resolve(path);
}

// Deliberately separate from mobile-controlled shell snippets. A paired device
// cannot change what the local Run button executes.
export class LocalScripts {
  private readonly file: string;
  private scripts: Script[];
  private readonly runs: Run[] = [];
  private readonly active = new Map<string, { stop: () => void; done: Promise<void> }>();

  constructor(configDir: string, readonly defaultCwd = process.cwd()) {
    this.file = join(configDir, 'scripts.json');
    this.scripts = existsSync(this.file)
      ? library.parse(JSON.parse(readFileSync(this.file, 'utf8')))
      : [
          { id: 'system', name: '系统信息', command: 'uname -srm && uptime', cwd: defaultCwd },
          { id: 'disk', name: '磁盘用量', command: 'df -h .', cwd: defaultCwd },
          { id: 'git', name: 'Git 状态', command: 'git status -sb', cwd: defaultCwd },
          { id: 'node', name: 'Node 环境', command: 'node -v && npm -v', cwd: defaultCwd },
        ];
  }

  snapshot() {
    return {
      defaultCwd: this.defaultCwd,
      scripts: this.scripts,
      runs: this.runs.map(({ output: _, script, ...meta }) => ({
        ...meta, scriptId: script.id, name: script.name, command: script.command, cwd: script.cwd,
      })),
    };
  }

  private persist(scripts: Script[]) {
    if (scripts.length > 100) throw new Error('最多保存 100 个脚本');
    atomicWriteJson(this.file, scripts);
    this.scripts = scripts;
  }

  private find(id: string) {
    const script = this.scripts.find((entry) => entry.id === id);
    if (!script) throw new Error('脚本已被删除，请刷新');
    if (this.runs.some((r) => r.script.id === id && this.active.has(r.id))) {
      throw new Error('脚本正在运行，请先停止');
    }
    return script;
  }

  save(input: Omit<Script, 'id'> & { id?: string }) {
    const script = scriptSchema.parse({ ...input, id: input.id || randomId() });
    script.cwd = workingDirectory(script.cwd);
    if (input.id) {
      this.find(input.id);
      this.persist(this.scripts.map((s) => (s.id === input.id ? script : s)));
    } else {
      this.persist([...this.scripts, script]);
    }
    return script;
  }

  remove(id: string) {
    this.find(id);
    this.persist(this.scripts.filter((item) => item.id !== id));
  }

  details(id: string) {
    const item = this.runs.find((r) => r.id === id);
    if (!item) throw new Error('这条运行记录已清理');
    return item;
  }

  start(id: string) {
    const script = this.find(id);
    const cwd = workingDirectory(script.cwd);
    if (this.active.size >= 4) throw new Error('最多同时运行 4 个脚本');
    const run: Run = {
      id: randomId(), script, status: 'running', output: '', truncated: false, startedAt: Date.now(),
    };
    const child = spawn('/bin/sh', ['-c', script.command], {
      cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const append = (text: string) => {
      run.output += text;
      if (run.output.length > maxLogChars) {
        run.output = run.output.slice(-maxLogChars);
        run.truncated = true;
      }
    };
    child.stdout.setEncoding('utf8').on('data', append);
    child.stderr.setEncoding('utf8').on('data', append);
    child.once('error', (err) => append(err.message));
    let escalation: ReturnType<typeof setTimeout> | undefined;
    const signal = (sig: NodeJS.Signals) => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, sig);
      } catch {
        if (child.exitCode === null) child.kill(sig);
      }
    };
    const done = new Promise<void>((complete) => {
      child.once('close', (code) => {
        clearTimeout(escalation);
        run.endedAt = Date.now();
        run.exitCode = code;
        run.status = run.status === 'stopping' ? 'stopped' : code === 0 ? 'succeeded' : 'failed';
        this.active.delete(run.id);
        complete();
      });
    });
    this.active.set(run.id, {
      done,
      stop() {
        if (run.status !== 'running') return;
        run.status = 'stopping';
        signal('SIGTERM');
        escalation = setTimeout(() => signal('SIGKILL'), 1500);
      },
    });
    this.runs.unshift(run);
    if (this.runs.length > 25) {
      let last = this.runs.length - 1;
      while (this.active.has(this.runs[last]!.id)) last--;
      this.runs.splice(last, 1);
    }
    return run.id;
  }

  stop(runId: string) {
    const run = this.active.get(runId);
    if (!run) throw new Error('脚本已结束');
    run.stop();
  }

  async shutdown() {
    const tasks = [...this.active.values()];
    for (const task of tasks) task.stop();
    await Promise.all(tasks.map((task) => task.done));
  }
}
