import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import { BellRing, X, AlertTriangle, ShieldAlert } from 'lucide-react';
import { useAuth } from './AuthContext';

export interface BilingualAlertItem {
  trigger_type: string;
  severity: 'critical' | 'warning' | 'info' | string;
  timestamp?: string;
  zone_id?: string;
  title: { en: string; hi: string };
  message: { en: string; hi: string };
  sms_body?: string;
  metrics?: Record<string, any>;
}

export interface AlertLogEntry {
  _id: string;
  zoneId: string;
  zoneName?: string;
  triggerType: string;
  severity: 'critical' | 'warning' | 'info';
  title: { en: string; hi: string };
  message: { en: string; hi: string };
  channels: Array<{
    channel: 'whatsapp' | 'sms' | 'push';
    status: string;
    recipient: string;
    provider: string;
    renderedBody: string;
    providerMessageId?: string;
    error?: string;
  }>;
  metrics?: Record<string, any>;
  acknowledged: boolean;
  createdAt: string;
}

export interface AlertPreferences {
  whatsappEnabled: boolean;
  whatsappNumber: string;
  smsEnabled: boolean;
  smsNumber: string;
  pushEnabled: boolean;
  bilingualMode: 'both' | 'en' | 'hi';
  cooldownMinutes: number;
}

interface ToastItem {
  id: string;
  zoneName?: string;
  alert: BilingualAlertItem;
}

interface AlertContextType {
  logs: AlertLogEntry[];
  unreadCount: number;
  preferences: AlertPreferences | null;
  twilioConfigured: boolean;
  pushPermission: NotificationPermission | 'unsupported';
  requestPushPermission: () => Promise<NotificationPermission | 'unsupported'>;
  refreshAlerts: () => Promise<void>;
  updatePreferences: (updates: Partial<AlertPreferences>) => Promise<void>;
  notifyFromEngineAlerts: (params: {
    zoneId: string;
    zoneName?: string;
    farmId?: string;
    alerts: BilingualAlertItem[];
  }) => Promise<void>;
  sendTestAlert: (triggerType: string, zoneId?: string, zoneName?: string) => Promise<void>;
  acknowledgeAlert: (id: string) => Promise<void>;
}

const AlertContext = createContext<AlertContextType | undefined>(undefined);

