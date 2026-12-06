import React, { useState, useEffect, useRef } from 'react';
import {
  Cpu,
  Activity,
  Bluetooth,
  Battery,
  AlertCircle,
  Play,
  Square,
  RefreshCw,
  Sliders,
  CheckCircle,
  Radio,
} from 'lucide-react';

export const HardwareStudio: React.FC = () => {
  const [fsmState, setFsmState] = useState<'OFF' | 'IDLE' | 'CONNECTING' | 'READY_CONNECTED' | 'RECORDING' | 'RECONNECTING'>('READY_CONNECTED');
  const [isStreaming, setIsStreaming] = useState<boolean>(true);
  const [bleConnected, setBleConnected] = useState<boolean>(true);
  const [batteryVoltage, setBatteryVoltage] = useState<number>(3.84);
  const [heartRateBpm, setHeartRateBpm] = useState<number>(84);
  const [movementIntensity, setMovementIntensity] = useState<number>(35); // 0-100%

  // Waveform canvas references
  const imuCanvasRef = useRef<HTMLCanvasElement>(null);
  const ppgCanvasRef = useRef<HTMLCanvasElement>(null);

  // Time-series buffers
  const imuBufferRef = useRef<Array<{ ax: number; ay: number; az: number }>>([]);
  const ppgBufferRef = useRef<number[]>([]);
  const phaseRef = useRef<number>(0);

  // Live streaming simulation (50 Hz IMU, 100 Hz PPG per Table 4.18)
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isStreaming && fsmState === 'RECORDING') {
      interval = setInterval(() => {
        phaseRef.current += 0.1;
        const p = phaseRef.current;

        // Generate synthetic wrist actigraphy with motor tremors/fidgeting
        const fidgetMultiplier = movementIntensity / 40;
        const ax = Math.sin(p * 1.8) * 0.4 * fidgetMultiplier + (Math.random() - 0.5) * 0.15;
        const ay = Math.cos(p * 1.2) * 0.6 * fidgetMultiplier + (Math.random() - 0.5) * 0.15;
        const az = 1.0 + Math.sin(p * 0.8) * 0.25 * fidgetMultiplier + (Math.random() - 0.5) * 0.1;

        imuBufferRef.current.push({ ax, ay, az });
        if (imuBufferRef.current.length > 150) imuBufferRef.current.shift();

        // Generate synthetic PPG arterial pulse wave (dicrotic notch)
        const bpmFreq = (heartRateBpm / 60) * Math.PI * 2;
        const t = (Date.now() / 1000) * bpmFreq;
        const rawPulse = Math.sin(t) * 0.7 + Math.sin(t * 2 + 1.2) * 0.35 + Math.sin(t * 3) * 0.1;
        const noise = (Math.random() - 0.5) * 0.08 * fidgetMultiplier;
        ppgBufferRef.current.push(rawPulse + noise);
        if (ppgBufferRef.current.length > 200) ppgBufferRef.current.shift();

        // Render Waveforms
        drawWaveforms();
      }, 30);
    } else {
      drawWaveforms();
    }
    return () => clearInterval(interval);
  }, [isStreaming, fsmState, movementIntensity, heartRateBpm]);

  const drawWaveforms = () => {
    // 1. Draw IMU Canvas
    const imuCanvas = imuCanvasRef.current;
    if (imuCanvas) {
      const ctx = imuCanvas.getContext('2d');
      if (ctx) {
        const w = imuCanvas.width;
        const h = imuCanvas.height;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, w, h);

        // Center line
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();

        const data = imuBufferRef.current;
        if (data.length > 1) {
          const step = w / 150;

          // Ax (Red)
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          data.forEach((d, i) => {
            const x = i * step;
            const y = h / 2 - d.ax * 35;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();

          // Ay (Green)
          ctx.strokeStyle = '#10B981';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          data.forEach((d, i) => {
            const x = i * step;
            const y = h / 2 - d.ay * 35;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();

          // Az (Cyan)
          ctx.strokeStyle = '#06B6D4';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          data.forEach((d, i) => {
            const x = i * step;
            const y = h / 2 - (d.az - 1.0) * 35;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
        }
      }
    }

    // 2. Draw PPG Canvas
    const ppgCanvas = ppgCanvasRef.current;
    if (ppgCanvas) {
      const ctx = ppgCanvas.getContext('2d');
      if (ctx) {
        const w = ppgCanvas.width;
        const h = ppgCanvas.height;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, w, h);

        // Center line
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();

        const ppgData = ppgBufferRef.current;
        if (ppgData.length > 1) {
          const step = w / 200;
          ctx.strokeStyle = '#F43F5E';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ppgData.forEach((val, i) => {
            const x = i * step;
            const y = h / 2 - val * 45;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
        }
      }
    }
  };

  const requestWebBluetooth = async () => {
    const nav = navigator as any;
    if (!nav.bluetooth) {
      alert('Web Bluetooth API is not available in this browser. Running live interactive simulator instead.');
      return;
    }
    try {
      setFsmState('CONNECTING');
      const device = await nav.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: ['battery_service', 'heart_rate'],
      });
      setBleConnected(true);
      setFsmState('READY_CONNECTED');
    } catch (err: any) {
      console.warn('Bluetooth request cancelled or failed:', err);
      setFsmState('READY_CONNECTED');
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-8">
      {/* Page Title */}
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Turtle-Watch Wearable Hardware Subsystem
          </h1>
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span>Chapter 4.4 Hardware Architecture</span>
            <span aria-hidden="true">·</span>
            <span>Adafruit CPX (ATSAMD21)</span>
            <span aria-hidden="true">·</span>
            <span>LSM6DSOX 6-Axis IMU</span>
            <span aria-hidden="true">·</span>
            <span>MAX30102 Optical PPG</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={requestWebBluetooth}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors shadow-sm"
          >
            <Bluetooth className="w-4 h-4" />
            <span>Connect Web Bluetooth</span>
          </button>
        </div>
      </div>

      {/* Hardware Telemetry & Real-Time Waveform Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: State Machine & Specifications */}
        <div className="space-y-6">
          {/* FSM Controller Card (Figure 4.14) */}
          <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-400">
                Operating FSM State (Figure 4.14)
              </span>
              <span className="text-xs font-mono font-bold text-cyan-600 dark:text-cyan-400">
                {fsmState}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(['OFF', 'IDLE', 'CONNECTING', 'READY_CONNECTED', 'RECORDING', 'RECONNECTING'] as const).map(st => (
                <button
                  key={st}
                  onClick={() => setFsmState(st)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded-md border transition-colors ${
                    fsmState === st
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-bold border-transparent shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:text-slate-900'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex justify-between items-center">
                <span>BLE Wireless Link:</span>
                <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                  {bleConnected ? 'CONNECTED (Solid Blue)' : 'DISCONNECTED'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span>Battery Level:</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {batteryVoltage.toFixed(2)} V (3.7V 500mAh LiPo)
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span>Payload Rate:</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  ~1.2 kB/s (Table 4.18)
                </span>
              </div>
            </div>
          </div>

          {/* Component Specifications (Table 4.17) */}
          <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <h3 className="text-xs uppercase font-mono tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-800 pb-2">
              BOM Component Stack (Table 4.17)
            </h3>
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between">
                <div>
                  <strong className="block text-slate-900 dark:text-white">CPX ATSAMD21</strong>
                  <span className="text-[11px] text-slate-500">48 MHz Arm Cortex-M0+</span>
                </div>
                <span className="font-mono text-slate-500">150 AED</span>
              </div>
              <div className="flex justify-between">
                <div>
                  <strong className="block text-slate-900 dark:text-white">LSM6DSOX 6-Axis IMU</strong>
                  <span className="text-[11px] text-slate-500">±16g Accel, ±2000 dps Gyro (I²C 0x6A)</span>
                </div>
                <span className="font-mono text-slate-500">250 AED</span>
              </div>
              <div className="flex justify-between">
                <div>
                  <strong className="block text-slate-900 dark:text-white">MAX30102 PPG</strong>
                  <span className="text-[11px] text-slate-500">Red (660nm) & IR (880nm), 18-bit ADC</span>
                </div>
                <span className="font-mono text-slate-500">50 AED</span>
              </div>
              <div className="flex justify-between">
                <div>
                  <strong className="block text-slate-900 dark:text-white">Bluefruit LE SPI Friend</strong>
                  <span className="text-[11px] text-slate-500">nRF51822 BLE Module</span>
                </div>
                <span className="font-mono text-slate-500">150 AED</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right 2 Columns: Live Sensors Telemetry Waveforms */}
        <div className="lg:col-span-2 space-y-6">
          {/* Actigraphy / Accelerometer Waveform (50 Hz) */}
          <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Wrist Actigraphy: LSM6DSOX 3-Axis Acceleration (50 Hz)
                </h3>
                <div className="flex items-center gap-3 text-xs font-mono mt-1">
                  <span className="text-red-500 font-semibold">● Ax (Pitch)</span>
                  <span className="text-emerald-500 font-semibold">● Ay (Roll)</span>
                  <span className="text-cyan-500 font-semibold">● Az (Yaw/Gravity)</span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-500">Fidgeting:</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={movementIntensity}
                  onChange={e => setMovementIntensity(Number(e.target.value))}
                  className="w-24 accent-cyan-600"
                />
              </div>
            </div>

            <div className="w-full h-36 bg-slate-900 rounded-xl overflow-hidden border border-slate-800 relative">
              <canvas
                ref={imuCanvasRef}
                width={700}
                height={144}
                className="w-full h-full"
              />
            </div>
          </div>

          {/* Photoplethysmography (PPG) Waveform (100 Hz) */}
          <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Physiological Sensing: MAX30102 PPG Optical Pulse Waveform (100 Hz)
                </h3>
                <div className="flex items-center gap-3 text-xs font-mono mt-1 text-slate-500">
                  <span className="text-rose-500 font-semibold">● Infrared Absorption (880nm)</span>
                  <span>·</span>
                  <span className="text-slate-700 dark:text-slate-300 font-bold">
                    Estimated PR: {heartRateBpm} BPM
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-500">Pulse Rate:</span>
                <input
                  type="range"
                  min="60"
                  max="120"
                  value={heartRateBpm}
                  onChange={e => setHeartRateBpm(Number(e.target.value))}
                  className="w-24 accent-rose-600"
                />
              </div>
            </div>

            <div className="w-full h-36 bg-slate-900 rounded-xl overflow-hidden border border-slate-800 relative">
              <canvas
                ref={ppgCanvasRef}
                width={700}
                height={144}
                className="w-full h-full"
              />
            </div>
          </div>

          {/* Temporal Alignment & Synchronization (Section 2.4 & RQ3) */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
            <div className="flex items-center gap-2 text-slate-900 dark:text-white font-semibold">
              <Radio className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <span>Multi-Modal Temporal Synchronization (Research Question RQ3)</span>
            </div>
            <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
              Eye-tracking coordinates arrive at ~30 Hz, IMU samples at 50 Hz, and PPG frames at 100 Hz. Synchronization packets embed high-resolution microsecond timestamps to align visual stimulus events with motor restlessness and pulse rate variability intervals.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
