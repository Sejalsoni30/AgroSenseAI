import React, { useState, useEffect } from 'react';
import {
  BellRing,
  MessageSquare,
  Smartphone,
  Bell,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Send,
  Save,
  Droplet,
  Activity,
  ShieldCheck,
  Check
} from 'lucide-react';
import { useAlerts } from '../context/AlertContext';
import { useFarm } from '../context/FarmContext';

export const AlertsPage: React.FC = () => {
  const {
    logs,
    unreadCount,
    preferences,
    twilioConfigured,
    pushPermission,
    requestPushPermission,
    updatePreferences,
    sendTestAlert,
    acknowledgeAlert,
  } = useAlerts();
  const { activeZone } = useFarm();

  const [whatsappEnabled, setWhatsappEnabled] = useState(true);
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [smsNumber, setSmsNumber] = useState('');
  const [pushEnabled, setPushEnabled] = useState(true);
  const [bilingualMode, setBilingualMode] = useState<'both' | 'en' | 'hi'>('both');
  const [cooldownMinutes, setCooldownMinutes] = useState(10);

  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [testingType, setTestingType] = useState<string | null>(null);

  useEffect(() => {
    if (preferences) {
      setWhatsappEnabled(preferences.whatsappEnabled);
      setWhatsappNumber(preferences.whatsappNumber || '');
      setSmsEnabled(preferences.smsEnabled);
      setSmsNumber(preferences.smsNumber || '');
      setPushEnabled(preferences.pushEnabled);
      setBilingualMode(preferences.bilingualMode || 'both');
      setCooldownMinutes(preferences.cooldownMinutes || 10);
    }
  }, [preferences]);

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMsg(null);
    try {
      await updatePreferences({
        whatsappEnabled,
        whatsappNumber: whatsappNumber.trim(),
        smsEnabled,
        smsNumber: smsNumber.trim(),
        pushEnabled,
        bilingualMode,
        cooldownMinutes,
      });
      setSaveMsg('Alert delivery channels saved successfully.');
      setTimeout(() => setSaveMsg(null), 3500);
    } finally {
      setSaving(false);
    }
  };

  const handleTriggerTest = async (triggerType: string) => {
    setTestingType(triggerType);
    try {
      await sendTestAlert(triggerType, activeZone?._id, activeZone?.name);
    } finally {
      setTestingType(null);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'SENT':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300';
      case 'DISPATCHED_TO_CLIENT':
        return 'bg-sky-100 text-sky-800 border-sky-300';
      case 'SIMULATED_SANDBOX':
        return 'bg-purple-100 text-purple-800 border-purple-300';
      case 'FAILED':
        return 'bg-rose-100 text-rose-800 border-rose-300';
      default:
        return 'bg-slate-100 text-slate-600 border-slate-300';
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center space-x-2">
            <BellRing className="w-6 h-6 text-forest-700" />
            <span>Instant Bilingual Alerting (WhatsApp / SMS / Push)</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Automated English + हिन्दी notifications when moisture nears wilting point, DRS falls below 65%, or safe abstention fires.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold border ${
              twilioConfigured
                ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                : 'bg-purple-100 text-purple-900 border-purple-300'
            }`}
          >
            {twilioConfigured ? 'Twilio Live Gateway Connected' : 'WhatsApp/SMS Sandbox Preview'}
          </span>
        </div>
      </div>

      {/* Top Grid: Delivery Channels + Automated Trigger Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Channel Configuration Form */}
        <form
          onSubmit={handleSavePrefs}
          className="lg:col-span-2 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-5"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="font-bold text-base text-slate-900">
              Farmer Notification Channels &amp; Language Mode
            </h2>
            {saveMsg && (
              <span className="text-xs font-bold text-emerald-700 flex items-center space-x-1">
                <CheckCircle2 className="w-4 h-4" />
                <span>{saveMsg}</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            {/* WhatsApp Config */}
            <div className="p-4 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="flex items-center space-x-2 font-bold text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={whatsappEnabled}
                    onChange={(e) => setWhatsappEnabled(e.target.checked)}
                    className="w-4 h-4 accent-forest-700 rounded cursor-pointer"
                  />
                  <MessageSquare className="w-4 h-4 text-emerald-700" />
                  <span>WhatsApp Alerts</span>
                </label>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                  {whatsappEnabled ? 'ACTIVE' : 'OFF'}
                </span>
              </div>
              <input
                type="tel"
                value={whatsappNumber}
                onChange={(e) => setWhatsappNumber(e.target.value)}
                placeholder="+919876543210"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 focus:outline-none focus:ring-1 focus:ring-forest-600"
              />
              <p className="text-[11px] text-slate-500">
                Include country code (e.g. +91 for India). Receives instant bilingual advisories.
              </p>
            </div>

            {/* SMS Config */}
            <div className="p-4 rounded-xl bg-sky-50/50 border border-sky-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="flex items-center space-x-2 font-bold text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smsEnabled}
                    onChange={(e) => setSmsEnabled(e.target.checked)}
                    className="w-4 h-4 accent-sky-700 rounded cursor-pointer"
                  />
                  <Smartphone className="w-4 h-4 text-sky-700" />
                  <span>SMS Fallback Alerts</span>
                </label>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-sky-100 text-sky-800">
                  {smsEnabled ? 'ACTIVE' : 'OFF'}
                </span>
              </div>
              <input
                type="tel"
                value={smsNumber}
                onChange={(e) => setSmsNumber(e.target.value)}
                placeholder="+919876543210"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 focus:outline-none focus:ring-1 focus:ring-sky-600"
              />
              <p className="text-[11px] text-slate-500">
                Works offline without mobile internet when growers are in remote fields.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs items-end">
            {/* Browser Push */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <label className="flex items-center space-x-2 font-bold text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pushEnabled}
                    onChange={(e) => setPushEnabled(e.target.checked)}
                    className="w-4 h-4 accent-forest-700 rounded cursor-pointer"
                  />
                  <Bell className="w-4 h-4 text-forest-700" />
                  <span>Browser Push</span>
                </label>
                <span className="text-[10px] font-bold uppercase text-slate-600">{pushPermission}</span>
              </div>
              <button
                type="button"
                onClick={requestPushPermission}
                className="w-full py-1.5 px-2.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg font-bold text-[11px] text-slate-800 transition cursor-pointer"
              >
                {pushPermission === 'granted' ? 'Push Permission Granted' : 'Enable Desktop / Mobile Push'}
              </button>
            </div>

            {/* Bilingual Mode */}
            <div>
              <label className="block font-bold text-slate-700 mb-1.5">
                Notification Language / भाषा
              </label>
              <select
                value={bilingualMode}
                onChange={(e) => setBilingualMode(e.target.value as any)}
                className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-forest-600"
              >
                <option value="both">Both English &amp; हिन्दी (Default)</option>
                <option value="hi">हिन्दी Only (Hindi)</option>
                <option value="en">English Only</option>
              </select>
            </div>

            {/* Cooldown */}
            <div>
              <label className="block font-bold text-slate-700 mb-1.5">
                Alert Cooldown (Minutes)
              </label>
              <input
                type="number"
                min={1}
                max={1440}
                value={cooldownMinutes}
                onChange={(e) => setCooldownMinutes(Math.max(1, parseInt(e.target.value) || 10))}
                className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-forest-600"
              />
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 bg-forest-700 hover:bg-forest-800 text-white font-bold rounded-xl text-xs sm:text-sm transition shadow-sm flex items-center space-x-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save Alert Channels'}</span>
            </button>
          </div>
        </form>

        {/* Trigger Thresholds & Instant Test Dispatch */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <h2 className="font-bold text-base text-slate-900 pb-3 border-b border-slate-100">
              Active Trigger Rules (Module H)
            </h2>

            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs space-y-1">
              <div className="font-bold text-rose-900 flex items-center space-x-1.5">
                <Droplet className="w-3.5 h-3.5 text-rose-600" />
                <span>1. Approaching Wilting Point</span>
              </div>
              <p className="text-[11px] text-rose-800">
                Moisture θ ≤ θ_pwp + 3% or Root Depletion ≥ 85% TAW.
              </p>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs space-y-1">
              <div className="font-bold text-amber-950 flex items-center space-x-1.5">
                <Activity className="w-3.5 h-3.5 text-amber-700" />
                <span>2. DRS Drops Below 65%</span>
              </div>
              <p className="text-[11px] text-amber-900">
                Module B flags air pockets, biofouling drift, spikes, or dropped probes.
              </p>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1">
              <div className="font-bold text-slate-900 flex items-center space-x-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-forest-700" />
                <span>3. Safe Abstention Fired</span>
              </div>
              <p className="text-[11px] text-slate-600">
                Engine halts automation (INSUFFICIENT_DATA_VERIFY_MANUALLY).
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
              Send Instant Bilingual Test Alert:
            </span>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={Boolean(testingType)}
                onClick={() => handleTriggerTest('WILTING_POINT_PROXIMITY')}
                className="w-full py-2 px-3 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg text-xs transition flex items-center justify-center space-x-1.5 cursor-pointer disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testingType === 'WILTING_POINT_PROXIMITY' ? 'Sending...' : 'Test Wilting Point Alert (EN + HI)'}</span>
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={Boolean(testingType)}
                  onClick={() => handleTriggerTest('LOW_DRS')}
                  className="py-1.5 px-2 bg-amber-100 hover:bg-amber-200 text-amber-950 font-bold rounded-lg text-[11px] transition cursor-pointer"
                >
                  Test DRS &lt; 65%
                </button>
                <button
                  type="button"
                  disabled={Boolean(testingType)}
                  onClick={() => handleTriggerTest('SAFE_ABSTENTION')}
                  className="py-1.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-lg text-[11px] transition cursor-pointer"
                >
                  Test Abstention
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bilingual Alert Dispatch History */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
          <div>
            <h2 className="font-bold text-base text-slate-900">
              Dispatched Bilingual Alerts Log ({logs.length})
            </h2>
            <p className="text-xs text-slate-500">
              Real-time outbox across WhatsApp, SMS, and Browser Push • {unreadCount} unacknowledged
            </p>
          </div>
        </div>

        {logs.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            No alerts triggered yet. Trigger a test alert above or inject a fault on the Live IoT Stream!
          </div>
        ) : (
          <div className="space-y-4">
            {logs.map((log) => (
              <div
                key={log._id}
                className={`p-4 rounded-xl border ${
                  log.severity === 'critical'
                    ? 'bg-rose-50/40 border-rose-200'
                    : 'bg-amber-50/40 border-amber-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/70">
                  <div className="flex items-center space-x-2">
                    {log.severity === 'critical' ? (
                      <ShieldAlert className="w-4 h-4 text-rose-600" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600" />
                    )}
                    <span className="text-xs font-extrabold text-slate-900">
                      {log.triggerType.replace(/_/g, ' ')}
                    </span>
                    {log.zoneName && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                        {log.zoneName}
                      </span>
                    )}
                    <span className="text-[11px] text-slate-500">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>

                  {!log.acknowledged ? (
                    <button
                      type="button"
                      onClick={() => acknowledgeAlert(log._id)}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-300 text-[11px] font-bold text-slate-700 flex items-center space-x-1 cursor-pointer"
                    >
                      <Check className="w-3 h-3 text-emerald-700" />
                      <span>Acknowledge</span>
                    </button>
                  ) : (
                    <span className="text-[11px] font-bold text-emerald-700 flex items-center space-x-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Acknowledged</span>
                    </span>
                  )}
                </div>

                {/* English + Hindi Bilingual Messages */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3 text-xs">
                  <div className="p-3 bg-white rounded-lg border border-slate-200/80">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block mb-0.5">
                      English Advisory
                    </span>
                    <div className="font-bold text-slate-900">{log.title.en}</div>
                    <p className="text-slate-600 mt-1 leading-relaxed">{log.message.en}</p>
                  </div>

                  <div className="p-3 bg-white rounded-lg border border-slate-200/80">
                    <span className="text-[10px] font-bold uppercase text-forest-700 block mb-0.5">
                      हिन्दी चेतावनी (Hindi)
                    </span>
                    <div className="font-bold text-slate-900">{log.title.hi}</div>
                    <p className="text-slate-600 mt-1 leading-relaxed">{log.message.hi}</p>
                  </div>
                </div>

                {/* Delivery Channels Breakdown */}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {log.channels.map((ch, idx) => (
                    <span
                      key={idx}
                      title={ch.error || ch.renderedBody}
                      className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${getStatusBadge(
                        ch.status
                      )}`}
                    >
                      <span className="uppercase">{ch.channel}</span>
                      <span>• {ch.status}</span>
                      {ch.recipient && <span className="opacity-75">({ch.recipient})</span>}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
