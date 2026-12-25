import { describe, expect, it, vi } from 'vitest';
import { createGeminiAddon, geminiConversationFromUrl, isGeminiUrl } from '../extension-gemini/background.js';
const G='gemini-aabbccddeeff0011', INPUT='12345678-1234-1234-1234-123456789012';
const other='https://chatgpt.com/c/12345678-1234-1234-1234-123456789012';
const gem='https://gemini.google.com/app/aabbccddeeff0011';
function fixture() {
  const tabs=new Map<number,any>(), local:any={cosGeminiAddon:{id:'testgeminiaddon123',port:8765,token:'fixture-token'}}, session:any={};
  const storage=(obj:any)=>({get:vi.fn(async (keys:any)=>Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,obj[k]]))),set:vi.fn(async v=>{Object.assign(obj,structuredClone(v));})});
  const listener=()=>({addListener:vi.fn()});
  const chrome:any={runtime:{id:'addon',getManifest:()=>({version:'0.1.0'}),getURL:(p:string)=>'chrome-extension://addon/'+p,onMessage:listener(),reload:vi.fn()},storage:{local:storage(local),session:storage(session)},
    tabs:{query:vi.fn(async (q:any)=>[...tabs.values()].filter(t=>!q.url||t.url.startsWith('https://gemini.google.com/'))),get:vi.fn(async(id:number)=>tabs.get(id)),create:vi.fn(async ({url}:any)=>{const tab={id:tabs.size+10,url,status:'complete'};tabs.set(tab.id,tab);return tab;}),update:vi.fn(async(id:number,{url}:any)=>{const t={...tabs.get(id),url};tabs.set(id,t);return t;}),remove:vi.fn(async(id:number)=>{tabs.delete(id);}),reload:vi.fn(async()=>{}),sendMessage:vi.fn(async()=>null),onRemoved:listener(),onUpdated:listener()},
    debugger:{attach:vi.fn(async()=>{}),detach:vi.fn(async()=>{}),getTargets:vi.fn(async()=>[]),sendCommand:vi.fn(async()=>({})),onDetach:listener()},scripting:{executeScript:vi.fn(async()=>{})},alarms:{create:vi.fn(),onAlarm:listener()}};
  const payload:any={inputs:[],repairs:[],inputOpeningIds:[],conversations:[]};
  const fetcher=vi.fn(async(url:string,_init:any)=>{if(url.startsWith('chrome-extension'))return {text:async()=> '123456789abc'};const body=url.endsWith('/hello')?{app:'chat-on-steroids',bridge:15,geminiAddonProtocol:1}:url.includes('/repairs/claim')?{allowed:true}:url.includes('/status')?payload:{};return {ok:true,status:200,json:async()=>body};});
  const addon=createGeminiAddon(chrome,fetcher as any, null as any);
  const reg=(id:number,doc='doc-1',url=tabs.get(id)?.url)=>new Promise<any>(resolve=>addon.message({type:'register_document',navigationEpoch:1},{id:'addon',tab:{id},documentId:doc,frameId:0,url},resolve));
  return {addon,chrome,tabs,local,session,fetcher,payload,reg};
}
describe('independent Gemini addon',()=>{
  it('does not grant native Send while the addon is disconnected',async()=>{
    const f=fixture();f.tabs.set(1,{id:1,url:gem,status:'complete'});await f.reg(1);
    await new Promise<any>(r=>f.addon.message({type:'disconnect'},{id:'addon'},r));
    vi.stubGlobal('chrome',f.chrome);
    try{
      const result=await new Promise<any>(r=>f.addon.message({type:'gemini_send_guard',navigationEpoch:1,inputId:INPUT,conversationId:G,owner:'owner'},{id:'addon',tab:{id:1},documentId:'doc-1',frameId:0,url:gem},r));
      expect(result.ok).toBe(false);
    }finally{vi.unstubAllGlobals();}
  });
  it('does not execute a queued claim under a replacement pairing',async()=>{
    const f=fixture();f.tabs.set(1,{id:1,url:gem,status:'complete'});await f.reg(1);await f.addon.pump();
    let release!:()=>void,entered!:()=>void;
    const gate=new Promise<void>(r=>{release=r;}),reached=new Promise<void>(r=>{entered=r;});
    f.fetcher.mockImplementation(async(url:string)=>{
      if(url.endsWith('/provider-tool/step')){entered();await gate;}
      return {ok:true,status:200,json:async()=>url.endsWith('/pair')?{token:'new-token'}:f.payload} as any;
    });
    vi.stubGlobal('chrome',f.chrome);
    const send=(input:any)=>new Promise<any>(r=>f.addon.message({...input,navigationEpoch:1,conversationId:G,owner:'owner'},{id:'addon',tab:{id:1},documentId:'doc-1',frameId:0,url:gem},r));
    const old=send({type:'gemini_tool_step',action:'dispatch',inputId:INPUT,turnId:'turn',callId:'call'});await reached;
    const claim=send({type:'gemini_claim',id:INPUT});
    try{
      await new Promise<any>(r=>f.addon.message({type:'disconnect'},{id:'addon'},r));
      expect(await f.addon.pair()).toMatchObject({ok:true});
    }finally{release();await old;await claim;vi.unstubAllGlobals();}
    expect((await claim).ok).toBe(false);
    expect(f.fetcher.mock.calls.filter(([url])=>url.endsWith('/input/claim'))).toHaveLength(0);
    vi.stubGlobal('chrome',f.chrome);
    try{
      expect(await send({type:'gemini_claim',id:INPUT})).toMatchObject({ok:true});
      const requests=f.fetcher.mock.calls.filter(([url])=>url.endsWith('/input/claim'));
      expect(requests).toHaveLength(1);
      expect(requests[0]?.[1].headers.authorization).toBe('Bearer new-token');
    }finally{vi.unstubAllGlobals();}
  });
  it('does not claim after a replacement document retires the source during its tab read',async()=>{
    const f=fixture();f.tabs.set(1,{id:1,url:gem,status:'complete'});await f.reg(1,'old');await f.addon.pump();
    let release!:()=>void,entered!:()=>void,reads=0;
    const gate=new Promise<void>(r=>{release=r;}),reached=new Promise<void>(r=>{entered=r;});
    f.chrome.tabs.get.mockImplementation(async(id:number)=>{if(++reads===2){entered();await gate;}return f.tabs.get(id);});
    vi.stubGlobal('chrome',f.chrome);
    const claim=new Promise<any>(r=>f.addon.message({type:'gemini_claim',navigationEpoch:1,id:INPUT,conversationId:G,owner:'owner'},{id:'addon',tab:{id:1},documentId:'old',frameId:0,url:gem},r));
    await reached;
    try{expect(await f.reg(1,'new')).toMatchObject({ok:true});}
    finally{release();await claim;vi.unstubAllGlobals();}
    expect((await claim).ok).toBe(false);
    expect(f.fetcher.mock.calls.filter(([url])=>url.endsWith('/input/claim'))).toHaveLength(0);
  });
  it('discards a delayed status handout after disconnect and reconnect',async()=>{
    const f=fixture();await f.addon.pump();
    let release!:()=>void,entered!:()=>void;
    const gate=new Promise<void>(r=>{release=r;}), reached=new Promise<void>(r=>{entered=r;});
    let delayed=true;
    f.fetcher.mockImplementation(async(url:string)=>{
      if(url.endsWith('/status')&&delayed){delayed=false;entered();await gate;return {ok:true,status:200,json:async()=>({inputs:[{id:INPUT,provider:'gemini',conversationId:G}],inputOpeningIds:[INPUT]})} as any;}
      return {ok:true,status:200,json:async()=>url.endsWith('/pair')?{token:'new-token'}:f.payload} as any;
    });
    const old=f.addon.pump();await reached;
    const disconnect=()=>new Promise<any>(r=>f.addon.message({type:'disconnect'},{id:'addon'},r));
    try{await disconnect();expect(await f.addon.pair()).toMatchObject({ok:true});}
    finally{release();await old;}
    expect(f.chrome.tabs.create).not.toHaveBeenCalled();
    expect(f.local.geminiOpeningElections?.[INPUT]).toBeUndefined();
  });
  it('does not clear a replacement credential on a stale 401 response',async()=>{
    const f=fixture();await f.addon.pump();
    let release!:()=>void,entered!:()=>void;
    const gate=new Promise<void>(r=>{release=r;}),reached=new Promise<void>(r=>{entered=r;});
    f.fetcher.mockImplementation(async(url:string)=>{
      if(url.endsWith('/activity')){entered();await gate;return {ok:false,status:401,json:async()=>({})} as any;}
      return {ok:true,status:200,json:async()=>url.endsWith('/pair')?{token:'new-token'}:f.payload} as any;
    });
    const old=f.addon.call('/activity');await reached;
    try{
      await new Promise<any>(r=>f.addon.message({type:'disconnect'},{id:'addon'},r));
      expect(await f.addon.pair()).toMatchObject({ok:true});
    }finally{release();await old;}
    expect(f.local.cosGeminiAddon).toMatchObject({token:'new-token',disconnected:false});
  });
  it('does not spend an opening after disconnect during its persisted election',async()=>{
    const f=fixture();await f.addon.pump();
    const original=f.chrome.storage.local.set.getMockImplementation();
    let release!:()=>void,entered!:()=>void;
    const gate=new Promise<void>(r=>{release=r;}),reached=new Promise<void>(r=>{entered=r;});
    f.chrome.storage.local.set.mockImplementation(async(v:any)=>{
      await original(v);
      if(v.geminiOpeningElections?.[INPUT]?.stage==='creating'){entered();await gate;}
    });
    const operation=f.addon.deliver({id:INPUT,provider:'gemini',conversationId:G},[],true);await reached;
    try{await new Promise<any>(r=>f.addon.message({type:'disconnect'},{id:'addon'},r));}
    finally{release();await operation;}
    expect(f.chrome.tabs.create).not.toHaveBeenCalled();
    expect(f.local.geminiOpeningElections[INPUT]).toBeUndefined();
  });
  it('permits a new explicit pairing while a disconnected pairing is still on the wire',async()=>{
    const f=fixture();await f.addon.pump();
    let release!:()=>void,entered!:()=>void;
    const gate=new Promise<void>(r=>{release=r;}),reached=new Promise<void>(r=>{entered=r;});
    let pairs=0;
    f.fetcher.mockImplementation(async(url:string)=>{
      if(url.endsWith('/pair')){
        const index=++pairs;if(index===1){entered();await gate;}
        return {ok:true,status:200,json:async()=>({token:index===1?'stale-token':'new-token'})} as any;
      }
      return {ok:true,status:200,json:async()=>f.payload} as any;
    });
    const old=f.addon.pair();await reached;
    await new Promise<any>(r=>f.addon.message({type:'disconnect'},{id:'addon'},r));
    const replacement=f.addon.pair();
    try{expect(await Promise.race([replacement,new Promise(r=>setTimeout(()=>r('blocked'),50))])).toMatchObject({ok:true});}
    finally{release();await old;await replacement;}
    expect(pairs).toBe(2);expect(f.local.cosGeminiAddon).toMatchObject({token:'new-token',disconnected:false});
  });
  it('explicitly requests reconnect after a user-side disconnect without an automatic Pair',async()=>{
    const f=fixture();
    f.local.cosGeminiAddon.disconnected=true;
    delete f.local.cosGeminiAddon.token;
    f.fetcher.mockImplementation(async(url:string,init:any)=>{
      if(url.startsWith('chrome-extension'))return {text:async()=> '123456789abc'} as any;
      if(url.endsWith('/hello'))return {ok:true,status:200,json:async()=>({app:'chat-on-steroids',bridge:15,geminiAddonProtocol:1})} as any;
      if(url.endsWith('/pair')){
        const reconnect=JSON.parse(init.body).reconnect===true;
        return {ok:reconnect,status:reconnect?200:409,json:async()=>reconnect?{token:'fresh-token'}:{error:'browser_disconnected'}} as any;
      }
      return {ok:true,status:200,json:async()=>f.payload} as any;
    });
    await f.addon.pump();
    expect(f.fetcher.mock.calls.some(([url])=>url.endsWith('/pair'))).toBe(false);
    expect(await f.addon.pair()).toMatchObject({ok:true});
    expect(f.local.cosGeminiAddon.token).toBe('fresh-token');
  });
  it.each(['safe','draft','changed','duplicate'] as const)('claims an exact queued follow-up recovery only with unchanged safe document (%s)',async scenario=>{
    const f=fixture(), tab={id:90,url:gem,status:'complete'};
    f.tabs.set(90,tab); if(scenario==='duplicate')f.tabs.set(91,{...tab,id:91});
    expect(await f.reg(90)).toMatchObject({ok:true});
    // Registration schedules a pump; finish its empty status pass first.
    await f.addon.pump();
    f.payload.repairs=[{conversationId:G,token:'followup-token',reason:'goal',requiresClaim:true}];
    f.chrome.tabs.sendMessage.mockImplementation(async(_id:number,msg:any)=>{
      if(msg.type==='clf-gemini-driver-ping')return {ok:true};
      if(msg.type==='clf-repair-check')return {safe:scenario!=='draft',why:'draft',conversationId:G,revision:msg.expected&&scenario==='changed'?'changed':'stable'};
      return null;
    });
    await f.addon.pump();
    expect(f.chrome.tabs.reload).toHaveBeenCalledTimes(scenario==='safe'?1:0);
    expect(f.chrome.tabs.create).not.toHaveBeenCalled();
    expect(f.fetcher.mock.calls.filter(([url])=>url.endsWith('/repairs/claim'))).toHaveLength(['safe','changed'].includes(scenario)?1:0);
  });
  it.each(['unique-discarded','duplicate','sending','navigated','frozen','healthy'])('wakes only a unique discarded queued Gemini tab (%s)',async scenario=>{
    const f=fixture();
    f.tabs.set(1,{id:1,url:gem,status:scenario==='healthy'?'complete':'unloaded',discarded:scenario!=='healthy',frozen:scenario==='frozen'});
    if(scenario==='duplicate')f.tabs.set(2,{id:2,url:gem,status:'unloaded',discarded:true});
    if(scenario==='navigated')f.chrome.tabs.get.mockResolvedValue({...f.tabs.get(1),url:'https://gemini.google.com/app/another12345'});
    f.payload.inputs=[{id:INPUT,provider:'gemini',conversationId:G}];
    f.payload.inputOpeningIds=[INPUT];
    f.payload.inputSendingIds=scenario==='sending'?[INPUT]:[];
    await f.addon.pump();
    await f.addon.pump();
    expect(f.chrome.tabs.reload).toHaveBeenCalledTimes(scenario==='unique-discarded'?1:0);
    expect(f.chrome.tabs.create).not.toHaveBeenCalled();
  });
  it.each(['chat','opening'])('does not replace a %s while its exact tab is navigating away',async kind=>{
    const f=fixture(); await f.addon.pump();
    const row={id:INPUT,provider:'gemini',conversationId:kind==='chat'?G:null};
    const url=kind==='chat'?gem:'https://gemini.google.com/app?cos-input='+INPUT;
    const tab={id:1,url,pendingUrl:other,status:'loading'};f.tabs.set(1,tab);
    await f.addon.deliver(row,[tab],true);
    expect(f.chrome.tabs.create).not.toHaveBeenCalled();
    expect(f.chrome.tabs.update).not.toHaveBeenCalled();
  });
  it('rechecks tab occupancy after persisting an opening election before creating a tab',async()=>{
    const f=fixture();await f.addon.pump();
    const original=f.chrome.storage.local.set.getMockImplementation();
    f.chrome.storage.local.set.mockImplementation(async(v:any)=>{
      await original(v);
      if(v.geminiOpeningElections?.[INPUT]?.stage==='creating')f.tabs.set(1,{id:1,url:gem,status:'loading'});
    });
    await f.addon.deliver({id:INPUT,provider:'gemini',conversationId:G},[],true);
    expect(f.chrome.tabs.create).not.toHaveBeenCalled();
    expect(f.tabs.size).toBe(1);
    await f.addon.deliver({id:INPUT,provider:'gemini',conversationId:G},[...f.tabs.values()],true);
    expect(f.local.geminiOpeningElections[INPUT]).toEqual({tab:1,stage:'ready'});
  });
  it('does not create on an unknown fresh inventory and may retry an unspent election',async()=>{
    const f=fixture();await f.addon.pump();
    const row={id:INPUT,provider:'gemini',conversationId:null};
    f.chrome.tabs.query.mockRejectedValueOnce(new Error('inventory unavailable'));
    await f.addon.deliver(row,[],true);
    expect(f.chrome.tabs.create).not.toHaveBeenCalled();
    expect(f.local.geminiOpeningElections[INPUT]).toBeUndefined();
    await f.addon.deliver(row,[],true);
    expect(f.chrome.tabs.create).toHaveBeenCalledTimes(1);
  });
  it('does not navigate a borrowed home if an exact opening appeared during its proof',async()=>{
    const f=fixture(),home='https://gemini.google.com/app',target=home+'?cos-input='+INPUT;
    const tab={id:1,url:home,status:'complete'};f.tabs.set(1,tab);
    await f.reg(1);await f.addon.pump();
    f.chrome.tabs.sendMessage.mockImplementation(async(_id:number,msg:any)=>{
      if(msg.type==='clf-gemini-reuse-home'){
        f.tabs.set(2,{id:2,url:target,status:'loading'});return {safe:true};
      }
      return {ok:true};
    });
    await f.addon.deliver({id:INPUT,provider:'gemini',conversationId:null},[tab],true);
    expect(f.chrome.tabs.update).not.toHaveBeenCalled();
    expect(f.chrome.tabs.create).not.toHaveBeenCalled();
    expect(f.tabs.get(1).url).toBe(home);
    await f.addon.deliver({id:INPUT,provider:'gemini',conversationId:null},[...f.tabs.values()],true);
    expect(f.local.geminiOpeningElections[INPUT]).toEqual({tab:2,stage:'ready'});
  });
  it.each(['one-chat','two-chats','one-opening','duplicate-opening'])('checks send custody for %s',async scenario=>{
    const f=fixture(), opening='https://gemini.google.com/app?cos-input='+INPUT;
    const url=scenario.includes('opening')?opening:gem;
    f.tabs.set(1,{id:1,url,status:'complete'});
    if(scenario==='two-chats')f.tabs.set(2,{id:2,url:'https://gemini.google.com/app/another12345',status:'complete'});
    if(scenario==='duplicate-opening')f.tabs.set(2,{id:2,url,status:'complete'});
    await f.reg(1);
    vi.stubGlobal('chrome',f.chrome);
    try {
      const result=await new Promise<any>(resolve=>f.addon.message({type:'gemini_send_guard',navigationEpoch:1,inputId:INPUT,conversationId:scenario.includes('opening')?null:G,owner:'owner'},{id:'addon',tab:{id:1},documentId:'doc-1',frameId:0,url},resolve));
      expect(result.ok).toBe(scenario!=='duplicate-opening');
    } finally {vi.unstubAllGlobals();}
  });
  it('refuses a send guard if a second tab shows the same Gemini chat',async()=>{
    const f=fixture();f.tabs.set(1,{id:1,url:gem,status:'complete'});f.tabs.set(2,{id:2,url:gem,status:'complete'});
    await f.reg(1);
    vi.stubGlobal('chrome',f.chrome);
    try {
      const result=await new Promise<any>(resolve=>f.addon.message({type:'gemini_send_guard',navigationEpoch:1,inputId:INPUT,conversationId:G,owner:'owner'},{id:'addon',tab:{id:1},documentId:'doc-1',frameId:0,url:gem},resolve));
      expect(result).toMatchObject({ok:false,error:'gemini_duplicate_tabs'});
    } finally {vi.unstubAllGlobals();}
  });
  it('retires an in-flight document when a tab navigates A to B to A',async()=>{
    const f=fixture();f.tabs.set(1,{id:1,url:gem,status:'complete'});f.addon.start();
    await f.addon.pump();await f.reg(1,'same-doc');
    let release!:()=>void, started!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const reached=new Promise<void>(resolve=>{started=resolve;});
    f.fetcher.mockImplementation(async(url:string)=>{
      if(url.startsWith('chrome-extension'))return {text:async()=> '123456789abc'} as any;
      if(url.endsWith('/provider-tool/step')){started();await gate;return {ok:true,status:200,json:async()=>({ok:true})} as any;}
      return {ok:true,status:200,json:async()=>url.endsWith('/hello')?{app:'chat-on-steroids',bridge:15,geminiAddonProtocol:1}:f.payload} as any;
    });
    vi.stubGlobal('chrome',f.chrome);
    try {
      const step=new Promise<any>(resolve=>f.addon.message({type:'gemini_tool_step',navigationEpoch:1,action:'dispatch',conversationId:G,inputId:INPUT,turnId:'turn-old',owner:'owner',callId:'call-old'},{id:'addon',tab:{id:1},documentId:'same-doc',frameId:0,url:gem},resolve));
      await reached;
      const onUpdated=f.chrome.tabs.onUpdated.addListener.mock.calls[0]?.[0];
      if(onUpdated){onUpdated(1,{url:'https://gemini.google.com/app/another12345'});onUpdated(1,{url:gem});}
      await f.reg(1,'same-doc');
      release();
      expect(onUpdated).toBeTypeOf('function');
      expect(await step).toMatchObject({ok:false,error:'stale_document'});
    } finally { release();vi.unstubAllGlobals(); }
  });
  it('allows a replacement document to retire an outstanding tool transport before its reply',async()=>{
    const f=fixture(); f.tabs.set(1,{id:1,url:gem,status:'complete'});
    await f.reg(1,'old');
    let release!:()=>void, started!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const reached=new Promise<void>(resolve=>{started=resolve;});
    f.fetcher.mockImplementation(async(url:string)=>{
      if(url.startsWith('chrome-extension'))return {text:async()=> '123456789abc'} as any;
      if(url.endsWith('/provider-tool/step')){started();await gate;return {ok:true,status:200,json:async()=>({ok:true})} as any;}
      return {ok:true,status:200,json:async()=>url.endsWith('/hello')?{app:'chat-on-steroids',bridge:15,geminiAddonProtocol:1}:f.payload} as any;
    });
    vi.stubGlobal('chrome',f.chrome);
    try {
      const step=new Promise<any>(resolve=>f.addon.message({type:'gemini_tool_step',navigationEpoch:1,action:'dispatch',conversationId:G,inputId:INPUT,turnId:'turn-old',owner:'owner',callId:'call-old'},{id:'addon',tab:{id:1},documentId:'old',frameId:0,url:gem},resolve));
      await reached;
      const registration=f.reg(1,'new');
      const early=await Promise.race([registration.then(()=>true),new Promise<boolean>(resolve=>setTimeout(()=>resolve(false),50))]);
      release();
      await registration;
      expect(early).toBe(true);
      expect(await step).toMatchObject({ok:false,error:'stale_document'});
    } finally { release();vi.unstubAllGlobals(); }
  });
  it('releases its debugger lease when disconnected',async()=>{
    const f=fixture();
    f.tabs.set(1,{id:1,url:gem,status:'complete'});
    f.payload.conversations=[{conversationId:G,generating:true}];
    await f.addon.pump();
    expect(f.chrome.debugger.attach).toHaveBeenCalledTimes(1);
    const result=await new Promise<any>(resolve=>f.addon.message({type:'disconnect'},{id:'addon'},resolve));
    expect(result).toMatchObject({ok:true});
    expect(f.chrome.debugger.detach).toHaveBeenCalledWith({tabId:1});
  });
  it('releases its debugger lease when the COS status cannot be reached',async()=>{
    const f=fixture();
    f.tabs.set(1,{id:1,url:gem,status:'complete'});
    f.payload.conversations=[{conversationId:G,generating:true}];
    await f.addon.pump();
    expect(f.chrome.debugger.attach).toHaveBeenCalledTimes(1);
    f.fetcher.mockRejectedValue(new Error('offline'));
    await f.addon.pump();
    expect(f.chrome.debugger.detach).toHaveBeenCalledWith({tabId:1});
  });
  it('does not reacquire a stale rendering lease after disconnect during a status pass',async()=>{
    const f=fixture();
    f.tabs.set(1,{id:1,url:gem,status:'complete'});
    f.payload.conversations=[{conversationId:G,generating:true}];
    let queries=0, release!:()=>void, reached!:()=>void;
    const waiting=new Promise<void>(resolve=>{release=resolve;});
    const blocked=new Promise<void>(resolve=>{reached=resolve;});
    f.chrome.tabs.query.mockImplementation(async()=>{
      if(++queries===2){reached();await waiting;}
      return [...f.tabs.values()];
    });
    const pump=f.addon.pump();
    await blocked;
    const result=await new Promise<any>(resolve=>f.addon.message({type:'disconnect'},{id:'addon'},resolve));
    expect(result).toMatchObject({ok:true});
    release();
    await pump;
    expect(f.chrome.debugger.attach).not.toHaveBeenCalled();
  });
  it.each(['idle','discarded-other','queued-not-sending','busy','sending','missing','already-offered'])('reloads independently only with idle proof (%s)',async scenario=>{
    const f=fixture();
    if(scenario==='already-offered')f.local.cosGeminiAddon.lastReloadOffer='aaaaaaaaaaaa';
    f.tabs.set(1,{id:1,url:gem,status:'complete'});
    if(scenario==='discarded-other')f.tabs.set(2,{id:2,url:'https://gemini.google.com/app/another12345',status:'unloaded',discarded:true});
    await f.reg(1);
    await f.addon.pump();
    f.payload.extensionUpdate={build:'aaaaaaaaaaaa',busy:false};
    if(scenario==='sending')f.payload.inputSendingIds=[INPUT];
    if(scenario==='queued-not-sending')f.payload.inputOpeningIds=[INPUT];
    f.chrome.tabs.sendMessage.mockImplementation(async()=>scenario==='missing'?null:{ok:true,busy:scenario==='busy',deliveryUnsafe:scenario==='busy'});
    f.fetcher.mockImplementation(async(url:string)=>url.startsWith('chrome-extension')?{text:async()=> '123456789abc'} as any:{ok:true,status:200,json:async()=>url.endsWith('/hello')?{app:'chat-on-steroids',bridge:15,geminiAddonProtocol:1}:url.endsWith('/gemini/update')?{ready:true,build:'aaaaaaaaaaaa'}:f.payload} as any);
    await f.addon.pump();
    expect(f.chrome.runtime.reload).toHaveBeenCalledTimes(['idle','discarded-other','queued-not-sending'].includes(scenario)?1:0);
  });
  it('accepts only exact Gemini origins and never opens another provider input, including fresh openings',async()=>{
    const f=fixture(); await f.addon.pump();
    expect(isGeminiUrl(other)).toBe(false);expect(geminiConversationFromUrl(gem)).toBe(G);
    expect(geminiConversationFromUrl('https://gemini.google.com.evil.example/app/aabbccddeeff0011')).toBeNull();
    await f.addon.deliver({id:INPUT,provider:'chatgpt',conversationId:null},[],false);
    expect(f.chrome.tabs.create).not.toHaveBeenCalled();
    expect((await f.addon.call('/project-create')).status).toBe(403);
    await f.addon.deliver({id:INPUT,provider:'gemini',conversationId:null},[],false);
    expect(f.chrome.tabs.create).toHaveBeenCalledTimes(1);
    expect(f.chrome.tabs.create.mock.calls[0][0].url).toContain('https://gemini.google.com/app?cos-input=');
    await f.addon.deliver({id:INPUT,provider:'gemini',conversationId:null},[...f.tabs.values()],false);
    expect(f.chrome.tabs.create).toHaveBeenCalledTimes(1);
    const req=f.fetcher.mock.calls.find(([url])=>url.endsWith('/status'));
    expect(req?.[1].headers['x-extension-provider']).toBe('gemini');
    expect(JSON.parse(req?.[1].body).openConversations).toEqual([]);
  });
  it('stages a long opening on its elected document only, and refuses a mismatched artifact before native upload',async()=>{
    const f=fixture(),home='https://gemini.google.com/app?cos-input='+INPUT;
    f.tabs.set(81,{id:81,url:home,status:'complete'});
    await f.reg(81);
    f.chrome.tabs.sendMessage.mockImplementation(async()=>({safe:true}));
    f.fetcher.mockImplementation(async(url:string)=>url.startsWith('chrome-extension')?{text:async()=> '123456789abc'} as any:{ok:true,status:200,json:async()=>url.endsWith('/hello')?{app:'chat-on-steroids',bridge:15,geminiAddonProtocol:1}:url.endsWith('/input/stage-prompt')?{digest:'b'.repeat(64),filename:'other.txt',file:'wrong.txt'}:f.payload} as any);
    const send=(inputId=INPUT)=>new Promise<any>(resolve=>f.addon.message({type:'gemini_upload_result',kind:'input',navigationEpoch:1,inputId,conversationId:null,owner:'owner',digest:'a'.repeat(64),filename:'expected.txt',file:'caller-controlled.txt'},{id:'addon',tab:{id:81},documentId:'doc-1',frameId:0,url:home},resolve));
    // The production handler runs in Chrome's extension global; the VM-like
    // addon fixture injects its chrome object separately.
    vi.stubGlobal('chrome',f.chrome);
    try {
      expect(await send('87654321-1234-1234-1234-123456789012')).toMatchObject({ok:false,error:'wrong_opening'});
      expect(await send()).toMatchObject({ok:false,error:'gemini_prompt_stage_failed'});
      const stage=f.fetcher.mock.calls.filter(([url])=>url.endsWith('/input/stage-prompt'));
      expect(stage).toHaveLength(1);
      expect(JSON.parse(stage[0]![1].body)).toEqual({id:INPUT,conversationId:null,owner:'owner'});
      expect(f.chrome.debugger.sendCommand).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it.each(['wrong-source','wrong-order','wrong-text-digest','missing-image'])('rejects an unverified native MCP image manifest before CDP (%s)',async scenario=>{
    const f=fixture();
    f.tabs.set(81,{id:81,url:gem,status:'complete'});
    await f.reg(81);
    const names=['expected.txt','expected-image-1.png'];
    const artifacts=names.map((filename,index)=>({filename,file:'staged-'+filename,digest:(index?'c':'b').repeat(64)}));
    const received=scenario==='wrong-order'?[artifacts[1],artifacts[0]]:scenario==='missing-image'?artifacts.slice(0,1):artifacts;
    f.chrome.tabs.sendMessage.mockImplementation(async()=>({safe:true}));
    f.fetcher.mockImplementation(async(url:string)=>url.startsWith('chrome-extension')?{text:async()=> '123456789abc'} as any:{ok:true,status:200,json:async()=>url.endsWith('/hello')?{app:'chat-on-steroids',bridge:15,geminiAddonProtocol:1}:url.endsWith('/provider-tool/step')?{
      filename:names[0],file:artifacts[0]!.file,digest:(scenario==='wrong-text-digest'?'d':'b').repeat(64),
      sourceDigest:(scenario==='wrong-source'?'e':'a').repeat(64),artifacts:received
    }:f.payload} as any);
    vi.stubGlobal('chrome',f.chrome);
    try {
      const result=await new Promise<any>(resolve=>f.addon.message({type:'gemini_upload_result',kind:'result-files',navigationEpoch:1,inputId:INPUT,conversationId:G,turnId:'turn1',callIds:['call1'],owner:'owner',digest:'a'.repeat(64),filename:names[0],filenames:names,count:2},{id:'addon',tab:{id:81},documentId:'doc-1',frameId:0,url:gem},resolve));
      expect(result).toMatchObject({ok:false,error:'gemini_attachment_stage_failed'});
      expect(f.chrome.debugger.sendCommand).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it.each(['safe','draft','pinned','navigated','duplicate','wrong-document','wrong-chat'])('retires only a proven Gemini helper (%s)',async scenario=>{
    const f=fixture(); const tab={id:33,url:gem,status:'complete',pinned:scenario==='pinned'};f.tabs.set(33,tab);
    expect(await f.reg(33)).toMatchObject({ok:true});
    const row={id:INPUT,provider:'gemini',conversationId:G,lifetime:'temporary-planner',owner:'owner',close:true};
    const candidate=[tab];if(scenario==='duplicate')candidate.push({...tab,id:34});
    f.chrome.tabs.sendMessage.mockImplementation(async(_id:number,msg:any)=>{if(msg.type==='clf-gemini-driver-ping')return {ok:true};if(scenario==='navigated')f.tabs.set(33,{...tab,url:other});if(scenario==='wrong-document')await f.reg(33,'doc-2');return {safe:scenario!=='draft',conversationId:scenario==='wrong-chat'?'gemini-other1234':G};});
    await f.addon.closeTerminal(row,candidate);
    expect(f.chrome.tabs.remove).toHaveBeenCalledTimes(scenario==='safe'?1:0);
  });
  it.each(['healthy','loading','discarded','navigated','missing'])('injects an already-open Gemini driver only when safe (%s)',async scenario=>{
    const f=fixture(),tab={id:71,url:gem,status:scenario==='loading'?'loading':'complete',discarded:scenario==='discarded'};f.tabs.set(71,tab);
    f.chrome.tabs.sendMessage.mockImplementation(async()=>{if(scenario==='navigated')f.tabs.set(71,{...tab,url:other});return scenario==='healthy'?{ok:true}:null;});
    await f.addon.ensureDriver(tab);
    expect(f.chrome.scripting.executeScript).toHaveBeenCalledTimes(scenario==='missing'?1:0);
  });
  it('keeps a new document lease and rejects a late document from the same tab or a foreign page',async()=>{
    const f=fixture();f.tabs.set(4,{id:4,url:gem,status:'complete'});expect(await f.reg(4,'old')).toMatchObject({ok:true});expect(await f.reg(4,'new')).toMatchObject({ok:true});expect(await f.reg(4,'old')).toMatchObject({ok:false});
    f.tabs.set(5,{id:5,url:other,status:'complete'});expect(await f.reg(5,'foreign')).toMatchObject({ok:false});
  });
  it.each(['same-document','wrong-proof','pending-navigation','foreign-origin'])('requires exact active document proof across Gemini SPA navigation (%s)',async scenario=>{
    const f=fixture(),home='https://gemini.google.com/app?cos-input='+INPUT;
    f.tabs.set(81,{id:81,url:home,status:'complete'});
    expect(await f.reg(81,'same-doc',home)).toMatchObject({ok:true});
    f.tabs.set(81,{id:81,url:gem,status:'complete',pendingUrl:scenario==='pending-navigation'?other:undefined});
    f.chrome.tabs.sendMessage.mockImplementation(async()=>({ok:true,documentUrl:scenario==='wrong-proof'?home:gem}));
    const response=await new Promise<any>(resolve=>f.addon.message({type:'register_document',navigationEpoch:1,url:gem},{id:'addon',tab:{id:81},documentId:'same-doc',frameId:0,url:scenario==='foreign-origin'?other:home},resolve));
    expect(response.ok).toBe(scenario==='same-document');
    if(scenario==='same-document')expect(f.chrome.tabs.sendMessage).toHaveBeenCalledWith(81,{type:'clf-gemini-driver-ping'},{documentId:'same-doc'});
  });
  it('does not ask an unrelated installed COS to pair',async()=>{
    const f=fixture();f.fetcher.mockImplementation(async(url:string)=>url.startsWith('chrome-extension')?{text:async()=>''} as any:{ok:true,json:async()=>({app:'chat-on-steroids',bridge:15})} as any);
    expect(await f.addon.pair()).toMatchObject({ok:false,error:'app_not_found'});
    expect(f.fetcher.mock.calls.some(([url])=>url.endsWith('/pair'))).toBe(false);
  });
});
