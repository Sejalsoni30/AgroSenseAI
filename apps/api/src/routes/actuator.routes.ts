import { Router, Response, NextFunction } from 'express';
import axios from 'axios';
import { z } from 'zod';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { HardwareCommandLog } from '../models/HardwareCommandLog';
import { Zone } from '../models/Zone';

const router = Router();
router.use(authMiddleware);

export async function recordHardwareCommand({
  userId,
  farmId,
  zoneId,
  zoneName,
  hardwareControl,
}: {
  userId?: string;
  farmId?: string;
  zoneId: string;
  zoneName?: string;
  hardwareControl: any;
}) {
  if (!hardwareControl) return null;

  let dispatchChannel: 'MQTT_RELAY' | 'WEBHOOK' | 'SANDBOX_SIMULATOR' = 'SANDBOX_SIMULATOR';
  const webhookUrl = process.env.ACTUATOR_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      await axios.post(
        webhookUrl,
        {
          zoneId,
          zoneName,
          actuatorId: hardwareControl.actuator_id,
          valveState: hardwareControl.valve_state,
          pumpState: hardwareControl.pump_state,
          gateStatus: hardwareControl.gate_status,
          confidenceBand: hardwareControl.confidence_band,
          timestamp: new Date().toISOString(),
        },
        { timeout: 4000 }
      );
      dispatchChannel = 'WEBHOOK';
    } catch (err: any) {
      console.warn('[Actuator] External webhook call failed:', err.message);
    }
  }

  return HardwareCommandLog.create({
    userId: userId || undefined,
    farmId: farmId || undefined,
    zoneId,
    zoneName,
    actuatorId: hardwareControl.actuator_id || `VALVE-${zoneId.slice(-6).toUpperCase()}`,
    valveState: hardwareControl.valve_state || 'CLOSED',
    pumpState: hardwareControl.pump_state || 'OFF',
    gateStatus: hardwareControl.gate_status || 'STANDBY_MOISTURE_OPTIMAL',
    confidenceBand: hardwareControl.confidence_band || 'LOW',
    reliabilityScore: hardwareControl.reliability_score ?? 1.0,
    sensorDisagreementStatus: hardwareControl.sensor_disagreement_status,
    manualCheckRequired: Boolean(hardwareControl.manual_check_required),
    manualCheckedByUser: false,
    blockedBy: hardwareControl.blocked_by ?? null,
    reason: hardwareControl.reason || {
      en: 'Confidence gate evaluated.',
      hi: 'विश्वास स्तर की जांच पूर्ण।',
    },
    dispatchChannel,
  });
}

router.get('/history', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const limit = Math.min(100, parseInt(req.query.limit as string) || 20);
    const filter: Record<string, any> = {};
    if (req.query.zoneId) {
      filter.zoneId = req.query.zoneId;
    }
    const logs = await HardwareCommandLog.find(filter).sort({ createdAt: -1 }).limit(limit);
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

const CommandSchema = z.object({
  zoneId: z.string(),
  zoneName: z.string().optional(),
  farmId: z.string().optional(),
  hardwareControl: z.any(),
});

router.post('/command', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = CommandSchema.parse(req.body);
    let resolvedZoneName = data.zoneName;
    let resolvedFarmId = data.farmId;
    try {
      const zone = await Zone.findById(data.zoneId);
      if (zone) {
        resolvedZoneName = resolvedZoneName || zone.name;
        resolvedFarmId = resolvedFarmId || zone.farmId.toString();
      }
    } catch {
      // Ignore synthetic zone IDs
    }

    const log = await recordHardwareCommand({
      userId: req.user?.id,
      farmId: resolvedFarmId,
      zoneId: data.zoneId,
      zoneName: resolvedZoneName,
      hardwareControl: data.hardwareControl,
    });
    res.status(201).json({ log });
  } catch (err) {
    next(err);
  }
});

const VerifySchema = z.object({
  zoneId: z.string(),
  note: z.string().max(300).optional(),
});

router.post('/manual-verify', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = VerifySchema.parse(req.body);
    const latest = await HardwareCommandLog.findOne({ zoneId: data.zoneId }).sort({ createdAt: -1 });
    if (latest) {
      latest.manualCheckedByUser = true;
      latest.manualCheckNote =
        data.note || 'Grower confirmed physical field inspection; valve remains fail-safe controlled.';
      await latest.save();
      res.json({ message: 'Manual verification logged.', log: latest });
      return;
    }

    const created = await HardwareCommandLog.create({
      userId: req.user?.id,
      zoneId: data.zoneId,
      actuatorId: `VALVE-${data.zoneId.slice(-6).toUpperCase()}`,
      valveState: 'CLOSED',
      pumpState: 'OFF',
      gateStatus: 'MANUAL_CHECK_VERIFIED',
      confidenceBand: 'VERIFIED',
      reliabilityScore: 1.0,
      manualCheckRequired: false,
      manualCheckedByUser: true,
      manualCheckNote:
        data.note || 'Grower confirmed physical field inspection; fail-safe check complete.',
      reason: {
        en: 'Manual field inspection verified by grower.',
        hi: 'किसान द्वारा खेत की प्रत्यक्ष जांच सत्यापित की गई।',
      },
      dispatchChannel: 'SANDBOX_SIMULATOR',
    });
    res.json({ message: 'Manual verification logged.', log: created });
  } catch (err) {
    next(err);
  }
});

export default router;
