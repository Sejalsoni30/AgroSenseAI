import axios from 'axios';
import { AlertPreference, IAlertPreference } from '../models/AlertPreference';
import { AlertLog, IAlertChannelDelivery } from '../models/AlertLog';

export interface EngineAlertPayload {
  trigger_type: string;
  severity?: 'critical' | 'warning' | 'info' | string;
  timestamp?: string;
  zone_id?: string;
  title: { en: string; hi: string };
  message: { en: string; hi: string };
  sms_body?: string;
  metrics?: Record<string, any>;
}

interface DispatchArgs {
  userId?: string;
  farmId?: string;
  zoneId: string;
  zoneName?: string;
  alerts: EngineAlertPayload[];
  bypassCooldown?: boolean;
}

function formatBilingualText(alert: EngineAlertPayload, mode: 'both' | 'en' | 'hi', zoneName?: string): string {
  const prefix = zoneName ? `[${zoneName}] ` : '';
  if (mode === 'en') {
    return `AgroSenseAI Alert ${prefix}- ${alert.title.en}\n${alert.message.en}`;
  }
  if (mode === 'hi') {
    return `AgroSenseAI चेतावनी ${prefix}- ${alert.title.hi}\n${alert.message.hi}`;
  }
  return (
    `AgroSenseAI Alert ${prefix}\n` +
    `EN: ${alert.title.en} — ${alert.message.en}\n` +
    `HI: ${alert.title.hi} — ${alert.message.hi}`
  );
}

async function sendViaTwilio(
  channel: 'whatsapp' | 'sms',
  toNumber: string,
  body: string
): Promise<IAlertChannelDelivery> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from =
    channel === 'whatsapp'
      ? process.env.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886'
      : process.env.TWILIO_SMS_FROM;

  const formattedTo =
    channel === 'whatsapp' && !toNumber.startsWith('whatsapp:') ? `whatsapp:${toNumber}` : toNumber;
  const formattedFrom =
    channel === 'whatsapp' && from && !from.startsWith('whatsapp:') ? `whatsapp:${from}` : from;

  if (!sid || !token || !formattedFrom) {
    return {
      channel,
      status: 'SIMULATED_SANDBOX',
      recipient: toNumber || '(no number configured)',
      provider: 'twilio-sandbox-preview',
      renderedBody: body,
    };
  }

  try {
    const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
    const params = new URLSearchParams();
    params.append('To', formattedTo);
    params.append('From', formattedFrom);
    params.append('Body', body);

    const resp = await axios.post(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
      params.toString(),
      {
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        timeout: 6000,
      }
    );

    return {
      channel,
      status: 'SENT',
      recipient: toNumber,
      provider: 'twilio',
      renderedBody: body,
      providerMessageId: resp.data?.sid,
    };
  } catch (err: any) {
    return {
      channel,
      status: 'FAILED',
      recipient: toNumber,
      provider: 'twilio',
      renderedBody: body,
      error: err.response?.data?.message || err.message,
    };
  }
}

export async function getOrCreateAlertPreference(userId: string): Promise<IAlertPreference> {
  let pref = await AlertPreference.findOne({ userId });
  if (!pref) {
    pref = await AlertPreference.create({
      userId,
      whatsappEnabled: true,
      whatsappNumber: '',
      smsEnabled: false,
      smsNumber: '',
      pushEnabled: true,
      bilingualMode: 'both',
      cooldownMinutes: 10,
    });
  }
  return pref;
}

export async function dispatchBilingualAlerts({
  userId,
  farmId,
  zoneId,
  zoneName,
  alerts,
  bypassCooldown = false,
}: DispatchArgs) {
  if (!alerts || alerts.length === 0) {
    return [];
  }

  const pref = userId ? await getOrCreateAlertPreference(userId) : null;
  const bilingualMode = pref?.bilingualMode || 'both';
  const cooldownMs = Math.max(60_000, (pref?.cooldownMinutes ?? 10) * 60_000);

  const createdLogs = [];

  for (const alert of alerts) {
    if (!bypassCooldown) {
      const recent = await AlertLog.findOne({
        zoneId,
        triggerType: alert.trigger_type,
        createdAt: { $gte: new Date(Date.now() - cooldownMs) },
      }).sort({ createdAt: -1 });
      if (recent) {
        continue;
      }
    }

    const body = formatBilingualText(alert, bilingualMode, zoneName);
    const deliveries: IAlertChannelDelivery[] = [];

    if (pref?.whatsappEnabled ?? true) {
      const targetWa = pref?.whatsappNumber?.trim() || '';
      if (targetWa) {
        deliveries.push(await sendViaTwilio('whatsapp', targetWa, body));
      } else {
        deliveries.push({
          channel: 'whatsapp',
          status: 'SIMULATED_SANDBOX',
          recipient: 'Configure WhatsApp # in Alerts',
          provider: 'whatsapp-sandbox-preview',
          renderedBody: body,
        });
      }
    }

    if (pref?.smsEnabled) {
      const targetSms = pref.smsNumber?.trim() || '';
      if (targetSms) {
        deliveries.push(await sendViaTwilio('sms', targetSms, body));
      } else {
        deliveries.push({
          channel: 'sms',
          status: 'SKIPPED',
          recipient: 'No SMS number configured',
          provider: 'sms',
          renderedBody: body,
        });
      }
    }

    if (pref?.pushEnabled ?? true) {
      deliveries.push({
        channel: 'push',
        status: 'DISPATCHED_TO_CLIENT',
        recipient: userId || 'active-browser-session',
        provider: 'web-push-notification',
        renderedBody: body,
      });
    }

    const severity =
      alert.severity === 'critical' || alert.severity === 'info' ? alert.severity : 'warning';

    const log = await AlertLog.create({
      userId: userId || undefined,
      farmId: farmId || undefined,
      zoneId,
      zoneName,
      triggerType: alert.trigger_type,
      severity,
      title: alert.title,
      message: alert.message,
      channels: deliveries,
      metrics: alert.metrics,
      acknowledged: false,
    });

    createdLogs.push(log);
  }

  return createdLogs;
}
