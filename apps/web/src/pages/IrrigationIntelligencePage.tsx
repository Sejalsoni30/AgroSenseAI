import React, { useState, useEffect } from 'react';
import axios from 'axios';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import {
  Droplet,
  ShieldCheck,
  CloudSun,
  Upload,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Activity,
  Layers,
  Sparkles,
  Info,
  Radio,
  Pause,
  Play,
  Thermometer,
  Droplets,
  Wifi,
  WifiOff,
  Terminal,
  BookmarkCheck,
  Wind,
  FlaskConical,
  BellRing,
  CloudRain,
  MapPin
} from 'lucide-react';
import { useFarm } from '../context/FarmContext';
import { useAlerts } from '../context/AlertContext';
import { ConfidenceBadge } from '../components/ConfidenceBadge';
import { SourceBadge } from '../components/SourceBadge';
import { ProbeHealthBadge } from '../components/ProbeHealthBadge';
import { ValvePumpControlCard } from '../components/ValvePumpControlCard';
import { useProbeTelemetryStream } from '../hooks/useProbeTelemetryStream';

export const IrrigationIntelligencePage: React.FC = () => {
  const { activeFarm, activeZone, zones, setActiveZone } = useFarm();
  const { notifyFromEngineAlerts } = useAlerts();

  // Primary Ingestion Tab: Live IoT Stream (MQTT / WebSockets) replaces manual inputs by default
  const [inputTab, setInputTab] = useState<'live' | 'csv' | 'manual'>('live');
  const [autoEvalLive, setAutoEvalLive] = useState<boolean>(true);
  const [showMqttGuide, setShowMqttGuide] = useState<boolean>(false);
  const [snapshotSavedMsg, setSnapshotSavedMsg] = useState<string | null>(null);

  // Manual override / fallback form state
  const [soilMoisture, setSoilMoisture] = useState<string>('24.5');
  const [moistureSource, setMoistureSource] = useState<string>('measured');
  const [temperature, setTemperature] = useState<string>('31.2');
  const [humidity, setHumidity] = useState<string>('44.0');
  const [rainfall, setRainfall] = useState<string>('0.0');

  // CSV Import State
  const [csvText, setCsvText] = useState<string>('');
  const [csvStatus, setCsvStatus] = useState<string | null>(null);

  // Weather & Hyperlocal Radar state from Open-Meteo + RainViewer
  const [weatherData, setWeatherData] = useState<any | null>(null);
  const [weatherLoading, setWeatherLoading] = useState<boolean>(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [radarStormSimulated, setRadarStormSimulated] = useState<boolean>(false);

  // Decision Evaluation State
  const [evaluationResult, setEvaluationResult] = useState<any | null>(null);
  const [evaluating, setEvaluating] = useState<boolean>(false);
  const [evalError, setEvalError] = useState<string | null>(null);

  // Language toggle for explanation summary
  const [langView, setLangView] = useState<'en' | 'hi'>('en');

  // Live IoT Telemetry WebSocket Stream directly into FastAPI
  const {
    wsStatus,
    isStreaming,
    latestFrame,
    history: streamHistory,
    faultMode,
    toggleStream,
    injectFault,
    applyRadarOverride,
    updateActuatorSettings,
  } = useProbeTelemetryStream({
    zoneId: activeZone?._id,
    cropName: activeZone?.cropName || 'wheat',
    growthStage: activeZone?.growthStage || 'development',
    soilType: activeZone?.soilType || 'loam',
    latitudeDeg: activeZone?.location?.latitude ?? activeFarm?.location?.latitude ?? 28.6139,
    rootDepthM: activeZone?.rootDepthM || 1.0,
    areaHa: activeZone?.areaHa || 2.5,
    irrigationType: activeZone?.irrigationType || 'drip',
    probeId: activeZone?.sensorId,
    autoConnect: Boolean(activeZone?._id),
  });

  // Automatically sync FastAPI live evaluation & trigger instant bilingual alerts
  useEffect(() => {
    if (inputTab === 'live' && autoEvalLive && latestFrame?.evaluation) {
      setEvaluationResult(latestFrame.evaluation);
    }
    const alerts = latestFrame?.alerts || latestFrame?.evaluation?.alerts;
    if (activeZone && Array.isArray(alerts) && alerts.length > 0) {
      notifyFromEngineAlerts({
        zoneId: activeZone._id,
        zoneName: activeZone.name,
        farmId: activeFarm?._id,
        alerts,
      });
    }
  }, [latestFrame, inputTab, autoEvalLive, activeZone, activeFarm, notifyFromEngineAlerts]);

  // Auto-fetch hyperlocal weather & radar when active farm or zone changes
  useEffect(() => {
    if (activeFarm) {
      fetchWeather();
    }
  }, [activeFarm, activeZone]);

  const fetchWeather = async () => {
    if (!activeFarm) return;
    setWeatherLoading(true);
    setWeatherError(null);
    try {
      const lat = activeZone?.location?.latitude ?? activeFarm.location?.latitude ?? 28.6139;
      const lon = activeZone?.location?.longitude ?? activeFarm.location?.longitude ?? 77.2090;
      const res = await axios.get(`/api/weather/forecast?lat=${lat}&lon=${lon}`);
      setWeatherData(res.data);

      // Forward hyperlocal GPS radar metrics to live WebSocket stream (unless simulated storm active)
      if (!radarStormSimulated && res.data?.radar_summary) {
        applyRadarOverride({
          incomingRain6hMm: res.data.radar_summary.incoming_rain_next_6h_mm,
          probPct: res.data.radar_summary.max_precip_probability_6h_pct,
          etaMinutes: res.data.radar_summary.eta_minutes,
        });
      }

      // Auto-populate inputs if blank
      if (res.data) {
        if (!temperature || temperature === '') setTemperature(res.data.temperature.toFixed(1));
        if (!humidity || humidity === '') setHumidity(res.data.humidity.toFixed(0));
        if (!rainfall || rainfall === '') setRainfall(res.data.precipitation.toFixed(1));
      }
    } catch (err: any) {
      console.error('Weather fetch error:', err);
      setWeatherError('Failed to fetch live Open-Meteo telemetry. Fallback agronomic values active.');
    } finally {
      setWeatherLoading(false);
    }
  };

  const handleToggleSimulatedStorm = () => {
    const nextSim = !radarStormSimulated;
    setRadarStormSimulated(nextSim);
    if (nextSim) {
      applyRadarOverride({
        incomingRain6hMm: 11.4,
        probPct: 86,
        etaMinutes: 40,
      });
    } else if (weatherData?.radar_summary) {
      applyRadarOverride({
        incomingRain6hMm: weatherData.radar_summary.incoming_rain_next_6h_mm,
        probPct: weatherData.radar_summary.max_precip_probability_6h_pct,
        etaMinutes: weatherData.radar_summary.eta_minutes,
      });
    } else {
      applyRadarOverride({ clear: true });
    }
  };

  const handleApplyWeatherToInputs = () => {
    if (weatherData) {
      setTemperature(weatherData.temperature.toFixed(1));
      setHumidity(weatherData.humidity.toFixed(0));
      setRainfall(weatherData.precipitation.toFixed(1));
    }
  };

  const handleRunDecision = async () => {
    if (!activeZone) {
      setEvalError('Please select or configure an active zone first.');
      return;
    }
    setEvaluating(true);
    setEvalError(null);
    setSnapshotSavedMsg(null);

    try {
      const usingLive = inputTab === 'live' && latestFrame;
      const smVal = usingLive
        ? latestFrame.telemetry.soil_moisture_vol
        : soilMoisture.trim() === ''
        ? null
        : parseFloat(soilMoisture) / 100.0;
      const tempVal = usingLive
        ? latestFrame.telemetry.temperature_c
        : temperature.trim() === ''
        ? null
        : parseFloat(temperature);
      const rhVal = usingLive
        ? latestFrame.telemetry.humidity_pct
        : humidity.trim() === ''
        ? null
        : parseFloat(humidity);
      const rainVal = usingLive
        ? latestFrame.telemetry.rainfall_mm ?? 0
        : rainfall.trim() === ''
        ? null
        : parseFloat(rainfall);

      const liveSrc = usingLive ? (latestFrame.source || 'simulated') : moistureSource;

      const payload = {
        zoneId: activeZone._id,
        soilMoisture: smVal,
        soilMoistureSource: smVal !== null ? liveSrc : 'missing',
        temperature: tempVal,
        temperatureSource: tempVal !== null ? liveSrc : 'missing',
        humidity: rhVal,
        humiditySource: rhVal !== null ? liveSrc : 'missing',
        rainfall: rainVal,
        rainfallSource: rainVal !== null ? liveSrc : 'missing',
        weatherAgeSeconds: weatherData?.age_seconds || 0,
        weatherForecast: weatherData,
        heartbeatAgeSeconds: usingLive ? latestFrame.telemetry.heartbeat_age_seconds : 0,
        isConnected: usingLive ? latestFrame.telemetry.is_connected : true,
        ecDsM: usingLive ? latestFrame.telemetry.ec_ds_m ?? undefined : undefined,
        probeId: usingLive ? latestFrame.probe_id : activeZone.sensorId,
        incomingRainNext6hMm: radarStormSimulated
          ? 11.4
          : weatherData?.radar_summary?.incoming_rain_next_6h_mm ?? 0,
        incomingRainProbPct: radarStormSimulated
          ? 86
          : weatherData?.radar_summary?.max_precip_probability_6h_pct ?? 0,
        rainEtaMinutes: radarStormSimulated
          ? 40
          : weatherData?.radar_summary?.eta_minutes ?? null,
      };

      const res = await axios.post('/api/decisions/evaluate', payload);
      setEvaluationResult(res.data);
      if (usingLive) {
        setSnapshotSavedMsg('Live telemetry snapshot persisted to Audit History.');
        setTimeout(() => setSnapshotSavedMsg(null), 3500);
      }
    } catch (err: any) {
      console.error('Decision evaluation error:', err);
      setEvalError(err.response?.data?.error || 'Decision evaluation engine failed.');
    } finally {
      setEvaluating(false);
    }
  };

  const handleCsvImport = async () => {
    if (!activeZone || !activeFarm) return;
    setCsvStatus(null);

    try {
      const lines = csvText.trim().split('\n');
      if (lines.length < 2) {
        setCsvStatus('CSV must contain a header and at least 1 row.');
        return;
      }

      // Expected headers: soil_moisture,temperature,humidity,rainfall,timestamp
      const rows = [];
      for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].split(',').map(s => s.trim());
        if (parts.length >= 4) {
          rows.push({
            soil_moisture: parts[0],
            temperature: parts[1],
            humidity: parts[2],
            rainfall: parts[3],
            timestamp: parts[4] || new Date().toISOString(),
            source: 'manual'
          });
        }
      }

      const res = await axios.post('/api/readings/csv-import', {
        zoneId: activeZone._id,
        farmId: activeFarm._id,
        rows
      });

      setCsvStatus(`Successfully ingested ${res.data.count} telemetry records!`);
      // Update form to last row
      if (rows.length > 0) {
        const last = rows[rows.length - 1];
        setSoilMoisture(last.soil_moisture);
        setTemperature(last.temperature);
        setHumidity(last.humidity);
        setRainfall(last.rainfall);
      }
    } catch (err: any) {
      setCsvStatus(`Import error: ${err.response?.data?.error || err.message}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Irrigation Intelligence Decision Center
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Evaluates data reliability, computes FAO-56 water balance, and estimates conformal uncertainty intervals.
          </p>
        </div>

        {/* Zone Selector Pill */}
        <div className="flex items-center space-x-2 bg-white px-3 py-1.5 rounded-xl border border-slate-300 shadow-sm">
          <Layers className="w-4 h-4 text-forest-700" />
          <span className="text-xs text-slate-500">Zone:</span>
          <select
            value={activeZone?._id || ''}
            onChange={(e) => {
              const sel = zones.find(z => z._id === e.target.value);
              if (sel) setActiveZone(sel);
            }}
            className="text-xs font-bold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
          >
            {zones.map((z) => (
              <option key={z._id} value={z._id}>
                {z.name} ({z.cropName}, {z.growthStage})
              </option>
            ))}
          </select>
        </div>
      </div>

      {evalError && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-900 text-xs rounded-xl flex items-center space-x-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span>{evalError}</span>
        </div>
      )}

      {/* Top Split: Live Weather + Telemetry Input Gating */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Hyperlocal Rainfall Radar & Auto-Pause Tile */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center space-x-2">
                <CloudRain className="w-5 h-5 text-sky-600" />
                <div>
                  <span className="font-bold text-sm text-slate-900 block">Hyperlocal Rainfall Radar</span>
                  <span className="text-[10px] text-slate-500 flex items-center space-x-1 font-mono">
                    <MapPin className="w-2.5 h-2.5 text-forest-700" />
                    <span>
                      {(activeZone?.location?.latitude ?? activeFarm?.location?.latitude ?? 28.6139).toFixed(4)}°,{' '}
                      {(activeZone?.location?.longitude ?? activeFarm?.location?.longitude ?? 77.209).toFixed(4)}°
                    </span>
                  </span>
                </div>
              </div>
              <button
                onClick={fetchWeather}
                disabled={weatherLoading}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                title="Refresh Hyperlocal GPS Radar"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${weatherLoading ? 'animate-spin text-forest-600' : ''}`} />
              </button>
            </div>

            {weatherData ? (
              <div className="mt-3.5 space-y-3 text-xs text-slate-600">
                {/* Auto-Pause Radar Status Pill */}
                <div
                  className={`p-2.5 rounded-xl border text-xs ${
                    radarStormSimulated || weatherData.radar_summary?.rain_detected
                      ? 'bg-sky-50 border-sky-300 text-sky-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="flex items-center space-x-1.5">
                      <CloudSun className="w-3.5 h-3.5 text-sky-600" />
                      <span>
                        {radarStormSimulated
                          ? 'SIMULATED RADAR STORM'
                          : weatherData.radar_summary?.rain_detected
                          ? 'INCOMING RAIN DETECTED'
                          : 'CLEAR RADAR WINDOW'}
                      </span>
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] ${
                        radarStormSimulated || weatherData.radar_summary?.rain_detected
                          ? 'bg-sky-600 text-white'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {radarStormSimulated || weatherData.radar_summary?.rain_detected
                        ? 'AUTO-PAUSE READY'
                        : 'DRY 6H'}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px]">
                    <span>Next 6h Rain:</span>
                    <strong className="text-slate-900">
                      {radarStormSimulated ? '11.4' : weatherData.radar_summary?.incoming_rain_next_6h_mm ?? 0} mm (
                      {radarStormSimulated ? '86' : weatherData.radar_summary?.max_precip_probability_6h_pct ?? 0}%)
                    </strong>
                  </div>
                  {(radarStormSimulated || weatherData.radar_summary?.eta_minutes) && (
                    <div className="mt-0.5 flex items-center justify-between text-[11px] text-sky-800 font-semibold">
                      <span>Storm Cell Arrival:</span>
                      <span>~{radarStormSimulated ? 40 : weatherData.radar_summary?.eta_minutes} min</span>
                    </div>
                  )}
                </div>

                {/* Next 8h Hyperlocal Precipitation Bar Chart */}
                {Array.isArray(weatherData.hourly_radar) && weatherData.hourly_radar.length > 0 && (
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 uppercase mb-1">
                      <span>Next 8h Radar Precip (mm)</span>
                      <span>ET0: {weatherData.daily_et0_openmeteo_mm} mm/d</span>
                    </div>
                    <div className="h-24 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={
                            radarStormSimulated
                              ? weatherData.hourly_radar.slice(0, 8).map((h: any, idx: number) => ({
                                  ...h,
                                  precipMm: idx === 1 ? 5.2 : idx === 2 ? 4.4 : idx === 3 ? 1.8 : 0.0,
                                }))
                              : weatherData.hourly_radar.slice(0, 8)
                          }
                        >
                          <XAxis dataKey="hourLabel" tick={{ fontSize: 9, fill: '#64748b' }} />
                          <YAxis tick={{ fontSize: 9, fill: '#64748b' }} width={24} />
                          <Tooltip
                            contentStyle={{ fontSize: '10px', borderRadius: '8px' }}
                            formatter={(val: any) => [`${val} mm`, 'Radar Rain']}
                          />
                          <Bar dataKey="precipMm" fill="#0284c7" radius={[3, 3, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Ambient / RH:</span>
                    <span className="font-bold text-slate-900">
                      {weatherData.temperature}°C • {weatherData.humidity}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Wind (2m) / 24h Rain:</span>
                    <span className="font-bold text-slate-900">
                      {weatherData.wind_speed.toFixed(1)} m/s • {weatherData.daily_precip_forecast_mm} mm
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-8 text-center text-xs text-slate-400">
                {weatherLoading ? 'Syncing zone GPS radar...' : 'Weather data not loaded.'}
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 space-y-2">
            <button
              type="button"
              onClick={handleToggleSimulatedStorm}
              className={`w-full py-2 font-bold rounded-lg text-xs transition border flex items-center justify-center space-x-1.5 cursor-pointer ${
                radarStormSimulated
                  ? 'bg-sky-600 text-white border-sky-700 hover:bg-sky-700 shadow-xs'
                  : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-200'
              }`}
            >
              <CloudRain className="w-3.5 h-3.5" />
              <span>
                {radarStormSimulated
                  ? 'Clear Simulated Storm (Use Live Radar)'
                  : 'Test Storm Cell (11.4mm Auto-Pause)'}
              </span>
            </button>
            <button
              onClick={handleApplyWeatherToInputs}
              disabled={!weatherData}
              className="w-full py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold rounded-lg text-[11px] transition border border-slate-200 cursor-pointer"
            >
              Sync Weather to Manual Inputs
            </button>
            <span className="block text-[10px] text-slate-400 text-center">
              {weatherData?.radar_summary?.radar_provider || 'Open-Meteo Nowcast + RainViewer'} • CC-BY 4.0
            </span>
          </div>
        </div>

        {/* Live IoT Telemetry Ingestion Hub (MQTT / WebSockets) */}
        <div className="lg:col-span-2 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div>
            {/* Tabs + Live Probe Health Badge Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 mb-4">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => setInputTab('live')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer ${
                    inputTab === 'live'
                      ? 'bg-forest-700 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>Live IoT Stream (MQTT / WS)</span>
                </button>
                <button
                  onClick={() => setInputTab('csv')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    inputTab === 'csv'
                      ? 'bg-forest-700 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  CSV Batch Import
                </button>
                <button
                  onClick={() => setInputTab('manual')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    inputTab === 'manual'
                      ? 'bg-forest-700 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Manual Override
                </button>
              </div>

              <div className="flex items-center space-x-2">
                <ProbeHealthBadge
                  probeHealth={latestFrame?.probe_health}
                  size="sm"
                />
              </div>
            </div>

            {inputTab === 'live' ? (
              <div className="space-y-4">
                {/* WebSocket & MQTT Connection Telemetry Bar */}
                <div className="p-3 bg-slate-900 text-slate-100 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className={`inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      wsStatus === 'connected'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : wsStatus === 'connecting'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    }`}>
                      {wsStatus === 'connected' ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                      <span>
                        {wsStatus === 'connected'
                          ? isStreaming
                            ? 'WS STREAMING • FASTAPI'
                            : 'WS PAUSED'
                          : wsStatus.toUpperCase()}
                      </span>
                    </span>

                    <span className="font-mono text-[11px] text-slate-300">
                      Topic: <strong className="text-emerald-300">{latestFrame?.mqtt_topic || `agrosense/zones/${activeZone?._id || 'zone'}/telemetry`}</strong>
                    </span>
                  </div>

                  <div className="flex items-center space-x-2">
                    <span className="text-[11px] text-slate-400 font-mono">
                      Seq #{latestFrame?.packet_seq || 0}
                    </span>
                    <button
                      type="button"
                      onClick={toggleStream}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-bold flex items-center space-x-1 border border-slate-700 cursor-pointer"
                    >
                      {isStreaming ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      <span>{isStreaming ? 'Pause' : 'Resume'}</span>
                    </button>
                  </div>
                </div>

                {/* Live Probe Health Gatekeeper Diagnostic Card (Module B) */}
                <ProbeHealthBadge
                  probeHealth={latestFrame?.probe_health}
                  size="lg"
                  probeId={latestFrame?.probe_id || activeZone?.sensorId || 'FDR-PROBE'}
                  rssiDbm={latestFrame?.telemetry?.rssi_dbm}
                  batteryPct={latestFrame?.telemetry?.battery_pct}
                  ecDsM={latestFrame?.telemetry?.ec_ds_m}
                />

                {/* Real-Time Streaming Readouts */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                      <span>Soil Moisture (θ)</span>
                      <Droplets className="w-3.5 h-3.5 text-blue-600" />
                    </div>
                    <div className="text-xl font-black text-slate-900 mt-1">
                      {latestFrame?.telemetry?.soil_moisture_pct !== null &&
                      latestFrame?.telemetry?.soil_moisture_pct !== undefined
                        ? `${latestFrame.telemetry.soil_moisture_pct.toFixed(1)}%`
                        : '—'}
                    </div>
                    <div className="mt-1">
                      <SourceBadge source={latestFrame?.source || 'simulated'} />
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                      <span>Probe Temp</span>
                      <Thermometer className="w-3.5 h-3.5 text-amber-600" />
                    </div>
                    <div className="text-xl font-black text-slate-900 mt-1">
                      {latestFrame?.telemetry?.temperature_c !== null &&
                      latestFrame?.telemetry?.temperature_c !== undefined
                        ? `${latestFrame.telemetry.temperature_c.toFixed(1)}°C`
                        : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 font-medium">
                      Canopy Microclimate
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                      <span>Humidity (RH)</span>
                      <CloudSun className="w-3.5 h-3.5 text-sky-600" />
                    </div>
                    <div className="text-xl font-black text-slate-900 mt-1">
                      {latestFrame?.telemetry?.humidity_pct !== null &&
                      latestFrame?.telemetry?.humidity_pct !== undefined
                        ? `${latestFrame.telemetry.humidity_pct.toFixed(0)}%`
                        : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 font-medium">
                      VPD Calibrated
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                      <span>Salinity / EC</span>
                      <Activity className="w-3.5 h-3.5 text-purple-600" />
                    </div>
                    <div className="text-xl font-black text-slate-900 mt-1">
                      {latestFrame?.telemetry?.ec_ds_m !== null &&
                      latestFrame?.telemetry?.ec_ds_m !== undefined
                        ? `${latestFrame.telemetry.ec_ds_m.toFixed(2)}`
                        : '—'}
                      <span className="text-xs font-semibold text-slate-500 ml-1">dS/m</span>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 font-medium">
                      Biofouling Threshold &gt; 3.5
                    </div>
                  </div>
                </div>

                {/* Real-Time Streaming Telemetry Chart */}
                <div className="p-3 bg-slate-50/70 border border-slate-200 rounded-xl">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                      Live Telemetry Stream (Moisture % vs Module B DRS %)
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono">
                      Last {streamHistory.length} packets
                    </span>
                  </div>
                  <div className="h-36 w-full">
                    {streamHistory.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={streamHistory}>
                          <defs>
                            <linearGradient id="liveMoistGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#16a34a" stopOpacity={0.35} />
                              <stop offset="95%" stopColor="#16a34a" stopOpacity={0.02} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#64748b' }} />
                          <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#64748b' }} unit="%" />
                          <Tooltip
                            contentStyle={{ fontSize: '11px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                          />
                          <Area
                            type="monotone"
                            dataKey="soilMoisturePct"
                            name="Soil Moisture %"
                            stroke="#15803d"
                            strokeWidth={2}
                            fill="url(#liveMoistGrad)"
                            isAnimationActive={false}
                            connectNulls={false}
                          />
                          <Area
                            type="monotone"
                            dataKey="drsPct"
                            name="Module B DRS %"
                            stroke="#0284c7"
                            strokeWidth={1.5}
                            strokeDasharray="4 2"
                            fill="none"
                            isAnimationActive={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400">
                        Connecting to FastAPI WebSocket stream...
                      </div>
                    )}
                  </div>
                </div>

                {/* Gatekeeper Field Fault Injection & MQTT Hardware Guide */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-bold text-slate-700 flex items-center space-x-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-forest-700" />
                      <span>Test Module B Gatekeeper (Simulated Probe Faults):</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowMqttGuide(!showMqttGuide)}
                      className="text-[11px] font-bold text-forest-700 hover:underline flex items-center space-x-1 cursor-pointer"
                    >
                      <Terminal className="w-3 h-3" />
                      <span>{showMqttGuide ? 'Hide MQTT/HTTP Ingest Payload' : 'Connect Real MQTT / HTTP Probe'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    <button
                      type="button"
                      onClick={() => injectFault('normal')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer flex items-center justify-center space-x-1 ${
                        faultMode === 'normal'
                          ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Healthy Probe</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => injectFault('wilting_stress')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer flex items-center justify-center space-x-1 ${
                        faultMode === 'wilting_stress'
                          ? 'bg-orange-600 text-white border-orange-700 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-orange-50'
                      }`}
                    >
                      <Droplet className="w-3 h-3" />
                      <span>Wilting Stress</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => injectFault('disagreement_spike')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer flex items-center justify-center space-x-1 ${
                        faultMode === 'disagreement_spike'
                          ? 'bg-purple-600 text-white border-purple-700 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-purple-50'
                      }`}
                    >
                      <AlertTriangle className="w-3 h-3" />
                      <span>Disagreement</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => injectFault('air_pocket')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer flex items-center justify-center space-x-1 ${
                        faultMode === 'air_pocket'
                          ? 'bg-rose-600 text-white border-rose-700 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-rose-50'
                      }`}
                    >
                      <Wind className="w-3 h-3" />
                      <span>Air Pocket</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => injectFault('biofouling')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer flex items-center justify-center space-x-1 ${
                        faultMode === 'biofouling'
                          ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                      }`}
                    >
                      <FlaskConical className="w-3 h-3" />
                      <span>Biofouling Drift</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => injectFault('disconnected')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer flex items-center justify-center space-x-1 ${
                        faultMode === 'disconnected'
                          ? 'bg-slate-800 text-white border-slate-900 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      <WifiOff className="w-3 h-3" />
                      <span>Disconnect Sensor</span>
                    </button>
                  </div>

                  {showMqttGuide && (
                    <div className="mt-2 p-3 bg-slate-900 text-slate-200 rounded-lg text-[11px] font-mono overflow-x-auto space-y-1.5">
                      <div className="text-emerald-300 font-bold">
                        POST /api/iot/ingest (or POST /engine/iot/ingest) • MQTT Topic: agrosense/zones/{activeZone?._id || 'zone-id'}/telemetry
                      </div>
                      <pre className="text-slate-300 leading-relaxed">{`{
  "zone_id": "${activeZone?._id || 'zone-id'}",
  "probe_id": "${activeZone?.sensorId || 'FDR-PROBE-01'}",
  "soil_moisture": 23.4,
  "temperature": 31.2,
  "humidity": 44.5,
  "ec_ds_m": 1.15,
  "source": "measured",
  "persist": true
}`}</pre>
                    </div>
                  )}
                </div>
              </div>
            ) : inputTab === 'manual' ? (
              <div className="space-y-4">
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 flex items-center space-x-2">
                  <Info className="w-4 h-4 text-amber-700 flex-shrink-0" />
                  <span>Manual Override Mode: Live IoT streaming is preferred; use manual values only during field inspection or sensor maintenance.</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1 flex items-center justify-between">
                      <span>Soil Moisture (% Volumetric θ)</span>
                      <span className="text-[10px] text-forest-700 font-semibold">Active Root Zone</span>
                    </label>
                    <div className="flex space-x-2">
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="60"
                        value={soilMoisture}
                        onChange={(e) => setSoilMoisture(e.target.value)}
                        placeholder="e.g. 24.5"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-forest-600"
                      />
                      <select
                        value={moistureSource}
                        onChange={(e) => setMoistureSource(e.target.value)}
                        className="text-[11px] px-2 bg-slate-100 border border-slate-300 rounded-lg font-semibold text-slate-700 focus:outline-none"
                      >
                        <option value="measured">Measured (FDR)</option>
                        <option value="manual">Manual Feel</option>
                        <option value="estimated">Estimated</option>
                        <option value="demo">Demo Data</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Ambient Temperature (°C)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      value={temperature}
                      onChange={(e) => setTemperature(e.target.value)}
                      placeholder="e.g. 31.0"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-forest-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Relative Humidity (%)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      value={humidity}
                      onChange={(e) => setHumidity(e.target.value)}
                      placeholder="e.g. 45"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-forest-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Precipitation / Forecast Rain (mm)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={rainfall}
                      onChange={(e) => setRainfall(e.target.value)}
                      placeholder="e.g. 0.0"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-forest-600"
                    />
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Info className="w-4 h-4 text-forest-700 flex-shrink-0" />
                    <span>
                      Soil Profile: <strong className="capitalize">{activeZone?.soilType?.replace('_', ' ') || 'Loam'}</strong> (FC: 27%, PWP: 12%, Sat: 47%)
                    </span>
                  </div>
                  <span className="font-semibold text-slate-800">
                    Kc: 1.15 (Mid)
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">
                  Paste comma-separated readings formatted as: <code className="bg-slate-100 px-1 rounded font-mono">soil_moisture,temperature,humidity,rainfall,timestamp</code>
                </p>
                <textarea
                  rows={4}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder={`soil_moisture,temperature,humidity,rainfall,timestamp\n0.28,30.2,46,0.0,2026-10-31T08:00:00Z\n0.27,31.5,42,0.0,2026-10-31T12:00:00Z\n0.25,29.8,49,2.5,2026-10-31T16:00:00Z`}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg font-mono text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-forest-600"
                />
                <div className="flex items-center justify-between">
                  <button
                    onClick={handleCsvImport}
                    className="px-4 py-2 bg-forest-700 hover:bg-forest-800 text-white font-bold rounded-lg text-xs transition flex items-center space-x-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Ingest Batch Telemetry</span>
                  </button>
                  {csvStatus && (
                    <span className="text-xs font-semibold text-forest-800">{csvStatus}</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Action Trigger Bar */}
          <div className="mt-5 pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center space-x-3 text-[11px] text-slate-500">
              {inputTab === 'live' ? (
                <label className="flex items-center space-x-1.5 cursor-pointer font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={autoEvalLive}
                    onChange={(e) => setAutoEvalLive(e.target.checked)}
                    className="w-3.5 h-3.5 accent-forest-700 rounded cursor-pointer"
                  />
                  <span>Auto-evaluate live FastAPI packets</span>
                </label>
              ) : (
                <span>Evaluated via deterministic FAO-56 Engine (Python FastAPI)</span>
              )}
              {snapshotSavedMsg && (
                <span className="text-emerald-700 font-bold">{snapshotSavedMsg}</span>
              )}
            </div>
            <button
              onClick={handleRunDecision}
              disabled={evaluating}
              className="px-6 py-2.5 bg-forest-700 hover:bg-forest-800 text-white font-bold rounded-xl text-sm transition shadow-md flex items-center space-x-2 disabled:opacity-60 cursor-pointer"
            >
              {evaluating ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Computing Water Balance &amp; Conformal Bounds...</span>
                </>
              ) : inputTab === 'live' ? (
                <>
                  <BookmarkCheck className="w-4 h-4 text-forest-300" />
                  <span>Persist Live Snapshot to Audit Log</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 text-forest-300" />
                  <span>Run Decision Engine</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Decision Results Output Section */}
      {evaluationResult && (
        <div className="space-y-6 animate-in fade-in duration-300">
          {/* Active Instant Bilingual Alerts Banner */}
          {Array.isArray(evaluationResult.alerts) && evaluationResult.alerts.length > 0 && (
            <div className="space-y-2.5">
              {evaluationResult.alerts.map((al: any, idx: number) => (
                <div
                  key={idx}
                  className={`p-4 rounded-xl border-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    al.severity === 'critical'
                      ? 'bg-rose-50 border-rose-300 text-rose-950'
                      : 'bg-amber-50 border-amber-300 text-amber-950'
                  }`}
                >
                  <div className="space-y-1 text-xs">
                    <div className="font-extrabold uppercase tracking-wider text-[10px] flex items-center space-x-1.5">
                      <BellRing className="w-3.5 h-3.5" />
                      <span>Instant Bilingual Alert Fired (WhatsApp / SMS / Push)</span>
                    </div>
                    <div className="font-bold text-slate-900">{al.title?.en}</div>
                    <div className="text-slate-700">{al.message?.en}</div>
                    <div className="font-bold text-slate-900 pt-1">{al.title?.hi}</div>
                    <div className="text-slate-700">{al.message?.hi}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Main Decision Output Banner */}
          <ConfidenceBadge
            decision={evaluationResult.decision}
            confidenceBand={evaluationResult.confidence_band}
            reliabilityScore={evaluationResult.reliability.reliability_score}
            autoPausedForRain={Boolean(evaluationResult.auto_paused_for_rain)}
            radarPauseInfo={evaluationResult.radar_pause_info}
            size="lg"
          />

          {/* Confidence-Gated Hardware Pump & Valve Control Layer */}
          <ValvePumpControlCard
            hardwareControl={evaluationResult.hardware_control || latestFrame?.hardware_control}
            zoneId={activeZone?._id}
            langView={langView}
            onToggleAutomation={(enabled) => updateActuatorSettings({ automationEnabled: enabled })}
            onToggleManualLock={(locked) => updateActuatorSettings({ manualHoldLock: locked })}
          />

          {/* 3-Column Diagnostic Summary */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* 1. Pre-Decision Reliability Card (Module B) */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center space-x-2">
                    <ShieldCheck className="w-5 h-5 text-forest-700" />
                    <h3 className="font-bold text-sm text-slate-900">Data Reliability Score</h3>
                  </div>
                  <span className="text-xs font-bold text-forest-700">
                    {(evaluationResult.reliability.reliability_score * 100).toFixed(0)}%
                  </span>
                </div>

                <div className="mt-3">
                  <div className="text-xs font-medium text-slate-500">Evaluation Formula:</div>
                  <code className="text-[11px] bg-slate-100 px-1.5 py-0.5 rounded text-slate-800 block mt-1">
                    {evaluationResult.reliability.formula}
                  </code>
                </div>

                <div className="mt-4">
                  <span className="text-xs font-bold text-slate-700 block mb-2">
                    Penalty Breakdown ({evaluationResult.reliability.penalties.length} applied):
                  </span>
                  {evaluationResult.reliability.penalties.length === 0 ? (
                    <div className="p-2.5 bg-emerald-50 rounded-lg text-emerald-800 text-xs flex items-center space-x-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>Zero anomalies. Telemetry fully plausible.</span>
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto custom-scrollbar">
                      {evaluationResult.reliability.penalties.map((p: any, i: number) => (
                        <div key={i} className="p-2 bg-rose-50 border border-rose-100 rounded-lg text-xs text-rose-900 flex justify-between">
                          <span>{p.description}</span>
                          <span className="font-bold text-rose-700">-{(p.penalty * 100).toFixed(0)}%</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
                Minimum safe threshold to recommend: <strong className="text-slate-800">65%</strong>
              </div>
            </div>

            {/* 2. Hydrologic Water Balance (Module G) */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center space-x-2">
                    <Droplet className="w-5 h-5 text-blue-600" />
                    <h3 className="font-bold text-sm text-slate-900">FAO-56 Water Balance</h3>
                  </div>
                  <span className="text-xs font-bold text-slate-600">
                    ETc: {evaluationResult.water_balance.etc_mm} mm/d
                  </span>
                </div>

                <div className="mt-3 space-y-2 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Root-Zone Depletion (Dr):</span>
                    <span className="font-bold text-slate-900">{evaluationResult.water_balance.dr_mm} mm</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Readily Available Water (RAW):</span>
                    <span className="font-bold text-slate-900">{evaluationResult.water_balance.raw_mm} mm</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Total Available Water (TAW):</span>
                    <span className="font-bold text-slate-900">{evaluationResult.water_balance.taw_mm} mm</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Effective Rainfall Offset:</span>
                    <span className="font-bold text-sky-700">-{evaluationResult.water_balance.p_eff_mm} mm</span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-slate-100">
                    <span className="font-semibold text-slate-700">Net Irrigation Requirement:</span>
                    <span className="font-extrabold text-blue-700 text-sm">
                      {evaluationResult.water_balance.net_irrigation_req_mm} mm
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px]">
                <span className="text-slate-500">Crop Stress Ratio:</span>
                <span className={`font-bold ${evaluationResult.water_balance.stress_ratio > 1.0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                  {evaluationResult.water_balance.stress_ratio}x RAW
                </span>
              </div>
            </div>

            {/* 3. Uncertainty & Monte-Carlo Bounds (Module A) */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center space-x-2">
                    <Activity className="w-5 h-5 text-purple-600" />
                    <h3 className="font-bold text-sm text-slate-900">Uncertainty & Coverage</h3>
                  </div>
                  <span className="text-xs font-bold text-purple-700">
                    P(Irrigate): {(evaluationResult.uncertainty.p_irrigate * 100).toFixed(0)}%
                  </span>
                </div>

                <div className="mt-3 space-y-2 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span className="text-slate-500">90% Prediction Interval:</span>
                    <span className="font-mono font-bold text-slate-900">
                      [{evaluationResult.uncertainty.dr_interval_90.lower} – {evaluationResult.uncertainty.dr_interval_90.upper}] mm
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Interval Spread Width:</span>
                    <span className="font-bold text-slate-900">
                      {evaluationResult.uncertainty.dr_interval_90.width_mm} mm
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Straddles Threshold?</span>
                    <span className={`font-bold ${evaluationResult.uncertainty.straddles_raw_threshold ? 'text-amber-700' : 'text-slate-800'}`}>
                      {evaluationResult.uncertainty.straddles_raw_threshold ? 'Yes (Boundary Risk)' : 'No (Clear Separation)'}
                    </span>
                  </div>
                </div>

                {evaluationResult.abstention_reason && (
                  <div className="mt-3 p-2 bg-amber-50 border border-amber-200 rounded-lg text-amber-950 text-xs">
                    <span className="font-bold block">Abstention Triggered:</span>
                    {evaluationResult.abstention_reason}
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
                1,000 Monte Carlo draws • Distribution-free conformal bounds
              </div>
            </div>
          </div>

          {/* Farmer-Centric Explainability Panel (Module E) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 mb-5">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                  <Sparkles className="w-5 h-5 text-forest-700" />
                  <span>Explainability & Counterfactual Recourse</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Translates complex hydrologic equations into plain language and actionable physical thresholds
                </p>
              </div>

              {/* Language toggle for summary */}
              <div className="flex items-center space-x-1 bg-slate-100 p-1 rounded-lg">
                <button
                  onClick={() => setLangView('en')}
                  className={`px-2.5 py-1 text-xs font-bold rounded ${
                    langView === 'en' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  English
                </button>
                <button
                  onClick={() => setLangView('hi')}
                  className={`px-2.5 py-1 text-xs font-bold rounded ${
                    langView === 'hi' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  हिन्दी
                </button>
              </div>
            </div>

            {/* Plain language summary box */}
            <div className="p-4 bg-forest-50/70 border border-forest-200 rounded-xl mb-6 text-sm text-forest-950 font-medium leading-relaxed">
              {langView === 'hi'
                ? evaluationResult.explanation.summary.hi
                : evaluationResult.explanation.summary.en}
            </div>

            {/* Counterfactual Tipping Points */}
            <div className="mb-6">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-3">
                What Would Change This Recommendation? (Counterfactual Tipping Points)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {evaluationResult.explanation.counterfactuals.map((cf: any, i: number) => (
                  <div key={i} className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                    <div className="font-bold text-slate-900">
                      {langView === 'hi' && cf.trigger_hi ? cf.trigger_hi : cf.trigger}
                    </div>
                    <div className="mt-2 text-slate-500 flex items-center justify-between text-[11px]">
                      <span>Current: <strong>{cf.current_value}</strong></span>
                      <span className="font-bold text-forest-700">→ Flips to {cf.flips_decision_to}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Key Drivers Ranked */}
            <div>
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-3">
                Key Hydrologic Driver Decomposition
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {evaluationResult.explanation.drivers.map((drv: any, i: number) => (
                  <div key={i} className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                    <div className="text-slate-500 text-[11px]">
                      {langView === 'hi' && drv.name_hi ? drv.name_hi : drv.name}
                    </div>
                    <div className="text-lg font-bold text-slate-900 mt-0.5">
                      {drv.value_mm} {drv.unit}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-1">
                      {langView === 'hi' && drv.impact_hi ? drv.impact_hi : drv.impact}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

