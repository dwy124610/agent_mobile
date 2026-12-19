import { Database } from 'bun:sqlite';
import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import {pathToFileURL} from 'node:url';
import { join } from 'node:path';
import { cleanModelId } from '@agent-mobile/protocol';

// Only inspect the length-delimited model field of the generation header.
// Never pattern-match conversation content or promote this to provider evidence.
function field(bytes:Uint8Array, target:number):Uint8Array | undefined {
  let offset=0;
  const read=()=>{
    let n=0;
    for(let i=0;i<10 && offset<bytes.length;i++){
      const b=bytes[offset++]!;
      n+=(b&127)*2**(7*i);
      if(b<128) return n;
    }
    throw Error('incomplete field');
  };
  while(offset<bytes.length){
    const tag=read();
    if(tag<8) return;
    switch(tag%8){
      case 0: read(); break;
      case 1: offset+=8; break;
      case 5: offset+=4; break;
      case 2: {
        const size=read();
        if(Math.floor(tag/8)===target && size<=bytes.length-offset) return bytes.subarray(offset,offset+size);
        offset+=size;
        break;
      }
      default:return;
    }
  }
}

const recent = new Map<string,{stamp:string;model:string}>();
function stamp(file:string){
  return [file,file+'-wal'].map(f=>{
    const st=statSync(f,{throwIfNoEntry:false});
    return st ? [st.ino,st.size,st.mtimeMs].join(':') : '';
  }).join('|');
}

export function selectedModel(agent:string,id:string,home=homedir()) {
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return;
  let db:Database|undefined;
  try {
    if(agent==='codex'){
      const dir=join(home,'.codex');
      const file=readdirSync(dir).filter(f=>/^state_\d+\.sqlite$/.test(f)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))[0];
      if(!file) return;
      db=new Database(join(dir,file),{readonly:true});
      const row=db.query('SELECT model FROM threads WHERE id=? AND archived=0').get(id) as {model?:string}|null;
      return cleanModelId(row?.model);
    }
    if(agent==='agy'){
      const path=join(home,'.gemini','antigravity-cli','conversations',id+'.db');
      const before=stamp(path);
      const cached=recent.get(path);
      if(cached?.stamp===before)return cached.model;
      // Closed WAL-mode files without sidecars cannot open read-only on some SQLite builds.
      // Never use an immutable view if a WAL is present or if the file changed during sampling.
      const noWal=before.endsWith('|');
      db=new Database(noWal ? pathToFileURL(path).href+'?immutable=1' : path,{readonly:true});
      const row=db.query('SELECT CASE WHEN length(data) <= 8388608 THEN data END AS data FROM gen_metadata ORDER BY idx DESC LIMIT 1').get() as {data:Uint8Array}|null;
      const header=row?.data && field(row.data,1);
      const model=header && field(header,19);
      if(model && model.length<=128 && stamp(path)===before){
        const name=cleanModelId(new TextDecoder().decode(model));
        if(name){
          if(recent.size>=160) recent.delete(recent.keys().next().value!);
          recent.set(path,{stamp:before,model:name});
          return name;
        }
      }
    }
  } catch { /* Older databases may not expose a model. */ }
  finally { db?.close(); }
}
