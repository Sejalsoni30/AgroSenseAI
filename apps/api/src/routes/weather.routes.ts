import { Router, Request, Response, NextFunction } from 'express';
import axios from 'axios';

const router = Router();

// In-memory weather + radar cache: key = `lat,lon` -> { data, timestamp }
const weatherCache = new Map<string, { data: any; timestamp: number }>();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes for hyperlocal nowcast

function buildHourlyRadarSummary(hourly: any, minutely15: any) {
  const times: string[] = hourly?.time || [];
  const precips: number[] = hourly?.precipitation || [];
  const probs: number[] = hourly?.precipitation_probability || [];
  const codes: number[] = hourly?.weather_code || [];

  const nowMs = Date.now();
  const upcomingHours: Array<{
    time: string;
    hourLabel: string;
    precipMm: number;
    precipProbPct: number;
    weatherCode: number;
  }> = [];

  for (let i = 0; i < times.length && upcomingHours.length < 12; i++) {
    const tMs = new Date(times[i]).getTime();
    if (isNaN(tMs) || tMs >= nowMs - 3600_000) {
      const d = new Date(times[i]);
      const hh = String(d.getHours()).padStart(2, '0');
      upcomingHours.push({
        time: times[i],
        hourLabel: `${hh}:00`,
        precipMm: Math.round((precips[i] ?? 0) * 10) / 10,
        precipProbPct: Math.round(probs[i] ?? 0),
        weatherCode: codes[i] ?? 0,
      });
    }
  }

  const next3h = upcomingHours.slice(0, 3);
  const next6h = upcomingHours.slice(0, 6);

  const incoming3hMm = Math.round(next3h.reduce((s, h) => s + h.precipMm, 0) * 10) / 10;
  const incoming6hMm = Math.round(next6h.reduce((s, h) => s + h.precipMm, 0) * 10) / 10;
  const maxProb6h = next6h.reduce((m, h) => Math.max(m, h.precipProbPct), 0);

  // Check 15-minute radar slots for hyperlocal arrival ETA
  let etaMinutes: number | null = null;
  const minTimes: string[] = minutely15?.time || [];
  const minPrecips: number[] = minutely15?.precipitation || [];
  for (let i = 0; i < Math.min(24, minTimes.length); i++) {
    const slotMs = new Date(minTimes[i]).getTime();
    if (!isNaN(slotMs) && slotMs >= nowMs - 900_000 && (minPrecips[i] ?? 0) >= 0.1) {
      etaMinutes = Math.max(15, Math.round((slotMs - nowMs) / 60_000));
      break;
    }
  }
  if (etaMinutes === null) {
    const firstRainHourIdx = next6h.findIndex((h) => h.precipMm >= 0.2);
    if (firstRainHourIdx >= 0) {
      etaMinutes = Math.max(30, (firstRainHourIdx + 1) * 60);
    }
  }

  const rainDetected = incoming6hMm >= 2.5 && maxProb6h >= 50;

  return {
    hourly_radar: upcomingHours,
    radar_summary: {
      incoming_rain_next_3h_mm: incoming3hMm,
      incoming_rain_next_6h_mm: incoming6hMm,
      max_precip_probability_6h_pct: maxProb6h,
      eta_minutes: etaMinutes,
      rain_detected: rainDetected,
      auto_pause_eligible: rainDetected,
    },
  };
}

async function fetchRainViewerMetadata() {
  try {
    const rv = await axios.get('https://api.rainviewer.com/public/weather-maps.json', { timeout: 2500 });
    const radarFrames = rv.data?.radar?.past || [];
    const nowcastFrames = rv.data?.radar?.nowcast || [];
    const latest = nowcastFrames[0] || radarFrames[radarFrames.length - 1];
    if (!latest) return null;
    return {
      host: rv.data?.host || 'https://tilecache.rainviewer.com',
      path: latest.path,
      time: latest.time,
      is_nowcast: nowcastFrames.length > 0,
    };
  } catch {
    return null;
  }
}

