import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  CreditCard,
  Database,
  Download,
  Headphones,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  RefreshCw,
  Save,
  Send,
  Server,
  ShieldAlert,
  Trash2,
  Upload,
  Workflow,
  XCircle,
} from 'lucide-react';
import { apiUrl } from '../utils/api';
import type {
  CrashTelemetryEvent,
  Language,
  PlatformIntegrationsConfig,
  WebhookDeliveryLog,
} from '../types';

interface AdminIntegrationsHubProps {
  token: string;
  lang: Language;
  onPublicUpdated?: () => void;
}

type CategoryKey =
  | 'database'
  | 'payments'
  | 'auth'
  | 'messaging'
  | 'crm'
  | 'maps'
  | 'analytics'
  | 'automation'
  | 'extras';

interface DatabaseCounts {
  shops: number;
  services: number;
  serviceRequests: number;
  posts: number;
  jobs: number;
}

interface DatabaseConfigState {
  activeDriver: 'mysql' | 'sqlite' | 'json';
  configuredDriver: 'mysql' | 'local';
  source: string;
  mysqlExtensionAvailable: boolean;
  sqliteExtensionAvailable: boolean;
  parentPersistentSupported: boolean;
  host: string;
  port: number;
  database: string;
  username: string;
  passwordConfigured: boolean;
  password: string;
  lastError: string;
  counts: DatabaseCounts;
}

interface DatabaseTestResult {
  ok: boolean;
  latencyMs?: number;
  hasExistingData?: boolean;
  existingUpdatedAt?: string | null;
  existingCounts?: DatabaseCounts;
  error?: string;
}

const SECRET_PLACEHOLDER = '••••••••';

