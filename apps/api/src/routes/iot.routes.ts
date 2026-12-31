import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Zone } from '../models/Zone';
import { Farm } from '../models/Farm';
import { Reading } from '../models/Reading';
import { callEngineIoTIngest, callEngineIoTProbes } from '../services/engineClient';
import { dispatchBilingualAlerts } from '../services/alertDispatcher';
import { authMiddleware, AuthRequest } from '../middleware/auth';

const router = Router();

const IoTPacketSchema = z.object({
  zone_id: z.string(),
  probe_id: z.string().optional(),
  mqtt_topic: z.string().optional(),
  soil_moisture: z.number().nullable().optional(),
  temperature: z.number().nullable().optional(),
  humidity: z.number().nullable().optional(),
  rainfall: z.number().nullable().optional(),
  ec_ds_m: z.number().nullable().optional(),
  rssi_dbm: z.number().optional(),
  battery_pct: z.number().optional(),
  is_connected: z.boolean().optional(),
  heartbeat_age_seconds: z.number().optional(),
  source: z.enum(['measured', 'manual', 'api', 'estimated', 'simulated', 'demo']).optional(),
  persist: z.boolean().optional(),
});

// Public / Gateway Webhook for external MQTT hardware gateways pushing telemetry
router.post('/ingest', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const packet = IoTPacketSchema.parse(req.body);

    // Enrich with zone metadata if zone exists in MongoDB
    let enriched: Record<string, any> = { ...packet };
    try {
      const zone = await Zone.findById(packet.zone_id);
      if (zone) {
        enriched = {
          ...enriched,
          crop_name: zone.cropName,
          growth_stage: zone.growthStage,
          soil_type: zone.soilType,
          root_depth_m: zone.rootDepthM,
          probe_id: packet.probe_id || zone.sensorId,
        };

        if (packet.persist && packet.soil_moisture !== undefined && packet.soil_moisture !== null) {
          const smVol = packet.soil_moisture > 1.0 ? packet.soil_moisture / 100.0 : packet.soil_moisture;
          await Reading.create({
            zoneId: zone._id,
            farmId: zone.farmId,
            timestamp: new Date(),
            soilMoisture: {
              value: smVol,
              unit: 'm3/m3',
              source: packet.source || 'measured',
            },
            temperature: {
              value: packet.temperature ?? null,
              unit: 'degC',
              source: packet.source || 'measured',
            },
            humidity: {
              value: packet.humidity ?? null,
              unit: '%',
              source: packet.source || 'measured',
            },
            rainfall: {
              value: packet.rainfall ?? 0,
              unit: 'mm',
              source: packet.source || 'measured',
            },
            notes: `Live IoT Stream (${enriched.probe_id || 'MQTT'})`,
            isDemo: zone.isDemo,
          });
        }
      }
    } catch {
      // Zone ID might be non-ObjectId test ID; proceed directly to FastAPI hub
    }

    const frame = await callEngineIoTIngest(enriched);

    // Automatically trigger bilingual WhatsApp/SMS/Push alert dispatch if FastAPI detected an alert
    const alerts = frame?.alerts || frame?.evaluation?.alerts || [];
    if (Array.isArray(alerts) && alerts.length > 0) {
      let farmUserId: string | undefined;
      let farmIdStr: string | undefined;
      let zoneNameStr: string | undefined;
      try {
        const z = await Zone.findById(packet.zone_id);
        if (z) {
          zoneNameStr = z.name;
          farmIdStr = z.farmId.toString();
          const f = await Farm.findById(z.farmId);
          if (f) farmUserId = f.userId.toString();
        }
      } catch {
        // Ignore for synthetic test IDs
      }

      const dispatchedAlerts = await dispatchBilingualAlerts({
        userId: farmUserId,
        farmId: farmIdStr,
        zoneId: packet.zone_id,
        zoneName: zoneNameStr,
        alerts,
      });
      frame.dispatchedAlerts = dispatchedAlerts;
    }

    res.status(200).json(frame);
  } catch (err) {
    next(err);
  }
});

router.get('/probes', authMiddleware, async (_req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = await callEngineIoTProbes();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

export default router;