async function resolveHyperlocalWeather(lat: number, lon: number, forceRefresh = false) {
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const now = Date.now();
  const cached = weatherCache.get(cacheKey);

  if (!forceRefresh && cached && now - cached.timestamp < CACHE_TTL_MS) {
    const ageSeconds = Math.round((now - cached.timestamp) / 1000);
    return {
      ...cached.data,
      is_cached: true,
      age_seconds: ageSeconds,
      is_stale: ageSeconds > 10800,
    };
  }

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m&hourly=precipitation,precipitation_probability,rain,weather_code&minutely_15=precipitation&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration,shortwave_radiation_sum&forecast_days=2&timezone=auto`;

    const [omRes, rainViewer] = await Promise.all([
      axios.get(url, { timeout: 4500 }),
      fetchRainViewerMetadata(),
    ]);

    const current = omRes.data.current || {};
    const daily = omRes.data.daily || {};
    const { hourly_radar, radar_summary } = buildHourlyRadarSummary(omRes.data.hourly, omRes.data.minutely_15);

    const weatherResult = {
      attribution: 'Weather & Nowcast Radar provided by Open-Meteo.com (CC-BY 4.0) & RainViewer',
      license: 'https://open-meteo.com/en/terms',
      status: 'live',
      latitude: lat,
      longitude: lon,
      timestamp: new Date().toISOString(),
      temperature: current.temperature_2m ?? 26.0,
      humidity: current.relative_humidity_2m ?? 50.0,
      precipitation: current.precipitation ?? 0.0,
      wind_speed: current.wind_speed_10m ? current.wind_speed_10m / 3.6 : 2.0,
      daily_max_temp: daily.temperature_2m_max?.[0] ?? 32.0,
      daily_min_temp: daily.temperature_2m_min?.[0] ?? 20.0,
      daily_precip_forecast_mm: daily.precipitation_sum?.[0] ?? 0.0,
      daily_et0_openmeteo_mm: daily.et0_fao_evapotranspiration?.[0] ?? 4.2,
      shortwave_radiation: daily.shortwave_radiation_sum?.[0] ?? 18.0,
      hourly_radar,
      radar_summary: {
        ...radar_summary,
        radar_provider: rainViewer ? 'Open-Meteo Nowcast + RainViewer Radar' : 'Open-Meteo High-Res Nowcast',
        rainviewer_frame: rainViewer,
      },
      age_seconds: 0,
      is_stale: false,
      is_cached: false,
    };

    weatherCache.set(cacheKey, { data: weatherResult, timestamp: now });
    return weatherResult;
  } catch (apiErr: any) {
    console.warn('[OpenMeteo/Radar] External API failed or timed out:', apiErr.message);

    if (cached) {
      const ageSeconds = Math.round((now - cached.timestamp) / 1000);
      return {
        ...cached.data,
        status: 'stale_fallback',
        is_stale: true,
        age_seconds: ageSeconds,
        warning: 'Live radar/weather service unreachable. Using last known cached snapshot.',
      };
    }

    return {
      attribution: 'Fallback agricultural climate estimates (Open-Meteo offline)',
      status: 'degraded_fallback',
      latitude: lat,
      longitude: lon,
      timestamp: new Date().toISOString(),
      temperature: 25.0,
      humidity: 50.0,
      precipitation: 0.0,
      wind_speed: 2.0,
      daily_max_temp: 30.0,
      daily_min_temp: 20.0,
      daily_precip_forecast_mm: 0.0,
      daily_et0_openmeteo_mm: 4.0,
      shortwave_radiation: 17.0,
      hourly_radar: [],
      radar_summary: {
        incoming_rain_next_3h_mm: 0.0,
        incoming_rain_next_6h_mm: 0.0,
        max_precip_probability_6h_pct: 0,
        eta_minutes: null,
        rain_detected: false,
        auto_pause_eligible: false,
        radar_provider: 'Offline Fallback',
        rainviewer_frame: null,
      },
      age_seconds: 3600,
      is_stale: true,
      is_cached: false,
      warning: 'Weather/Radar API offline. Default agronomic values applied.',
    };
  }
}

router.get('/forecast', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const lat = parseFloat(req.query.lat as string) || 28.6139;
    const lon = parseFloat(req.query.lon as string) || 77.2090;
    const forceRefresh = req.query.refresh === 'true';
    const data = await resolveHyperlocalWeather(lat, lon, forceRefresh);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.get('/radar', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const lat = parseFloat(req.query.lat as string) || 28.6139;
    const lon = parseFloat(req.query.lon as string) || 77.2090;
    const forceRefresh = req.query.refresh === 'true';
    const data = await resolveHyperlocalWeather(lat, lon, forceRefresh);
    res.json({
      latitude: data.latitude,
      longitude: data.longitude,
      status: data.status,
      timestamp: data.timestamp,
      attribution: data.attribution,
      hourly_radar: data.hourly_radar,
      radar_summary: data.radar_summary,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
