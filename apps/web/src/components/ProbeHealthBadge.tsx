import React from 'react';
import {
  Activity,
  AlertTriangle,
  WifiOff,
  Wind,
  FlaskConical,
  Zap,
  ShieldCheck,
  Radio,
  BatteryCharging
} from 'lucide-react';

export interface ProbeHealthData {
  status: 'HEALTHY' | 'BIOFOULING_DRIFT' | 'AIR_POCKET' | 'DISCONNECTED' | 'SENSOR_SPIKE' | 'DEGRADED' | string;
  label: string;
  severity: 'healthy' | 'warning' | 'critical' | 'offline' | string;
  summary: string;
  recommended_action?: string;
  detected_anomalies?: string[];
  drs_score?: number;
  heartbeat_age_seconds?: number;
}

interface ProbeHealthBadgeProps {
  probeHealth?: ProbeHealthData | null;
  size?: 'sm' | 'lg';
  probeId?: string;
  rssiDbm?: number | null;
  batteryPct?: number | null;
  ecDsM?: number | null;
  className?: string;
}

export const ProbeHealthBadge: React.FC<ProbeHealthBadgeProps> = ({
  probeHealth,
  size = 'sm',
  probeId,
  rssiDbm,
  batteryPct,
  ecDsM,
  className = ''
}) => {
  const status = probeHealth?.status || 'HEALTHY';

  const getVisualConfig = () => {
    switch (status) {
      case 'AIR_POCKET':
        return {
          pillBg: 'bg-rose-100 text-rose-900 border-rose-400',
          cardBg: 'bg-rose-50/90 border-rose-300 text-rose-950',
          iconBg: 'bg-rose-600 text-white',
          dotColor: 'bg-rose-500',
          icon: <Wind className={size === 'lg' ? 'w-5 h-5' : 'w-3.5 h-3.5'} />,
          label: probeHealth?.label || 'Air Pocket Detected'
        };
      case 'BIOFOULING_DRIFT':
        return {
          pillBg: 'bg-amber-100 text-amber-950 border-amber-400',
          cardBg: 'bg-amber-50/90 border-amber-300 text-amber-950',
          iconBg: 'bg-amber-600 text-white',
          dotColor: 'bg-amber-500',
          icon: <FlaskConical className={size === 'lg' ? 'w-5 h-5' : 'w-3.5 h-3.5'} />,
          label: probeHealth?.label || 'Biofouling / Salinity Drift'
        };
      case 'DISCONNECTED':
        return {
          pillBg: 'bg-slate-200 text-slate-800 border-slate-400',
          cardBg: 'bg-slate-100 border-slate-300 text-slate-900',
          iconBg: 'bg-slate-700 text-white',
          dotColor: 'bg-rose-500',
          icon: <WifiOff className={size === 'lg' ? 'w-5 h-5' : 'w-3.5 h-3.5'} />,
          label: probeHealth?.label || 'Sensor Disconnected'
        };
      case 'SENSOR_SPIKE':
        return {
          pillBg: 'bg-orange-100 text-orange-950 border-orange-400',
          cardBg: 'bg-orange-50/90 border-orange-300 text-orange-950',
          iconBg: 'bg-orange-600 text-white',
          dotColor: 'bg-orange-500',
          icon: <Zap className={size === 'lg' ? 'w-5 h-5' : 'w-3.5 h-3.5'} />,
          label: probeHealth?.label || 'Transient Spike'
        };
      case 'DEGRADED':
        return {
          pillBg: 'bg-amber-100 text-amber-900 border-amber-300',
          cardBg: 'bg-amber-50/80 border-amber-300 text-amber-950',
          iconBg: 'bg-amber-500 text-white',
          dotColor: 'bg-amber-500',
          icon: <AlertTriangle className={size === 'lg' ? 'w-5 h-5' : 'w-3.5 h-3.5'} />,
          label: probeHealth?.label || 'Degraded Telemetry'
        };
      default:
        return {
          pillBg: 'bg-emerald-100 text-emerald-900 border-emerald-400',
          cardBg: 'bg-emerald-50/80 border-emerald-300 text-emerald-950',
          iconBg: 'bg-emerald-600 text-white',
          dotColor: 'bg-emerald-500',
          icon: <ShieldCheck className={size === 'lg' ? 'w-5 h-5' : 'w-3.5 h-3.5'} />,
          label: probeHealth?.label || 'Probe Healthy'
        };
    }
  };

  const cfg = getVisualConfig();
  const drsPct =
    typeof probeHealth?.drs_score === 'number'
      ? `${Math.round(probeHealth.drs_score * 100)}%`
      : null;

  if (size === 'sm') {
    return (
      <span
        title={probeHealth?.summary || cfg.label}
        className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border shadow-2xs ${cfg.pillBg} ${className}`}
      >
        <span className="relative flex h-2 w-2">
          {status === 'HEALTHY' && (
            <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${cfg.dotColor} opacity-75`} />
          )}
          <span className={`relative inline-flex rounded-full h-2 w-2 ${cfg.dotColor}`} />
        </span>
        {cfg.icon}
        <span>Probe Health: {cfg.label}</span>
        {drsPct && <span className="opacity-75 font-mono">({drsPct})</span>}
      </span>
    );
  }

  return (
    <div className={`p-4 rounded-xl border ${cfg.cardBg} ${className}`}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start space-x-3">
          <div className={`p-2 rounded-lg flex-shrink-0 ${cfg.iconBg}`}>
            {cfg.icon}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider opacity-75">
                Module B Gatekeeper • Probe Health
              </span>
              {probeId && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/70 border border-slate-300/70 text-slate-700">
                  {probeId}
                </span>
              )}
            </div>
            <div className="text-sm font-extrabold mt-0.5 flex items-center space-x-2">
              <span>{cfg.label}</span>
              {drsPct && (
                <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-white/80 border border-current/20">
                  DRS {drsPct}
                </span>
              )}
            </div>
            <p className="text-xs opacity-90 mt-1 leading-relaxed">
              {probeHealth?.summary || 'Evaluating live dielectric & meteorological plausibility.'}
            </p>
          </div>
        </div>

        {/* Probe Hardware Telemetry Chips */}
        <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5 text-[11px] font-medium flex-shrink-0">
          {typeof rssiDbm === 'number' && (
            <span className="inline-flex items-center space-x-1 bg-white/75 px-2 py-0.5 rounded border border-slate-300/70 text-slate-700">
              <Radio className="w-3 h-3 text-forest-700" />
              <span>RSSI: {rssiDbm} dBm</span>
            </span>
          )}
          {typeof batteryPct === 'number' && (
            <span className="inline-flex items-center space-x-1 bg-white/75 px-2 py-0.5 rounded border border-slate-300/70 text-slate-700">
              <BatteryCharging className="w-3 h-3 text-emerald-700" />
              <span>Battery: {batteryPct}%</span>
            </span>
          )}
          {typeof ecDsM === 'number' && (
            <span className="inline-flex items-center space-x-1 bg-white/75 px-2 py-0.5 rounded border border-slate-300/70 text-slate-700">
              <Activity className="w-3 h-3 text-sky-700" />
              <span>EC: {ecDsM.toFixed(2)} dS/m</span>
            </span>
          )}
        </div>
      </div>

      {probeHealth?.detected_anomalies && probeHealth.detected_anomalies.length > 0 && (
        <div className="mt-3 pt-2.5 border-t border-current/15 space-y-1">
          {probeHealth.detected_anomalies.map((anom, idx) => (
            <div key={idx} className="text-[11px] font-semibold flex items-center space-x-1.5">
              <AlertTriangle className="w-3 h-3 flex-shrink-0" />
              <span>{anom}</span>
            </div>
          ))}
          {probeHealth.recommended_action && (
            <div className="text-[11px] opacity-85 pt-1">
              <strong>Recommended Action:</strong> {probeHealth.recommended_action}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
