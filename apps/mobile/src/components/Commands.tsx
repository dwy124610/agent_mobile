import React, {useEffect, useState} from 'react';
import {Pressable, ScrollView, Text, View} from 'react-native';
import {useAgentMobileStore} from '../store';
import {useAppTheme} from '../theme';

type Item = {command:string; note:string};
export function Commands({sessionId, agentId, text, select}:{
  sessionId?:string; agentId:string; text:string; select:(value:string)=>void;
}) {
  const {ui} = useAppTheme();
  const rpc = useAgentMobileStore(s=>s.callRpc);
  const quick = useAgentMobileStore(s=>s.snapshot?.agents.find(a=>a.id===agentId)?.quickSlashCommands);
  const [items,setItems] = useState<Item[]>([]);
  const active = /^[/$][^\s]*$/.test(text);
  useEffect(()=>{
    if (!active) return;
    let done = false;
    void rpc<Item[]>('agent.commandCatalog',sessionId ? {sessionId} : {agentId})
      .then(rows=>{ if (!done && Array.isArray(rows)) setItems(rows); }).catch(()=>{});
    return ()=>{done=true;};
  },[active,sessionId,agentId,rpc]);
  if (!active) return null;
  const query = text.slice(1).toLowerCase();
  const matches = Array.from(new Map([...(quick ?? []).map(command=>({command,note:'快捷指令'})),...items]
    .map(row=>[row.command,row])).values()).filter(row=>row.command.slice(1).toLowerCase().includes(query));
  if (!matches.length || (matches.length===1 && matches[0]?.command === text)) return null;
  return <View style={{maxHeight:216,backgroundColor:ui.surface,borderTopWidth:1,borderColor:ui.border}}>
    <ScrollView keyboardShouldPersistTaps="always" testID="command-suggestions">
      {matches.map(({command,note})=><Pressable key={command} onPress={()=>select(command)}
        style={{paddingHorizontal:16,minHeight:44,alignItems:'center',flexDirection:'row',gap:10}}>
        <Text style={{color:ui.accentText,fontWeight:'600',maxWidth:'65%'}}>{command}</Text>
        <Text numberOfLines={1} style={{flex:1,color:ui.textMuted,fontSize:12}}>{note}</Text>
      </Pressable>)}
    </ScrollView>
  </View>;
}