export function AdminIntegrationsHub({
  token,
  lang,
  onPublicUpdated,
}: AdminIntegrationsHubProps) {
  const [activeCategory, setActiveCategory] = useState<CategoryKey>('database');
  const [config, setConfig] = useState<PlatformIntegrationsConfig | null>(null);
  const [crashLogs, setCrashLogs] = useState<CrashTelemetryEvent[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<WebhookDeliveryLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingTarget, setTestingTarget] = useState<string>('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [dbState, setDbState] = useState<DatabaseConfigState | null>(null);
  const [dbForm, setDbForm] = useState<{
    host: string;
    port: number;
    database: string;
    username: string;
    password: string;
    syncMode: 'auto' | 'push_local_to_mysql';
  }>({
    host: '127.0.0.1',
    port: 3306,
    database: '',
    username: '',
    password: '',
    syncMode: 'auto',
  });
  const [dbTesting, setDbTesting] = useState(false);
  const [dbSaving, setDbSaving] = useState(false);
  const [dbRestoring, setDbRestoring] = useState(false);
  const [dbTestResult, setDbTestResult] = useState<DatabaseTestResult | null>(null);

  const loadIntegrations = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(apiUrl('/api/admin/platform-integrations'), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error || 'Failed to load Main Admin integrations.');
        return;
      }
      const data = (await res.json()) as {
        integrations: PlatformIntegrationsConfig;
        crashLogs?: CrashTelemetryEvent[];
        webhookLogs?: WebhookDeliveryLog[];
      };
      setConfig(data.integrations);
      setCrashLogs(Array.isArray(data.crashLogs) ? data.crashLogs : []);
      setWebhookLogs(Array.isArray(data.webhookLogs) ? data.webhookLogs : []);
    } catch {
      setError('Network error while loading Main Admin integrations.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  const loadDbConfig = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(apiUrl('/api/admin/database/config'), {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as DatabaseConfigState;
      setDbState(data);
      setDbForm((prev) => ({
        ...prev,
        host: data.host || '127.0.0.1',
        port: Number(data.port) || 3306,
        database: data.database || '',
        username: data.username || '',
        password: data.passwordConfigured ? SECRET_PLACEHOLDER : '',
      }));
    } catch {
      // Ignore transient error
    }
  }, [token]);

  useEffect(() => {
    void loadIntegrations();
    void loadDbConfig();
  }, [loadIntegrations, loadDbConfig]);

  const handleSave = async () => {
    if (!config || !token) return;
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const res = await fetch(apiUrl('/api/admin/platform-integrations'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(config),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to save platform integrations.');
        return;
      }
      setConfig(data.integrations);
      if (Array.isArray(data.webhookLogs)) setWebhookLogs(data.webhookLogs);
      setNotice(
        lang === 'hi'
          ? 'सभी प्लेटफॉर्म इंटीग्रेशन सेटिंग्स सुरक्षित रूप से सेव हो गईं।'
          : 'All Main Admin platform integration settings saved.'
      );
      onPublicUpdated?.();
    } catch {
      setError('Network error while saving integrations.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestWebhook = async (target: string) => {
    if (!token) return;
    setTestingTarget(target);
    setNotice('');
    setError('');
    try {
      const res = await fetch(apiUrl('/api/admin/platform-integrations/test-webhook'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ target }),
      });
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.webhookLogs)) {
        setWebhookLogs(data.webhookLogs);
      }
      if (!res.ok || !data.ok) {
        setError(data.error || data.message || `Test failed for ${target}.`);
        return;
      }
      setNotice(data.message || `${target} webhook test delivered.`);
    } catch {
      setError(`Network error testing ${target}.`);
    } finally {
      setTestingTarget('');
    }
  };

  const handleClearCrashLogs = async () => {
    if (!token) return;
    try {
      const res = await fetch(apiUrl('/api/admin/platform-integrations/crash-logs'), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setCrashLogs([]);
        setNotice(lang === 'hi' ? 'क्रैश लॉग्स साफ़ किए गए।' : 'Crash logs cleared.');
      }
    } catch {
      setError('Could not clear crash logs.');
    }
  };

  const handleDownloadBackup = async () => {
    if (!token) return;
    try {
      const res = await fetch(apiUrl('/api/admin/platform-integrations/backup'), {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!res.ok) {
        setError('Could not export platform backup.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `PrintFlow-Platform-Backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError('Backup download failed.');
    }
  };

  const handleTestMysql = async () => {
    if (!token) return;
    setDbTesting(true);
    setDbTestResult(null);
    setNotice('');
    setError('');
    try {
      const res = await fetch(apiUrl('/api/admin/database/test'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          host: dbForm.host.trim() || '127.0.0.1',
          port: Number(dbForm.port) || 3306,
          database: dbForm.database.trim(),
          username: dbForm.username.trim(),
          password: dbForm.password,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as DatabaseTestResult;
      setDbTestResult(data);
      if (!res.ok || !data.ok) {
        setError(data.error || 'MySQL connection test failed.');
      } else {
        setNotice(
          lang === 'hi'
            ? `MySQL कनेक्शन सफल (${data.latencyMs ?? 0}ms)।${
                data.hasExistingData
                  ? ' डेटाबेस में पहले से सेव डेटा मिला।'
                  : ' नया खाली डेटाबेस कनेक्ट करने के लिए तैयार है।'
              }`
            : `MySQL connection succeeded (${data.latencyMs ?? 0}ms).${
                data.hasExistingData ? ' Existing saved PrintFlow data detected.' : ' Ready to initialize tables.'
              }`
        );
      }
    } catch {
      setError('Network error while testing MySQL connection.');
    } finally {
      setDbTesting(false);
    }
  };

  const handleSaveMysql = async () => {
    if (!token) return;
    setDbSaving(true);
    setNotice('');
    setError('');
    try {
      const res = await fetch(apiUrl('/api/admin/database/config'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          driver: 'mysql',
          host: dbForm.host.trim() || '127.0.0.1',
          port: Number(dbForm.port) || 3306,
          database: dbForm.database.trim(),
          username: dbForm.username.trim(),
          password: dbForm.password,
          syncMode: dbForm.syncMode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not connect MySQL database.');
        return;
      }
      setNotice(data.message || 'MySQL database connected and synced.');
      await loadDbConfig();
      await loadIntegrations();
      onPublicUpdated?.();
    } catch {
      setError('Network error while saving MySQL configuration.');
    } finally {
      setDbSaving(false);
    }
  };

  const handleSwitchLocalDb = async () => {
    if (!token) return;
    setDbSaving(true);
    setNotice('');
    setError('');
    try {
      const res = await fetch(apiUrl('/api/admin/database/config'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ driver: 'local' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not switch database storage.');
        return;
      }
      setNotice(data.message || 'Switched back to local storage.');
      await loadDbConfig();
      onPublicUpdated?.();
    } catch {
      setError('Network error switching storage.');
    } finally {
      setDbSaving(false);
    }
  };

  const handleRestoreBackupFile = async (file: File | null) => {
    if (!file || !token) return;
    setDbRestoring(true);
    setNotice('');
    setError('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await fetch(apiUrl('/api/admin/database/restore-backup'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ backup: parsed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || 'Invalid backup file or restore failed.');
        return;
      }
      const restoredForms = Number(data.restored?.services || 0);
      const restoredReqs = Number(data.restored?.serviceRequests || 0);
      setNotice(
        lang === 'hi'
          ? `बैकअप रीस्टोर हो गया (${restoredForms} फ़ॉर्म, ${restoredReqs} सबमिशन)।`
          : `Backup restored successfully (${restoredForms} forms, ${restoredReqs} submissions).`
      );
      await loadDbConfig();
      await loadIntegrations();
      onPublicUpdated?.();
    } catch {
      setError('Could not read or restore backup JSON file.');
    } finally {
      setDbRestoring(false);
    }
  };

  if (loading && !config) {
    return (
      <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-8 flex items-center justify-center">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
      </div>
    );
  }

  if (!config) {
    return (
      <div className="lg:col-span-2 rounded-2xl border border-red-200 bg-white p-6 flex items-center justify-between gap-4">
        <span className="text-xs font-semibold text-red-700">{error || 'Unable to load integrations.'}</span>
        <button
          type="button"
          onClick={() => void loadIntegrations()}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const categories: Array<{ id: CategoryKey; label: string; labelHi: string; Icon: typeof CreditCard }> = [
    { id: 'database', label: 'MySQL Database & Backup', labelHi: 'MySQL डेटाबेस और बैकअप', Icon: Server },
    { id: 'payments', label: 'Payment Gateways & Fraud', labelHi: 'पेमेंट गेटवे व फ्रॉड', Icon: CreditCard },
    { id: 'auth', label: 'Auth, OAuth & SSO', labelHi: 'ऑथ व SSO / MFA', Icon: KeyRound },
    { id: 'messaging', label: 'Messaging & SMTP', labelHi: 'मैसेजिंग व SMTP', Icon: Mail },
    { id: 'crm', label: 'CRM & Live Support', labelHi: 'CRM व सपोर्ट', Icon: Headphones },
    { id: 'maps', label: 'Maps & Location', labelHi: 'Google Maps व लोकेशन', Icon: MapPin },
    { id: 'analytics', label: 'Analytics & Crash Logs', labelHi: 'एनालिटिक्स व क्रैश', Icon: BarChart3 },
    { id: 'automation', label: 'Zapier / Make / n8n', labelHi: 'ऑटोमेशन व वेबहुक', Icon: Workflow },
    { id: 'extras', label: 'Storage, GST & System', labelHi: 'बैकअप, GST व सिस्टम', Icon: Database },
  ];

  const secretHint = (configured?: boolean) =>
    configured
      ? lang === 'hi'
        ? 'सेव है (बदलने के लिए नया दर्ज करें)'
        : 'Configured on server'
      : lang === 'hi'
      ? 'सेट नहीं'
      : 'Not configured';

  return (
    <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              {lang === 'hi'
                ? 'मेन एडमिन ऑल-इन-वन इंटीग्रेशन हब (Future-Ready)'
                : 'Main Admin Platform Integrations Hub (Future-Ready)'}
            </h2>
            <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
              Main Admin Only
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            {lang === 'hi'
              ? 'पेमेंट गेटवे, OAuth/SSO, Twilio/FCM/SMTP, HubSpot/Zoho/Salesforce CRM, Google Maps, GA4/Crashlytics, Zapier/Make/n8n, GST व क्लाउड बैकअप — भविष्य के अपडेट के लिए बिना कोड बदले यहीं से कनेक्ट करें।'
              : 'Connect Payment Gateways, OAuth/SSO, Messaging/SMTP, CRM/Support, Maps, Analytics/Crash Reporters, Zapier/Make/n8n, Cloud Backups, and GST Accounting from one zero-code hub.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              void loadIntegrations();
              void loadDbConfig();
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'रीफ्रेश' : 'Refresh'}</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>{lang === 'hi' ? 'इंटीग्रेशन सेव करें' : 'Save Integrations'}</span>
          </button>
        </div>
      </div>

      {/* Category Switcher */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {categories.map(({ id, label, labelHi, Icon }) => {
          const active = activeCategory === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveCategory(id)}
              className={`min-h-[44px] flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'border-blue-600 bg-blue-50 text-blue-900'
                  : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-500'}`} />
              <span className="truncate">{lang === 'hi' ? labelHi : label}</span>
            </button>
          );
        })}
      </div>

      {/* Status Notice / Error */}
      {(notice || error) && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center gap-2 ${
            error
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {error ? <XCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{error || notice}</span>
        </div>
      )}

      {/* 0. MySQL Persistent Database & Backup Restore */}
      {activeCategory === 'database' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Active Storage Summary */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  {lang === 'hi' ? 'वर्तमान डेटाबेस स्थिति' : 'Current Storage Status'}
                </h3>
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                    dbState?.activeDriver === 'mysql'
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      : 'bg-slate-200 text-slate-800'
                  }`}
                >
                  {dbState?.activeDriver === 'mysql'
                    ? 'MySQL Connected'
                    : dbState?.activeDriver === 'sqlite'
                    ? 'Local SQLite + JSON'
                    : 'Local JSON'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                  <p className="text-[11px] text-slate-500">{lang === 'hi' ? 'फ़ॉर्म / सेवाएं' : 'Forms / Services'}</p>
                  <p className="text-base font-bold text-slate-900">{dbState?.counts?.services ?? 0}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                  <p className="text-[11px] text-slate-500">{lang === 'hi' ? 'फ़ॉर्म सबमिशन' : 'Form Submissions'}</p>
                  <p className="text-base font-bold text-slate-900">{dbState?.counts?.serviceRequests ?? 0}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                  <p className="text-[11px] text-slate-500">{lang === 'hi' ? 'शॉप्स' : 'Shops'}</p>
                  <p className="text-base font-bold text-slate-900">{dbState?.counts?.shops ?? 0}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                  <p className="text-[11px] text-slate-500">{lang === 'hi' ? 'पोस्ट / जॉब्स' : 'Posts / Jobs'}</p>
                  <p className="text-base font-bold text-slate-900">
                    {dbState?.counts?.posts ?? 0} / {dbState?.counts?.jobs ?? 0}
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed">
                {lang === 'hi'
                  ? `नया ZIP डालने या npm run build करने पर डेटा रीसेट न हो, इसके लिए MySQL कॉन्फ़िग बाहरी फोल्डर (../.printflow-db-config) में भी सुरक्षित रहती है (${dbState?.parentPersistentSupported ? 'Active' : 'Local Fallback'})।`
                  : `To prevent data reset on new ZIP extracts or npm run build, DB config is persisted outside replaceable app folders (${dbState?.parentPersistentSupported ? 'External Persistent Config Active' : 'Local Config'}).`}
              </p>

              {dbState?.lastError && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                  {dbState.lastError}
                </div>
              )}

              <div className="pt-1 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadBackup()}
                  className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'बैकअप डाउनलोड' : 'Download Backup'}</span>
                </button>
                <label className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                  {dbRestoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{lang === 'hi' ? 'बैकअप रीस्टोर' : 'Restore JSON'}</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    disabled={dbRestoring}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      e.target.value = '';
                      void handleRestoreBackupFile(f);
                    }}
                  />
                </label>
              </div>
            </div>

            {/* MySQL Credentials Form */}
            <div className="lg:col-span-2 rounded-xl border border-slate-200 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {lang === 'hi'
                      ? 'MySQL डेटाबेस कनेक्शन (cPanel MySQL / Hostinger / Remote MySQL)'
                      : 'MySQL Database Connection (Form Builder + Customer Form Data)'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {lang === 'hi'
                      ? 'सभी फ़ॉर्म, सबमिशन डेटा, शॉप सेटिंग्स और पोस्ट सीधे MySQL टेबल्स (printflow_state, printflow_services, printflow_form_submissions) में सेव होंगे।'
                      : 'Saves all forms, customer submissions, shops, and posts directly into MySQL tables (printflow_state, printflow_services, printflow_form_submissions).'}
                  </p>
                </div>
                {dbState?.activeDriver === 'mysql' && (
                  <button
                    type="button"
                    disabled={dbSaving}
                    onClick={() => void handleSwitchLocalDb()}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {lang === 'hi' ? 'लोकल स्टोरेज पर वापस जाएं' : 'Switch to Local Storage'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">MySQL Host</label>
                  <input
                    type="text"
                    placeholder="127.0.0.1 or localhost"
                    value={dbForm.host}
                    onChange={(e) => setDbForm({ ...dbForm, host: e.target.value })}
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Port</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={dbForm.port}
                    onChange={(e) => setDbForm({ ...dbForm, port: Number(e.target.value) || 3306 })}
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {lang === 'hi' ? 'डेटाबेस नाम (Database)' : 'Database Name'}
                  </label>
                  <input
                    type="text"
                    placeholder="cpaneluser_printflow"
                    value={dbForm.database}
                    onChange={(e) => setDbForm({ ...dbForm, database: e.target.value })}
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {lang === 'hi' ? 'यूज़रनेम (Username)' : 'MySQL Username'}
                  </label>
                  <input
                    type="text"
                    placeholder="cpaneluser_dbadmin"
                    value={dbForm.username}
                    onChange={(e) => setDbForm({ ...dbForm, username: e.target.value })}
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {lang === 'hi' ? 'पासवर्ड (Password)' : 'MySQL Password'}
                  </label>
                  <input
                    type="password"
                    placeholder="MySQL Password"
                    value={dbForm.password}
                    onFocus={() => {
                      if (dbForm.password === SECRET_PLACEHOLDER) {
                        setDbForm({ ...dbForm, password: '' });
                      }
                    }}
                    onChange={(e) => setDbForm({ ...dbForm, password: e.target.value })}
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <p className="text-[11px] font-semibold text-slate-800">
                  {lang === 'hi' ? 'कनेक्शन सिंक मोड (डेटा सुरक्षा)' : 'Connection Sync Mode (Zero Data Overwrite)'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-2.5 cursor-pointer">
                    <input
                      type="radio"
                      name="pfMysqlSyncMode"
                      checked={dbForm.syncMode === 'auto'}
                      onChange={() => setDbForm({ ...dbForm, syncMode: 'auto' })}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-slate-900">
                        {lang === 'hi' ? 'Auto: पुराना MySQL डेटा सुरक्षित रखें (Recommended)' : 'Auto: Load existing MySQL data (Safe)'}
                      </strong>
                      <span className="text-[11px] text-slate-500">
                        {lang === 'hi'
                          ? 'नए ZIP/Build के बाद कनेक्ट करने पर MySQL में मौजूद फ़ॉर्म व सबमिशन लोड हो जाएंगे।'
                          : 'Loads saved MySQL forms & submissions if present; pushes local data only if MySQL is empty.'}
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-2.5 cursor-pointer">
                    <input
                      type="radio"
                      name="pfMysqlSyncMode"
                      checked={dbForm.syncMode === 'push_local_to_mysql'}
                      onChange={() => setDbForm({ ...dbForm, syncMode: 'push_local_to_mysql' })}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-slate-900">
                        {lang === 'hi' ? 'Push Local Data → MySQL' : 'Push Local Data → MySQL'}
                      </strong>
                      <span className="text-[11px] text-slate-500">
                        {lang === 'hi'
                          ? 'अभी के लोकल फ़ॉर्म और सेटिंग्स को MySQL में भेजें।'
                          : 'Force-writes current local forms, submissions, and settings into MySQL.'}
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              {dbTestResult?.ok && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <strong>
                    {lang === 'hi' ? 'कनेक्शन टेस्ट पास:' : 'Connection Verified:'} ({dbTestResult.latencyMs ?? 0}ms)
                  </strong>{' '}
                  {dbTestResult.hasExistingData && dbTestResult.existingCounts
                    ? `${dbTestResult.existingCounts.services} Forms, ${dbTestResult.existingCounts.serviceRequests} Submissions, ${dbTestResult.existingCounts.shops} Shops found in MySQL.`
                    : lang === 'hi'
                    ? 'टेबल्स तैयार हैं, सेव करते ही वर्तमान डेटा MySQL में सिंक हो जाएगा।'
                    : 'Tables ready. Saving will sync your current forms and data into MySQL.'}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={dbTesting || !dbForm.database.trim() || !dbForm.username.trim()}
                  onClick={() => void handleTestMysql()}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  {dbTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                  <span>{lang === 'hi' ? 'कनेक्शन टेस्ट करें' : 'Test Connection'}</span>
                </button>
                <button
                  type="button"
                  disabled={dbSaving || !dbForm.database.trim() || !dbForm.username.trim()}
                  onClick={() => void handleSaveMysql()}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                >
                  {dbSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>{lang === 'hi' ? 'MySQL सेव व कनेक्ट करें' : 'Save & Connect MySQL'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 1. Payment Gateways & Fraud */}
      {activeCategory === 'payments' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Stripe */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Stripe Global Payments</h3>
                <p className="text-[11px] text-slate-500">Cards, Subscriptions, Refunds & Radar</p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.payments.stripe.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      payments: {
                        ...config.payments,
                        stripe: { ...config.payments.stripe, enabled: e.target.checked },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Enable</span>
              </label>
            </div>
            <input
              type="text"
              placeholder="Publishable Key (pk_live_... / pk_test_...)"
              value={config.payments.stripe.publishableKey}
              onChange={(e) =>
                setConfig({
                  ...config,
                  payments: {
                    ...config.payments,
                    stripe: { ...config.payments.stripe, publishableKey: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <div>
              <input
                type="password"
                placeholder={`Secret Key (${secretHint(config.payments.stripe.secretKeyConfigured)})`}
                value={config.payments.stripe.secretKey}
                onFocus={(e) => {
                  if (e.target.value === SECRET_PLACEHOLDER) {
                    setConfig({
                      ...config,
                      payments: {
                        ...config.payments,
                        stripe: { ...config.payments.stripe, secretKey: '' },
                      },
                    });
                  }
                }}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    payments: {
                      ...config.payments,
                      stripe: { ...config.payments.stripe, secretKey: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <input
              type="password"
              placeholder={`Webhook Secret whsec_... (${secretHint(config.payments.stripe.webhookSecretConfigured)})`}
              value={config.payments.stripe.webhookSecret}
              onFocus={(e) => {
                if (e.target.value === SECRET_PLACEHOLDER) {
                  setConfig({
                    ...config,
                    payments: {
                      ...config.payments,
                      stripe: { ...config.payments.stripe, webhookSecret: '' },
                    },
                  });
                }
              }}
              onChange={(e) =>
                setConfig({
                  ...config,
                  payments: {
                    ...config.payments,
                    stripe: { ...config.payments.stripe, webhookSecret: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
          </div>

          {/* PayPal */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">PayPal Commerce</h3>
                <p className="text-[11px] text-slate-500">International Checkouts & Payouts</p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.payments.paypal.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      payments: {
                        ...config.payments,
                        paypal: { ...config.payments.paypal, enabled: e.target.checked },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Enable</span>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="PayPal Client ID"
                value={config.payments.paypal.clientId}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    payments: {
                      ...config.payments,
                      paypal: { ...config.payments.paypal, clientId: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <select
                value={config.payments.paypal.mode}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    payments: {
                      ...config.payments,
                      paypal: { ...config.payments.paypal, mode: e.target.value === 'live' ? 'live' : 'sandbox' },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold"
              >
                <option value="sandbox">Sandbox Mode</option>
                <option value="live">Live Production</option>
              </select>
            </div>
            <input
              type="password"
              placeholder={`PayPal Client Secret (${secretHint(config.payments.paypal.clientSecretConfigured)})`}
              value={config.payments.paypal.clientSecret}
              onFocus={(e) => {
                if (e.target.value === SECRET_PLACEHOLDER) {
                  setConfig({
                    ...config,
                    payments: {
                      ...config.payments,
                      paypal: { ...config.payments.paypal, clientSecret: '' },
                    },
                  });
                }
              }}
              onChange={(e) =>
                setConfig({
                  ...config,
                  payments: {
                    ...config.payments,
                    paypal: { ...config.payments.paypal, clientSecret: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
          </div>

          {/* Square */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Square POS & Online</h3>
                <p className="text-[11px] text-slate-500">Counter Terminal + Card Gateway</p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.payments.square.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      payments: {
                        ...config.payments,
                        square: { ...config.payments.square, enabled: e.target.checked },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Enable</span>
              </label>
            </div>
            <input
              type="text"
              placeholder="Square Application ID"
              value={config.payments.square.applicationId}
              onChange={(e) =>
                setConfig({
                  ...config,
                  payments: {
                    ...config.payments,
                    square: { ...config.payments.square, applicationId: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="password"
                placeholder={`Access Token (${secretHint(config.payments.square.accessTokenConfigured)})`}
                value={config.payments.square.accessToken}
                onFocus={(e) => {
                  if (e.target.value === SECRET_PLACEHOLDER) {
                    setConfig({
                      ...config,
                      payments: {
                        ...config.payments,
                        square: { ...config.payments.square, accessToken: '' },
                      },
                    });
                  }
                }}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    payments: {
                      ...config.payments,
                      square: { ...config.payments.square, accessToken: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="text"
                placeholder="Location ID"
                value={config.payments.square.locationId}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    payments: {
                      ...config.payments,
                      square: { ...config.payments.square, locationId: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>

          {/* Fraud Protection & Refunds */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-700" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {lang === 'hi' ? 'फ्रॉड सुरक्षा व ऑटो-रिफंड नियम' : 'Fraud Guard & Refund Policy'}
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Active server-side guard on all uploads & checkouts
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.payments.fraudGuard.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      payments: {
                        ...config.payments,
                        fraudGuard: { ...config.payments.fraudGuard, enabled: e.target.checked },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Active</span>
              </label>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'अधिकतम सिंगल ऑर्डर सीमा (₹)' : 'Max Single Order Amount Limit (₹)'}
              </label>
              <input
                type="number"
                min={100}
                max={1000000}
                value={config.payments.fraudGuard.maxSingleOrderAmount}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    payments: {
                      ...config.payments,
                      fraudGuard: {
                        ...config.payments.fraudGuard,
                        maxSingleOrderAmount: Math.max(100, Number(e.target.value) || 25000),
                      },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono tabular-nums"
              />
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.payments.fraudGuard.blockSuspiciousVelocity}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      payments: {
                        ...config.payments,
                        fraudGuard: {
                          ...config.payments.fraudGuard,
                          blockSuspiciousVelocity: e.target.checked,
                        },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Velocity Fraud Check</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.payments.fraudGuard.autoRefundEnabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      payments: {
                        ...config.payments,
                        fraudGuard: {
                          ...config.payments.fraudGuard,
                          autoRefundEnabled: e.target.checked,
                        },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Auto-Refund on Cancelled Job</span>
              </label>
            </div>
            <p className="text-[11px] text-slate-500">
              Note: Razorpay, Cashfree, PhonePe, Paytm & UPI QR branch credentials are managed per-shop under Settings Section 3.
            </p>
          </div>
        </div>
      )}

      {/* 2. Authentication & Identity */}
      {activeCategory === 'auth' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-wrap gap-6">
            <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={config.auth.enableCustomerSso}
                onChange={(e) =>
                  setConfig({ ...config, auth: { ...config.auth, enableCustomerSso: e.target.checked } })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>{lang === 'hi' ? 'ग्राहक SSO लॉगिन सक्रिय करें' : 'Enable Customer SSO / OAuth Login'}</span>
            </label>
            <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={config.auth.requireAdminMfa}
                onChange={(e) =>
                  setConfig({ ...config, auth: { ...config.auth, requireAdminMfa: e.target.checked } })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>{lang === 'hi' ? 'एडमिन MFA पॉलिसी चालू करें' : 'Enforce Admin MFA Policy'}</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Google OAuth */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Google OAuth 2.0</h3>
                <input
                  type="checkbox"
                  checked={config.auth.googleOAuth.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: {
                        ...config.auth,
                        googleOAuth: { ...config.auth.googleOAuth, enabled: e.target.checked },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
              </div>
              <input
                type="text"
                placeholder="Google Client ID (...apps.googleusercontent.com)"
                value={config.auth.googleOAuth.clientId}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    auth: {
                      ...config.auth,
                      googleOAuth: { ...config.auth.googleOAuth, clientId: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="password"
                placeholder={`Client Secret (${secretHint(config.auth.googleOAuth.clientSecretConfigured)})`}
                value={config.auth.googleOAuth.clientSecret}
                onFocus={(e) => {
                  if (e.target.value === SECRET_PLACEHOLDER) {
                    setConfig({
                      ...config,
                      auth: { ...config.auth, googleOAuth: { ...config.auth.googleOAuth, clientSecret: '' } },
                    });
                  }
                }}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    auth: {
                      ...config.auth,
                      googleOAuth: { ...config.auth.googleOAuth, clientSecret: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>

            {/* Auth0 */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Auth0 SSO & MFA</h3>
                <input
                  type="checkbox"
                  checked={config.auth.auth0.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: { ...config.auth, auth0: { ...config.auth.auth0, enabled: e.target.checked } },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
              </div>
              <input
                type="text"
                placeholder="Auth0 Domain (tenant.us.auth0.com)"
                value={config.auth.auth0.domain}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    auth: { ...config.auth, auth0: { ...config.auth.auth0, domain: e.target.value } },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Client ID"
                  value={config.auth.auth0.clientId}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: { ...config.auth, auth0: { ...config.auth.auth0, clientId: e.target.value } },
                    })
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
                <input
                  type="password"
                  placeholder={`Secret (${secretHint(config.auth.auth0.clientSecretConfigured)})`}
                  value={config.auth.auth0.clientSecret}
                  onFocus={(e) => {
                    if (e.target.value === SECRET_PLACEHOLDER) {
                      setConfig({
                        ...config,
                        auth: { ...config.auth, auth0: { ...config.auth.auth0, clientSecret: '' } },
                      });
                    }
                  }}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: { ...config.auth, auth0: { ...config.auth.auth0, clientSecret: e.target.value } },
                    })
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
              </div>
            </div>

            {/* Okta */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Okta Enterprise SSO</h3>
                <input
                  type="checkbox"
                  checked={config.auth.okta.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: { ...config.auth, okta: { ...config.auth.okta, enabled: e.target.checked } },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
              </div>
              <input
                type="url"
                placeholder="Issuer URL (https://dev-12345.okta.com/oauth2/default)"
                value={config.auth.okta.issuerUrl}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    auth: { ...config.auth, okta: { ...config.auth.okta, issuerUrl: e.target.value } },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Okta Client ID"
                  value={config.auth.okta.clientId}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: { ...config.auth, okta: { ...config.auth.okta, clientId: e.target.value } },
                    })
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
                <input
                  type="password"
                  placeholder={`Secret (${secretHint(config.auth.okta.clientSecretConfigured)})`}
                  value={config.auth.okta.clientSecret}
                  onFocus={(e) => {
                    if (e.target.value === SECRET_PLACEHOLDER) {
                      setConfig({
                        ...config,
                        auth: { ...config.auth, okta: { ...config.auth.okta, clientSecret: '' } },
                      });
                    }
                  }}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: { ...config.auth, okta: { ...config.auth.okta, clientSecret: e.target.value } },
                    })
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
              </div>
            </div>

            {/* Firebase Auth */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Firebase Authentication</h3>
                <input
                  type="checkbox"
                  checked={config.auth.firebaseAuth.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: {
                        ...config.auth,
                        firebaseAuth: { ...config.auth.firebaseAuth, enabled: e.target.checked },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
              </div>
              <input
                type="text"
                placeholder="Firebase Project ID"
                value={config.auth.firebaseAuth.projectId}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    auth: {
                      ...config.auth,
                      firebaseAuth: { ...config.auth.firebaseAuth, projectId: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Web API Key"
                  value={config.auth.firebaseAuth.webApiKey}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: {
                        ...config.auth,
                        firebaseAuth: { ...config.auth.firebaseAuth, webApiKey: e.target.value },
                      },
                    })
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
                <input
                  type="text"
                  placeholder="Auth Domain (app.firebaseapp.com)"
                  value={config.auth.firebaseAuth.authDomain}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      auth: {
                        ...config.auth,
                        firebaseAuth: { ...config.auth.firebaseAuth, authDomain: e.target.value },
                      },
                    })
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. Messaging & SMTP */}
      {activeCategory === 'messaging' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Twilio */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Twilio SMS & WhatsApp</h3>
              <input
                type="checkbox"
                checked={config.messaging.twilio.enabled}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: {
                      ...config.messaging,
                      twilio: { ...config.messaging.twilio, enabled: e.target.checked },
                    },
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </div>
            <input
              type="text"
              placeholder="Account SID (AC...)"
              value={config.messaging.twilio.accountSid}
              onChange={(e) =>
                setConfig({
                  ...config,
                  messaging: {
                    ...config.messaging,
                    twilio: { ...config.messaging.twilio, accountSid: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <input
              type="password"
              placeholder={`Auth Token (${secretHint(config.messaging.twilio.authTokenConfigured)})`}
              value={config.messaging.twilio.authToken}
              onFocus={(e) => {
                if (e.target.value === SECRET_PLACEHOLDER) {
                  setConfig({
                    ...config,
                    messaging: { ...config.messaging, twilio: { ...config.messaging.twilio, authToken: '' } },
                  });
                }
              }}
              onChange={(e) =>
                setConfig({
                  ...config,
                  messaging: {
                    ...config.messaging,
                    twilio: { ...config.messaging.twilio, authToken: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="SMS From (+1...)"
                value={config.messaging.twilio.fromNumber}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: {
                      ...config.messaging,
                      twilio: { ...config.messaging.twilio, fromNumber: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="text"
                placeholder="WhatsApp From (+91...)"
                value={config.messaging.twilio.whatsappFromNumber}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: {
                      ...config.messaging,
                      twilio: { ...config.messaging.twilio, whatsappFromNumber: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>

          {/* WhatsApp Cloud API Override */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">WhatsApp Business Cloud Override</h3>
                <p className="text-[11px] text-slate-500">Directly overrides .env secrets when enabled</p>
              </div>
              <input
                type="checkbox"
                checked={config.messaging.whatsappCloudOverride.enabled}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: {
                      ...config.messaging,
                      whatsappCloudOverride: { ...config.messaging.whatsappCloudOverride, enabled: e.target.checked },
                    },
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </div>
            <input
              type="text"
              placeholder="Phone Number ID"
              value={config.messaging.whatsappCloudOverride.phoneNumberId}
              onChange={(e) =>
                setConfig({
                  ...config,
                  messaging: {
                    ...config.messaging,
                    whatsappCloudOverride: {
                      ...config.messaging.whatsappCloudOverride,
                      phoneNumberId: e.target.value,
                    },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <input
              type="password"
              placeholder={`Webhook Verify Token (${secretHint(config.messaging.whatsappCloudOverride.verifyTokenConfigured)})`}
              value={config.messaging.whatsappCloudOverride.verifyToken}
              onFocus={(e) => {
                if (e.target.value === SECRET_PLACEHOLDER) {
                  setConfig({
                    ...config,
                    messaging: {
                      ...config.messaging,
                      whatsappCloudOverride: { ...config.messaging.whatsappCloudOverride, verifyToken: '' },
                    },
                  });
                }
              }}
              onChange={(e) =>
                setConfig({
                  ...config,
                  messaging: {
                    ...config.messaging,
                    whatsappCloudOverride: {
                      ...config.messaging.whatsappCloudOverride,
                      verifyToken: e.target.value,
                    },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <input
              type="password"
              placeholder={`Permanent Access Token (${secretHint(config.messaging.whatsappCloudOverride.accessTokenConfigured)})`}
              value={config.messaging.whatsappCloudOverride.accessToken}
              onFocus={(e) => {
                if (e.target.value === SECRET_PLACEHOLDER) {
                  setConfig({
                    ...config,
                    messaging: {
                      ...config.messaging,
                      whatsappCloudOverride: { ...config.messaging.whatsappCloudOverride, accessToken: '' },
                    },
                  });
                }
              }}
              onChange={(e) =>
                setConfig({
                  ...config,
                  messaging: {
                    ...config.messaging,
                    whatsappCloudOverride: {
                      ...config.messaging.whatsappCloudOverride,
                      accessToken: e.target.value,
                    },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
          </div>

          {/* Firebase Cloud Messaging */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Firebase Cloud Messaging (Push)</h3>
              <input
                type="checkbox"
                checked={config.messaging.fcm.enabled}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: {
                      ...config.messaging,
                      fcm: { ...config.messaging.fcm, enabled: e.target.checked },
                    },
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </div>
            <input
              type="text"
              placeholder="Web Push VAPID Key"
              value={config.messaging.fcm.vapidKey}
              onChange={(e) =>
                setConfig({
                  ...config,
                  messaging: {
                    ...config.messaging,
                    fcm: { ...config.messaging.fcm, vapidKey: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <input
              type="password"
              placeholder={`FCM Server Key / Service Account (${secretHint(config.messaging.fcm.serverKeyConfigured)})`}
              value={config.messaging.fcm.serverKeyOrJson}
              onFocus={(e) => {
                if (e.target.value === SECRET_PLACEHOLDER) {
                  setConfig({
                    ...config,
                    messaging: { ...config.messaging, fcm: { ...config.messaging.fcm, serverKeyOrJson: '' } },
                  });
                }
              }}
              onChange={(e) =>
                setConfig({
                  ...config,
                  messaging: {
                    ...config.messaging,
                    fcm: { ...config.messaging.fcm, serverKeyOrJson: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
          </div>

          {/* Email SMTP */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Email SMTP (Receipts & Alerts)</h3>
              <input
                type="checkbox"
                checked={config.messaging.smtp.enabled}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: {
                      ...config.messaging,
                      smtp: { ...config.messaging.smtp, enabled: e.target.checked },
                    },
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                placeholder="smtp.gmail.com"
                value={config.messaging.smtp.host}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: { ...config.messaging, smtp: { ...config.messaging.smtp, host: e.target.value } },
                  })
                }
                className="col-span-2 min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="number"
                placeholder="587"
                value={config.messaging.smtp.port}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: {
                      ...config.messaging,
                      smtp: { ...config.messaging.smtp, port: Number(e.target.value) || 587 },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="SMTP Username"
                value={config.messaging.smtp.username}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: { ...config.messaging, smtp: { ...config.messaging.smtp, username: e.target.value } },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="password"
                placeholder={`Password (${secretHint(config.messaging.smtp.passwordConfigured)})`}
                value={config.messaging.smtp.password}
                onFocus={(e) => {
                  if (e.target.value === SECRET_PLACEHOLDER) {
                    setConfig({
                      ...config,
                      messaging: { ...config.messaging, smtp: { ...config.messaging.smtp, password: '' } },
                    });
                  }
                }}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: { ...config.messaging, smtp: { ...config.messaging.smtp, password: e.target.value } },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="email"
                placeholder="From Email"
                value={config.messaging.smtp.fromEmail}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    messaging: { ...config.messaging, smtp: { ...config.messaging.smtp, fromEmail: e.target.value } },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
              />
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 px-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.messaging.smtp.secure}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      messaging: { ...config.messaging, smtp: { ...config.messaging.smtp, secure: e.target.checked } },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>SSL / TLS (Port 465)</span>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* 4. CRM & Customer Support */}
      {activeCategory === 'crm' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* HubSpot */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">HubSpot CRM Sync</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={testingTarget === 'hubspot'}
                  onClick={() => void handleTestWebhook('hubspot')}
                  className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {testingTarget === 'hubspot' ? 'Testing...' : 'Test Sync'}
                </button>
                <input
                  type="checkbox"
                  checked={config.crm.hubspot.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      crm: { ...config.crm, hubspot: { ...config.crm.hubspot, enabled: e.target.checked } },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
              </div>
            </div>
            <input
              type="text"
              placeholder="HubSpot Portal ID"
              value={config.crm.hubspot.portalId}
              onChange={(e) =>
                setConfig({
                  ...config,
                  crm: { ...config.crm, hubspot: { ...config.crm.hubspot, portalId: e.target.value } },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <input
              type="password"
              placeholder={`Private App Access Token (${secretHint(config.crm.hubspot.accessTokenConfigured)})`}
              value={config.crm.hubspot.accessToken}
              onFocus={(e) => {
                if (e.target.value === SECRET_PLACEHOLDER) {
                  setConfig({
                    ...config,
                    crm: { ...config.crm, hubspot: { ...config.crm.hubspot, accessToken: '' } },
                  });
                }
              }}
              onChange={(e) =>
                setConfig({
                  ...config,
                  crm: { ...config.crm, hubspot: { ...config.crm.hubspot, accessToken: e.target.value } },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <div className="flex flex-wrap gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.crm.hubspot.syncNewCustomers}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      crm: { ...config.crm, hubspot: { ...config.crm.hubspot, syncNewCustomers: e.target.checked } },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Sync New Customers</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.crm.hubspot.syncServiceRequests}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      crm: {
                        ...config.crm,
                        hubspot: { ...config.crm.hubspot, syncServiceRequests: e.target.checked },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Sync Service Tickets</span>
              </label>
            </div>
          </div>

          {/* Zoho CRM */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Zoho CRM</h3>
              <input
                type="checkbox"
                checked={config.crm.zoho.enabled}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    crm: { ...config.crm, zoho: { ...config.crm.zoho, enabled: e.target.checked } },
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select
                value={config.crm.zoho.region}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    crm: {
                      ...config.crm,
                      zoho: { ...config.crm.zoho, region: e.target.value as 'in' | 'com' | 'eu' },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold"
              >
                <option value="in">.in (India)</option>
                <option value="com">.com (US/Global)</option>
                <option value="eu">.eu (Europe)</option>
              </select>
              <input
                type="text"
                placeholder="Zoho Client ID"
                value={config.crm.zoho.clientId}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    crm: { ...config.crm, zoho: { ...config.crm.zoho, clientId: e.target.value } },
                  })
                }
                className="col-span-2 min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <input
              type="password"
              placeholder={`Zoho Refresh Token (${secretHint(config.crm.zoho.refreshTokenConfigured)})`}
              value={config.crm.zoho.refreshToken}
              onFocus={(e) => {
                if (e.target.value === SECRET_PLACEHOLDER) {
                  setConfig({
                    ...config,
                    crm: { ...config.crm, zoho: { ...config.crm.zoho, refreshToken: '' } },
                  });
                }
              }}
              onChange={(e) =>
                setConfig({
                  ...config,
                  crm: { ...config.crm, zoho: { ...config.crm.zoho, refreshToken: e.target.value } },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
          </div>

          {/* Salesforce */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Salesforce CRM</h3>
              <input
                type="checkbox"
                checked={config.crm.salesforce.enabled}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    crm: { ...config.crm, salesforce: { ...config.crm.salesforce, enabled: e.target.checked } },
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </div>
            <input
              type="url"
              placeholder="Instance URL (https://yourorg.my.salesforce.com)"
              value={config.crm.salesforce.instanceUrl}
              onChange={(e) =>
                setConfig({
                  ...config,
                  crm: { ...config.crm, salesforce: { ...config.crm.salesforce, instanceUrl: e.target.value } },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Connected App Key"
                value={config.crm.salesforce.clientId}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    crm: { ...config.crm, salesforce: { ...config.crm.salesforce, clientId: e.target.value } },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="password"
                placeholder={`Token (${secretHint(config.crm.salesforce.accessTokenConfigured)})`}
                value={config.crm.salesforce.accessToken}
                onFocus={(e) => {
                  if (e.target.value === SECRET_PLACEHOLDER) {
                    setConfig({
                      ...config,
                      crm: { ...config.crm, salesforce: { ...config.crm.salesforce, accessToken: '' } },
                    });
                  }
                }}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    crm: { ...config.crm, salesforce: { ...config.crm.salesforce, accessToken: e.target.value } },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>

          {/* Live Support / Helpdesk */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <h3 className="text-sm font-semibold text-slate-900">Live Helpdesk & Support Channel</h3>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={config.crm.supportWidget.provider}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    crm: {
                      ...config.crm,
                      supportWidget: {
                        ...config.crm.supportWidget,
                        provider: e.target.value as PlatformIntegrationsConfig['crm']['supportWidget']['provider'],
                      },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold"
              >
                <option value="none">Disabled</option>
                <option value="tawk">Tawk.to Live Chat</option>
                <option value="crisp">Crisp Chat</option>
                <option value="freshdesk">Freshdesk Support</option>
                <option value="whatsapp">WhatsApp Escalation Link</option>
              </select>
              <input
                type="text"
                placeholder="Widget ID or Direct URL"
                value={config.crm.supportWidget.widgetIdOrLink}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    crm: {
                      ...config.crm,
                      supportWidget: { ...config.crm.supportWidget, widgetIdOrLink: e.target.value },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.crm.supportWidget.autoCreateTickets}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    crm: {
                      ...config.crm,
                      supportWidget: { ...config.crm.supportWidget, autoCreateTickets: e.target.checked },
                    },
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>Auto-log support tickets for failed print/service jobs</span>
            </label>
          </div>
        </div>
      )}

      {/* 5. Google Maps Platform */}
      {activeCategory === 'maps' && (
        <div className="rounded-xl border border-slate-200 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Google Maps Platform & Delivery Geocoding</h3>
              <p className="text-[11px] text-slate-500">
                Server Geocoding Key automatically acts as live fallback in /api/maps/geocode when env var is unset.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.maps.googleMaps.enabled}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    maps: { googleMaps: { ...config.maps.googleMaps, enabled: e.target.checked } },
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>Enabled</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Maps Browser JS Key (HTTP-Referrer restricted)
              </label>
              <input
                type="text"
                placeholder="AIza..."
                value={config.maps.googleMaps.browserApiKey}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    maps: { googleMaps: { ...config.maps.googleMaps, browserApiKey: e.target.value } },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Server Geocoding Key ({secretHint(config.maps.googleMaps.serverGeocodingKeyConfigured)})
              </label>
              <input
                type="password"
                placeholder="Server-only Geocoding API Key"
                value={config.maps.googleMaps.serverGeocodingKey}
                onFocus={(e) => {
                  if (e.target.value === SECRET_PLACEHOLDER) {
                    setConfig({
                      ...config,
                      maps: { googleMaps: { ...config.maps.googleMaps, serverGeocodingKey: '' } },
                    });
                  }
                }}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    maps: { googleMaps: { ...config.maps.googleMaps, serverGeocodingKey: e.target.value } },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Default Map Latitude</label>
              <input
                type="number"
                step="0.0001"
                value={config.maps.googleMaps.defaultLat}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    maps: {
                      googleMaps: {
                        ...config.maps.googleMaps,
                        defaultLat: Number(e.target.value) || 26.8467,
                      },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Default Map Longitude</label>
              <input
                type="number"
                step="0.0001"
                value={config.maps.googleMaps.defaultLng}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    maps: {
                      googleMaps: {
                        ...config.maps.googleMaps,
                        defaultLng: Number(e.target.value) || 80.9462,
                      },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Max Delivery Radius (km)</label>
              <input
                type="number"
                min={1}
                max={200}
                value={config.maps.googleMaps.maxDeliveryRadiusKm}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    maps: {
                      googleMaps: {
                        ...config.maps.googleMaps,
                        maxDeliveryRadiusKm: Number(e.target.value) || 15,
                      },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>
        </div>
      )}

      {/* 6. Analytics & Live Crash Monitoring */}
      {activeCategory === 'analytics' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Google Analytics 4 (GA4)</h3>
                <input
                  type="checkbox"
                  checked={config.analytics.ga4Enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      analytics: { ...config.analytics, ga4Enabled: e.target.checked },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
              </div>
              <input
                type="text"
                placeholder="Measurement ID (G-XXXXXXXXXX)"
                value={config.analytics.ga4MeasurementId}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    analytics: { ...config.analytics, ga4MeasurementId: e.target.value.toUpperCase() },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="text"
                placeholder="Firebase App ID (1:...:web:...)"
                value={config.analytics.firebaseAppId}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    analytics: { ...config.analytics, firebaseAppId: e.target.value },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>

            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Crashlytics, Sentry & Live Monitor</h3>
                <input
                  type="checkbox"
                  checked={config.analytics.crashMonitoringEnabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      analytics: { ...config.analytics, crashMonitoringEnabled: e.target.checked },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
              </div>
              <input
                type="text"
                placeholder="Sentry DSN (https://...@sentry.io/...)"
                value={config.analytics.sentryDsn}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    analytics: { ...config.analytics, sentryDsn: e.target.value },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.analytics.crashlyticsEnabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      analytics: { ...config.analytics, crashlyticsEnabled: e.target.checked },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Firebase Crashlytics Android/Web Bridge Enabled</span>
              </label>
            </div>
          </div>

          {/* Built-in Live Crash Logs Viewer */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-rose-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Live Browser & Runtime Crash Reports ({crashLogs.length})
                </h3>
              </div>
              {crashLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearCrashLogs()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>
            {crashLogs.length === 0 ? (
              <p className="text-xs text-slate-500">
                No runtime crashes captured. Active errors will appear here automatically.
              </p>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
                {crashLogs.map((log) => (
                  <div key={log.id} className="py-2 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-rose-700">{log.message}</span>
                      <span className="text-[11px] text-slate-400 font-mono">
                        {new Date(log.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 font-mono truncate">
                      [{log.source}] {log.url || ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 7. Workflow Automation (Zapier / Make / n8n / Custom Webhooks) */}
      {activeCategory === 'automation' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(
              [
                { key: 'zapierWebhookUrl', target: 'zapier', label: 'Zapier Catch Hook URL' },
                { key: 'makeWebhookUrl', target: 'make', label: 'Make (Integromat) Webhook URL' },
                { key: 'n8nWebhookUrl', target: 'n8n', label: 'n8n Workflow Webhook URL' },
                { key: 'customWebhookUrl', target: 'custom', label: 'Custom REST Automation Webhook URL' },
              ] as const
            ).map(({ key, target, label }) => (
              <div key={key} className="rounded-xl border border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-800">{label}</label>
                  <button
                    type="button"
                    disabled={testingTarget === target}
                    onClick={() => void handleTestWebhook(target)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Send className="w-3 h-3" />
                    <span>{testingTarget === target ? 'Sending...' : 'Test Ping'}</span>
                  </button>
                </div>
                <input
                  type="url"
                  placeholder="https://hooks..."
                  value={config.automation[key]}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      automation: { ...config.automation, [key]: e.target.value },
                    })
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                HMAC Signing Secret (X-PrintFlow-Signature) — {secretHint(config.automation.webhookSecretConfigured)}
              </label>
              <input
                type="password"
                placeholder="Optional shared secret to sign outgoing webhook JSON"
                value={config.automation.webhookSecret}
                onFocus={(e) => {
                  if (e.target.value === SECRET_PLACEHOLDER) {
                    setConfig({
                      ...config,
                      automation: { ...config.automation, webhookSecret: '' },
                    });
                  }
                }}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    automation: { ...config.automation, webhookSecret: e.target.value },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-800 mb-2">Trigger Automation On Events:</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs text-slate-700">
                {(
                  [
                    ['job_created', 'New Print Job'],
                    ['payment_paid', 'Payment Confirmed'],
                    ['print_completed', 'Print Completed'],
                    ['service_request_submitted', 'Service Request'],
                    ['customer_registered', 'Customer Registered'],
                    ['crash_reported', 'Crash Alert'],
                  ] as const
                ).map(([evKey, evLabel]) => (
                  <label key={evKey} className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.automation.enabledEvents[evKey]}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          automation: {
                            ...config.automation,
                            enabledEvents: {
                              ...config.automation.enabledEvents,
                              [evKey]: e.target.checked,
                            },
                          },
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>{evLabel}</span>
                  </label>
                ))}
              </div>
            </div>

            {webhookLogs.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-1.5">
                <p className="text-xs font-semibold text-slate-800">Recent Outbound Deliveries:</p>
                <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 text-[11px]">
                  {webhookLogs.slice(0, 10).map((wl) => (
                    <div key={wl.id} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="font-mono text-slate-700 truncate">
                        [{wl.target}] {wl.event} · {wl.message}
                      </span>
                      <span className={wl.ok ? 'text-emerald-700 font-semibold shrink-0' : 'text-red-700 font-semibold shrink-0'}>
                        {wl.ok ? 'OK' : 'FAIL'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 8. Extras: Cloud Backup, GST/Tally & System Meta */}
      {activeCategory === 'extras' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Cloud Storage & JSON Backup */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Cloud Storage & Full Backup</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadBackup()}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>JSON Backup</span>
                </button>
                <label className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{dbRestoring ? 'Restoring...' : 'Restore JSON'}</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    disabled={dbRestoring}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      e.target.value = '';
                      void handleRestoreBackupFile(f);
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={config.extras.storageBackup.provider}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      storageBackup: {
                        ...config.extras.storageBackup,
                        provider: e.target.value as PlatformIntegrationsConfig['extras']['storageBackup']['provider'],
                      },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold"
              >
                <option value="none">Local Server Disk</option>
                <option value="s3">AWS S3 Bucket</option>
                <option value="r2">Cloudflare R2</option>
                <option value="gdrive">Google Drive Backup</option>
              </select>
              <input
                type="number"
                min={1}
                max={3650}
                placeholder="Auto-archive days"
                value={config.extras.storageBackup.autoArchiveDays}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      storageBackup: {
                        ...config.extras.storageBackup,
                        autoArchiveDays: Number(e.target.value) || 30,
                      },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <input
              type="text"
              placeholder="Bucket / R2 Endpoint / Drive Folder ID"
              value={config.extras.storageBackup.endpointOrBucket}
              onChange={(e) =>
                setConfig({
                  ...config,
                  extras: {
                    ...config.extras,
                    storageBackup: { ...config.extras.storageBackup, endpointOrBucket: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Access Key ID"
                value={config.extras.storageBackup.accessKey}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      storageBackup: { ...config.extras.storageBackup, accessKey: e.target.value },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="password"
                placeholder={`Secret Key (${secretHint(config.extras.storageBackup.secretKeyConfigured)})`}
                value={config.extras.storageBackup.secretKey}
                onFocus={(e) => {
                  if (e.target.value === SECRET_PLACEHOLDER) {
                    setConfig({
                      ...config,
                      extras: {
                        ...config.extras,
                        storageBackup: { ...config.extras.storageBackup, secretKey: '' },
                      },
                    });
                  }
                }}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      storageBackup: { ...config.extras.storageBackup, secretKey: e.target.value },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>

          {/* GST & Tally / Zoho Books Accounting */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">GST Invoicing & Tally / Zoho Books</h3>
              <input
                type="checkbox"
                checked={config.extras.accountingGst.enabled}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      accountingGst: { ...config.extras.accountingGst, enabled: e.target.checked },
                    },
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="GSTIN (e.g. 09ABCDE1234F1Z5)"
                value={config.extras.accountingGst.gstin}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      accountingGst: { ...config.extras.accountingGst, gstin: e.target.value.toUpperCase() },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="text"
                placeholder="Legal Business Name"
                value={config.extras.accountingGst.legalName}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      accountingGst: { ...config.extras.accountingGst, legalName: e.target.value },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="HSN/SAC (998912)"
                value={config.extras.accountingGst.hsnSacCode}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      accountingGst: { ...config.extras.accountingGst, hsnSacCode: e.target.value },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="number"
                min={0}
                max={28}
                placeholder="GST %"
                value={config.extras.accountingGst.gstRatePercent}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      accountingGst: {
                        ...config.extras.accountingGst,
                        gstRatePercent: Number(e.target.value) || 0,
                      },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div className="flex gap-2">
              <input
                type="url"
                placeholder="Tally / Zoho Books Accounting Sync Webhook URL"
                value={config.extras.accountingGst.tallyOrZohoSyncUrl}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      accountingGst: { ...config.extras.accountingGst, tallyOrZohoSyncUrl: e.target.value },
                    },
                  })
                }
                className="flex-1 min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <button
                type="button"
                disabled={testingTarget === 'tally'}
                onClick={() => void handleTestWebhook('tally')}
                className="rounded-lg border border-slate-300 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Test
              </button>
            </div>
          </div>

          {/* Domain Verification & Maintenance Mode */}
          <div className="md:col-span-2 rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Site Verification Meta & Platform Maintenance Notice
              </h3>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-amber-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.extras.system.maintenanceMode}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      extras: {
                        ...config.extras,
                        system: { ...config.extras.system, maintenanceMode: e.target.checked },
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-amber-600"
                />
                <span>Show Maintenance / Update Notice Banner</span>
              </label>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Main Website Name (Replaces "PrintFlow" in Header &amp; Browser Title)
              </label>
              <input
                type="text"
                placeholder="PrintFlow"
                maxLength={80}
                value={config.extras.system.websiteBrandName ?? 'PrintFlow'}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      system: { ...config.extras.system, websiteBrandName: e.target.value },
                    },
                  })
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-semibold"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Google Search Console Verification Content"
                value={config.extras.system.googleSiteVerification}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      system: { ...config.extras.system, googleSiteVerification: e.target.value },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="text"
                placeholder="Facebook Domain Verification Content"
                value={config.extras.system.facebookDomainVerification}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    extras: {
                      ...config.extras,
                      system: { ...config.extras.system, facebookDomainVerification: e.target.value },
                    },
                  })
                }
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <input
              type="text"
              placeholder="Maintenance banner message shown to customers when Maintenance Notice is enabled..."
              value={config.extras.system.maintenanceMessage}
              onChange={(e) =>
                setConfig({
                  ...config,
                  extras: {
                    ...config.extras,
                    system: { ...config.extras.system, maintenanceMessage: e.target.value },
                  },
                })
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
            />
          </div>
        </div>
      )}
    </div>
  );
}
