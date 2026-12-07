// Independent virtual Turtle-Watch. All sensor data is synthetic, never clinical.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
const PORT=Number(process.env.TURTLE_DEVICE_PORT||8765);
const initial=()=>({bpm:84,motion:30,battery:3.87,poorContact:false,stallFifo:false,dropLink:false,sensorFault:false,speed:1,automatic:true});
let cfg=initial(), state='OFF', runId=null, elapsed=0, seq=0, log=[], packets=[], fifo=[], overflows=0, lost=0, generatedImu=0,generatedPpg=0, transitions=[], connectAt=0,reconnectAt=0,nextBlock=100,last=performance.now(), carry=0, durationLimit=300000, purpose="none";
const round=(x,n=3)=>Number(x.toFixed(n));
const clip=(x,min,max)=>Math.min(max,Math.max(min,x));
function setState(s,reason){
 if(s===state)return; state=s;
 transitions.push({state:s,reason,atMs:elapsed,hostTime:new Date().toISOString()});transitions=transitions.slice(-40);
}
function clearRun(){purpose="none";runId=randomUUID();elapsed=seq=overflows=lost=generatedImu=generatedPpg=0;packets=[];fifo=[];nextBlock=100;carry=0;}
function start(assessment=false){clearRun();purpose=assessment?"assessment":"preview";durationLimit=assessment?1800000:300000;last=performance.now();setState('RECORDING','Remote start received from host software');}
function motionAt(t){
 const intensity=cfg.automatic?cfg.motion*(1+.30*Math.sin(t*.23)+.14*Math.cos(t*.71)):cfg.motion;
 const k=intensity/30, a=[.62*Math.sin(2*Math.PI*.8*t)*k,.55*Math.sin(2*Math.PI*1.2*t+.7)*k,1+.33*Math.sin(2*Math.PI*1.6*t)*k];
 const g=[110*Math.sin(2*Math.PI*.8*t)*k,145*Math.cos(2*Math.PI*1.2*t)*k,85*Math.sin(2*Math.PI*1.6*t)*k];
 return {tMs:Math.round(t*1000),ax:round(clip(a[0],-4,4)),ay:round(clip(a[1],-4,4)),az:round(clip(a[2],-4,4)),gx:round(clip(g[0],-500,500)),gy:round(clip(g[1],-500,500)),gz:round(clip(g[2],-500,500)),saturated:a.some(v=>Math.abs(v)>=4)||g.some(v=>Math.abs(v)>=500)};
}
function ppgAt(t){
 const phase=cfg.bpm*t+(cfg.automatic?(3/.14)*(1-Math.cos(.14*t)):0);
 const p=2*Math.PI*phase/60, wave=.72*Math.sin(p)+.30*Math.sin(2*p+1.1), noise=.035*cfg.motion/30*Math.sin(2*Math.PI*3.3*t);
 return {tMs:Math.round(t*1000),ir:Math.round(120000+4500*(cfg.poorContact?noise*.2:wave+noise)),red:Math.round(98000+2800*(cfg.poorContact?noise*.2:wave*.65+noise)),contact:!cfg.poorContact};
}
function emitBlock(t){
 const imu=[],ppg=[];
 for(let i=1;i<=10;i++){
  const ms=t-100+i*10;
  if(i%2===0){imu.push(motionAt(ms/1000));generatedImu++;}
  if(fifo.length===32){fifo.shift();overflows++;}
  fifo.push(ppgAt(ms/1000));generatedPpg++;
 }
 if(!cfg.stallFifo){ppg.push(...fifo);fifo=[];}
 const packet={runId,seq:++seq,devTimestampMs:t,imu,ppg,batteryV:cfg.battery,bpmSetting:Math.round(cfg.bpm+(cfg.automatic?3*Math.sin(.14*t/1000):0)),imuSaturated:imu.some(s=>s.saturated),ppgContactOk:ppg.length>0&&ppg.every(s=>s.contact),fifoOccupancy:fifo.length,fifoOverflows:overflows,synthetic:true};
 if(state==='RECORDING')packets.push(packet);
 else lost++;
}
function advance(){
 const now=performance.now(),delta=now-last;last=now;
 if(state==='CONNECTING'&&now>=connectAt)setState(cfg.dropLink?'ERROR_STATE':cfg.sensorFault?'ERROR_STATE':'READY_CONNECTED',cfg.dropLink?'Pairing failed':cfg.sensorFault?'Injected sensor fault':'Virtual device handshake complete');
 if(!['OFF','ERROR_STATE','LOW_BATTERY'].includes(state)){
  if(cfg.sensorFault)setState('ERROR_STATE','Injected sensor initialization/read failure');
  else if(cfg.battery<3.5)setState('LOW_BATTERY','Simulated voltage below 3.50 V');
 }
 if(state==='RECORDING'&&cfg.dropLink){reconnectAt=now;setState('RECONNECTING','Virtual transport interrupted');}
 if(state==='RECONNECTING'){
  if(!cfg.dropLink)setState('RECORDING','Virtual transport restored; missing packets stay missing');
  else if(now-reconnectAt>=10000)setState('ERROR_STATE','Reconnect deadline after 10 wall-clock seconds');
 }
 if(state==='RECORDING'||state==='RECONNECTING'){
  carry+=delta*cfg.speed;
  elapsed=Math.min(durationLimit,Math.floor(carry));
  while(nextBlock<=elapsed){emitBlock(nextBlock);nextBlock+=100;}
  if(elapsed===durationLimit)setState('READY_CONNECTED','Simulated recording limit reached');
 }
}
setInterval(advance,20);
function snapshot(after=0){return {deviceId:'TURTLE-VIRTUAL-01',transport:'loopback HTTP (BLE behavior simulated)',synthetic:true,state,runId,purpose,elapsedMs:elapsed,generatedPackets:seq,generatedImu,generatedPpg,deviceDroppedPackets:lost,batteryV:cfg.battery,settings:{...cfg},fifoOccupancy:fifo.length,fifoOverflows:overflows,transitions,packets:packets.filter(p=>p.seq>after)};}
function command(body){
 advance();
 switch(body.action){
 case 'connect':
  if(!['OFF','ERROR_STATE','LOW_BATTERY'].includes(state))throw Error('Disconnect first.');
  if(cfg.battery<3.5){setState('LOW_BATTERY','Voltage below threshold');break;}
  if(cfg.sensorFault){setState('ERROR_STATE','Injected sensor fault');break;}
  setState('IDLE','Virtual hardware powered');setState('CONNECTING','Software requested connection');connectAt=performance.now()+800;break;
 case 'start':
  if(state!=='READY_CONNECTED')throw Error('Device is not ready. Connect first.');
  if(cfg.dropLink)throw Error('Restore the virtual link before starting.');
  start(body.assessment===true);break;
 case 'stop':
  if(!['RECORDING','RECONNECTING'].includes(state))throw Error('No active session.');
  setState('READY_CONNECTED','Remote stop received');break;
 case 'disconnect': setState('OFF','Software disconnected');break;
 case 'clear': if(['RECORDING','RECONNECTING','CONNECTING'].includes(state))throw Error('Stop before clearing.');clearRun();runId=null;break;
 case 'reset': if(['RECORDING','RECONNECTING','CONNECTING'].includes(state))throw Error('Stop/disconnect before reset.');clearRun();runId=null;transitions=[];cfg=initial();setState('OFF','Reset virtual device');break;
 case 'configure':{
  const v=body.settings;if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Missing settings');
  const next={...cfg};
  for(const [k,val] of Object.entries(v)){
   if(k==='bpm'&&typeof val==='number'&&Number.isFinite(val)&&val>=60&&val<=125)next[k]=val;
   else if(k==='motion'&&typeof val==='number'&&Number.isFinite(val)&&val>=0&&val<=200)next[k]=val;
   else if(k==='battery'&&typeof val==='number'&&Number.isFinite(val)&&val>=3.15&&val<=4.2)next[k]=val;
   else if(k==='speed'&&[1,10].includes(val))next[k]=val;
   else if(['poorContact','stallFifo','dropLink','sensorFault','automatic'].includes(k)&&typeof val==='boolean')next[k]=val;
   else throw Error('Invalid setting: '+k);
  }cfg=next;advance();break;
 }
 default:throw Error('Unknown command');
 }
 return snapshot(seq);
}
const server=http.createServer(async(req,res)=>{
 res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
 const reply=(status,obj)=>{res.writeHead(status);res.end(JSON.stringify(obj));};
 try{
  const url=new URL(req.url,'http://localhost');
  if(req.method==='GET'&&url.pathname==='/device/status'){const after=Number(url.searchParams.get('after')||0);if(!Number.isSafeInteger(after)||after<0)return reply(400,{error:'Invalid cursor'});return reply(200,snapshot(after));}
  if(req.method==='POST'&&url.pathname==='/device/command'){let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)return reply(413,{error:'Body too large'});}return reply(200,command(JSON.parse(body)));}
  return reply(404,{error:'Not found'});
 }catch(e){reply(400,{error:e.message});}
});
server.listen(PORT,'127.0.0.1',()=>console.log('Turtle-Watch virtual device listening on http://127.0.0.1:'+PORT));
