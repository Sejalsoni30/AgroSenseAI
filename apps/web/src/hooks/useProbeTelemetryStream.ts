import { useState, useEffect, useRef, useCallback } from 'react';
import { getEngineWsUrl } from '../config/engine';
import { ProbeHealthData } from '../components/ProbeHealthBadge';

export interface TelemetryPoint {
  time: string;
  soilMoisturePct: number | null;
  temperatureC: number | null;
  humidityPct: number | null;
  drsPct: number;
  status: string;
}

export interface LiveTelemetryFrame {
  type: string;
  zone_id: string;
  probe_id: string;
  mqtt_topic: string;
  transport: string;
  source: string;
  fault_mode: string;
  packet_seq: number;
  timestamp: string;
  telemetry: {
    soil_moisture_pct: number | null;
    soil_moisture_vol: number | null;
    temperature_c: number | null;
    humidity_pct: number | null;
    rainfall_mm: number | null;
    ec_ds_m: number | null;
    rssi_dbm: number | null;
    battery_pct: number | null;
    heartbeat_age_seconds: number;
    is_connected: boolean;
  };
  probe_health: ProbeHealthData;
  hardware_control?: any;
  alerts?: any[];
  evaluation: any;
}

interface UseProbeTelemetryOptions {
  zoneId?: string;
  cropName?: string;
  growthStage?: string;
  soilType?: string;
  latitudeDeg?: number;
  rootDepthM?: number;
  areaHa?: number;
  irrigationType?: string;
  probeId?: string;
  autoConnect?: boolean;
}

export function useProbeTelemetryStream(options: UseProbeTelemetryOptions) {
  const {
    zoneId,
    cropName = 'wheat',
    growthStage = 'development',
    soilType = 'loam',
    latitudeDeg = 28.6139,
    rootDepthM = 1.0,
    areaHa = 2.5,
    irrigationType = 'drip',
    probeId,
    autoConnect = true,
  } = options;

  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'disconnected'>('disconnected');
  const [isStreaming, setIsStreaming] = useState<boolean>(true);
  const [latestFrame, setLatestFrame] = useState<LiveTelemetryFrame | null>(null);
  const [history, setHistory] = useState<TelemetryPoint[]>([]);
  const [faultMode, setFaultMode] = useState<string>('normal');

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);

  const sendAction = useCallback((payload: Record<string, any>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (!zoneId || !autoConnect) {
      setWsStatus('disconnected');
      return;
    }

    let closedIntentionally = false;

    const connect = () => {
      if (!mountedRef.current || closedIntentionally) return;
      setWsStatus('connecting');

      const wsUrl = getEngineWsUrl(`/ws/telemetry/${zoneId}`);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!mountedRef.current) return;
        setWsStatus('connected');
        ws.send(
          JSON.stringify({
            action: 'configure',
            crop_name: cropName,
            growth_stage: growthStage,
            soil_type: soilType,
            latitude_deg: latitudeDeg,
            root_depth_m: rootDepthM,
            area_ha: areaHa,
            irrigation_type: irrigationType,
            probe_id: probeId,
            interval_ms: 2000,
          })
        );
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        try {
          const frame: LiveTelemetryFrame = JSON.parse(event.data);
          if (frame && frame.type === 'telemetry_frame') {
            setLatestFrame(frame);
            setFaultMode(frame.fault_mode || 'normal');
            const d = new Date(frame.timestamp);
            const timeLabel = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
            setHistory((prev) => {
              const next = [
                ...prev,
                {
                  time: timeLabel,
                  soilMoisturePct: frame.telemetry.soil_moisture_pct,
                  temperatureC: frame.telemetry.temperature_c,
                  humidityPct: frame.telemetry.humidity_pct,
                  drsPct: Math.round((frame.probe_health?.drs_score ?? 1) * 100),
                  status: frame.probe_health?.status || 'HEALTHY',
                },
              ];
              return next.slice(-25);
            });
          }
        } catch (err) {
          console.error('[IoT Stream] Failed to parse WebSocket frame:', err);
        }
      };

      ws.onclose = () => {
        if (!mountedRef.current) return;
        setWsStatus('disconnected');
        if (!closedIntentionally) {
          reconnectTimerRef.current = window.setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    // Clear history when switching zones
    setHistory([]);
    setLatestFrame(null);
    connect();

    return () => {
      mountedRef.current = false;
      closedIntentionally = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [zoneId, cropName, growthStage, soilType, latitudeDeg, rootDepthM, probeId, autoConnect]);

  const toggleStream = useCallback(() => {
    setIsStreaming((prev) => {
      const next = !prev;
      sendAction({ action: 'toggle_stream', enabled: next });
      return next;
    });
  }, [sendAction]);

  const injectFault = useCallback(
    (mode: 'normal' | 'air_pocket' | 'biofouling' | 'disconnected' | 'wilting_stress' | 'disagreement_spike') => {
      setFaultMode(mode);
      sendAction({ action: 'inject_fault', mode });
    },
    [sendAction]
  );

  const updateActuatorSettings = useCallback(
    (opts: { automationEnabled?: boolean; manualHoldLock?: boolean }) => {
      sendAction({
        action: 'actuator_settings',
        automation_enabled: opts.automationEnabled,
        manual_hold_lock: opts.manualHoldLock,
      });
    },
    [sendAction]
  );

  const pushManualPacket = useCallback(
    (payload: Record<string, any>) => {
      sendAction({ action: 'ingest', payload });
    },
    [sendAction]
  );

  const applyRadarOverride = useCallback(
    (opts: {
      incomingRain6hMm?: number;
      probPct?: number;
      etaMinutes?: number | null;
      clear?: boolean;
    }) => {
      sendAction({
        action: 'radar_override',
        incoming_rain_next_6h_mm: opts.incomingRain6hMm,
        incoming_rain_prob_pct: opts.probPct,
        rain_eta_minutes: opts.etaMinutes,
        clear: Boolean(opts.clear),
      });
    },
    [sendAction]
  );

  return {
    wsStatus,
    isStreaming,
    latestFrame,
    history,
    faultMode,
    toggleStream,
    injectFault,
    pushManualPacket,
    applyRadarOverride,
    updateActuatorSettings,
  };
}
