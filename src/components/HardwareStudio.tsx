import React,{useEffect,useState} from 'react';
import {Activity,Bluetooth,Cpu,Database,RefreshCw,Download,Settings2,Watch} from 'lucide-react';
import {getWearableRecords,SavedWearable,WearableController,wearableCsv} from '../services/wearable';
import {WearableResults} from './WearableResults';

const panel='rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] bg-white dark:bg-[#101D16] p-5 space-y-3';
const button='rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed';
const green=button+' bg-[#3F7D35] hover:bg-[#295723] text-white';
const outline=button+' border border-[#DCE5DE] dark:border-[#42614b] hover:bg-[#F6F8F6] dark:hover:bg-[#172A20]';
const pill=(ok:boolean)=>'rounded-full px-3 py-1 text-xs font-semibold '+(ok?'bg-emerald-100 text-emerald-900':'bg-amber-100 text-amber-900');
export function WearableConnections({wearable:w,compact=false}:{wearable:WearableController;compact?:boolean}){
 const connected=w.ble.state==='connected';
 const virtualDisconnect=w.virtualReady||w.status.state==='RECONNECTING';
 return <div className={'grid gap-3 '+(compact?'sm:grid-cols-2':'md:grid-cols-2')}>
  <section className={panel}>
   <div className="flex items-center justify-between gap-3 flex-wrap"><h3 className="font-bold flex items-center gap-2"><Bluetooth className="text-blue-500 w-5 h-5"/>Physical Bluetooth</h3><span className={pill(connected)}>{connected?'Connected':w.ble.state==='connecting'?'Connecting…':'Not connected'}</span></div>
   <p className="text-xs text-slate-500 dark:text-slate-300">{connected?w.ble.name+' · GATT connected, no sensor data read':'Discover a compatible nearby BLE peripheral. Optional for simulation.'}</p>
   <button type="button" className={connected?outline:button+' bg-blue-600 text-white hover:bg-blue-700'} onClick={connected?w.disconnectBluetooth:w.connectBluetooth} disabled={w.ble.state==='connecting'}>{connected?'Disconnect Bluetooth':'Scan & Connect Bluetooth'}</button>
   {w.ble.error&&<p role="alert" className="text-xs text-amber-700 dark:text-amber-300">{w.ble.error}</p>}
  </section>
  <section className={panel}>
   <div className="flex items-center justify-between gap-3 flex-wrap"><h3 className="font-bold flex items-center gap-2"><Cpu className="text-[#3F7D35] w-5 h-5"/>Virtual wearable</h3><span className={pill(w.virtualReady||w.status.assessmentActive===true)}>{w.status.assessmentActive?'Assessment recording':w.virtualReady?'Connected':w.status.state==='CONNECTING'?'Connecting…':w.status.reachable?'Not connected':'Service offline'}</span></div>
   <p className="text-xs text-slate-500 dark:text-slate-300">{w.status.deviceId||'TURTLE-VIRTUAL-01'} · Synthetic data over local HTTP</p>
   <button type="button" className={virtualDisconnect?outline:green} disabled={w.busy||w.status.assessmentActive||w.status.state==='CONNECTING'||!w.status.reachable} onClick={()=>virtualDisconnect?w.command('disconnect'):w.connectVirtual()}>{virtualDisconnect?'Disconnect simulator':'Connect virtual wearable'}</button>
   {w.error&&<p role="alert" className="text-xs text-amber-700 dark:text-amber-300">{w.error}</p>}
   {!w.status.reachable&&<p className="text-xs text-amber-700 dark:text-amber-300">Start using npm run dev:hardware.</p>}
  </section>
 </div>;
}
function Wave({series,labels,colors,title}:{series:number[][];labels:string[];colors:string[];title:string}){
 const vals=series.flat();const lo=Math.min(...vals),hi=Math.max(...vals);const range=Math.max(1e-6,hi-lo);
 return <div className="space-y-2"><h4 className="text-sm font-semibold">{title}</h4><div className="rounded-xl bg-[#102b29] p-3">
  <svg viewBox="0 0 620 130" className="w-full h-36" role="img" aria-label={title}>
   {[15,40,65,90,115].map(y=><line key={y} x1="0" y1={y} x2="620" y2={y} stroke="#37534d" strokeWidth="1"/>)}
   {series.map((v,k)=><polyline key={k} points={v.map((n,i)=>`${i/Math.max(1,v.length-1)*620},${115-(n-lo)/range*100}`).join(' ')} stroke={colors[k]} strokeWidth="1.8" fill="none"/>)}
   {!vals.length&&<text x="310" y="65" fill="#a8c1b9" textAnchor="middle" fontSize="13">Start preview to receive measurements</text>}
  </svg><div className="flex gap-4 text-xs text-white">{labels.map((v,i)=><span key={v}><span style={{color:colors[i]}}>●</span> {v}</span>)}</div>
 </div></div>;
}
export const HardwareStudio:React.FC<{wearable:WearableController;sessionsRefreshKey:number}> = ({wearable:w,sessionsRefreshKey})=>{
 const [records,setRecords]=useState<SavedWearable[]>([]);
 const [historyError,setHistoryError]=useState('');
 const [selected,setSelected]=useState<string|null>(null);
 const [gyro,setGyro]=useState(false);
 const [showAll,setShowAll]=useState(false);
 const load=()=>{setHistoryError('');getWearableRecords().then(r=>setRecords(r.records)).catch(()=>setHistoryError('Hardware history unavailable.'));};
 useEffect(load,[sessionsRefreshKey]);
 const s=w.status;
 const recent=s.recent||[];
 const imu=recent.flatMap(p=>p.imu),ppg=recent.flatMap(p=>p.ppg);
 const preview=s.state==='RECORDING'&&!s.assessmentActive;
 const active=['RECORDING','RECONNECTING'].includes(s.state||'');
 const selectedRecord=records.find(r=>r.sessionId===selected);
 const shown=showAll?records:records.slice(0,12);
 const configure=(k:string,v:unknown)=>w.command('configure',{[k]:v});
 return <div className="space-y-5">
  <header className="rounded-2xl bg-[#1E3E29] text-white p-6"><div className="text-xs text-[#A7F3D0] font-mono">ENGINEERING / HARDWARE VALIDATION</div><h2 className="text-2xl font-bold flex items-center gap-2 mt-1"><Watch className="w-6 h-6"/>Turtle-Watch Hardware Studio</h2><p className="text-sm text-[#D0E4D4] mt-1">Device connectivity, automatic simulation and saved assessment recordings.</p></header>
  <WearableConnections wearable={w}/>
  <section className={panel}>
   <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-lg flex items-center gap-2"><Activity className="w-5 h-5 text-[#3F7D35]"/>Live measurement preview</h3><span className={pill(preview)}>{s.assessmentActive?'Reserved for assessment':preview?'Receiving synthetic data':'Preview only · not saved'}</span></div>
   <p className="text-sm text-slate-500 dark:text-slate-300">The independent virtual device generates varying sensor signals automatically. Preview recordings are temporary; only tracked assessments save data.</p>
   <div className="flex flex-wrap gap-2">
    <button type="button" disabled={w.busy||s.assessmentActive||!w.virtualReady||active} className={green} onClick={()=>w.command('start')}>Start live preview</button>
    <button type="button" disabled={w.busy||s.assessmentActive||!active} className={outline} onClick={()=>w.command('stop')}>Stop preview</button>
    <button type="button" disabled={w.busy||s.assessmentActive||active||!s.reachable} className={outline} onClick={()=>w.command('clear')}>Clear preview</button>
   </div>
   <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
   {[['Elapsed',`${((s.elapsedMs||0)/1000).toFixed(1)} s`],['IMU / PPG',`${s.stats?.imuSamples??0} / ${s.stats?.ppgSamples??0}`],['Packet continuity',`${s.stats?.receivedPackets??0} rx · ${s.stats?.missingPackets??0} lost`],['Engineering SQI',s.stats?.quality??'—']].map(([k,v])=><div className="rounded-xl bg-[#F6F8F6] dark:bg-[#172A20] p-3" key={k}><div className="text-xs text-slate-500 dark:text-slate-300">{k}</div><div className="text-lg font-bold">{v}</div></div>)}
   </div>
   <div className="flex justify-between items-center gap-2"><span className="text-xs text-slate-500">IMU: 50 Hz · PPG: 100 Hz · pulse input {recent.at(-1)?.bpmSetting??s.settings?.bpm??'—'} BPM · battery {s.batteryV?.toFixed(2)??'—'} V</span><button type="button" className={outline} onClick={()=>setGyro(v=>!v)}>{gyro?'Show acceleration':'Show gyroscope'}</button></div>
   <Wave title={gyro?'Angular rate · °/s':'Acceleration · g'} series={gyro?[imu.map(x=>x.gx),imu.map(x=>x.gy),imu.map(x=>x.gz)]:[imu.map(x=>x.ax),imu.map(x=>x.ay),imu.map(x=>x.az)]} labels={['X','Y','Z']} colors={['#74c98a','#62c6e6','#eeae70']}/>
   <Wave title="Red and infrared PPG · synthetic ADC counts" series={[ppg.map(x=>x.ir),ppg.map(x=>x.red)]} labels={['IR','Red']} colors={['#f28b96','#f1cc85']}/>
   <details className="rounded-xl border border-[#DCE5DE] dark:border-[#21382B] p-4">
    <summary className="cursor-pointer font-semibold text-sm"><Settings2 className="inline w-4 h-4 mr-2"/>Advanced simulation & fault testing</summary>
    <fieldset disabled={w.busy||s.assessmentActive||!s.reachable} className="mt-4 space-y-4 disabled:opacity-50">
     <div className="flex gap-1 flex-wrap">{['OFF','IDLE','CONNECTING','READY_CONNECTED','RECORDING','RECONNECTING','LOW_BATTERY','ERROR_STATE'].map(x=><span key={x} className={'text-[10px] rounded-md px-2 py-1 border '+(s.state===x?'bg-[#1E3E29] text-white':'border-[#DCE5DE] dark:border-[#42614b]')}>{x}</span>)}</div>
     <div className="flex gap-1.5">{Array.from({length:10},(_,i)=><span key={i} className={'w-4 h-4 rounded-full '+(s.state==='ERROR_STATE'?'bg-red-500':active?'bg-emerald-500':w.virtualReady?'bg-blue-500':'bg-slate-300')}/>)}</div>
     <div className="grid sm:grid-cols-2 gap-3">
      <label className="text-sm">Pulse input (BPM)<input key={'bpm'+s.settings?.bpm} type="range" min="60" max="125" defaultValue={s.settings?.bpm??84} className="block w-full accent-[#3F7D35]" onPointerUp={e=>configure('bpm',Number(e.currentTarget.value))} onKeyUp={e=>configure('bpm',Number(e.currentTarget.value))}/><span>{s.settings?.bpm??84}</span></label>
      <label className="text-sm">Motion intensity<input key={'motion'+s.settings?.motion} type="range" min="0" max="200" defaultValue={s.settings?.motion??30} className="block w-full accent-[#3F7D35]" onPointerUp={e=>configure('motion',Number(e.currentTarget.value))} onKeyUp={e=>configure('motion',Number(e.currentTarget.value))}/><span>{s.settings?.motion??30}%</span></label>
      <label className="text-sm">Battery voltage<input key={'battery'+s.settings?.battery} type="range" min="3.15" max="4.2" step=".01" defaultValue={s.settings?.battery??3.87} className="block w-full accent-[#3F7D35]" onPointerUp={e=>configure('battery',Number(e.currentTarget.value))} onKeyUp={e=>configure('battery',Number(e.currentTarget.value))}/><span>{s.settings?.battery??3.87} V</span></label>
      <label className="text-sm">Preview speed<select className="block w-full border rounded-lg p-2 bg-white dark:bg-[#172A20]" value={s.settings?.speed??1} onChange={e=>configure('speed',Number(e.target.value))}><option value="1">1× normal</option><option value="10">10× demonstration</option></select></label>
      {([['automatic','Automatic signal variation'],['dropLink','Drop virtual link'],['poorContact','Poor PPG contact'],['stallFifo','Stall FIFO reads'],['sensorFault','Inject sensor fault']] as const).map(([k,label])=><label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.settings?.[k]??false} onChange={e=>configure(k,e.target.checked)}/>{label}</label>)}
     </div>
     <p className="text-xs text-slate-500">FIFO {s.fifoOccupancy??0}/32 · {s.fifoOverflows??0} overflows · {s.stats?.saturatedImu??0} saturated samples.</p>
     <button type="button" className={outline} disabled={active||s.state==='CONNECTING'} onClick={()=>w.command('reset')}>Reset virtual device</button>
     <div className="bg-[#102b29] text-emerald-100 rounded-lg p-3 text-xs font-mono max-h-40 overflow-auto">{(s.transitions||[]).slice(-8).reverse().map((t,i)=><div key={i}>{t.state}: {t.reason}</div>)}</div>
    </fieldset>
   </details>
  </section>
  <section className={panel}>
   <div className="flex flex-wrap justify-between items-center gap-2"><h3 className="text-lg font-bold flex items-center gap-2"><Database className="w-5 h-5 text-[#3F7D35]"/>Saved hardware recordings</h3><button type="button" className={outline} onClick={load}><RefreshCw className="w-4 h-4 inline mr-2"/>Refresh</button></div>
   <p className="text-sm text-slate-500 dark:text-slate-300">Tracked assessments only. Legacy or imported sessions show a placeholder when no wearable recording exists.</p>
   {historyError&&<p role="alert" className="text-sm text-amber-600">{historyError}</p>}
   <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr className="border-b border-[#DCE5DE] dark:border-[#21382B] text-xs text-slate-500"><th className="py-2 pr-3">Session / participant</th><th className="py-2 pr-3">Source</th><th className="py-2 pr-3">Duration</th><th className="py-2">Actions</th></tr></thead><tbody>{shown.map(r=><tr key={r.sessionId} className="border-b border-[#DCE5DE] dark:border-[#21382B]"><td className="py-3 pr-3"><div className="font-semibold">{r.sessionId}</div><div className="text-xs text-slate-500">{r.participantId}</div></td><td className="py-3 pr-3">{r.summary?<span className="text-emerald-700 dark:text-emerald-300 font-medium">Emulated · {r.summary.status}</span>:<span className="text-slate-500">Placeholder</span>}</td><td className="py-3 pr-3">{r.summary?`${(r.summary.durationMs/1000).toFixed(1)} s`:'—'}</td><td className="py-3 flex flex-wrap gap-2"><button type="button" className="text-sm font-semibold text-[#397437] dark:text-emerald-300" onClick={()=>setSelected(r.sessionId)}>View</button>{r.summary&&<a href={wearableCsv(r.sessionId)} className="text-sm font-semibold text-[#397437] dark:text-emerald-300"><Download className="w-4 h-4 inline"/> CSV</a>}</td></tr>)}</tbody></table></div>
   {!shown.length&&<p className="text-sm text-slate-500">No tracked sessions yet.</p>}
   {records.length>12&&<button type="button" className={outline} onClick={()=>setShowAll(v=>!v)}>{showAll?'Show recent':'View all'}</button>}
   {selectedRecord&&<div className="space-y-2"><div className="flex justify-between"><strong>{selectedRecord.sessionId}</strong><button type="button" onClick={()=>setSelected(null)} className="text-sm text-slate-500">Close</button></div><WearableResults summary={selectedRecord.summary} sessionId={selectedRecord.sessionId}/></div>}
  </section>
 </div>;
};
