import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  LogIn,
  Search,
  Share2,
  Tag,
} from 'lucide-react';
import type {
  CustomerProfile,
  DigitalServiceItem,
  Language,
  PaymentGatewayProvider,
  PortalPostItem,
  PublicConfig,
  ServiceRequestItem,
} from '../types';
import {
  apiUrl,
  getAppBasePath,
  sanitizeAnnouncementLinkUrl,
  type DirectShareRouteMatch,
} from '../utils/api';
import { generateQrDataUrl } from '../utils/qrHelper';
import {
  ServiceFormRunner,
  ServiceRequestCard,
  type GatewaySessionInfo,
} from './DigitalServicesPortal';
import { PortalAdBanner } from './PortalAdBanner';

const CUSTOMER_SESSION_STORAGE_KEY = 'pf_customer_session_v1';
const CUSTOMER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function readStoredCustomerToken(): string {
  try {
    const raw = window.localStorage.getItem(CUSTOMER_SESSION_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { token?: unknown; expiresAt?: unknown };
    if (
      typeof parsed?.token === 'string' &&
      parsed.token.trim().length > 0 &&
      typeof parsed?.expiresAt === 'number' &&
      parsed.expiresAt > Date.now()
    ) {
      return parsed.token;
    }
    return '';
  } catch {
    return '';
  }
}

interface DirectShareResponse {
  found: boolean;
  type: 'form' | 'post';
  slug: string;
  shopId: string;
  shopSlug: string;
  service?: DigitalServiceItem;
  post?: PortalPostItem;
  linkedService?: DigitalServiceItem;
  error?: string;
}

interface DirectSharePageProps {
  lang: Language;
  shareMatch: DirectShareRouteMatch;
  config: PublicConfig;
  onSyncShop: (shopSlug: string) => void;
  onBackToMainSite: () => void;
}

export const DirectSharePage: React.FC<DirectSharePageProps> = ({
  lang,
  shareMatch,
  config,
  onSyncShop,
  onBackToMainSite,
}) => {
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [shareData, setShareData] = useState<DirectShareResponse | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [customerToken, setCustomerToken] = useState<string>(() => readStoredCustomerToken());
  const [customerProfile, setCustomerProfile] = useState<CustomerProfile | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authPhone, setAuthPhone] = useState('');
  const [authPin, setAuthPin] = useState('');
  const [authName, setAuthName] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');

  const [submittedRequest, setSubmittedRequest] = useState<ServiceRequestItem | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState('');
  const [gwSession, setGwSession] = useState<GatewaySessionInfo | undefined>(undefined);

  const [showLookup, setShowLookup] = useState(false);
  const [lookupCode, setLookupCode] = useState('');
  const [lookupPhone, setLookupPhone] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');

  const refreshCustomerMe = useCallback(async (tok: string) => {
    if (!tok) {
      setCustomerProfile(null);
      return;
    }
    try {
      const res = await fetch(apiUrl('/api/customer/me'), {
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (res.ok) {
        const d = (await res.json()) as { customer?: CustomerProfile };
        if (d.customer) setCustomerProfile(d.customer);
      } else if (res.status === 401) {
        setCustomerToken('');
        setCustomerProfile(null);
      }
    } catch {
      // Ignore transient network failure
    }
  }, []);

  useEffect(() => {
    void refreshCustomerMe(customerToken);
  }, [customerToken, refreshCustomerMe]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg('');
    setSubmittedRequest(null);
    setQrDataUrl('');

    async function loadShare() {
      try {
        const q = new URLSearchParams({
          slug: shareMatch.slug,
          type: shareMatch.mode,
          shop: config.shopSlug,
        });
        const res = await fetch(apiUrl(`/api/public/share?${q.toString()}`));
        const data = (await res.json().catch(() => ({}))) as DirectShareResponse;
        if (!active) return;
        if (!res.ok || !data.found) {
          setShareData(null);
          setErrorMsg(
            data.error ||
              (lang === 'hi'
                ? 'यह फॉर्म या पोस्ट उपलब्ध नहीं है या हटा दिया गया है।'
                : 'This shared form or post was not found or is currently inactive.')
          );
          return;
        }
        setShareData(data);
        if (data.shopSlug && data.shopSlug !== config.shopSlug) {
          onSyncShop(data.shopSlug);
        }
        const itemTitle =
          data.type === 'form'
            ? lang === 'hi' && data.service?.titleHi
              ? data.service.titleHi
              : data.service?.title
            : lang === 'hi' && data.post?.titleHi
            ? data.post.titleHi
            : data.post?.title;
        if (itemTitle) {
          document.title = `${itemTitle} — ${config.shopName}`;
        }
      } catch {
        if (!active) return;
        setErrorMsg(
          lang === 'hi'
            ? 'लिंक लोड नहीं हो सका। कृपया इंटरनेट जांचकर पुनः प्रयास करें।'
            : 'Unable to load this link right now.'
        );
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadShare();
    return () => {
      active = false;
    };
  }, [shareMatch.slug, shareMatch.mode, config.shopSlug, config.shopName, lang, onSyncShop]);

  useEffect(() => {
    if (
      submittedRequest?.upiUri &&
      submittedRequest.paymentStatus !== 'paid' &&
      submittedRequest.quotedAmount &&
      submittedRequest.quotedAmount > 0
    ) {
      void generateQrDataUrl(submittedRequest.upiUri).then(setQrDataUrl).catch(() => {});
    }
  }, [submittedRequest]);

  async function handleCopyShareLink() {
    const canonical =
      typeof window !== 'undefined'
        ? `${window.location.origin}${getAppBasePath()}/${shareData?.slug || shareMatch.slug}`
        : '';
    if (!canonical) return;
    try {
      await navigator.clipboard.writeText(canonical);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  async function handleCustomerAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError('');
    try {
      const endpoint =
        authMode === 'register' ? '/api/customer/register' : '/api/customer/login';
      const res = await fetch(apiUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: authPhone.replace(/\D/g, '').slice(-10),
          pin: authPin.trim(),
          ...(authMode === 'register' ? { name: authName.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        customer?: CustomerProfile;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Authentication failed.');
        return;
      }
      window.localStorage.setItem(
        CUSTOMER_SESSION_STORAGE_KEY,
        JSON.stringify({ token: data.token, expiresAt: Date.now() + CUSTOMER_SESSION_TTL_MS })
      );
      setCustomerToken(data.token);
      if (data.customer) setCustomerProfile(data.customer);
      setShowAuthModal(false);
    } catch {
      setAuthError('Unable to reach server.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handlePaySandboxOrPoints(
    reqItem: ServiceRequestItem,
    mode: 'upi_sandbox' | 'loyalty_points'
  ) {
    setPaying(true);
    setPayError('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customerToken) headers.Authorization = `Bearer ${customerToken}`;
      const res = await fetch(apiUrl(`/api/customer/service-requests/${reqItem.id}/pay`), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode,
          code: reqItem.requestCode,
          phone: reqItem.customerPhone,
        }),
      });
      const data = (await res.json()) as { request?: ServiceRequestItem; error?: string };
      if (!res.ok) {
        setPayError(data.error || 'Payment failed.');
        return;
      }
      if (data.request) setSubmittedRequest(data.request);
      if (customerToken) void refreshCustomerMe(customerToken);
    } finally {
      setPaying(false);
    }
  }

  async function handleGatewayCheckout(
    reqItem: ServiceRequestItem,
    gateway: PaymentGatewayProvider
  ) {
    setPaying(true);
    setPayError('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customerToken) headers.Authorization = `Bearer ${customerToken}`;
      const res = await fetch(
        apiUrl(`/api/customer/service-requests/${reqItem.id}/gateway/checkout`),
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            gateway,
            basePath: getAppBasePath(),
            code: reqItem.requestCode,
            phone: reqItem.customerPhone,
          }),
        }
      );
      const data = (await res.json()) as {
        alreadyPaid?: boolean;
        mode?: 'live_api' | 'sandbox_demo';
        orderId?: string;
        checkoutUrl?: string;
        paymentSessionId?: string;
        keyId?: string;
        amountPaise?: number;
        request?: ServiceRequestItem;
        error?: string;
      };
      if (!res.ok) {
        setPayError(data.error || 'Could not start gateway checkout.');
        return;
      }
      if (data.alreadyPaid && data.request) {
        setSubmittedRequest(data.request);
        return;
      }
      if (data.mode === 'sandbox_demo' && data.orderId) {
        await handleVerifyGateway(reqItem, gateway, data.orderId);
        return;
      }
      if (data.orderId) {
        setGwSession({
          gateway,
          orderId: data.orderId,
          checkoutUrl: data.checkoutUrl,
          paymentSessionId: data.paymentSessionId,
          keyId: data.keyId,
          amountPaise: data.amountPaise,
        });
        if (data.checkoutUrl && window.self === window.top) {
          window.location.assign(data.checkoutUrl);
        }
      }
    } finally {
      setPaying(false);
    }
  }

  async function handleVerifyGateway(
    reqItem: ServiceRequestItem,
    gateway: PaymentGatewayProvider,
    orderId: string
  ) {
    setPaying(true);
    setPayError('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customerToken) headers.Authorization = `Bearer ${customerToken}`;
      const res = await fetch(
        apiUrl(`/api/customer/service-requests/${reqItem.id}/gateway/verify`),
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            gateway,
            orderId,
            code: reqItem.requestCode,
            phone: reqItem.customerPhone,
          }),
        }
      );
      const data = (await res.json()) as { request?: ServiceRequestItem; error?: string };
      if (!res.ok) {
        setPayError(data.error || 'Payment verification failed.');
        return;
      }
      if (data.request) setSubmittedRequest(data.request);
      setGwSession(undefined);
    } finally {
      setPaying(false);
    }
  }

  async function handleLookupStatus(e: React.FormEvent) {
    e.preventDefault();
    const cleanPhone = lookupPhone.replace(/\D/g, '').slice(-10);
    if (!lookupCode.trim() || cleanPhone.length !== 10) {
      setLookupError(
        lang === 'hi'
          ? 'सही आवेदन कोड (SR-...) और 10 अंकों का मोबाइल नंबर डालें।'
          : 'Enter valid Request Code (SR-...) and 10-digit mobile number.'
      );
      return;
    }
    setLookupLoading(true);
    setLookupError('');
    try {
      const res = await fetch(
        apiUrl(
          `/api/public/service-requests/lookup?code=${encodeURIComponent(
            lookupCode.trim()
          )}&phone=${encodeURIComponent(cleanPhone)}`
        )
      );
      const d = (await res.json()) as { request?: ServiceRequestItem; error?: string };
      if (!res.ok || !d.request) {
        setLookupError(d.error || 'Submission not found.');
        return;
      }
      setSubmittedRequest(d.request);
    } finally {
      setLookupLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
        <p className="text-xs font-medium">
          {lang === 'hi' ? 'लिंक खोला जा रहा है...' : 'Loading shared page...'}
        </p>
      </div>
    );
  }

  if (errorMsg || !shareData) {
    return (
      <div className="max-w-lg mx-auto my-12 rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-4">
        <AlertCircle className="w-8 h-8 text-amber-600 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">
          {lang === 'hi' ? 'लिंक उपलब्ध नहीं है' : 'Link Not Available'}
        </h2>
        <p className="text-xs text-slate-600">{errorMsg}</p>
        <button
          type="button"
          onClick={onBackToMainSite}
          className="min-h-[40px] inline-flex items-center justify-center rounded-xl bg-slate-900 px-5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
        >
          {lang === 'hi' ? 'मुख्य पोर्टल खोलें' : 'Open Main Portal'}
        </button>
      </div>
    );
  }

  const isUnlisted = Boolean(
    shareData.type === 'form' ? shareData.service?.unlisted : shareData.post?.unlisted
  );

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-12">
      {/* Compact Share Bar */}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Share2 className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="font-semibold text-slate-800 truncate">
            {shareData.type === 'form'
              ? lang === 'hi' && shareData.service?.titleHi
                ? shareData.service.titleHi
                : shareData.service?.title
              : lang === 'hi' && shareData.post?.titleHi
              ? shareData.post.titleHi
              : shareData.post?.title}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowLookup((v) => !v)}
            className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'आवेदन ट्रैक करें' : 'Track Status'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyShareLink()}
            className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            <span>
              {copiedLink
                ? lang === 'hi'
                  ? 'लिंक कॉपी हुआ'
                  : 'Link Copied'
                : lang === 'hi'
                ? 'लिंक शेयर करें'
                : 'Copy Link'}
            </span>
          </button>
          {!isUnlisted && (
            <button
              type="button"
              onClick={onBackToMainSite}
              className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <span>{lang === 'hi' ? 'होम' : 'Portal'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Optional Status Lookup Box */}
      {showLookup && (
        <form
          onSubmit={(e) => void handleLookupStatus(e)}
          className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end text-xs"
        >
          <div className="sm:col-span-5">
            <label className="block font-medium text-slate-700 mb-1">
              {lang === 'hi' ? 'आवेदन कोड (SR-...)' : 'Request Code (SR-...)'}
            </label>
            <input
              type="text"
              value={lookupCode}
              onChange={(e) => setLookupCode(e.target.value)}
              placeholder="SR-1234"
              className="w-full min-h-[36px] rounded-lg border border-slate-300 px-3 font-mono"
            />
          </div>
          <div className="sm:col-span-4">
            <label className="block font-medium text-slate-700 mb-1">
              {lang === 'hi' ? 'मोबाइल नंबर' : 'Mobile Number'}
            </label>
            <input
              type="tel"
              value={lookupPhone}
              onChange={(e) => setLookupPhone(e.target.value)}
              placeholder="10-digit mobile"
              className="w-full min-h-[36px] rounded-lg border border-slate-300 px-3 font-mono"
            />
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={lookupLoading}
              className="w-full min-h-[36px] rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              {lookupLoading ? '...' : lang === 'hi' ? 'खोजें' : 'Check Status'}
            </button>
          </div>
          {lookupError && <p className="sm:col-span-12 text-red-700 font-medium">{lookupError}</p>}
        </form>
      )}

      {/* Standalone Post View */}
      {shareData.type === 'post' && shareData.post && (
        <div className="space-y-5">
          <article className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            {shareData.post.coverImageUrl && (
              <img
                src={shareData.post.coverImageUrl}
                alt={shareData.post.title}
                className="w-full max-h-80 object-cover border-b border-slate-200"
              />
            )}
            <div className="p-5 sm:p-8 space-y-5">
              <div className="space-y-2 border-b border-slate-100 pb-4">
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  <span className="font-semibold text-blue-700">{shareData.post.category}</span>
                  <span>{shareData.post.createdAt.slice(0, 10)}</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                  {lang === 'hi' && shareData.post.titleHi
                    ? shareData.post.titleHi
                    : shareData.post.title}
                </h1>
                {shareData.post.titleHi && shareData.post.title !== shareData.post.titleHi && (
                  <p className="text-sm text-slate-600">
                    {lang === 'hi' ? shareData.post.title : shareData.post.titleHi}
                  </p>
                )}
                {shareData.post.summary && (
                  <p className="text-sm text-slate-700 pt-1">{shareData.post.summary}</p>
                )}
              </div>

              {shareData.post.content && (
                <div className="space-y-3 text-sm leading-relaxed text-slate-800 whitespace-pre-line">
                  {shareData.post.content}
                </div>
              )}

              {(shareData.post.highlights || []).length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    {lang === 'hi' ? 'मुख्य बिंदु' : 'Key Highlights'}
                  </h3>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-slate-800">
                    {(shareData.post.highlights || []).map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {((shareData.post.importantDates || []).length > 0 ||
                (shareData.post.importantLinks || []).length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(shareData.post.importantDates || []).length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 text-xs font-bold text-slate-800">
                        <Calendar className="w-3.5 h-3.5 text-blue-600" />
                        <span>{lang === 'hi' ? 'महत्वपूर्ण तिथियां' : 'Important Dates'}</span>
                      </div>
                      <div className="divide-y divide-slate-100 text-xs">
                        {(shareData.post.importantDates || []).map((d, i) => (
                          <div key={i} className="px-4 py-2.5 flex items-center justify-between gap-2">
                            <span className="text-slate-600">{d.label}</span>
                            <span className="font-mono font-semibold text-slate-900">{d.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {(shareData.post.importantLinks || []).length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 text-xs font-bold text-slate-800">
                        <Link2 className="w-3.5 h-3.5 text-blue-600" />
                        <span>{lang === 'hi' ? 'महत्वपूर्ण लिंक' : 'Important Links'}</span>
                      </div>
                      <div className="divide-y divide-slate-100 text-xs">
                        {(shareData.post.importantLinks || []).map((lk, i) => {
                          const checked = sanitizeAnnouncementLinkUrl(lk.url);
                          if (!checked.valid || !checked.value) return null;
                          return (
                            <a
                              key={i}
                              href={checked.value}
                              target={checked.value.startsWith('http') ? '_blank' : undefined}
                              rel={checked.value.startsWith('http') ? 'noopener noreferrer' : undefined}
                              className="px-4 py-2.5 flex items-center justify-between gap-2 text-blue-700 font-semibold hover:bg-slate-50"
                            >
                              <span>{lk.label}</span>
                              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                            </a>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(() => {
                const safeCta = shareData.post.ctaUrl
                  ? sanitizeAnnouncementLinkUrl(shareData.post.ctaUrl)
                  : { valid: false, value: '' };
                if ((shareData.post.tags || []).length === 0 && !(safeCta.valid && safeCta.value)) {
                  return null;
                }
                return (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    {(shareData.post.tags || []).length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <Tag className="w-3.5 h-3.5" />
                        <span>{(shareData.post.tags || []).join(' · ')}</span>
                      </div>
                    ) : (
                      <span />
                    )}
                    {safeCta.valid && safeCta.value && (
                      <a
                        href={safeCta.value}
                        target={safeCta.value.startsWith('http') ? '_blank' : undefined}
                        rel={safeCta.value.startsWith('http') ? 'noopener noreferrer' : undefined}
                        className="min-h-[38px] inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <span>
                          {shareData.post.ctaLabel ||
                            (lang === 'hi' ? 'आधिकारिक लिंक खोलें' : 'Open Official Link')}
                        </span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                );
              })()}
            </div>
          </article>

          <PortalAdBanner
            shopId={config.shopId}
            adsense={config.adsense}
            placement="post_inline"
            lang={lang}
          />

          {shareData.linkedService && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              <ServiceFormRunner
                lang={lang}
                service={shareData.linkedService}
                shopId={shareData.shopId || config.shopId}
                sourcePostId={shareData.post.id}
                customerToken={customerToken}
                customerProfile={customerProfile}
                onRequireLogin={() => setShowAuthModal(true)}
                onSubmitted={(reqItem) => {
                  setSubmittedRequest(reqItem);
                }}
              />
            </section>
          )}
        </div>
      )}

      {/* Standalone Form View */}
      {shareData.type === 'form' && shareData.service && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
            <ServiceFormRunner
              lang={lang}
              service={shareData.service}
              shopId={shareData.shopId || config.shopId}
              customerToken={customerToken}
              customerProfile={customerProfile}
              onRequireLogin={() => setShowAuthModal(true)}
              onSubmitted={(reqItem) => {
                setSubmittedRequest(reqItem);
              }}
            />
          </div>

          <PortalAdBanner
            shopId={config.shopId}
            adsense={config.adsense}
            placement="form_sidebar"
            lang={lang}
          />
        </div>
      )}

      {/* Instant Payment & Receipt Card for Submitted / Looked-up Request */}
      {submittedRequest && (
        <div className="rounded-2xl border border-emerald-200 bg-white p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {lang === 'hi'
                ? 'आपका आवेदन रिकॉर्ड व पेमेंट कार्ड'
                : 'Your Submitted Application & Payment Card'}
            </span>
          </div>
          <ServiceRequestCard
            lang={lang}
            req={submittedRequest}
            config={config}
            customerToken={customerToken}
            customerProfile={customerProfile}
            qrDataUrl={qrDataUrl}
            isPaying={paying}
            errorMsg={payError}
            gwSession={gwSession}
            onPaySandboxOrPoints={handlePaySandboxOrPoints}
            onGatewayCheckout={handleGatewayCheckout}
            onVerifyGateway={handleVerifyGateway}
          />
        </div>
      )}

      {/* Lightweight Customer Sign-In Modal (only when form requires login) */}
      {showAuthModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <LogIn className="w-4 h-4 text-blue-600" />
                <span>{lang === 'hi' ? 'ग्राहक लॉगिन / रजिस्टर' : 'Customer Login / Register'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                {lang === 'hi' ? 'बंद करें' : 'Close'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setAuthMode('login')}
                className={`min-h-[34px] rounded-lg font-semibold cursor-pointer ${
                  authMode === 'login' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {lang === 'hi' ? 'लॉगिन' : 'Login'}
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('register')}
                className={`min-h-[34px] rounded-lg font-semibold cursor-pointer ${
                  authMode === 'register' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {lang === 'hi' ? 'नया खाता' : 'New Account'}
              </button>
            </div>
            <form onSubmit={(e) => void handleCustomerAuthSubmit(e)} className="space-y-3 text-xs">
              {authMode === 'register' && (
                <input
                  type="text"
                  required
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder={lang === 'hi' ? 'आपका नाम' : 'Full Name'}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3"
                />
              )}
              <input
                type="tel"
                required
                value={authPhone}
                onChange={(e) => setAuthPhone(e.target.value)}
                placeholder={lang === 'hi' ? '10 अंकों का मोबाइल नंबर' : '10-digit Mobile Number'}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 font-mono"
              />
              <input
                type="password"
                required
                value={authPin}
                onChange={(e) => setAuthPin(e.target.value)}
                placeholder={lang === 'hi' ? '4-8 अंकों का PIN' : '4-8 digit PIN'}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 font-mono"
              />
              {authError && <p className="text-red-700 font-medium">{authError}</p>}
              <button
                type="submit"
                disabled={authLoading}
                className="w-full min-h-[40px] rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 cursor-pointer disabled:opacity-50"
              >
                {authLoading
                  ? '...'
                  : authMode === 'register'
                  ? lang === 'hi'
                    ? 'अकाउंट बनाएं'
                    : 'Register & Continue'
                  : lang === 'hi'
                  ? 'लॉगिन करें'
                  : 'Sign In'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
