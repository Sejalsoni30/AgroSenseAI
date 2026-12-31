import React, { useState } from 'react';
import axios from 'axios';
import {
  Power,
  Lock,
  Unlock,
  AlertOctagon,
  CheckCircle2,
  Droplets,
  Wifi,
  WifiOff,
  Activity,
  Gauge,
  Clock
} from 'lucide-react';

export interface HardwareControlData {
  valve_state: 'OPEN' | 'CLOSED' | string;
  pump_state: 'RUNNING' | 'OFF' | string;
  gate_status: string;
  manual_check_required: boolean;
  blocked_by?: string | null;
  confidence_band: string;
  reliability_score: number;
  sensor_disagreement_status?: string;
  disagreement_spread_awc_pct?: number | null;
  is_connected: boolean;
  automation_enabled: boolean;
  manual_hold_lock: boolean;
  mqtt_command_topic: string;
  actuator_id: string;
  target_volume_liters?: number;
  estimated_duration_min?: number;
  flow_rate_lpm?: number;
  reason?: {
    en: string;
    hi: string;
  };
}

interface ValvePumpControlCardProps {
  hardwareControl?: HardwareControlData | null;
  zoneId?: string;
  langView?: 'en' | 'hi';
  onToggleAutomation?: (enabled: boolean) => void;
  onToggleManualLock?: (locked: boolean) => void;
}

