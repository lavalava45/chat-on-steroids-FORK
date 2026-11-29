// Run with this repository's Electron binary after npm run build. No provider/account.
const {app, BrowserWindow, shell} = require('electron');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const root = path.resolve(__dirname, '..');
const output = path.resolve(process.env.PR2296_PROOF_OUTPUT || path.join(root, '.tmp', 'pr2296-proof'));
fs.mkdirSync(output, {recursive:true});
const requiredImages = ['before-failure','after-objective-failure','after-repeated-master-off','retry-editor-off'];
// Never let a previous run's artifacts satisfy a new run's assertions.
for (const name of [...requiredImages.map(n=>n+'.png'),'proof-result.txt','app-log-excerpt.txt']) {
  assert.ok(!fs.existsSync(path.join(output,name)), 'Use a fresh output directory: '+name);
}
const profile = fs.mkdtempSync(path.join(output, 'profile-'));
for (const key of ['appData','userData','sessionData','logs','crashDumps','home','temp']) {
  const p = path.join(profile, key); fs.mkdirSync(p, {recursive:true}); app.setPath(key,p);
}
app.setAppPath(root);
app.setName('COS PR2296 isolated proof');
process.env.CLF_BRIDGE_PORTS = '0';
for (const key of ['APPDATA','LOCALAPPDATA','USERPROFILE','HOME','TEMP','TMP']) process.env[key] = profile;
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE localhost');
// Safety boundary only: refuse opening any external browser from the fixture.
shell.openExternal = async () => { throw Error('External navigation prohibited in proof'); };
for (const key of ['spawn','execFile','spawnSync','execFileSync']) {
  const real = cp[key]; cp[key] = function(file,...args) {
    if (/(?:^|[\\/])(?:chrome|msedge|firefox|brave)(?:\.exe)?$/i.test(String(file))) throw Error('External browser prohibited in proof');
    return real.call(this,file,...args);
  };
}
const {defaultConfig} = require(path.join(root,'scripts/fixtures/app-defaults.cjs'));
const config = defaultConfig();
Object.assign(config.ui,{autoConnect:false,autoRefreshPlugins:false,autoRefreshPluginsAsked:true,autoContinue:false,backgroundChats:false,chatBrowser:'chrome',keepAwake:false,keepScreenAwake:false,turnNotifications:false,sounds:false,tourDone:true,lastSeenVersion:'2.1.56',language:'en',minimizeToTray:false});
config.multiAgent.enabled=false; config.compaction.auto=false; config.controlApi.enabled=false; config.goal.enabled=false; config.readOnly=true;
for (const k of Object.keys(config.capabilities)) config.capabilities[k]=false;
const data = app.getPath('userData');
fs.writeFileSync(path.join(data,'config.json'),JSON.stringify(config));
const state = path.join(data,'state');
const chat = 'cafe0022-0000-4000-8000-000000000322';
const ledger = (name) => JSON.parse(fs.readFileSync(path.join(state,name+'.json'),'utf8'));
const row = () => ledger('goal-switches').switches.find(r=>r.conversationId===chat);
const objective = () => ledger('goal-objectives').objectives.find(r=>r.conversationId===chat)?.objective;
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const wait = async (fn,label) => {const until=Date.now()+45000; let last; do {try {last=await fn(); if(last) return last;} catch(e){last=e.message;} await sleep(100);} while(Date.now()<until); throw Error('Timed out: '+label+' ('+String(last)+')');};
const report = [];
const note = (s) => {report.push(s); console.log(s); fs.writeFileSync(path.join(output,'proof-result.txt'),report.join('\n')+'\n');};
let token, base;
async function http(method,url,body) {
  const headers={'x-extension-protocol':'15','x-extension-version':'2.1.56'};
  if(token) headers.authorization='Bearer '+token;
  if(body!==undefined) headers['content-type']='application/json';
  const r=await fetch(base+url,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
  return {status:r.status,body:await r.json()};
}
const save=(text)=>http('POST','/goal/objective',{conversationId:chat,text,mode:'goal'});
const view=async()=>{const r=await http('GET','/activity?conversationId='+chat); assert.equal(r.status,200);return r.body.goal;};
const off=async()=>{const v=await view();assert.equal(v.enabled,false);assert.equal(v.own,true);assert.equal(v.objectiveSavePending,true);return v;};
let fault=null;
const rename=fsp.rename.bind(fsp);
fsp.rename=async(from,to)=>{
  if(fault && path.resolve(String(to))===path.join(state,fault.name+'.json') && ++fault.count===fault.nth){
    fault.hit=true; const e=new Error('Controlled isolated rename failure');e.code='EACCES';throw e;
  }
  return rename(from,to);
};
const inject=(name,nth=1)=>fault={name,nth,count:0,hit:false};
const checkFault=()=>{assert.equal(fault.hit,true);fault=null;};
const sameReply=(before,after)=>{
  assert.ok(before && after,'Both reply records must exist');
  assert.ok(typeof before.replyId==='string' && before.replyId.length>0,'Original replyId must be nonempty');
  assert.equal(after.replyId,before.replyId,'Reply identity changed');
  assert.deepEqual(after,before,'Previously accepted reply row changed');
};
const assertPNG=(bytes)=>{
  assert.ok(bytes.length>24,'Screenshot is empty or truncated');
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a','Not a PNG');
  assert.ok(bytes.readUInt32BE(16)>0 && bytes.readUInt32BE(20)>0,'Screenshot has no dimensions');
};
async function proof(){
  const log=path.join(data,'app.log');
  const port=await wait(()=>/bridge listening on 127\.0\.0\.1:(\d+)/.exec(fs.readFileSync(log,'utf8'))?.[1],'isolated bridge');
  base='http://127.0.0.1:'+port;
  const pair=await http('POST','/pair',{});assert.equal(pair.status,200);token=pair.body.token;assert.ok(token);
  note('Production Electron main process and loopback bridge started in fresh isolated profile.');
  const win=await wait(()=>BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()&&w.webContents.getURL().includes('index.html')),'production renderer');
  const js=(code)=>win.webContents.executeJavaScript(code);
  await wait(()=>js('!!window.api && !!document.getElementById("sessionObjective")'),'preload');
  const now=Date.now();
  const events=await http('POST','/events',{conversationId:chat,events:[{kind:'user_message',time:now,text:'Synthetic proof task',messageId:'proof-user'}]});assert.equal(events.status,200);
  // Read the recorded fixture's actual durable session ID; the sidebar catalog may filter a new, idle chat.
  const sessionId=await wait(()=>{for(const dir of fs.readdirSync(path.join(data,'sessions'))){try{const m=JSON.parse(fs.readFileSync(path.join(data,'sessions',dir,'meta.json'),'utf8'));if(m.conversationId===chat)return m.id;}catch{}}},'recorded synthetic session');
  const ipc=async(code)=>{const r=await js(code);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
  const controls=()=>ipc('window.api.getSessionControls('+JSON.stringify(sessionId)+')');
  const master=async(enabled)=>{const s=await ipc('window.api.getState()');const before=s.config;const after={...before,goal:{...before.goal,enabled}};await ipc('window.api.saveSettings('+JSON.stringify(after)+','+JSON.stringify(before)+')');};
  const select=async()=>{const selector='#sessionList [data-id="'+sessionId+'"]';await wait(()=>js('!!document.querySelector('+JSON.stringify(selector)+')'),'sidebar row');win.webContents.send('session:write',sessionId);await wait(()=>js('document.getElementById("sessionObjective").dataset.sessionId==='+JSON.stringify(sessionId)),'selected session');};
  const captured=new Set();
  const writeCapture=async(name,visible)=>{
    await sleep(400);
    assert.equal(await visible(),true,'UI changed before capture: '+name);
    const img=await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
    assert.ok(!img.isEmpty(),'Empty screenshot: '+name);
    const bytes=img.toPNG();assertPNG(bytes);
    assert.equal(await visible(),true,'UI changed during capture: '+name);
    const filename=path.join(output,name+'.png');
    fs.writeFileSync(filename,bytes,{flag:'wx'});
    assert.deepEqual(fs.readFileSync(filename),bytes,'Screenshot was not saved intact');
    captured.add(name);
  };
  const capture=async(name,expected)=>{
    await select();
    await wait(()=>js('document.getElementById("chatAutomation").value==='+JSON.stringify(expected)),'painted mode '+expected);
    await js('(()=>{const d=document.getElementById("composerSettings");if(d.open)d.querySelector("summary").click();d.querySelector("summary").click();})()');
    const visible=()=>js('document.querySelectorAll("#automationSwitch [aria-checked=true]").length===1 && document.querySelector("#automationSwitch [aria-checked=true]")?.dataset.mode==='+JSON.stringify(expected)+' && document.getElementById("automationSwitch").checkVisibility() && document.getElementById("composerModeLabel").textContent.trim()==='+JSON.stringify(expected==='goal'?'Goal':'Normal'));
    await wait(visible,'visible mode '+expected);
    await writeCapture(name,visible);
    await js('document.getElementById("composerSettings").querySelector("summary").click()');
    note('Production UI capture: '+name+'; visible selected mode='+expected+'; PNG verified.');
  };
  assert.equal((await save('Original synthetic objective')).status,200);assert.equal(objective(),'Original synthetic objective');assert.equal(row().enabled,true);assert.equal((await controls()).automation,'goal');
  note('Initial named Goal: HTTP 200, objective and enabled switch persisted; real IPC reports Goal.');
  await capture('before-failure','goal');
  inject('goal-objectives');const rejected=await save('Rejected synthetic objective');checkFault();assert.equal(rejected.status,503);assert.equal(rejected.body.error,'goal_objective_not_durable');assert.equal(objective(),'Original synthetic objective');assert.equal(row().enabled,false);assert.equal((await off()).objective,'Original synthetic objective');assert.equal((await controls()).automation,'off');
  note('Objective rename EACCES: HTTP 503 goal_objective_not_durable; prior objective unchanged on disk and bridge; real IPC Off.');
  await capture('after-objective-failure','off');
  const ok=await ipc('window.api.setSessionObjective('+JSON.stringify(sessionId)+',"Retried synthetic objective","goal")');assert.equal(ok.automation,'goal');assert.equal(objective(),'Retried synthetic objective');assert.equal(row().enabled,true);assert.equal('pendingObjective' in row(),false);
  note('Explicit named retry via production preload/IPC: Goal enabled; retried objective persisted; fence removed.');
  // Record a real, synthetic finished turn to make the production reply ledger non-empty.
  const t=Date.now();const final=await http('POST','/events',{conversationId:chat,events:[
    {kind:'turn_start',time:t,turnId:'proof-turn'},
    {kind:'turn_end',time:t+1,turnId:'proof-turn',outcome:'completed'},
    {kind:'assistant_message',time:t+2,messageId:'proof-final',turnId:'proof-turn',text:'Synthetic finished answer.',state:'final',final:true,goalEligible:true,activeNow:true}
  ]});assert.equal(final.status,200);
  const reply=()=>ledger('goal-replies').replies.find(r=>r.conversationId===chat);
  await wait(()=>reply()?.state==='pending','durable synthetic reply obligation');
  note('Production bridge recorded synthetic completed turn; durable pending reply exists.');
  const previousReply=reply();
  inject('goal-replies');const rejectedReply=await save('Synthetic reply-ledger failure objective');checkFault();assert.equal(rejectedReply.status,503);assert.equal(rejectedReply.body.error,'goal_ticket_not_durable');assert.equal(objective(),'Synthetic reply-ledger failure objective');await off();assert.equal((await controls()).automation,'off');sameReply(previousReply,reply());
  note('Reply-ledger rename EACCES: HTTP 503 goal_ticket_not_durable; original replyId and entire accepted reply row unchanged, new objective durable, automation stays Off.');
  assert.equal((await save('Synthetic reply-ledger retry')).status,200);assert.equal(row().enabled,true);assert.equal('pendingObjective' in row(),false);assert.equal(reply().state,'pending');
  note('Explicit retry durably accepts reply obligation and only then enables Goal.');
  // Fail only the final switch rename: the objective itself must already be committed.
  await master(true);
  inject('goal-switches',2);const partial=await save('Partially accepted synthetic objective');checkFault();assert.equal(partial.status,503);assert.equal(partial.body.error,'goal_switch_not_durable');assert.equal(objective(),'Partially accepted synthetic objective');await off();assert.equal(row().enabled,false);
  note('Final switch rename EACCES: HTTP 503 goal_switch_not_durable; new objective durable but automation Off.');
  await master(false);await wait(()=>row().pendingObjective===null,'first master Off durable fence');await off();
  await master(true);await off();await master(false);await wait(()=>row().pendingObjective===null && row().enabled===false,'second master Off durable fence');await off();assert.equal((await controls()).automation,'off');
  note('Master Off / On / Off through real settings IPC: pendingObjective=null remains durable; bridge and IPC stay Off despite saved text.');
  const attempted=await http('POST','/settings',{conversationId:chat,goal:true});assert.equal(attempted.status,200);await off();
  note('Ordinary per-chat On cannot clear the fence.');
  await capture('after-repeated-master-off','off');
  // Exercise the existing renderer's actual Goal button, then its adjacent Edit task pencil.
  const refusalCount=()=>fs.readFileSync(log,'utf8').split('remains Off until its named objective is saved again').length-1;
  const beforeClick=refusalCount();
  const openModeMenu=()=>js('(()=>{const d=document.getElementById("composerSettings");if(d.open)d.querySelector("summary").click();d.querySelector("summary").click();})()');
  await openModeMenu();
  await wait(()=>js('document.querySelector("#automationSwitch [data-mode=goal]").checkVisibility() && !document.querySelector("#automationSwitch [data-mode=goal]").disabled'),'visible Goal button');
  await js('document.querySelector("#automationSwitch [data-mode=goal]").click()');
  await wait(()=>refusalCount()>beforeClick,'actual UI Goal On refusal log');
  await wait(()=>js('document.getElementById("chatAutomation").value==="off" && !document.getElementById("chatAutomation").disabled'),'Goal click returns to Normal');
  await off();
  await openModeMenu();
  await wait(()=>js('document.querySelector("#automationSwitch [data-edit-mode=goal]").checkVisibility() && !document.querySelector("#automationSwitch [data-edit-mode=goal]").disabled'),'visible Edit task pencil');
  await js('document.querySelector("#automationSwitch [data-edit-mode=goal]").click()');
  const retryVisible=()=>js('(()=>{const box=document.getElementById("sessionObjective"),save=document.getElementById("saveSessionObjective");return document.getElementById("composerModeLabel").textContent.trim()==="Normal" && document.getElementById("chatAutomation").value==="off" && document.getElementById("sessionObjectiveMode").value==="goal" && box.value==="Partially accepted synthetic objective" && box.checkVisibility() && save.checkVisibility() && !save.disabled && save.textContent.trim()==="Save task";})()');
  await wait(retryVisible,'Normal with visible enabled Save task for unchanged objective');
  await writeCapture('retry-editor-off',retryVisible);
  note('Production UI: ordinary Goal On returns to Normal; Goal pencil opens the unchanged saved task with a visible enabled Save task button while automation stays Off.');
  await off();
  await js('document.getElementById("saveSessionObjective").click()');
  await wait(()=>row().enabled===true && !('pendingObjective' in row()),'actual UI retry durable acceptance');
  assert.equal(objective(),'Partially accepted synthetic objective');assert.equal((await controls()).automation,'goal');
  await wait(()=>js('document.getElementById("composerModeLabel").textContent.trim()==="Goal"'),'UI Goal after retry');
  note('Final explicit retry by actual Save task button without retyping: unchanged objective durable, Goal enabled, fence removed.');
  // Exercise the real normal Compact & Resume wire protocol with a synthetic browser.
  // The exact legacy shadow-repair path is separately exercised by the HTTP integration tests.
  const source='cafe0022-0000-4000-8000-000000000323', dest='cafe0022-0000-4000-8000-000000000324';
  const task='Synthetic interrupted resume task';
  const switchFor=id=>ledger('goal-switches').switches.find(r=>r.conversationId===id);
  const textFor=id=>ledger('goal-objectives').objectives.find(r=>r.conversationId===id)?.objective;
  const feedFor=async id=>{const r=await http('GET','/activity?conversationId='+id);assert.equal(r.status,200);return r.body.goal;};
  assert.equal((await http('POST','/events',{conversationId:source,events:[{kind:'user_message',time:Date.now(),text:'Synthetic compact source',messageId:'resume-source-user'}]})).status,200);
  inject('goal-switches',2);
  const sourceSave=await http('POST','/goal/objective',{conversationId:source,text:task,mode:'goal'});checkFault();
  assert.equal(sourceSave.status,503);assert.equal(sourceSave.body.error,'goal_switch_not_durable');assert.equal(textFor(source),task);assert.equal((await feedFor(source)).enabled,false);
  assert.equal((await http('POST','/settings',{conversationId:dest,loop:true})).status,200);
  assert.equal(switchFor(dest).enabled,true);assert.equal(textFor(dest),undefined);
  const filed=await http('POST','/compact',{conversationId:source});assert.equal(filed.status,202,JSON.stringify(filed.body));assert.ok(filed.body.token);
  const brief=fs.readFileSync(path.join(root,'test/helpers.ts'),'utf8').split('export const SAMPLE_BRIEF = [')[1].split('].join(')[0].split(/\r?\n/).map(l=>l.trim()).filter(l=>l.startsWith("'")).map(l=>l.slice(1,l.lastIndexOf("'"))).join('\n');
  const stored=await http('POST','/compact',{conversationId:source,token:filed.body.token,summary:brief});assert.equal(stored.body.stored,true,JSON.stringify(stored.body));assert.ok(stored.body.commandId);
  const commandId=stored.body.commandId, client='synthetic-resume-proof';
  const redeemed=await http('POST','/commands/redeem',{id:commandId,client});assert.equal(redeemed.status,200,JSON.stringify(redeemed.body));
  const attempt=await http('POST','/compact',{token:filed.body.token,commandId,client,destinationAttempt:true});assert.equal(attempt.body.allowed,true,JSON.stringify(attempt.body));
  const dispatched=await http('POST','/compact',{token:filed.body.token,commandId,client,destinationDispatch:true});assert.equal(dispatched.body.armed,true,JSON.stringify(dispatched.body));
  const ack={conversationId:dest,token:filed.body.token,destinationMessageId:'synthetic-resume-marker'};
  inject('goal-objectives');const failedMove=await http('POST','/compact',ack);checkFault();assert.equal(failedMove.status,503,JSON.stringify(failedMove.body));
  assert.equal(textFor(source),task);assert.equal(textFor(dest),undefined);assert.equal(switchFor(dest).enabled,false);assert.equal(switchFor(dest).pendingObjective,null);
  note('Real Compact & Resume: destination started with own Loop On and no task; objective transfer EACCES returned 503, source text retained and durable destination Off fence installed.');
  const moved=await http('POST','/compact',ack);assert.equal(moved.status,200,JSON.stringify(moved.body));assert.equal(moved.body.committed,true);
  assert.equal(textFor(source),undefined);assert.equal(textFor(dest),task);assert.equal(switchFor(dest).enabled,false);assert.equal(switchFor(dest).pendingObjective,null);
  const destinationView=await feedFor(dest);assert.equal(destinationView.enabled,false);assert.equal(destinationView.objectiveSavePending,true);assert.equal(destinationView.objective,task);
  assert.equal((await http('POST','/settings',{conversationId:dest,loop:true})).status,200);assert.equal((await feedFor(dest)).enabled,false);
  const resumedId=await wait(()=>{for(const dir of fs.readdirSync(path.join(data,'sessions'))){try{const m=JSON.parse(fs.readFileSync(path.join(data,'sessions',dir,'meta.json'),'utf8'));if(m.conversationId===dest)return m.id;}catch{}}},'resumed synthetic session');
  assert.equal((await ipc('window.api.getSessionControls('+JSON.stringify(resumedId)+')')).automation,'off');
  const resumed=await http('POST','/goal/objective',{conversationId:dest,text:task,mode:'goal'});assert.equal(resumed.status,200);assert.equal(switchFor(dest).enabled,true);assert.equal('pendingObjective' in switchFor(dest),false);assert.equal(textFor(dest),task);
  note('Real normal resume retry: text durably moved while Off, ordinary Loop On refused, preload/IPC Off, explicit named retry accepted and enabled Goal.');
  assert.deepEqual([...captured].sort(),[...requiredImages].sort(),'Mandatory screenshots missing');
  for(const name of requiredImages) assertPNG(fs.readFileSync(path.join(output,name+'.png')));
  // Exercise the assertion helpers with wrong identity, altered contents and missing/invalid PNG data.
  assert.throws(()=>sameReply(previousReply,{...previousReply,replyId:previousReply.replyId+'-wrong'}),/Reply identity changed/);
  assert.throws(()=>sameReply(previousReply,{...previousReply,state:previousReply.state==='pending'?'handled':'pending'}),/Previously accepted reply row changed/);
  assert.throws(()=>assertPNG(Buffer.alloc(0)),/empty or truncated/);
  note('Negative assertion checks passed: wrong reply identity, altered reply contents and empty PNG rejected. All four mandatory images verified.');
  await wait(()=>fs.readFileSync(log,'utf8').includes('named objective save superseded by master Off'),'actual app log');
  const selected=fs.readFileSync(log,'utf8').split(/\r?\n/).filter(l=>/paused for a named objective save|could not save goal-(?:objectives|switches|replies) state|named objective was not accepted|named objective switch was not accepted|named objective ticket was not accepted|named objective save superseded by master Off|remains Off until its named objective is saved again|switched to goal|remains Off while moving an interrupted objective/.test(l)).map(l=>l.replaceAll(chat,'[synthetic chat]').replaceAll(source,'[resume source]').replaceAll(dest,'[resume destination]'));
  fs.writeFileSync(path.join(output,'app-log-excerpt.txt'),selected.join('\n')+'\n');
  note('PASS: both fixes exercised in production Electron main, HTTP bridge, durable writer and real renderer IPC. No provider/account used.');
}
require(path.join(root,'out/main/index.js'));
app.whenReady().then(proof).then(()=>{app.exit(0);},e=>{console.error(e.stack||e); note('FAIL: '+e.message); app.exit(1);});
