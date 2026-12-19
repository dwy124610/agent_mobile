import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentModelCatalog, parseModelList, parseAgyCatalog, readClaudeModel } from './modelRouting';

test('AGY catalog supplies exact labeled choice IDs and rejects stray lines', () => {
 const parsed = parseAgyCatalog('Fetching...\ngemini-4-neon-high\tGemini 4 Neon (High)\n\nhttps://secret\tno\nclaude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)\n');
 expect(parsed.status).toBe('available');
 expect(parsed.choices.map(m => m.id)).toEqual(['gemini-4-neon-high', 'claude-sonnet-5-5-low']);
});

test('confirmed model is from the exact PID session response and not user, prior, nested or unfinished data', () => {
 const d = mkdtempSync(join(tmpdir(),'am-model-evidence-'));
 const id = '11111111-2222-4333-8444-555555555555';
 const cwd = '/fixture/project';
 const now = Date.now();
 try {
  mkdirSync(join(d,'sessions'));
  mkdirSync(join(d,'projects','-fixture-project'),{recursive:true});
  writeFileSync(join(d,'sessions','7.json'), JSON.stringify({ pid:7, sessionId:id, cwd }));
  const row = (model:string, at:number, other={}) =>
    JSON.stringify({type:'assistant',sessionId:id,timestamp:new Date(at).toISOString(),message:{model},...other});
  writeFileSync(join(d,'projects','-fixture-project',id+'.jsonl'),[
   row('prior-model', now-5000), row('confirmed-model',now), row('echo-only',now,{type:'user'}),
   row('subagent-model',now,{isSidechain:true}),
   row('wrong-session',now,{sessionId:'other'}), row('partial-model',now),
  ].join('\n'));
  expect(readClaudeModel(d, 7, cwd, now-2500)?.id).toBe('confirmed-model');
  expect(readClaudeModel(d, 8, cwd, now-2500)).toBeUndefined();
  expect(readClaudeModel(d, 7, '/fixture/other', now-2500)).toBeUndefined();
  expect(readClaudeModel(d, 7, cwd, now+500)).toBeUndefined();
 } finally { rmSync(d,{recursive:true,force:true}); }
});

test('picker CLI formats ignore diagnostics, malformed IDs and duplicates', () => {
  expect(parseModelList('grok', 'Available models:\n  * grok-4 (default)\n  - provider/foo\n  - grok-4\n  - https://bad')
    .choices.map(m => m.id)).toEqual(['grok-4','provider/foo']);
  expect(parseModelList('opencode', 'info\nprovider/model\nhttps://bad\nother/model\n').choices)
    .toEqual([{ id: 'provider/model', label: 'provider/model' }, { id: 'other/model', label: 'other/model' }]);
});

test('picker isolates account environments, excludes hidden choices, and allows retry', async () => {
  const d = mkdtempSync(join(tmpdir(), 'am-catalog-'));
  try {
    const cli = join(d, 'cli');
    writeFileSync(cli, `#!/bin/sh
if [ "$1" = app-server ]; then
  read line
  echo '{"id":1,"result":{}}'
  read line
  read line
  echo '{"id":2,"result":{"data":[{"model":"visible","displayName":"V"},{"model":"hidden","hidden":true}]}}'
else
  read line
  printf '{"type":"control_response","response":{"request_id":"picker","response":{"models":[{"value":"%s","displayName":"Label"},{"value":"default"}]}}}\\n' "$FIXTURE_ID"
fi
`, { mode: 0o700 });
    const c = new AgentModelCatalog();
    expect((await c.get(cli, 'codex')).choices).toEqual([{ id: 'visible', label: 'V' }]);
    const read = async (slot: string, id: string, refresh = false) =>
      (await c.get(cli, 'claude', slot, { FIXTURE_ID: id }, refresh)).choices.map(m => m.id);
    expect(await read('a', 'one')).toEqual(['one']);
    expect(await read('b', 'two')).toEqual(['two']);
    expect(await read('a', 'new')).toEqual(['one']);
    expect(await read('a', 'new', true)).toEqual(['new']);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
