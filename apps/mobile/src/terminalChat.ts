export type ChatBlock = {
  kind: 'user' | 'assistant' | 'tool' | 'code' | 'output';
  text: string;
  language?: string;
};

// Work from a single painted frame. Never turn terminal text into commands or approval actions.
export function parseTerminalChat(frame: string, agentId: string): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  const codex = agentId === 'codex';
  const claude = agentId === 'claude';
  const promptMarker = codex ? /^\s*›\s+(.+)/ : claude ? /^\s*[❯>]\s+(.+)/ : /^\s*[›❯]\s+(.+)/;
  const responseMarker = codex ? /^\s*•\s+(.+)/ : claude ? /^\s*●\s+(.+)/ : /^\s*[•●]\s+(.+)/;
  let kind: ChatBlock['kind'] = 'output';
  let lines: string[] = [];
  let language: string | undefined;
  const flush = () => {
    const text = lines.join('\n').trimEnd();
    if (text) blocks.push({ kind, text, ...(language ? { language } : {}) });
    lines = [];
  };
  let afterCode: ChatBlock['kind'] = 'output';
  for (const raw of frame.slice(-32000).split(/\r?\n/)) {
    let line = raw.trimEnd();
    if (kind === 'code') {
      if (/^\s*```$/.test(line)) {
        flush();
        language = undefined;
        kind = afterCode;
      } else lines.push(line);
      continue;
    }
    if (/^\s*[─━═╭╮╰╯┌┐└┘│┃]{3,}$/.test(line)) {
      flush();
      kind = 'output';
      continue;
    }
    if (!line) {
      if (lines.length && lines[lines.length - 1]) lines.push('');
      continue;
    }
    if ((codex || claude) && /^\s*(?:\? for shortcuts|Esc to (?:interrupt|cancel)|[›❯])$/i.test(line)) continue;

    // A menu cursor looks like a prompt in both CLIs.
    const menu = /^\s*(?:[›❯>]\s*)?\d+[.)]\s+/.test(line);
    const prompt = menu ? null : promptMarker.exec(line);
    const answer = responseMarker.exec(line);
    if (prompt || answer) {
      flush();
      line = (prompt || answer)![1]!;
      kind = prompt ? 'user' : /^(?:(?:Ran|Explored|Edited|Added|Deleted|Updated Plan|Called)\b|(?:Bash|Read|Edit|Write|Search|Grep|Glob|Task|Agent|WebFetch|TodoWrite)\()/.test(line)
        ? 'tool' : 'assistant';
    } else if ((menu && /^[›❯>]/.test(line.trimStart())) ||
      (kind === 'tool' && (menu || /^(?:Do you want|Allow |Approve |Permission required|是否允许|确认执行)/i.test(line.trimStart())))) {
      flush();
      kind = 'output';
    } else if ((kind === 'assistant' || kind === 'user') && line.startsWith('  ')) {
      line = line.slice(2);
    }
    const fence = /^\s*```([\w.+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      language = fence[1];
      afterCode = kind;
      kind = 'code';
    } else lines.push(line);
  }
  flush();
  // A very dense list can contain thousands of bullets. Bound native views
  // without dropping the older text or mistaking it for actionable UI.
  if (blocks.length > 120) {
    const earlier = blocks.splice(0, blocks.length - 119);
    blocks.unshift({ kind: 'output', text: earlier.map(b => b.text).join('\n') });
  }
  return blocks;
}
