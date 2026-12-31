import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { AlertPreference } from '../models/AlertPreference';
import { AlertLog } from '../models/AlertLog';
import { Zone } from '../models/Zone';
import { Farm } from '../models/Farm';
import { dispatchBilingualAlerts, getOrCreateAlertPreference } from '../services/alertDispatcher';

const router = Router();
router.use(authMiddleware);

const PreferencesSchema = z.object({
  whatsappEnabled: z.boolean().optional(),
  whatsappNumber: z.string().max(32).optional(),
  smsEnabled: z.boolean().optional(),
  smsNumber: z.string().max(32).optional(),
  pushEnabled: z.boolean().optional(),
  bilingualMode: z.enum(['both', 'en', 'hi']).optional(),
  cooldownMinutes: z.number().min(1).max(1440).optional(),
});

// 1. Get User Alert Channel Preferences
router.get('/preferences', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const pref = await getOrCreateAlertPreference(req.user!.id);
    const twilioConfigured = Boolean(
      process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN
    );
    res.json({ preferences: pref, twilioConfigured });
  } catch (err) {
    next(err);
  }
});

// 2. Update User Alert Channel Preferences
router.put('/preferences', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = PreferencesSchema.parse(req.body);
    await getOrCreateAlertPreference(req.user!.id);
    const updated = await AlertPreference.findOneAndUpdate(
      { userId: req.user!.id },
      { $set: data },
      { new: true }
    );
    res.json({ preferences: updated });
  } catch (err) {
    next(err);
  }
});

// 3. Get Bilingual Alert History Log
router.get('/history', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const limit = Math.min(100, parseInt(req.query.limit as string) || 30);
    const filter: Record<string, any> = {};
    if (req.query.zoneId) {
      filter.zoneId = req.query.zoneId;
    } else {
      filter.$or = [{ userId: req.user!.id }, { userId: { $exists: false } }];
    }

    const logs = await AlertLog.find(filter).sort({ createdAt: -1 }).limit(limit);
    const unreadCount = await AlertLog.countDocuments({ ...filter, acknowledged: false });
    res.json({ logs, unreadCount });
  } catch (err) {
    next(err);
  }
});

const DispatchSchema = z.object({
  zoneId: z.string(),
  zoneName: z.string().optional(),
  farmId: z.string().optional(),
  alerts: z.array(z.any()),
});

// 4. Dispatch Engine-Triggered Bilingual Alerts (called from live WS stream or services)
router.post('/dispatch', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = DispatchSchema.parse(req.body);
    let resolvedZoneName = data.zoneName;
    let resolvedFarmId = data.farmId;

    try {
      const zone = await Zone.findById(data.zoneId);
      if (zone) {
        resolvedZoneName = resolvedZoneName || zone.name;
        resolvedFarmId = resolvedFarmId || zone.farmId.toString();
      }
    } catch {
      // Ignore if non-ObjectId test ID
    }

    const logs = await dispatchBilingualAlerts({
      userId: req.user!.id,
      farmId: resolvedFarmId,
      zoneId: data.zoneId,
      zoneName: resolvedZoneName,
      alerts: data.alerts,
    });

    res.status(200).json({ dispatchedCount: logs.length, logs });
  } catch (err) {
    next(err);
  }
});

// 5. Send Instant Test Bilingual Alert across enabled WhatsApp / SMS / Push channels
router.post('/test', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { zoneId, zoneName, triggerType } = req.body || {};
    const sampleType = triggerType || 'WILTING_POINT_PROXIMITY';

    let sampleAlert: any;
    if (sampleType === 'LOW_DRS') {
      sampleAlert = {
        trigger_type: 'LOW_DRS',
        severity: 'critical',
        title: {
          en: 'Sensor Reliability Alert: DRS Dropped to 55% (< 65%)',
          hi: 'सेंसर विश्वसनीयता चेतावनी: DRS गिरकर 55% हुआ (< 65%)',
        },
        message: {
          en: 'Live probe DRS fell below 65% due to biofouling/air pocket. Automated irrigation paused.',
          hi: 'प्रोब में खराबी के कारण विश्वसनीयता स्कोर 65% से कम हो गया है। स्वचालित सिंचाई रोक दी गई है।',
        },
        metrics: { drs_pct: 55, soil_moisture_pct: 3.4, decision: 'INSUFFICIENT_DATA_VERIFY_MANUALLY' },
      };
    } else if (sampleType === 'SAFE_ABSTENTION') {
      sampleAlert = {
        trigger_type: 'SAFE_ABSTENTION',
        severity: 'warning',
        title: {
          en: 'Safe Abstention Active: Manual Field Check Required',
          hi: 'सुरक्षित विराम सक्रिय: खेत की प्रत्यक्ष जांच आवश्यक',
        },
        message: {
          en: 'AgroSenseAI abstained due to uncertainty boundary straddle. Please inspect the root zone.',
          hi: 'AgroSenseAI ने सुरक्षा कारणों से निर्णय रोक दिया है। कृपया खेत में नमी की प्रत्यक्ष जांच करें।',
        },
        metrics: { drs_pct: 72, soil_moisture_pct: 19.5, decision: 'INSUFFICIENT_DATA_VERIFY_MANUALLY' },
      };
    } else {
      sampleAlert = {
        trigger_type: 'WILTING_POINT_PROXIMITY',
        severity: 'critical',
        title: {
          en: 'Critical Moisture Alert: Approaching Wilting Point (13.2%)',
          hi: 'गंभीर नमी चेतावनी: मुरझाने की सीमा के करीब (13.2%)',
        },
        message: {
          en: 'Root-zone soil moisture is 13.2% (only +1.2% above Wilting Point 12.0%). Irrigate immediately.',
          hi: 'जड़ क्षेत्र की नमी 13.2% रह गई है (मुरझाने की सीमा 12.0% से +1.2% ऊपर)। तुरंत सिंचाई करें।',
        },
        metrics: { drs_pct: 100, soil_moisture_pct: 13.2, theta_pwp_pct: 12.0, decision: 'IRRIGATE' },
      };
    }

    let resolvedFarmId: string | undefined;
    const farm = await Farm.findOne({ userId: req.user!.id });
    if (farm) resolvedFarmId = farm._id.toString();

    const logs = await dispatchBilingualAlerts({
      userId: req.user!.id,
      farmId: resolvedFarmId,
      zoneId: zoneId || 'test-zone',
      zoneName: zoneName || 'North Wheat Zone',
      alerts: [sampleAlert],
      bypassCooldown: true,
    });

    res.status(200).json({ message: 'Bilingual test alert dispatched.', logs });
  } catch (err) {
    next(err);
  }
});

// 6. Acknowledge an alert
router.patch('/:id/acknowledge', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const log = await AlertLog.findByIdAndUpdate(
      req.params.id,
      { acknowledged: true, acknowledgedAt: new Date() },
      { new: true }
    );
    if (!log) {
      res.status(404).json({ error: 'Alert log not found.' });
      return;
    }
    res.json({ log });
  } catch (err) {
    next(err);
  }
});

export default router;