export const ValvePumpControlCard: React.FC<ValvePumpControlCardProps> = ({
  hardwareControl,
  zoneId,
  langView = 'en',
  onToggleAutomation,
  onToggleManualLock,
}) => {
  const [verifying, setVerifying] = useState(false);
  const [verifiedMsg, setVerifiedMsg] = useState<string | null>(null);

  if (!hardwareControl) return null;

  const isValveOpen = hardwareControl.valve_state === 'OPEN';
  const isPumpRunning = hardwareControl.pump_state === 'RUNNING';
  const needsManualCheck = hardwareControl.manual_check_required;

  const handleConfirmManualCheck = async () => {
    if (!zoneId) return;
    setVerifying(true);
    setVerifiedMsg(null);
    try {
      await axios.post('/api/actuator/manual-verify', {
        zoneId,
        note: `Manual field inspection confirmed while gate status was ${hardwareControl.gate_status}.`,
      });
      setVerifiedMsg('Field inspection verified & recorded in hardware audit log.');
      setTimeout(() => setVerifiedMsg(null), 4000);
    } catch (err) {
      console.error('Failed to verify manual check:', err);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      className={`p-5 rounded-2xl border-2 shadow-sm space-y-4 ${
        isValveOpen
          ? 'bg-emerald-50/60 border-emerald-400'
          : needsManualCheck
          ? 'bg-rose-50/60 border-rose-400'
          : 'bg-white border-slate-200'
      }`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200/80">
        <div className="flex items-center space-x-2.5">
          <div
            className={`p-2 rounded-xl ${
              isValveOpen
                ? 'bg-emerald-600 text-white'
                : needsManualCheck
                ? 'bg-rose-600 text-white'
                : 'bg-slate-800 text-white'
            }`}
          >
            <Power className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
              Confidence-Gated Hardware Control Layer • {hardwareControl.actuator_id}
            </span>
            <h3 className="text-base font-extrabold text-slate-900">
              Smart Solenoid Valve &amp; Pump Automation
            </h3>
          </div>
        </div>

        {/* Confidence Gate Enforcement Pill */}
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              hardwareControl.confidence_band === 'HIGH'
                ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                : 'bg-amber-100 text-amber-950 border-amber-300'
            }`}
          >
            Confidence Gate: {hardwareControl.confidence_band} (Requires HIGH)
          </span>

          {onToggleManualLock && (
            <button
              type="button"
              onClick={() => onToggleManualLock(!hardwareControl.manual_hold_lock)}
              className={`px-3 py-1 rounded-lg text-[11px] font-bold border flex items-center space-x-1.5 transition cursor-pointer ${
                hardwareControl.manual_hold_lock
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {hardwareControl.manual_hold_lock ? (
                <>
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Release Manual Hold</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Hold Valve Closed</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Live Valve, Pump, Connectivity & Disagreement Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        {/* Valve Relay */}
        <div className="p-3 bg-white rounded-xl border border-slate-200">
          <div className="text-[11px] text-slate-500 font-semibold">Solenoid Valve Relay</div>
          <div className="mt-1 flex items-center space-x-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isValveOpen ? 'bg-emerald-500 animate-ping' : 'bg-rose-500'
              }`}
            />
            <span
              className={`text-base font-black ${
                isValveOpen ? 'text-emerald-700' : 'text-slate-900'
              }`}
            >
              {hardwareControl.valve_state}
            </span>
          </div>
          <div className="text-[10px] text-slate-500 mt-1 font-mono">
            {hardwareControl.gate_status}
          </div>
        </div>

        {/* Water Pump Relay */}
        <div className="p-3 bg-white rounded-xl border border-slate-200">
          <div className="text-[11px] text-slate-500 font-semibold flex items-center justify-between">
            <span>Water Pump State</span>
            <Droplets className="w-3.5 h-3.5 text-blue-600" />
          </div>
          <div
            className={`mt-1 text-base font-black ${
              isPumpRunning ? 'text-blue-700' : 'text-slate-700'
            }`}
          >
            {hardwareControl.pump_state}
          </div>
          <div className="text-[10px] text-slate-500 mt-1 flex items-center space-x-1">
            <Clock className="w-3 h-3" />
            <span>
              {isValveOpen && hardwareControl.estimated_duration_min
                ? `~${hardwareControl.estimated_duration_min} min @ ${hardwareControl.flow_rate_lpm} L/m`
                : 'Fail-safe zero draw'}
            </span>
          </div>
        </div>

        {/* Connectivity Guard */}
        <div className="p-3 bg-white rounded-xl border border-slate-200">
          <div className="text-[11px] text-slate-500 font-semibold flex items-center justify-between">
            <span>Telemetry Link</span>
            {hardwareControl.is_connected ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-rose-600" />
            )}
          </div>
          <div
            className={`mt-1 text-base font-black ${
              hardwareControl.is_connected ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {hardwareControl.is_connected ? 'ONLINE' : 'DROPPED'}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            {hardwareControl.is_connected ? 'Offline-first guard active' : 'Valve auto-locked CLOSED'}
          </div>
        </div>

        {/* Disagreement Guard */}
        <div className="p-3 bg-white rounded-xl border border-slate-200">
          <div className="text-[11px] text-slate-500 font-semibold flex items-center justify-between">
            <span>Sensor Disagreement</span>
            <Activity className="w-3.5 h-3.5 text-purple-600" />
          </div>
          <div
            className={`mt-1 text-sm font-black capitalize ${
              hardwareControl.sensor_disagreement_status === 'possible_sensor_fault'
                ? 'text-rose-700'
                : 'text-emerald-700'
            }`}
          >
            {hardwareControl.sensor_disagreement_status === 'possible_sensor_fault'
              ? 'FAULT SPIKE'
              : 'ALIGNED'}
          </div>
          <div className="text-[10px] text-slate-500 mt-1 flex items-center space-x-1">
            <Gauge className="w-3 h-3" />
            <span>
              {typeof hardwareControl.disagreement_spread_awc_pct === 'number'
                ? `%AWC Spread: ${hardwareControl.disagreement_spread_awc_pct.toFixed(1)}%`
                : 'Module C Verified'}
            </span>
          </div>
        </div>
      </div>

      {/* Fail-Safe Manual Check Prompt OR Live Rationale */}
      {needsManualCheck ? (
        <div className="p-4 bg-white rounded-xl border-2 border-rose-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start space-x-3">
            <AlertOctagon className="w-5 h-5 text-rose-600 flex-shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <div className="font-extrabold text-rose-900 uppercase tracking-wider text-[11px]">
                Fail-Safe Manual Check Prompt • Valve Held Closed
              </div>
              <p className="text-slate-800 font-medium leading-relaxed">
                {langView === 'hi' && hardwareControl.reason?.hi
                  ? hardwareControl.reason.hi
                  : hardwareControl.reason?.en}
              </p>
              {verifiedMsg && (
                <p className="text-emerald-700 font-bold">{verifiedMsg}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleConfirmManualCheck}
            disabled={verifying}
            className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs transition flex items-center space-x-1.5 flex-shrink-0 cursor-pointer disabled:opacity-60"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{verifying ? 'Logging...' : 'Confirm Manual Field Check'}</span>
          </button>
        </div>
      ) : (
        <div className="p-3 bg-white/80 rounded-xl border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <span className="text-slate-700 font-medium">
            {langView === 'hi' && hardwareControl.reason?.hi
              ? hardwareControl.reason.hi
              : hardwareControl.reason?.en}
          </span>
          <span className="text-[10px] font-mono text-slate-500">
            MQTT Cmd: {hardwareControl.mqtt_command_topic}
          </span>
        </div>
      )}

      {onToggleAutomation && (
        <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
          <span>
            Safety invariant: Valve opens only on HIGH confidence (&ge; 85% DRS) with clean telemetry.
          </span>
          <button
            type="button"
            onClick={() => onToggleAutomation(!hardwareControl.automation_enabled)}
            className="font-bold text-forest-700 hover:underline cursor-pointer"
          >
            {hardwareControl.automation_enabled ? 'Disable Auto-Actuation' : 'Enable Auto-Actuation'}
          </button>
        </div>
      )}
    </div>
  );
};
