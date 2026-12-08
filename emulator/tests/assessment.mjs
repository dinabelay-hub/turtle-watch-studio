import {createTestAuth} from './test-auth.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
const base=process.env.TURTLE_APP_URL||'http://localhost:3000';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const auth=await createTestAuth(base);
const results=[];
async function req(route,body,code=200,method=body===undefined?'GET':'POST'){
 const r=await auth.fetch(route,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});const text=await r.text();
 assert.equal(r.status,code,text);return r.headers.get('content-type')?.includes('json')?JSON.parse(text):text;
}
const m=(r,b,code=200)=>req('/api/measurement/'+r,b,code);
const cmd=(action,settings)=>m('command',{action,settings});
const test=async(name,f)=>{try{const evidence=await f();results.push({name,result:'PASS',evidence});console.log('PASS',name,JSON.stringify(evidence));}catch(e){results.push({name,result:'FAIL',error:e.message});throw e;}};
let ids=[], guestCapture;
try{
 const initial=(await m('records')).records;
 await cmd('disconnect');await cmd('reset');await cmd('connect');await delay(1000);
 await test('Connected but not recording before first game',async()=>{const s=await m('status');assert.equal(s.state,'READY_CONNECTED');assert.equal(s.stats.receivedPackets,0);return s.state;});
 await test('Automatic background capture and exclusive ownership',async()=>{
  guestCapture=(await m('assessment/start',{guest:true})).captureId;
  await delay(700);const s=await m('assessment/heartbeat',{captureId:guestCapture});assert.equal(s.state,'RECORDING');assert(s.stats.imuSamples>0);
  const general=await m('status');assert(general.assessmentActive);assert.deepEqual(general.recent,[]);
  await m('command',{action:'stop'},400);await m('export.csv',undefined,409);
  await m('assessment/start',{guest:true},409);return s.stats;
 });
 await test('Guest completion produces temporary summary with no persistence',async()=>{
  const f=await m('assessment/finish',{captureId:guestCapture});assert(f.summary.imuSamples>0);assert.equal(f.canCommit,false);assert.equal(f.summary.saved,false);
  const s=await m('status');assert.equal(s.stats.receivedPackets,0);assert.equal(s.state,'READY_CONNECTED');assert.deepEqual((await m('records')).records,initial);
  await m('assessment/commit',{captureId:guestCapture,sessionId:initial[0]?.sessionId||'missing'},409);
  return {samples:f.summary.imuSamples,records:initial.length};
 });
 await test('Preview remains temporary',async()=>{
  await cmd('start');await delay(400);await cmd('stop');assert((await m('status')).stats.imuSamples>0);await cmd('clear');assert.equal((await m('status')).stats.imuSamples,0);assert.deepEqual((await m('records')).records,initial);return 'no saved entry';
 });
 await test('Intake-format tracked ID commits wearable data; mismatched completion ID is rejected',async()=>{
  const id='SES-'+randomUUID(),participantId='TW-TEST-'+randomUUID().replaceAll('-','').slice(0,20).toUpperCase();ids.push(id);
  await req('/api/admin/research-consent',{participantId,consentKind:'guardian',receiptRef:'TEST-'+randomUUID().replaceAll('-','').slice(0,20).toUpperCase()},204);
  const {captureId}=await m('assessment/start',{guest:false,sessionId:id});
  await delay(350);let a=await m('assessment/heartbeat',{captureId});
  await delay(500);let b=await m('assessment/heartbeat',{captureId});assert(b.stats.receivedPackets>a.stats.receivedPackets);
  const f=await m('assessment/finish',{captureId});assert(f.canCommit);assert(f.summary.imuSamples>0);
  await m('assessment/commit',{captureId,sessionId:id},409);
  // Use a consented synthetic record, never real participant data.
  await req('/api/sessions',{id,participantId,participantAge:12,participantGender:'M',clinicalGroup:'Unknown',status:'COMPLETED',taskProtocol:'attention-robots',videoId:'test',videoTitle:'Synthetic hardware test',createdAt:new Date().toISOString(),durationSeconds:1,validGazeSeconds:1,totalGazeSamples:1,interruptionCount:0,longestGapSeconds:0,sqi:{score:0.8,rLoss:0.1,cValid:1,sStability:0.9,rating:'GOOD'},consentAcknowledged:true},201);
  await m('assessment/commit',{captureId,sessionId:`SES-${Date.now().toString(36).toUpperCase()}`},409);
  const saved=await m('assessment/commit',{captureId,sessionId:id});assert(saved.summary.saved);
  const hist=(await m('records')).records;assert(hist.find(r=>r.sessionId===id).summary.saved);assert(hist.filter(r=>r.sessionId!==id).every(r=>r.summary===null||initial.find(i=>i.sessionId===r.sessionId)?.summary));
  const csv=await m('records/'+id+'/export.csv');assert(csv.includes('synthetic'));assert.equal(csv.trim().split(/\r?\n/).length-1,saved.summary.imuSamples+saved.summary.ppgSamples);
  const detail=await m('records/'+id);assert.deepEqual(detail.summary,saved.summary);assert.equal((await m('status')).stats.receivedPackets,0);
  return {imu:saved.summary.imuSamples,ppg:saved.summary.ppgSamples,source:saved.summary.source,saved:true};
 });
 await test('Aborted tracked assessment is not saved',async()=>{
  const id='TEST-'+randomUUID();const {captureId}=await m('assessment/start',{guest:false,sessionId:id});await delay(400);await m('assessment/abort',{captureId});
  await m('assessment/finish',{captureId},409);assert.equal((await m('status')).stats.receivedPackets,0);assert(!(await m('records')).records.some(r=>r.sessionId===id));return 'discarded';
 });
 await test('Orphaned assessment cannot become a preview',async()=>{
  const r=await fetch('http://127.0.0.1:'+Number(process.env.TURTLE_DEVICE_PORT||8765)+'/device/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'start',assessment:true})});
  assert(r.ok);await delay(350);const status=await m('status');assert.equal(status.stats.receivedPackets,0);assert.equal(status.state,'READY_CONNECTED');assert.equal(status.purpose,'none');await m('export.csv',undefined,409);return 'orphaned data cleared';
 });
 await test('Disconnected device leaves assessment optional',async()=>{await cmd('disconnect');await m('assessment/start',{guest:true},409);assert.equal((await m('status')).state,'OFF');return 'no capture, ordinary assessment can continue';});
 await test('Deleting tracked session also deletes wearable record',async()=>{const id=ids[0];await req('/api/sessions/'+id,undefined,200,'DELETE');assert.equal((await m('records/'+id)).summary,null);await m('records/'+id+'/export.csv',undefined,404);return 'removed';});
}finally{
 for(const id of ids)await req('/api/sessions/'+id,undefined,200,'DELETE').catch(()=>{});
 fs.writeFileSync(new URL('./assessment-verification.json',import.meta.url),JSON.stringify({testedAt:new Date().toISOString(),results},null,2));
}
