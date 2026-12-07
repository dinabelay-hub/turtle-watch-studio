import React, {useEffect,useState} from 'react';
import {Activity, Download} from 'lucide-react';
import {getWearableRecord,wearableCsv,WearableSummary} from '../services/wearable';

export const WearableResults:React.FC<{summary?:WearableSummary|null;sessionId?:string;guest?:boolean}> = ({summary,sessionId,guest=false})=>{
 const [loaded,setLoaded]=useState<WearableSummary|null>(null);
 const [loading,setLoading]=useState(false);
 useEffect(()=>{let live=true;setLoaded(null);setLoading(false);if(summary!==undefined||!sessionId||guest)return;
  setLoading(true);getWearableRecord(sessionId).then(r=>{if(live)setLoaded(r.summary);}).catch(()=>{}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};
 },[sessionId,summary,guest]);
 const data=summary===undefined?loaded:summary;
 const ppg=data?.ppgPreview||[];
 const ppgMin=Math.min(...ppg.flatMap(p=>[p.ir,p.red])),ppgMax=Math.max(...ppg.flatMap(p=>[p.ir,p.red]));
 const startT=ppg[0]?.tMs??0,endT=ppg.at(-1)?.tMs??1;
 const ppgLine=(key:'ir'|'red')=>ppg.map(p=>`${(p.tMs-startT)/Math.max(1,endT-startT)*600},${85-(p[key]-ppgMin)/Math.max(1,ppgMax-ppgMin)*70}`).join(' ');
 const panel='rounded-xl border border-[#DCE5DE] dark:border-[#21382B] bg-white dark:bg-[#101D16] p-4 space-y-3';
 if(!data||data.status==='unavailable')return <section className={panel}><h3 className="font-bold flex items-center gap-2"><Activity className="w-5 h-5 text-[#3F7D35]"/>Wearable measurements</h3><p className="text-sm text-slate-500">{loading?'Loading hardware recording…':'Hardware measurements unavailable for this session.'}</p></section>;
 const pts=data.trace||[];const maxT=Math.max(1,...pts.map(p=>p.tMs));
 const maxM=Math.max(1,...pts.map(p=>p.motion));
 const line=pts.map(p=>`${p.tMs/maxT*600},${85-p.motion/maxM*70}`).join(' ');
 return <section className={panel}>
  <div className="flex flex-wrap justify-between items-center gap-2"><h3 className="font-bold flex items-center gap-2"><Activity className="w-5 h-5 text-[#3F7D35]"/>Wearable measurements</h3><span className="rounded-full bg-amber-100 text-amber-900 text-xs px-3 py-1 font-semibold">Emulated · {data.status}</span></div>
  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-left">
   {[['Duration',`${(data.durationMs/1000).toFixed(1)} s`],['Avg. simulated pulse',data.averagePulse===null?'—':`${data.averagePulse} BPM`],['IMU samples',data.imuSamples.toLocaleString()],['PPG samples',data.ppgSamples.toLocaleString()]].map(([k,v])=><div key={k} className="rounded-lg bg-[#F6F8F6] dark:bg-[#172A20] p-3"><div className="text-xs text-slate-500 dark:text-slate-300">{k}</div><div className="font-bold text-lg">{v}</div></div>)}
  </div>
  <p className="text-xs text-slate-500 dark:text-slate-300">Acceleration magnitude · synthetic sample preview · {data.missingPackets} missing packets · Engineering SQI {data.quality??'—'}</p>
  <svg viewBox="0 0 600 90" className="w-full h-24 bg-[#F6F8F6] dark:bg-[#172A20] rounded-lg" role="img" aria-label="Synthetic acceleration magnitude over recording">
   {[20,45,70].map(y=><line key={y} x1="0" y1={y} x2="600" y2={y} stroke="#9CAC9F" opacity=".35"/>)}<polyline points={line} stroke="#3F8B52" strokeWidth="2" fill="none"/>
  </svg>
  {ppg.length>0&&<div className="space-y-1"><p className="text-xs text-slate-500 dark:text-slate-300">Red / infrared optical trace · final {((endT-startT)/1000).toFixed(1)} s</p><svg viewBox="0 0 600 90" className="w-full h-24 bg-[#102b29] rounded-lg" role="img" aria-label="Synthetic red and infrared PPG sample preview">{[20,45,70].map(y=><line key={y} x1="0" y1={y} x2="600" y2={y} stroke="#37534d"/>)}<polyline points={ppgLine('ir')} stroke="#f28b96" strokeWidth="2" fill="none"/><polyline points={ppgLine('red')} stroke="#f1cc85" strokeWidth="2" fill="none"/></svg><p className="text-xs text-slate-500">IR (pink) · Red (gold) · simulated intensity counts, not physiological measurement</p></div>}
  <p className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/30 rounded-lg p-2">Synthetic engineering data only. Not used in ADHD prediction or clinical interpretation. {guest?'Guest: not saved.':data.saved?'Saved with tracked session.':'Not saved to hardware history.'}</p>
  {!guest&&data.saved&&sessionId&&<a className="inline-flex items-center gap-2 text-sm font-semibold text-[#397437] dark:text-emerald-300" href={wearableCsv(sessionId)}><Download className="w-4 h-4"/>Export raw measurements CSV</a>}
 </section>;
};