export const AlertProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [logs, setLogs] = useState<AlertLogEntry[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [preferences, setPreferences] = useState<AlertPreferences | null>(null);
  const [twilioConfigured, setTwilioConfigured] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  // Client-side cooldown deduplication map: `${zoneId}:${triggerType}` -> epoch ms
  const lastFiredMapRef = useRef<Record<string, number>>({});

  const refreshAlerts = useCallback(async () => {
    if (!user) return;
    try {
      const [prefRes, histRes] = await Promise.all([
        axios.get('/api/alerts/preferences'),
        axios.get('/api/alerts/history?limit=30'),
      ]);
      setPreferences(prefRes.data.preferences);
      setTwilioConfigured(Boolean(prefRes.data.twilioConfigured));
      setLogs(histRes.data.logs || []);
      setUnreadCount(histRes.data.unreadCount || 0);
    } catch (err) {
      console.error('[AlertContext] Failed to load alerts:', err);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      refreshAlerts();
    } else {
      setLogs([]);
      setUnreadCount(0);
      setPreferences(null);
    }
  }, [user, refreshAlerts]);

  const requestPushPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPushPermission('unsupported');
      return 'unsupported' as const;
    }
    const perm = await Notification.requestPermission();
    setPushPermission(perm);
    return perm;
  }, []);

  const fireBrowserPush = useCallback(
    (alert: BilingualAlertItem, zoneName?: string) => {
      if (typeof window === 'undefined' || !('Notification' in window)) return;
      if (Notification.permission !== 'granted') return;
      if (preferences && !preferences.pushEnabled) return;

      const mode = preferences?.bilingualMode || 'both';
      const prefix = zoneName ? `[${zoneName}] ` : '';
      const title =
        mode === 'hi'
          ? `${prefix}${alert.title.hi}`
          : `${prefix}${alert.title.en}`;
      const body =
        mode === 'hi'
          ? alert.message.hi
          : mode === 'en'
          ? alert.message.en
          : `${alert.message.en}\n${alert.message.hi}`;

      try {
        new Notification(title, {
          body,
          tag: `agrosense-${alert.zone_id || 'zone'}-${alert.trigger_type}`,
        });
      } catch (err) {
        console.warn('[AlertContext] Browser Notification failed:', err);
      }
    },
    [preferences]
  );

  const pushToast = useCallback((alert: BilingualAlertItem, zoneName?: string) => {
    const id = `${alert.trigger_type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [{ id, zoneName, alert }, ...prev].slice(0, 3));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 9000);
  }, []);

  const notifyFromEngineAlerts = useCallback(
    async ({
      zoneId,
      zoneName,
      farmId,
      alerts,
    }: {
      zoneId: string;
      zoneName?: string;
      farmId?: string;
      alerts: BilingualAlertItem[];
    }) => {
      if (!alerts || alerts.length === 0) return;

      const now = Date.now();
      const freshAlerts: BilingualAlertItem[] = [];

      for (const a of alerts) {
        const key = `${zoneId}:${a.trigger_type}`;
        const last = lastFiredMapRef.current[key] || 0;
        if (now - last > 45_000) {
          lastFiredMapRef.current[key] = now;
          freshAlerts.push(a);
          fireBrowserPush(a, zoneName);
          pushToast(a, zoneName);
        }
      }

      if (freshAlerts.length > 0 && user) {
        try {
          await axios.post('/api/alerts/dispatch', {
            zoneId,
            zoneName,
            farmId,
            alerts: freshAlerts,
          });
          await refreshAlerts();
        } catch (err) {
          console.error('[AlertContext] Failed to dispatch bilingual alerts:', err);
        }
      }
    },
    [user, fireBrowserPush, pushToast, refreshAlerts]
  );

  const updatePreferences = useCallback(async (updates: Partial<AlertPreferences>) => {
    const res = await axios.put('/api/alerts/preferences', updates);
    setPreferences(res.data.preferences);
  }, []);

  const sendTestAlert = useCallback(
    async (triggerType: string, zoneId?: string, zoneName?: string) => {
      const res = await axios.post('/api/alerts/test', { triggerType, zoneId, zoneName });
      const created: AlertLogEntry[] = res.data.logs || [];
      if (created.length > 0) {
        const first = created[0];
        const alertObj: BilingualAlertItem = {
          trigger_type: first.triggerType,
          severity: first.severity,
          zone_id: first.zoneId,
          title: first.title,
          message: first.message,
          metrics: first.metrics,
        };
        fireBrowserPush(alertObj, first.zoneName);
        pushToast(alertObj, first.zoneName);
      }
      await refreshAlerts();
    },
    [fireBrowserPush, pushToast, refreshAlerts]
  );

  const acknowledgeAlert = useCallback(
    async (id: string) => {
      await axios.patch(`/api/alerts/${id}/acknowledge`);
      await refreshAlerts();
    },
    [refreshAlerts]
  );

  return (
    <AlertContext.Provider
      value={{
        logs,
        unreadCount,
        preferences,
        twilioConfigured,
        pushPermission,
        requestPushPermission,
        refreshAlerts,
        updatePreferences,
        notifyFromEngineAlerts,
        sendTestAlert,
        acknowledgeAlert,
      }}
    >
      {children}

      {/* Floating Instant Bilingual Alert Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 w-full max-w-md space-y-2.5 px-4 sm:px-0 pointer-events-none">
          {toasts.map((t) => {
            const isCritical = t.alert.severity === 'critical';
            return (
              <div
                key={t.id}
                className={`pointer-events-auto p-4 rounded-2xl border-2 shadow-2xl backdrop-blur-md transition-all animate-in fade-in ${
                  isCritical
                    ? 'bg-rose-50/95 border-rose-400 text-rose-950'
                    : 'bg-amber-50/95 border-amber-400 text-amber-950'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start space-x-2.5">
                    <div
                      className={`p-1.5 rounded-lg flex-shrink-0 ${
                        isCritical ? 'bg-rose-600 text-white' : 'bg-amber-600 text-white'
                      }`}
                    >
                      {isCritical ? (
                        <ShieldAlert className="w-4 h-4" />
                      ) : (
                        <AlertTriangle className="w-4 h-4" />
                      )}
                    </div>
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center space-x-1.5">
                        <BellRing className="w-3 h-3" />
                        <span className="font-extrabold uppercase tracking-wider text-[10px]">
                          Instant Bilingual Alert {t.zoneName ? `• ${t.zoneName}` : ''}
                        </span>
                      </div>
                      <div className="font-bold text-slate-900">{t.alert.title.en}</div>
                      <p className="text-[11px] text-slate-700 leading-snug">{t.alert.message.en}</p>
                      <div className="pt-1 border-t border-current/15 font-bold text-slate-900">
                        {t.alert.title.hi}
                      </div>
                      <p className="text-[11px] text-slate-700 leading-snug">{t.alert.message.hi}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                    className="text-slate-500 hover:text-slate-800 p-0.5 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AlertContext.Provider>
  );
};

export function useAlerts(): AlertContextType {
  const ctx = useContext(AlertContext);
  if (!ctx) {
    throw new Error('useAlerts must be used within an AlertProvider');
  }
  return ctx;
}
