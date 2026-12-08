// Local receiver; assessment data is isolated from preview and ML.
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
const deviceURL='http://127.0.0.1:'+Number(process.env.TURTLE_DEVICE_PORT||8765);
export function registerMeasurementEmulator(app,publicDir,{dataDir,getSessions}={}){
 const folder=path.join(dataDir||path.join(publicDir,'..','data'),'wearable-recordings');
 const safeId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(id);
 const file=id=>path.join(folder,id+'.json');
 let runId=null,cursor=0,received=[],gaps=[],latest=null,pollChain=Promise.resolve(),active=null,purgeNeeded=false;
 const pending=new Map();
 const n=x=>Number.isFinite(x);
 function validate(p,id){
  return p&&p.synthetic===true&&p.runId===id&&Number.isSafeInteger(p.seq)&&p.seq>0&&n(p.devTimestampMs)&&Array.isArray(p.imu)&&p.imu.length===5&&p.imu.every(s=>['tMs','ax','ay','az','gx','gy','gz'].every(k=>n(s[k]))&&typeof s.saturated==='boolean')&&Array.isArray(p.ppg)&&p.ppg.length<=32&&p.ppg.every(s=>['tMs','ir','red'].every(k=>n(s[k]))&&typeof s.contact==='boolean');
 }
 async function request(route,opts){
  const response=await fetch(deviceURL+route,{...opts,signal:AbortSignal.timeout(2500)});
  const json=await response.json();if(!response.ok)throw new Error(json.error||'Virtual device request rejected');return json;
 }
 async function send(action,extra={}){return request('/device/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...extra})});}
 async function collect(){
  if(purgeNeeded){
   const dirty=await request('/device/status?after=0');
   if(['RECORDING','RECONNECTING'].includes(dirty.state))await send('stop');
   if(dirty.state==='CONNECTING')await send('disconnect');
   await send('clear');purgeNeeded=false;
  }
  let data=await request('/device/status?after='+cursor);
  // A restarted host must never expose an orphaned assessment as a preview.
  if(data.purpose==='assessment'&&!active){
   if(['RECORDING','RECONNECTING'].includes(data.state))await send('stop');
   if(data.state==='CONNECTING')await send('disconnect');
   await send('clear');data=await request('/device/status?after=0');
  }
  if(data.runId!==runId){
   if(active&&data.runId!==active.runId)throw Error('Assessment device run changed unexpectedly');
   runId=data.runId;cursor=0;received=[];gaps=[];
   data=await request('/device/status?after=0');
  }
  for(const p of data.packets){
   if(!validate(p,runId)||p.seq<=cursor)continue;
   if(p.seq>cursor+1)gaps.push({from:cursor+1,to:p.seq-1,count:p.seq-cursor-1});
   received.push(p);cursor=p.seq;
  }
  latest=data;return data;
 }
 function stats(){
  const imu=received.reduce((a,p)=>a+p.imu.length,0),ppg=received.reduce((a,p)=>a+p.ppg.length,0),
   sat=received.reduce((a,p)=>a+p.imu.filter(s=>s.saturated).length,0),contact=received.reduce((a,p)=>a+p.ppg.filter(s=>s.contact).length,0),
   expected=latest?.generatedPackets||0,missing=Math.max(0,expected-received.length),
   continuity=expected?received.length/expected:1,ppgCoverage=latest?.generatedPpg?contact/latest.generatedPpg:1,imuQuality=imu?1-sat/imu:1;
  return {receivedPackets:received.length,missingPackets:missing,imuSamples:imu,ppgSamples:ppg,saturatedImu:sat,validPpg:contact,quality:expected?Number(((continuity+ppgCoverage+imuQuality)/3).toFixed(3)):null,gaps};
 }
 function enqueue(f){const p=pollChain.then(f,f);pollChain=p.catch(()=>{});return p;}
 function summarize(packets,state,partial){
  const s=packets.length?stats():{receivedPackets:0,missingPackets:0,imuSamples:0,ppgSamples:0,saturatedImu:0,validPpg:0,quality:null,gaps:[]}, stride=Math.max(1,Math.ceil(packets.length/180));
  return {source:'emulated',synthetic:true,status:packets.length?(partial?'partial':'complete'):'unavailable',durationMs:state?.elapsedMs||0,
   averagePulse:packets.length?Math.round(packets.reduce((a,p)=>a+(Number.isFinite(p.bpmSetting)?p.bpmSetting:0),0)/packets.length):null,
   ...s,trace:packets.filter((_,i)=>i%stride===0).map(p=>({tMs:p.devTimestampMs,motion:p.imu.length?Math.sqrt(p.imu[0].ax**2+p.imu[0].ay**2+p.imu[0].az**2):0,ir:p.ppg[0]?.ir??null,red:p.ppg[0]?.red??null})),
   ppgPreview:packets.slice(-30).flatMap(p=>p.ppg.map(s=>({tMs:s.tMs,ir:s.ir,red:s.red}))),
   startedAt:active?.startedAt,finishedAt:new Date().toISOString(),saved:false};
 }
 function csv(packets){
  const rows=['run_id,packet_seq,sensor,device_timestamp_ms,ax_g,ay_g,az_g,gx_dps,gy_dps,gz_dps,ir,red,contact_ok,saturated,synthetic'];
  for(const p of packets){
   for(const s of p.imu)rows.push([p.runId,p.seq,'IMU',s.tMs,s.ax,s.ay,s.az,s.gx,s.gy,s.gz,'','','',s.saturated,true].join(','));
   for(const s of p.ppg)rows.push([p.runId,p.seq,'PPG',s.tMs,'','','','','','',s.ir,s.red,s.contact,'',true].join(','));
  }
  return rows.join('\r\n');
 }
 function readRecord(id){if(!safeId(id))return null;try{return JSON.parse(fs.readFileSync(file(id),'utf8'));}catch{return null;}}
 async function sessionExists(id){return (await getSessions?.()||[]).some(s=>s.id===id&&s.status==='COMPLETED'&&typeof s.participantId==='string'&&!/^GUEST-/i.test(s.participantId));}
 async function purge(){
  try{await collect();if(['RECORDING','RECONNECTING'].includes(latest.state))await send('stop');if(latest.state==='CONNECTING')await send('disconnect');await send('clear');await collect();}
  catch(e){purgeNeeded=true;throw e;}
  finally{received=[];gaps=[];cursor=0;runId=null;latest=null;}
 }
 // Heartbeat expires abandoned/closed tabs. No raw guest or preview data is written.
 const timer=setInterval(()=>{enqueue(async()=>{
  for(const [id,r] of pending)if(Date.now()>r.expires)pending.delete(id);
  if(active&&Date.now()-active.heartbeat>30000){active=null;await purge().catch(()=>{});}
  else if(active)await collect().catch(()=>{});
 }).catch(()=>{});},1000);timer.unref();
 app.get('/hardware-emulator',(_req,res)=>res.sendFile(path.join(publicDir,'measurement-emulator.html')));
 app.get('/api/measurement/status',async(req,res)=>{
  try{const result=await enqueue(async()=>{await collect();const {packets,...status}=latest;return {reachable:true,...status,assessmentActive:!!active,stats:stats(),recent:active?[]:received.slice(-25)};});res.json(result);}
  catch(e){res.status(503).json({reachable:false,error:'Virtual device offline. Run npm run dev:hardware.',detail:e.message});}
 });
 app.post('/api/measurement/command',async(req,res)=>{
  try{const result=await enqueue(async()=>{if(active)throw Error('Assessment recording owns the virtual device.');await collect();await send(req.body.action,{settings:req.body.settings});await collect();return {success:true,state:latest.state,runId};});res.json(result);}
  catch(e){res.status(400).json({success:false,error:e.message});}
 });
 app.get('/api/measurement/export.csv',async(_req,res)=>{
  try{const result=await enqueue(async()=>{if(active)throw Error('Assessment data is not available as preview.');await collect();return received.length?csv(received):null;});if(!result)return res.status(409).send('No received synthetic measurements.');res.attachment('turtle-watch-synthetic-measurements.csv').type('text/csv').send(result);}
  catch(e){res.status(409).send(e.message);}
 });
 app.post('/api/measurement/assessment/start',async(req,res)=>{
  try{const result=await enqueue(async()=>{
   if(active)throw Error('Another assessment is recording.');
   if(typeof req.body.guest!=='boolean')throw Error('Guest mode must be specified.');
   const sessions=await getSessions?.()||[];
   if(!req.body.guest&&(!safeId(req.body.sessionId)||sessions.some(s=>s.id===req.body.sessionId)))throw Error('A new tracked session ID is required.');
   await collect();if(['RECORDING','RECONNECTING'].includes(latest.state)){await send('stop');await collect();}
   if(latest.state!=='READY_CONNECTED')throw Error('Connect the virtual wearable first.');
   await send('configure',{settings:{bpm:84,motion:30,battery:3.87,poorContact:false,stallFifo:false,dropLink:false,sensorFault:false,speed:1,automatic:true}});
   const started=await send('start',{assessment:true});
   active={id:randomUUID(),runId:started.runId,guest:req.body.guest,sessionId:req.body.guest?null:req.body.sessionId,heartbeat:Date.now(),startedAt:new Date().toISOString()};
   try{await collect();}catch(e){active=null;await purge().catch(()=>{});throw e;}
   return {captureId:active.id};
  });res.json(result);}catch(e){res.status(409).json({error:e.message});}
 });
 app.post('/api/measurement/assessment/heartbeat',async(req,res)=>{
  try{const result=await enqueue(async()=>{if(!active||req.body.captureId!==active.id)throw Error('No active capture');active.heartbeat=Date.now();await collect();return {state:latest.state,elapsedMs:latest.elapsedMs,stats:stats()};});res.json(result);}catch(e){res.status(409).json({error:e.message});}
 });
 app.post('/api/measurement/assessment/finish',async(req,res)=>{
  try{const result=await enqueue(async()=>{
   if(!active||active.id!==req.body.captureId)throw Error('No matching assessment capture.');
   let partial=false;
   try{await collect();if(runId!==active.runId)throw Error('Device restarted');partial=latest.state!=='RECORDING';if(['RECORDING','RECONNECTING'].includes(latest.state))await send('stop');await collect();}
   catch{partial=true;}
   const packets=runId===active.runId?received.slice():[];
   if(!packets.length){received=[];gaps=[];}
   const summary=summarize(packets,runId===active.runId?latest:null,partial);
   const id=active.id,guest=active.guest;
   if(!guest&&packets.length)pending.set(id,{summary,packets,sessionId:active.sessionId,expires:Date.now()+300000});
   active=null;await purge().catch(()=>{});
   return {summary,canCommit:!guest&&packets.length>0};
  });res.json(result);}catch(e){res.status(409).json({error:e.message});}
 });
 app.post('/api/measurement/assessment/abort',async(req,res)=>{
  await enqueue(async()=>{const id=req.body.captureId;if(active?.id===id){active=null;await purge().catch(()=>{});}pending.delete(id);});res.json({success:true});
 });
 app.post('/api/measurement/assessment/commit',async(req,res)=>{
  try{const record=await enqueue(async()=>{
   const {captureId,sessionId}=req.body;
   const r=pending.get(captureId);
   if(!r||r.sessionId!==sessionId||!safeId(sessionId)||!await sessionExists(sessionId))throw Error('A completed tracked session and unsaved tracked capture are required.');
   if(readRecord(sessionId))throw Error('A hardware recording already exists for this session.');
   const result={sessionId,summary:{...r.summary,saved:true},packets:r.packets};
   fs.mkdirSync(folder,{recursive:true});const tmp=file(sessionId)+'.tmp';fs.writeFileSync(tmp,JSON.stringify(result),{mode:0o600});fs.renameSync(tmp,file(sessionId));pending.delete(captureId);return result.summary;
  });res.json({summary:record});}catch(e){res.status(409).json({error:e.message});}
 });
 app.get('/api/measurement/records',async(_req,res)=>{
  try{const sessions=await getSessions?.()||[];const rows=sessions.filter(s=>typeof s.participantId==='string'&&!/^GUEST-/i.test(s.participantId)).map(s=>({sessionId:s.id,participantId:s.participantId,createdAt:s.createdAt,summary:readRecord(s.id)?.summary||null}));res.json({records:rows});}
  catch{res.status(500).json({error:'Unable to load hardware records.'});}
 });
 app.get('/api/measurement/records/:id',async(req,res)=>{
  const r=await sessionExists(req.params.id)?readRecord(req.params.id):null;res.json({summary:r?.summary||null});
 });
 app.get('/api/measurement/records/:id/export.csv',async(req,res)=>{
  const r=await sessionExists(req.params.id)?readRecord(req.params.id):null;
  if(!r)return res.status(404).send('No hardware recording.');
  res.attachment('wearable-'+req.params.id+'.csv').type('text/csv').send(csv(r.packets));
 });
 return {deleteRecord(id){if(safeId(id)&&fs.existsSync(file(id)))fs.unlinkSync(file(id));}};
}
