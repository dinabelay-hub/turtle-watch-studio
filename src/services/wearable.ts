import { apiFetch } from './api';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface WearableSummary {
  source: 'emulated'; synthetic: true; status: 'complete'|'partial'|'unavailable';
  durationMs: number; averagePulse: number|null; receivedPackets: number; missingPackets: number;
  imuSamples: number; ppgSamples: number; saturatedImu: number; validPpg: number; quality: number|null;
  trace: {tMs:number;motion:number;ir:number|null;red:number|null}[];
  ppgPreview?: {tMs:number;ir:number;red:number}[];
  startedAt?: string; finishedAt: string; saved: boolean;
}
export interface WearableStatus {
  reachable:boolean; state?:string; deviceId?:string; assessmentActive?:boolean;
  elapsedMs?:number; batteryV?:number; generatedPackets?:number; fifoOccupancy?:number; fifoOverflows?:number;
  settings?: {bpm:number;motion:number;battery:number;speed:number;automatic:boolean;dropLink:boolean;poorContact:boolean;stallFifo:boolean;sensorFault:boolean};
  stats?: {receivedPackets:number;missingPackets:number;imuSamples:number;ppgSamples:number;quality:number|null;saturatedImu:number;validPpg:number};
  recent?: Array<{seq:number;devTimestampMs:number;bpmSetting:number;imu:Array<{tMs:number;ax:number;ay:number;az:number;gx:number;gy:number;gz:number}>;ppg:Array<{tMs:number;ir:number;red:number}>}>;
  transitions?: Array<{state:string;reason:string;hostTime:string}>;
}
export type SavedWearable = {sessionId:string;participantId:string;createdAt:string;summary:WearableSummary|null};
export async function wearableRequest<T>(route:string,body?:unknown):Promise<T>{
  const res=await apiFetch('/api/measurement/'+route,{...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
  const data=await res.json();
  if(!res.ok)throw new Error(data.error||'Hardware request failed');
  return data;
}
export const getWearableRecords=()=>wearableRequest<{records:SavedWearable[]}>('records');
export const getWearableRecord=(id:string)=>wearableRequest<{summary:WearableSummary|null}>('records/'+encodeURIComponent(id));
export const wearableCsv=(id:string)=>'/api/measurement/records/'+encodeURIComponent(id)+'/export.csv';

type BleDevice={name?:string;id:string;gatt?:{connected:boolean;connect:()=>Promise<unknown>;disconnect:()=>void};addEventListener:(event:string,handler:()=>void)=>void;removeEventListener:(event:string,handler:()=>void)=>void};
type BleApi={requestDevice:(options:{acceptAllDevices:boolean})=>Promise<BleDevice>};
type Capture={captureId:string;guest:boolean};
export function useWearable(){
 const [status,setStatus]=useState<WearableStatus>({reachable:false});
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [ble,setBle]=useState<{state:'disconnected'|'connecting'|'connected'|'unsupported';name?:string;error?:string}>({state:'disconnected'});
 const device=useRef<BleDevice|null>(null);
 const listener=useRef<(()=>void)|null>(null);
 const capture=useRef<Promise<Capture|null>|null>(null);
 const [captureState,setCaptureState]=useState('idle');
 const refresh=useCallback(async()=>{
   try{const next=await wearableRequest<WearableStatus>('status');setStatus(next);return next;}
   catch{const next={reachable:false};setStatus(next);return next;}
 },[]);
 useEffect(()=>{
   let live=true;let running=false;
   const tick=async()=>{if(!live||running)return;running=true;try{
     const p=capture.current;if(p){const c=await p;if(c&&capture.current===p)try{
       const v=await wearableRequest<{state:string}>('assessment/heartbeat',{captureId:c.captureId});
       if(live)setCaptureState(v.state==='RECORDING'?'recording':v.state==='RECONNECTING'?'interrupted':'partial');
     }catch{if(live)setCaptureState('interrupted');}}
     if(live)await refresh();
   }finally{running=false;}};
   void tick();const timer=window.setInterval(tick,1000);return()=>{live=false;window.clearInterval(timer);};
 },[refresh]);
 const command=useCallback(async(action:string,settings?:Record<string,unknown>)=>{
   setBusy(true);setError('');
   try{await wearableRequest('command',{action,settings});return await refresh();}
   catch(e){setError(e instanceof Error?e.message:'Virtual wearable error');return null;}
   finally{setBusy(false);}
 },[refresh]);
 const connectVirtual=useCallback(()=>command('connect'),[command]);
 const connectBluetooth=useCallback(async()=>{
   const bluetooth=(navigator as Navigator & {bluetooth?:BleApi}).bluetooth;
   if(!bluetooth||!window.isSecureContext){setBle({state:'unsupported',error:'Use a supported Chrome or Edge browser on localhost or HTTPS.'});return;}
   if(device.current?.gatt?.connected)return;
   setBle({state:'connecting'});
   try{
     const selected=await bluetooth.requestDevice({acceptAllDevices:true});
     if(!selected.gatt)throw Error('Selected device does not offer a BLE GATT connection.');
     if(device.current&&listener.current)device.current.removeEventListener('gattserverdisconnected',listener.current);
     const disconnected=()=>{setBle({state:'disconnected',name:selected.name||'BLE peripheral'});};
     device.current=selected;listener.current=disconnected;selected.addEventListener('gattserverdisconnected',disconnected);
     await selected.gatt.connect();
     if(!selected.gatt.connected)throw Error('Bluetooth connection was not established.');
     setBle({state:'connected',name:selected.name||'BLE peripheral'});
   }catch(e){setBle({state:'disconnected',error:e instanceof Error&&e.name==='NotFoundError'?'No Bluetooth device selected.':e instanceof Error?e.message:'Bluetooth connection failed.'});}
 },[]);
 const disconnectBluetooth=useCallback(()=>{
   if(device.current?.gatt?.connected)device.current.gatt.disconnect();
   if(device.current&&listener.current)device.current.removeEventListener('gattserverdisconnected',listener.current);
   device.current=null;listener.current=null;setBle({state:'disconnected'});
 },[]);
 const beginAssessment=useCallback((enabled:boolean,guest:boolean,sessionId:string)=>{
   if(!enabled||capture.current)return;
   setCaptureState('starting');
   capture.current=wearableRequest<{captureId:string}>('assessment/start',{guest,sessionId:guest?undefined:sessionId}).then(r=>{setCaptureState('recording');return {...r,guest};}).catch(e=>{setError(e.message);setCaptureState('unavailable');return null;});
 },[]);
 const finishAssessment=useCallback(async()=>{
   const task=capture.current;if(!task){setCaptureState('idle');return null;}
   capture.current=null;
   const c=await task;if(!c){setCaptureState('unavailable');return null;}
   try{const result=await wearableRequest<{summary:WearableSummary;canCommit:boolean}>('assessment/finish',{captureId:c.captureId});return {...result,captureId:c.captureId};}
   catch(e){setError(e instanceof Error?e.message:'Hardware finalization failed');void wearableRequest('assessment/abort',{captureId:c.captureId}).catch(()=>{});return null;}
   finally{setCaptureState('idle');void refresh();}
 },[refresh]);
 const commitAssessment=useCallback(async(captureId:string,sessionId:string)=>{
   return wearableRequest<{summary:WearableSummary}>('assessment/commit',{captureId,sessionId});
 },[]);
 const abortAssessment=useCallback(async()=>{
   const task=capture.current;capture.current=null;setCaptureState('idle');
   if(task){const c=await task;if(c)await wearableRequest('assessment/abort',{captureId:c.captureId}).catch(()=>{});}
   setCaptureState('idle');void refresh();
 },[refresh]);
 useEffect(()=>{
   const leave=()=>{const p=capture.current;if(p)void p.then(c=>{if(c)navigator.sendBeacon('/api/measurement/assessment/abort',new Blob([JSON.stringify({captureId:c.captureId})],{type:'application/json'}));});};
   window.addEventListener('pagehide',leave);return()=>window.removeEventListener('pagehide',leave);
 },[]);
 return {status,error,busy,ble,refresh,command,connectVirtual,connectBluetooth,disconnectBluetooth,beginAssessment,finishAssessment,commitAssessment,abortAssessment,captureState,
   virtualReady:status.reachable&&!status.assessmentActive&&['READY_CONNECTED','RECORDING'].includes(status.state||'')};
}
export type WearableController=ReturnType<typeof useWearable>;
