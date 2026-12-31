import axios from 'axios';

const rawEngineUrl = (process.env.ENGINE_URL || 'http://127.0.0.1:8000').trim();
const ENGINE_BASE_URL = rawEngineUrl.startsWith('http://') || rawEngineUrl.startsWith('https://')
  ? rawEngineUrl
  : `http://${rawEngineUrl}:8000`;

export interface EngineEvaluatePayload {
  zone_id?: string;
  crop_name: string;
  growth_stage: string;
  soil_type: string;
  soil_moisture?: number | null;
  soil_moisture_source?: string;
  temperature?: number | null;
  temperature_source?: string;
  humidity?: number | null;
  humidity_source?: string;
  rainfall?: number | null;
  rainfall_source?: string;
  solar_radiation_mj?: number | null;
  wind_speed_2m?: number | null;
  weather_age_seconds?: number;
  timestamp?: string;
  recent_moisture_history?: number[];
  weather_forecast?: any;
  latitude_deg?: number;
  longitude_deg?: number;
  root_depth_m?: number;
  heartbeat_age_seconds?: number;
  is_connected?: boolean;
  ec_ds_m?: number;
  probe_id?: string;
  incoming_rain_next_6h_mm?: number;
  incoming_rain_prob_pct?: number;
  rain_eta_minutes?: number | null;
  sensor_disagreement_status?: string;
  disagreement_spread_awc_pct?: number;
  zone_area_ha?: number;
  irrigation_type?: string;
  automation_enabled?: boolean;
  manual_hold_lock?: boolean;
}

export async function callEngineEvaluate(payload: EngineEvaluatePayload) {
  try {
    const res = await axios.post(`${ENGINE_BASE_URL}/evaluate`, payload, { timeout: 5000 });
    return res.data;
  } catch (err: any) {
    console.error('[EngineClient] Evaluate call failed:', err.message);
    throw new Error(`Decision Engine unreachable or failed: ${err.message}`);
  }
}

export async function callEngineDisagreement(zones: any[]) {
  try {
    const res = await axios.post(`${ENGINE_BASE_URL}/disagreement`, { zones }, { timeout: 5000 });
    return res.data;
  } catch (err: any) {
    console.error('[EngineClient] Disagreement call failed:', err.message);
    throw new Error(`Decision Engine disagreement failed: ${err.message}`);
  }
}

export async function callEngineWhatIf(baseline: EngineEvaluatePayload, modifications: any) {
  try {
    const res = await axios.post(`${ENGINE_BASE_URL}/whatif`, { baseline, modifications }, { timeout: 5000 });
    return res.data;
  } catch (err: any) {
    console.error('[EngineClient] WhatIf call failed:', err.message);
    throw new Error(`Decision Engine what-if failed: ${err.message}`);
  }
}

export async function callEngineIoTIngest(packet: Record<string, any>) {
  try {
    const res = await axios.post(`${ENGINE_BASE_URL}/iot/ingest`, packet, { timeout: 5000 });
    return res.data;
  } catch (err: any) {
    console.error('[EngineClient] IoT ingest call failed:', err.message);
    throw new Error(`Decision Engine IoT ingest failed: ${err.message}`);
  }
}

export async function callEngineIoTProbes() {
  try {
    const res = await axios.get(`${ENGINE_BASE_URL}/iot/probes`, { timeout: 5000 });
    return res.data;
  } catch (err: any) {
    console.error('[EngineClient] IoT probes fetch failed:', err.message);
    throw new Error(`Decision Engine IoT probes unreachable: ${err.message}`);
  }
}

