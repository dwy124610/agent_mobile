import { homedir } from 'node:os';
import { join } from 'node:path';
import { readdirSync, lstatSync, readFileSync } from 'node:fs';

const builtins: Record<string,string[]> = {
  claude: ['help','model','clear','compact','resume','context','cost','usage','skills','mcp','agents','permissions','status','config','memory','init','review','doctor','hooks','plugin'],
  codex: ['model','permissions','skills','mcp','status','review','diff','compact','resume','new','fork','mention','init','plan','agent','apps','config','clear','feedback'],
  agy: ['help','model','compact','resume','skills','clear'],
  opencode: ['help','models','agents','sessions','undo','redo','new','compact','init','share'],
  grok: ['model','clear','help'],
};

export function commandCatalog(agent:string,cwd?:string,home=homedir()) {
  const choices = new Map<string,string>();
  if (!Object.hasOwn(builtins,agent)) return [];
  for (const cmd of builtins[agent]!) choices.set('/'+cmd, cmd === 'mcp' ? '管理 MCP 工具' : '内置命令');
  const roots = agent === 'claude' ? ['.claude'] : agent === 'codex' ? ['.agents','.codex']
    : agent === 'opencode' ? ['.opencode','.config/opencode','.agents'] : agent === 'agy' ? ['.agents','.gemini','.gemini/antigravity-cli'] : [];
  for (const base of cwd ? [cwd,home] : [home]) for (const root of roots) {
    for (const type of ['skills','commands']) {
      if (type === 'commands' && agent !== 'claude' && agent !== 'opencode') continue;
      const dir = join(base,root,type);
      try {
        for (const item of readdirSync(dir,{withFileTypes:true}).slice(0,300)) {
          const skill = type === 'skills';
          if (!skill && !item.name.endsWith('.md')) continue;
          const name = skill ? item.name : item.name.slice(0,-3);
          if (!/^[\w.-]{1,80}$/.test(name)) continue;
          const file = skill ? join(dir,item.name,'SKILL.md') : join(dir,item.name);
          try {
            const stat = lstatSync(file);
            if (!stat.isFile() || stat.size > 262144) continue;
            const head = readFileSync(file,'utf8').slice(0,4096).split(/^---\s*$/m);
            const meta = head[0]?.trim() === '' ? head[1] : '';
            if (meta?.match(/^user-invocable:\s*false/m)) continue;
            const description = meta?.match(/^description:\s*([^\r\n]+)/m)?.[1]?.slice(0,90);
            const cmd = (skill && agent === 'codex' ? '$' : '/') + name;
            if (!choices.has(cmd)) choices.set(cmd, (skill ? 'Skill' : '命令') + (description ? ' · ' + description : ''));
          } catch { /* Missing skill or unreadable metadata. */ }
        }
      } catch { /* Optional directory. */ }
    }
  }
  // Only show server names. Never send environment, command or credential fields.
  if (choices.has('/mcp')) {
    const servers = new Set<string>();
    for (const file of agent === 'codex' ? [join(home,'.codex/config.toml')] :
      [join(home,'.claude.json'),...(cwd ? [join(cwd,'.mcp.json')] : [])]) {
      try {
        const st = lstatSync(file);
        if (!st.isFile() || st.size > 1048576) continue;
        const data = readFileSync(file,'utf8');
        const names = file.endsWith('.toml') ?
          Array.from(data.matchAll(/^\[mcp_servers\.([\w-]+)\]/gm),m=>m[1]!) :
          Object.keys(JSON.parse(data)?.mcpServers ?? {});
        for (const n of names) if (/^[\w-]{1,50}$/.test(n)) servers.add(n);
      } catch { /* Optional CLI configuration. */ }
    }
    if (servers.size) choices.set('/mcp','工具 · '+[...servers].join('、').slice(0,100));
  }
  return Array.from(choices,([command,note])=>({command,note})).slice(0,300);
}
