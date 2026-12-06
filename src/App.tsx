import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Languages,
  LifeBuoy,
  Loader2,
  MessageSquare,
  Printer,
  QrCode,
  Settings,
  Store,
  X,
} from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { KioskDisplay } from './components/KioskDisplay';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PrintStudio } from './components/PrintStudio';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SupportPage } from './components/SupportPage';
import { WhatsAppStation } from './components/WhatsAppStation';
import { copy } from './i18n';
import { apiUrl, getAppBasePath, isAdminUrlEntry, isSupportUrlEntry } from './utils/api';
import type {
  AppTab,
  Language,
  PrintJob,
  PublicConfig,
  WhatsAppMessageLog,
} from './types';

export default function App() {
  const [lang, setLang] = useState<Language>('hi');
  const [adminAccessAllowed, setAdminAccessAllowed] = useState<boolean>(() => isAdminUrlEntry());
  const [activeTab, setActiveTab] = useState<AppTab>(() =>
    isAdminUrlEntry() ? 'admin' : isSupportUrlEntry() ? 'support' : 'print'
  );
  const [selectedShop, setSelectedShop] = useState<string>('');
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [configError, setConfigError] = useState<string>('');
  const [queue, setQueue] = useState<PrintJob[]>([]);
  const [liveJobUpdate, setLiveJobUpdate] = useState<PrintJob | null>(null);
  const [liveLog, setLiveLog] = useState<WhatsAppMessageLog | null>(null);
  const [autoDispatchJobId, setAutoDispatchJobId] = useState<string | null>(null);
  const [liveEventCounter, setLiveEventCounter] = useState(0);

  const [initialJobCode, setInitialJobCode] = useState<string | undefined>(undefined);
  const [initialBatchCode, setInitialBatchCode] = useState<string | undefined>(undefined);
  const [sourceMode, setSourceMode] = useState<'web_upload' | 'kiosk_qr'>('web_upload');
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const brandTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });

  const t = copy[lang];

  const enterAdminView = useCallback(() => {
    const base = getAppBasePath();
    const targetPath = `${base}/admin${window.location.search || ''}`;
    if (!isAdminUrlEntry()) {
      window.history.pushState(null, '', targetPath);
    }
    setAdminAccessAllowed(true);
    setActiveTab('admin');
  }, []);

  const openSupportView = useCallback(() => {
    const base = getAppBasePath();
    const params = new URLSearchParams(window.location.search);
    params.delete('windows_app');
    params.delete('tab');
    params.delete('support');
    const qs = params.toString();
    const targetPath = `${base}/support${qs ? `?${qs}` : ''}`;
    if (!isSupportUrlEntry()) {
      window.history.pushState(null, '', targetPath);
    }
    setAdminAccessAllowed(false);
    setActiveTab('support');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const exitAdminView = useCallback(() => {
    const base = getAppBasePath();
    const params = new URLSearchParams(window.location.search);
    params.delete('windows_app');
    params.delete('tab');
    params.delete('support');
    const qs = params.toString();
    const rootTarget = `${base || '/'}${qs ? `?${qs}` : ''}`;
    window.history.pushState(null, '', rootTarget);
    setAdminAccessAllowed(false);
    setActiveTab('print');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const loadConfigAndQueue = useCallback(async (shopSlugOrId?: string) => {
    try {
      const qParam = shopSlugOrId ? `?shop=${encodeURIComponent(shopSlugOrId)}` : '';
      const [cfgRes, qRes] = await Promise.all([
        fetch(apiUrl(`/api/public/config${qParam}`)),
        fetch(apiUrl(`/api/public/queue${qParam}`)),
      ]);
      if (cfgRes.ok) {
        const ct = cfgRes.headers.get('content-type') || '';
        if (!ct.includes('application/json')) {
          setConfigError(
            lang === 'hi'
              ? 'बैकएंड API JSON नहीं लौटा रहा है। कृपया PHP API (api/index.php + .htaccess) या Node.js सर्वर (app.cjs) की जांच करें।'
              : 'Backend API returned non-JSON response. Please check your PHP API (api/index.php + .htaccess) or Node.js server (app.cjs).'
          );
          return;
        }
        const cfg = (await cfgRes.json()) as PublicConfig;
        setConfig(cfg);
        setConfigError('');
      } else {
        setConfigError(
          lang === 'hi'
            ? `सर्वर त्रुटि (${cfgRes.status}): कृपया PHP API (api/index.php) या Node.js सर्वर की स्थिति जांचें।`
            : `Server unavailable (${cfgRes.status}). Please check your PHP API (api/index.php) or Node.js server.`
        );
      }
      if (qRes.ok) {
        const qCt = qRes.headers.get('content-type') || '';
        if (qCt.includes('application/json')) {
          const qData = await qRes.json();
          setQueue(qData.jobs || []);
        }
      }
    } catch {
      setConfigError((prev) =>
        prev ||
        (lang === 'hi'
          ? 'सर्वर से कनेक्ट नहीं हो सका। कृपया पुनः प्रयास करें।'
          : 'Unable to connect to PrintFlow API server.')
      );
    }
  }, [lang]);

  useEffect(() => {
    const syncEntryRoute = () => {
      const allowed = isAdminUrlEntry();
      const supportEntry = isSupportUrlEntry();
      setAdminAccessAllowed(allowed);
      if (allowed) {
        setActiveTab('admin');
      } else if (supportEntry) {
        setActiveTab('support');
      } else {
        setActiveTab((prev) => (prev === 'admin' || prev === 'support' ? 'print' : prev));
      }
    };

    const params = new URLSearchParams(window.location.search);
    const shopParam = params.get('shop') || '';
    const jobParam = params.get('job');
    const batchParam = params.get('batch');
    const kioskParam = params.get('kiosk');
    const tabParam = params.get('tab');
    const allowed = isAdminUrlEntry();
    const supportEntry = isSupportUrlEntry();
    setAdminAccessAllowed(allowed);

    if (shopParam) {
      setSelectedShop(shopParam);
    }
    if (allowed) {
      if (tabParam === 'whatsapp' || tabParam === 'kiosk' || tabParam === 'print' || tabParam === 'support') {
        setActiveTab(tabParam);
      } else {
        setActiveTab('admin');
      }
    } else if (supportEntry) {
      setActiveTab('support');
    } else {
      if (jobParam) {
        setInitialJobCode(jobParam);
      }
      if (batchParam) {
        setInitialBatchCode(batchParam);
      }
      if (kioskParam) {
        setSourceMode('kiosk_qr');
      }
      setActiveTab('print');
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey || e.altKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        enterAdminView();
      }
    };

    const onMapsQuotaExceeded = () => {
      setMapsQuotaExceeded(true);
    };

    void loadConfigAndQueue(shopParam);
    window.addEventListener('popstate', syncEntryRoute);
    window.addEventListener('hashchange', syncEntryRoute);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('gmp-quota-exceeded', onMapsQuotaExceeded);
    return () => {
      window.removeEventListener('popstate', syncEntryRoute);
      window.removeEventListener('hashchange', syncEntryRoute);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('gmp-quota-exceeded', onMapsQuotaExceeded);
    };
  }, [loadConfigAndQueue, enterAdminView]);

  useEffect(() => {
    const es = new EventSource(apiUrl('/api/events'));

    es.addEventListener('job_created', (evt) => {
      const job = JSON.parse((evt as MessageEvent).data) as PrintJob;
      setQueue((prev) => [job, ...prev.filter((j) => j.id !== job.id)].slice(0, 12));
      setLiveJobUpdate(job);
      setLiveEventCounter((c) => c + 1);
    });

    es.addEventListener('job_updated', (evt) => {
      const job = JSON.parse((evt as MessageEvent).data) as PrintJob;
      setQueue((prev) => prev.map((j) => (j.id === job.id ? job : j)));
      setLiveJobUpdate(job);
      setLiveEventCounter((c) => c + 1);
    });

    es.addEventListener('job_deleted', (evt) => {
      const { id } = JSON.parse((evt as MessageEvent).data) as { id: string };
      setQueue((prev) => prev.filter((j) => j.id !== id));
      setLiveEventCounter((c) => c + 1);
    });

    es.addEventListener('auto_print_dispatch', (evt) => {
      const payload = JSON.parse((evt as MessageEvent).data) as { jobId: string };
      setAutoDispatchJobId(payload.jobId);
    });

    es.addEventListener('whatsapp_log', (evt) => {
      const log = JSON.parse((evt as MessageEvent).data) as WhatsAppMessageLog;
      setLiveLog(log);
    });

    es.addEventListener('settings_updated', () => {
      void loadConfigAndQueue(selectedShop);
    });

    es.addEventListener('service_request_updated', () => {
      setLiveEventCounter((c) => c + 1);
    });

    const pollMs = activeTab === 'kiosk' ? 3000 : 10000;
    const pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadConfigAndQueue(selectedShop);
      }
    }, pollMs);

    return () => {
      es.close();
      clearInterval(pollTimer);
    };
  }, [loadConfigAndQueue, selectedShop, activeTab]);

  function handleShopSwitch(slug: string) {
    setSelectedShop(slug);
    void loadConfigAndQueue(slug);
  }

  function openJobInStudio(code: string) {
    setInitialJobCode(code);
    setActiveTab('print');
  }

  const scopedQueue = config ? queue.filter((j) => j.shopId === config.shopId) : queue;

  return (
    <div className={`min-h-screen bg-slate-50 text-slate-900 ${adminAccessAllowed ? 'pb-20 md:pb-10' : 'pb-10'}`}>
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md no-print">
        <div className="mx-auto flex h-[52px] md:h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => {
              const now = Date.now();
              if (now - brandTapRef.current.lastAt < 1200) {
                brandTapRef.current.count += 1;
              } else {
                brandTapRef.current.count = 1;
              }
              brandTapRef.current.lastAt = now;
              if (brandTapRef.current.count >= 5) {
                brandTapRef.current.count = 0;
                enterAdminView();
                return;
              }
              if (activeTab === 'support') {
                exitAdminView();
              } else {
                setActiveTab('print');
              }
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.brand}
          </button>

          {adminAccessAllowed && (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
              {(
                [
                  { id: 'print', label: t.nav.print },
                  { id: 'whatsapp', label: t.nav.whatsapp },
                  { id: 'kiosk', label: t.nav.kiosk },
                  { id: 'admin', label: t.nav.admin },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                    activeTab === item.id
                      ? 'border-blue-600 text-slate-900 font-semibold'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          )}

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'hi' ? 'en' : 'hi'))}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>{lang === 'hi' ? 'English' : 'हिन्दी'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Google Maps Quota Warning Banner (Case A Demo Project Protection) */}
      {mapsQuotaExceeded && (
        <div className="sticky top-[52px] md:top-16 z-20 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950 no-print">
          <div className="mx-auto max-w-7xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {lang === 'hi'
                  ? 'Google Maps लाइव मैप का अस्थायी कोटा पूरा हो गया है — प्रिंटिंग, GPS कोऑर्डिनेट और डिलीवरी ट्रैकिंग सामान्य रूप से जारी है।'
                  : 'Google Maps visual quota temporarily reached — printing, GPS coordinate capture, and delivery tracking remain fully functional.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMapsQuotaExceeded(false)}
              className="p-1 rounded hover:bg-amber-100 text-amber-800 cursor-pointer shrink-0"
              aria-label="Dismiss map warning"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main className="mx-auto max-w-7xl px-4 sm:px-6 pt-5 sm:pt-7">
        {/* Workspace Bar: Shop Selector + PWA Install */}
        {config && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 empty:hidden no-print">
            {config.shops.length > 1 && activeTab !== 'admin' ? (
              <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5">
                <Store className="w-4 h-4 text-blue-600 shrink-0" />
                <label htmlFor="active-shop-select" className="text-xs font-medium text-slate-600 whitespace-nowrap">
                  {t.selectShopLabel}:
                </label>
                <select
                  id="active-shop-select"
                  value={config.shopSlug}
                  onChange={(e) => handleShopSwitch(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-slate-900 focus:outline-none cursor-pointer"
                >
                  {config.shops.map((s) => (
                    <option key={s.id} value={s.slug}>
                      {s.shopName}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div />
            )}
            <PWAInstallButton lang={lang} />
          </div>
        )}

        {activeTab === 'support' ? (
          <SupportPage lang={lang} config={config} onBackToPrint={exitAdminView} />
        ) : !config ? (
          configError ? (
            <div className="max-w-lg mx-auto my-12 rounded-2xl border border-red-200 bg-white p-6 text-center space-y-4">
              <p className="text-sm font-semibold text-red-800">{configError}</p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setConfigError('');
                    void loadConfigAndQueue(selectedShop);
                  }}
                  className="min-h-[42px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  {lang === 'hi' ? 'पुनः प्रयास करें' : 'Retry Connection'}
                </button>
              </div>
            </div>
          ) : (
            <div className="py-24 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            </div>
          )
        ) : (
          <>
            {activeTab === 'print' && (
              <PrintStudio
                lang={lang}
                config={config}
                initialJobCode={initialJobCode}
                initialBatchCode={initialBatchCode}
                sourceMode={sourceMode}
                liveJobUpdate={liveJobUpdate}
                liveEventCounter={liveEventCounter}
              />
            )}
            {activeTab === 'whatsapp' && (
              <WhatsAppStation
                lang={lang}
                config={config}
                onOpenJobPayment={openJobInStudio}
                liveLog={liveLog}
              />
            )}
            {activeTab === 'kiosk' && (
              <KioskDisplay
                lang={lang}
                config={config}
                queue={scopedQueue}
                autoDispatchJobId={autoDispatchJobId}
                onOpenJob={openJobInStudio}
              />
            )}
            {activeTab === 'admin' && adminAccessAllowed && (
              <AdminPanel
                lang={lang}
                onSettingsUpdated={() => void loadConfigAndQueue(selectedShop)}
                liveEventCounter={liveEventCounter}
                onExitAdminView={exitAdminView}
              />
            )}
          </>
        )}
      </main>

      {/* Slim Customer Support Footer Link (Print Studio & Public Views) */}
      {activeTab !== 'support' && activeTab !== 'admin' && (
        <footer className="mx-auto max-w-7xl px-4 sm:px-6 pt-6 pb-2 no-print">
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-semibold text-slate-800">
                {lang === 'hi' ? 'ग्राहक सहायता (Support):' : 'Customer Support:'}
              </span>
              <a
                href="tel:+917905519804"
                className="font-mono font-semibold text-blue-700 hover:underline"
              >
                7905519804
              </a>
              <a
                href="mailto:anujkaithwar001@gmail.com"
                className="font-mono text-slate-700 hover:underline"
              >
                anujkaithwar001@gmail.com
              </a>
            </div>
            <a
              href={`${getAppBasePath()}/support`}
              onClick={(e) => {
                e.preventDefault();
                openSupportView();
              }}
              className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap shrink-0"
            >
              <LifeBuoy className="w-3.5 h-3.5" />
              <span>{lang === 'hi' ? 'सपोर्ट पेज खोलें (/support)' : 'Customer Support (/support)'}</span>
            </a>
          </div>
        </footer>
      )}

      {/* Mobile Bottom Thumb-Zone Navigation (Admin View only — Public QR Scan shows single Print Studio page) */}
      {adminAccessAllowed && (
        <nav
          aria-label="Mobile Navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 h-16 border-t border-slate-200 bg-white/95 backdrop-blur-md no-print"
        >
          {(
            [
              { id: 'print', label: t.mobileNav.print, Icon: Printer },
              { id: 'whatsapp', label: t.mobileNav.whatsapp, Icon: MessageSquare },
              { id: 'kiosk', label: t.mobileNav.kiosk, Icon: QrCode },
              { id: 'admin', label: t.mobileNav.admin, Icon: Settings },
            ] as const
          ).map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex flex-col items-center justify-center min-h-[44px] transition-colors cursor-pointer ${
                  isActive ? 'text-blue-600' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="mt-1 text-[10px] font-semibold tracking-tight">{label}</span>
              </button>
            );
          })}
        </nav>
      )}

      <OfflineIndicator lang={lang} />
    </div>
  );
}
