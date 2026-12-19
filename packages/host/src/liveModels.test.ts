import {expect,test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {commandCatalog} from './commandCatalog';
import {selectedModel} from './liveModels';

test('session models and skill names are scoped to the exact session and agent',()=>{
  const home=mkdtempSync(join(tmpdir(),'am-models-'));
  try{
    const dir=join(home,'.gemini/antigravity-cli/conversations');
    mkdirSync(dir,{recursive:true});
    const agy = new Database(join(dir,'test.db'));
    agy.run('create table gen_metadata(idx INTEGER, data BLOB)');
    agy.run('insert into gen_metadata values(1,?)',[Buffer.from([10,9,154,1,6,...Buffer.from('test-1')])]);
    agy.close();
    expect(selectedModel('agy','test',home)).toBe('test-1');
    expect(selectedModel('agy','../test',home)).toBeUndefined();
    mkdirSync(join(home,'.codex/skills/qa'),{recursive:true});
    const db=new Database(join(home,'.codex/state_5.sqlite'));
    db.run('create table threads(id text,model text, archived INTEGER)');
    db.run("insert into threads values('a','gpt-test',0)");
    db.close();
    expect(selectedModel('codex','a',home)).toBe('gpt-test');
    expect(selectedModel('codex','b',home)).toBeUndefined();
    writeFileSync(join(home,'.codex/skills/qa/SKILL.md'),'---\ndescription: check\n---\nprivate body');
    expect(commandCatalog('codex',undefined,home)).toContainEqual({command:'$qa',note:'Skill · check'});
    expect(commandCatalog('claude',undefined,home).some(x=>x.command.includes('qa'))).toBe(false);
  }finally{rmSync(home,{force:true,recursive:true});}
});
