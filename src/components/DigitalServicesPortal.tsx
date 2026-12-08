import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  CreditCard,
  Download,
  FileCheck2,
  FileText,
  Loader2,
  LogIn,
  QrCode,
  RefreshCw,
  Send,
  Sparkles,
  Upload,
} from 'lucide-react';
import { getServiceRequestStatusLabel } from '../i18n';
import type {
  CustomerProfile,
  DigitalServiceItem,
  Language,
  PaymentGatewayProvider,
  PublicConfig,
  ServiceRequestItem,
} from '../types';
import { apiUrl, computeServiceAutoQuote, getAppBasePath } from '../utils/api';
import { generateQrDataUrl } from '../utils/qrHelper';

interface DigitalServicesPortalProps {
  lang: Language;
  config: PublicConfig;
  customerToken: string;
  customerProfile: CustomerProfile | null;
  liveEventCounter?: number;
  onRequireLogin: () => void;
  onRefreshCustomerSession: () => void;
}

export const DigitalServicesPortal: React.FC<DigitalServicesPortalProps> = ({
  lang,
  config,
  customerToken,
  customerProfile,
  liveEventCounter = 0,
  onRequireLogin,
  onRefreshCustomerSession,
}) => {
  const services = config.services || [];
  const [selectedService, setSelectedService] = useState<DigitalServiceItem | null>(
    () => services[0] || null
  );
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [formFiles, setFormFiles] = useState<Record<string, File | null>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const [requests, setRequests] = useState<ServiceRequestItem[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [reqQrMap, setReqQrMap] = useState<Record<string, string>>({});
  const [payingReqId, setPayingReqId] = useState<string | null>(null);
  const [reqErrorMap, setReqErrorMap] = useState<Record<string, string>>({});
  const [gatewaySessionMap, setGatewaySessionMap] = useState<
    Record<
      string,
      {
        gateway: PaymentGatewayProvider;
        orderId: string;
        checkoutUrl?: string;
        paymentSessionId?: string;
        keyId?: string;
        amountPaise?: number;
      }
    >
  >({});

  // Sync selected service when shop changes
  useEffect(() => {
    if (!services.length) {
      setSelectedService(null);
      return;
    }
    setSelectedService((prev) => {
      if (prev && services.some((s) => s.id === prev.id)) return prev;
      return services[0];
    });
  }, [config.shopId, services]);

  // Pre-fill applicant name/phone fields when selecting a service or signing in
  useEffect(() => {
    if (!selectedService) return;
    setFormValues((prev) => {
      const next: Record<string, string> = {};
      for (const f of selectedService.fields) {
        if (prev[f.id]) {
          next[f.id] = prev[f.id];
        } else if (
          customerProfile &&
          (f.type === 'tel' || /mobile|phone|contact/i.test(f.id) || /mobile|phone/i.test(f.label))
        ) {
          next[f.id] = customerProfile.phone || '';
        } else if (
          customerProfile &&
          (/applicant|party|name/i.test(f.id) && !/father|second/i.test(f.id))
        ) {
          next[f.id] = customerProfile.name || '';
        } else {
          next[f.id] = '';
        }
      }
      return next;
    });
    setFormFiles({});
    setSubmitError('');
    setSubmitSuccess('');
  }, [selectedService?.id, customerProfile]);

  const loadRequests = useCallback(async () => {
    if (!customerToken) {
      setRequests([]);
      return;
    }
    setLoadingRequests(true);
    try {
      const res = await fetch(apiUrl('/api/customer/service-requests'), {
        headers: { Authorization: `Bearer ${customerToken}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { requests?: ServiceRequestItem[] };
      const list = Array.isArray(data.requests) ? data.requests : [];
      setRequests(list);

      const nextQrs: Record<string, string> = {};
      for (const r of list) {
        if (r.upiUri && r.paymentStatus !== 'paid' && r.quotedAmount && r.quotedAmount > 0) {
          try {
            nextQrs[r.id] = await generateQrDataUrl(r.upiUri);
          } catch {
            // Ignore QR gen errors
          }
        }
      }
      setReqQrMap(nextQrs);
    } catch {
      // Keep current requests on transient error
    } finally {
      setLoadingRequests(false);
    }
  }, [customerToken]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests, liveEventCounter]);

  async function handleSubmitRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!customerToken) {
      onRequireLogin();
      return;
    }
    if (!selectedService) return;
    setSubmitError('');
    setSubmitSuccess('');

    for (const f of selectedService.fields) {
      if (f.required) {
        if (f.type === 'file' && !formFiles[f.id]) {
          setSubmitError(
            lang === 'hi'
              ? `कृपया आवश्यक दस्तावेज़ अपलोड करें: ${f.labelHi || f.label}`
              : `Please upload required document: ${f.label}`
          );
          return;
        }
        if (f.type !== 'file' && !(formValues[f.id] || '').trim()) {
          setSubmitError(
            lang === 'hi'
              ? `कृपया आवश्यक जानकारी भरें: ${f.labelHi || f.label}`
              : `Please fill required field: ${f.label}`
          );
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('serviceId', selectedService.id);
      fd.append('shopId', config.shopId);
      if (customerProfile?.name) fd.append('customerName', customerProfile.name);
      fd.append('formValues', JSON.stringify(formValues));
      for (const f of selectedService.fields) {
        const fileObj = formFiles[f.id];
        if (fileObj) {
          fd.append(`file_${f.id}`, fileObj);
        }
      }

      const res = await fetch(apiUrl('/api/customer/service-requests'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${customerToken}` },
        body: fd,
      });
      const data = (await res.json()) as { request?: ServiceRequestItem; error?: string };
      if (!res.ok) {
        setSubmitError(data.error || 'Could not submit service request.');
        return;
      }
      if (data.request) {
        setSubmitSuccess(
          lang === 'hi'
            ? `अनुरोध (${data.request.requestCode}) सफलतापूर्वक सबमिट हो गया!`
            : `Request ${data.request.requestCode} submitted successfully!`
        );
        const clearedValues: Record<string, string> = {};
        for (const f of selectedService.fields) clearedValues[f.id] = '';
        setFormValues(clearedValues);
        setFormFiles({});
        await loadRequests();
      }
    } catch {
      setSubmitError(
        lang === 'hi' ? 'सेवा अनुरोध सबमिट करने में त्रुटि आई।' : 'Unable to submit service request.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePayServiceRequest(
    reqItem: ServiceRequestItem,
    mode: 'upi_sandbox' | 'loyalty_points'
  ) {
    if (!customerToken) {
      onRequireLogin();
      return;
    }
    setPayingReqId(reqItem.id);
    setReqErrorMap((prev) => ({ ...prev, [reqItem.id]: '' }));
    try {
      const res = await fetch(apiUrl(`/api/customer/service-requests/${reqItem.id}/pay`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`,
        },
        body: JSON.stringify({ mode }),
      });
      const data = (await res.json()) as { request?: ServiceRequestItem; error?: string };
      if (!res.ok) {
        setReqErrorMap((prev) => ({
          ...prev,
          [reqItem.id]: data.error || 'Payment failed.',
        }));
        return;
      }
      await loadRequests();
      onRefreshCustomerSession();
    } catch {
      setReqErrorMap((prev) => ({
        ...prev,
        [reqItem.id]: lang === 'hi' ? 'पेमेंट पूरा नहीं हो सका।' : 'Could not complete payment.',
      }));
    } finally {
      setPayingReqId(null);
    }
  }

  async function handleServiceGatewayCheckout(
    reqItem: ServiceRequestItem,
    gateway: PaymentGatewayProvider
  ) {
    if (!customerToken) {
      onRequireLogin();
      return;
    }
    setPayingReqId(reqItem.id);
    setReqErrorMap((prev) => ({ ...prev, [reqItem.id]: '' }));
    try {
      const res = await fetch(
        apiUrl(`/api/customer/service-requests/${reqItem.id}/gateway/checkout`),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${customerToken}`,
          },
          body: JSON.stringify({ gateway, basePath: getAppBasePath() }),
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
        error?: string;
      };
      if (!res.ok) {
        setReqErrorMap((prev) => ({
          ...prev,
          [reqItem.id]: data.error || 'Could not start gateway checkout.',
        }));
        return;
      }
      if (data.alreadyPaid) {
        await loadRequests();
        return;
      }
      if (data.mode === 'sandbox_demo' && data.orderId) {
        await handleVerifyServiceGateway(reqItem.id, gateway, data.orderId);
        return;
      }
      if (data.orderId) {
        setGatewaySessionMap((prev) => ({
          ...prev,
          [reqItem.id]: {
            gateway,
            orderId: data.orderId!,
            checkoutUrl: data.checkoutUrl,
            paymentSessionId: data.paymentSessionId,
            keyId: data.keyId,
            amountPaise: data.amountPaise,
          },
        }));
        if (data.checkoutUrl && window.self === window.top) {
          window.location.assign(data.checkoutUrl);
        }
      }
    } catch {
      setReqErrorMap((prev) => ({
        ...prev,
        [reqItem.id]: lang === 'hi' ? 'गेटवे शुरू नहीं हो सका।' : 'Unable to start gateway.',
      }));
    } finally {
      setPayingReqId(null);
    }
  }

  async function handleVerifyServiceGateway(
    reqId: string,
    gateway: PaymentGatewayProvider,
    orderId: string
  ) {
    if (!customerToken) return;
    setPayingReqId(reqId);
    try {
      const res = await fetch(
        apiUrl(`/api/customer/service-requests/${reqId}/gateway/verify`),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${customerToken}`,
          },
          body: JSON.stringify({ gateway, orderId }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setReqErrorMap((prev) => ({
          ...prev,
          [reqId]: data.error || 'Gateway verification failed.',
        }));
        return;
      }
      setGatewaySessionMap((prev) => {
        const copyMap = { ...prev };
        delete copyMap[reqId];
        return copyMap;
      });
      await loadRequests();
      onRefreshCustomerSession();
    } catch {
      setReqErrorMap((prev) => ({
        ...prev,
        [reqId]: lang === 'hi' ? 'वेरिफिकेशन विफल रहा।' : 'Verification failed.',
      }));
    } finally {
      setPayingReqId(null);
    }
  }

  return (
    <div className="space-y-6">
      {!customerToken && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'hi'
                ? 'ऑनलाइन ई-स्टाम्प, PAN, आय/जाति/निवास व डिजिटल सेवाएं'
                : 'e-Stamp Print, PAN Form, Income / Caste / Niwas & Shop Services'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              {lang === 'hi'
                ? 'किसी भी सेवा के लिए आवेदन करने, शॉप/एडमिन द्वारा तय शुल्क देखने, भुगतान करने व तैयार प्रमाणपत्र डाउनलोड करने के लिए कस्टमर लॉगिन करें।'
                : 'Sign in with your Customer Account to submit forms, view admin fee quotes, pay securely, and download ready documents.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onRequireLogin}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 text-xs sm:text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogIn className="w-4 h-4" />
            <span>{lang === 'hi' ? 'कस्टमर लॉगिन करें' : 'Sign In to Apply'}</span>
          </button>
        </div>
      )}

      {/* Services Directory + Dynamic Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Available Services List */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {lang === 'hi' ? 'उपलब्ध डिजिटल सेवाएं' : 'Available Shop Services'}
              </h2>
              <p className="text-xs text-slate-500">
                {config.shopName} · {services.length}{' '}
                {lang === 'hi' ? 'सेवाएं सक्रिय' : 'active services'}
              </p>
            </div>
            <Sparkles className="w-4 h-4 text-blue-600 shrink-0" />
          </div>

          {services.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              {lang === 'hi'
                ? 'इस शॉप के लिए अभी कोई डिजिटल सेवा सक्रिय नहीं है।'
                : 'No digital services are active for this shop yet.'}
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {services.map((svc) => {
                const isSelected = selectedService?.id === svc.id;
                return (
                  <button
                    key={svc.id}
                    type="button"
                    onClick={() => setSelectedService(svc)}
                    className={`w-full text-left py-3.5 px-3 rounded-xl transition-colors cursor-pointer ${
                      isSelected ? 'bg-blue-50/80 ring-1 ring-blue-500/40' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium text-blue-700">
                          {svc.category} · <span className="font-mono">{svc.code}</span>
                        </p>
                        <h3 className="mt-0.5 text-sm font-semibold text-slate-900">
                          {lang === 'hi' && svc.titleHi ? svc.titleHi : svc.title}
                        </h3>
                        {svc.description && (
                          <p className="mt-1 text-xs text-slate-500 line-clamp-2">
                            {svc.description}
                          </p>
                        )}
                      </div>
                      <span className="font-mono text-xs font-bold tabular-nums text-slate-900 whitespace-nowrap shrink-0 text-right">
                        {(() => {
                          const q = computeServiceAutoQuote(svc);
                          if (svc.pricingMode === 'fixed' && q.totalAmount !== null) {
                            return `₹${q.totalAmount.toFixed(0)}`;
                          }
                          if (svc.pricingMode === 'auto_plus_fee') {
                            return lang === 'hi' ? 'ऑटो शुल्क' : 'Auto Fee';
                          }
                          return lang === 'hi' ? 'शुल्क तय होगा' : 'Admin Quote';
                        })()}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Application Form for Selected Service */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          {!selectedService ? (
            <div className="py-12 text-center text-sm text-slate-500">
              {lang === 'hi'
                ? 'आवेदन करने के लिए बाईं ओर से कोई सेवा चुनें।'
                : 'Select a service on the left to open its application form.'}
            </div>
          ) : (() => {
            const liveQuote = computeServiceAutoQuote(selectedService, formValues);
            return (
            <form onSubmit={(e) => void handleSubmitRequest(e)} className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <p className="text-[11px] font-medium text-blue-700">
                    {selectedService.category} · {selectedService.fields.length}{' '}
                    {lang === 'hi' ? 'विवरण' : 'fields'}
                  </p>
                  <h2 className="mt-0.5 text-lg font-bold text-slate-900">
                    {lang === 'hi' && selectedService.titleHi
                      ? selectedService.titleHi
                      : selectedService.title}
                  </h2>
                  {selectedService.description && (
                    <p className="mt-1 text-xs text-slate-600">{selectedService.description}</p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <span className="block text-[11px] text-slate-500">
                    {lang === 'hi' ? 'कुल अनुमानित शुल्क' : 'Service Fee'}
                  </span>
                  <span className="font-mono text-sm font-bold text-slate-900">
                    {liveQuote.isAutomatic && liveQuote.totalAmount !== null
                      ? `₹${liveQuote.totalAmount.toFixed(2)}`
                      : selectedService.pricingMode === 'auto_plus_fee'
                      ? lang === 'hi'
                        ? 'राशि भरने पर ऑटो जुड़ेगा'
                        : 'Auto-calculated'
                      : lang === 'hi'
                      ? 'शॉप/एडमिन तय करेंगे'
                      : 'Set by Shop / Admin'}
                  </span>
                  {liveQuote.isAutomatic && liveQuote.serviceFeeAmount > 0 && (
                    <span className="block text-[10px] font-mono text-slate-500">
                      Base ₹{liveQuote.baseAmount.toFixed(0)} + Fee ₹
                      {liveQuote.serviceFeeAmount.toFixed(0)}
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {selectedService.fields.map((field) => {
                  const fullSpan = field.type === 'textarea' || field.type === 'file';
                  const labelText = lang === 'hi' && field.labelHi ? field.labelHi : field.label;

                  return (
                    <div key={field.id} className={fullSpan ? 'sm:col-span-2' : ''}>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        {labelText}
                        {field.required && <span className="text-red-600 ml-0.5">*</span>}
                      </label>

                      {field.type === 'textarea' ? (
                        <textarea
                          rows={3}
                          required={field.required}
                          value={formValues[field.id] || ''}
                          onChange={(e) =>
                            setFormValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                          }
                          placeholder={field.placeholder || ''}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      ) : field.type === 'select' ? (
                        <select
                          required={field.required}
                          value={formValues[field.id] || ''}
                          onChange={(e) =>
                            setFormValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                          }
                          className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          <option value="">
                            {lang === 'hi' ? '-- चुनें --' : '-- Select --'}
                          </option>
                          {(field.options || []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : field.type === 'file' ? (
                        <label className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 cursor-pointer hover:border-blue-500">
                          <div className="flex items-center gap-2 min-w-0">
                            <Upload className="w-4 h-4 text-blue-600 shrink-0" />
                            <span className="text-xs text-slate-700 truncate">
                              {formFiles[field.id]
                                ? formFiles[field.id]!.name
                                : lang === 'hi'
                                ? 'दस्तावेज़ चुनें (PDF / फोटो)'
                                : 'Choose document (PDF / Image)'}
                            </span>
                          </div>
                          <input
                            type="file"
                            className="hidden"
                            accept=".pdf,.jpg,.jpeg,.png,.webp"
                            onChange={(e) => {
                              const picked = e.target.files?.[0] || null;
                              setFormFiles((prev) => ({ ...prev, [field.id]: picked }));
                            }}
                          />
                          <span className="text-[11px] font-semibold text-blue-700 shrink-0">
                            {formFiles[field.id]
                              ? lang === 'hi'
                                ? 'बदलें'
                                : 'Change'
                              : lang === 'hi'
                              ? 'फाइल चुनें'
                              : 'Browse'}
                          </span>
                        </label>
                      ) : (
                        <input
                          type={
                            field.type === 'number'
                              ? 'number'
                              : field.type === 'tel'
                              ? 'tel'
                              : field.type === 'date'
                              ? 'date'
                              : 'text'
                          }
                          required={field.required}
                          value={formValues[field.id] || ''}
                          onChange={(e) =>
                            setFormValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                          }
                          placeholder={field.placeholder || ''}
                          className={`w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none ${
                            field.type === 'number' || field.type === 'tel' ? 'font-mono' : ''
                          }`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {liveQuote.isAutomatic && (liveQuote.totalAmount !== null || selectedService.pricingMode === 'auto_plus_fee') && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-600">
                    {lang === 'hi' ? 'बेस / स्टाम्प:' : 'Base / Stamp:'}{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      ₹{liveQuote.baseAmount.toFixed(2)}
                    </span>{' '}
                    + {lang === 'hi' ? 'ऑटो सर्विस फीस:' : 'Auto Service Fee:'}{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      ₹{liveQuote.serviceFeeAmount.toFixed(2)}
                    </span>
                  </div>
                  <div className="font-mono font-bold text-slate-900">
                    {lang === 'hi' ? 'कुल देय:' : 'Instant Total:'}{' '}
                    {liveQuote.totalAmount !== null ? `₹${liveQuote.totalAmount.toFixed(2)}` : '—'}
                  </div>
                </div>
              )}

              {submitError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                  {submitError}
                </div>
              )}
              {submitSuccess && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{submitSuccess}</span>
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] text-slate-500">
                  {liveQuote.isAutomatic
                    ? lang === 'hi'
                      ? 'सबमिट करते ही कुल शुल्क अपने आप जुड़कर तुरंत पेमेंट के लिए तैयार हो जाएगा।'
                      : 'Total fee is calculated automatically on submit so you can pay right away.'
                    : lang === 'hi'
                    ? 'फॉर्म जमा होने पर दुकानदार आवेदन जांच कर शुल्क व प्रमाणपत्र अपडेट करेंगे।'
                    : 'After submission, the shop owner reviews details, sets fee (if quote-based), and uploads output.'}
                </p>
                {customerToken ? (
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span>
                      {lang === 'hi' ? 'अनुरोध सबमिट करें' : 'Submit Service Request'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onRequireLogin}
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>
                      {lang === 'hi' ? 'सबमिट करने के लिए लॉगिन करें' : 'Sign In to Submit'}
                    </span>
                  </button>
                )}
              </div>
            </form>
            );
          })()}
        </div>
      </div>

      {/* Logged-in Customer Requests Tracker */}
      {customerToken && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                {lang === 'hi' ? 'मेरे सेवा आवेदन (My Service Requests)' : 'My Service Requests'}
              </h3>
              <p className="text-xs text-slate-500">
                {lang === 'hi'
                  ? 'आवेदन की स्थिति, तय शुल्क भुगतान और तैयार ई-स्टाम्प / प्रमाणपत्र यहाँ देखें।'
                  : 'Track status, pay shop-quoted fees, and download ready e-Stamps or certificates.'}
              </p>
            </div>
            <button
              type="button"
              disabled={loadingRequests}
              onClick={() => void loadRequests()}
              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRequests ? 'animate-spin' : ''}`} />
              <span>{lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
            </button>
          </div>

          {requests.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              {lang === 'hi'
                ? 'आपने अभी तक कोई डिजिटल सेवा अनुरोध नहीं डाला है।'
                : 'You have not submitted any digital service requests yet.'}
            </p>
          ) : (
            <div className="space-y-4">
              {requests.map((req) => {
                const canPay =
                  req.paymentStatus !== 'paid' &&
                  typeof req.quotedAmount === 'number' &&
                  req.quotedAmount > 0 &&
                  req.status !== 'rejected';
                const isPaying = payingReqId === req.id;
                const gwSession = gatewaySessionMap[req.id];
                const requiredPts = req.quotedAmount ? Math.max(1, Math.ceil(req.quotedAmount * 10)) : 0;
                const availPts = customerProfile?.loyaltyPoints ?? 0;

                return (
                  <div
                    key={req.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-0.5">
                        <p className="text-xs text-slate-500 font-mono">
                          {req.requestCode} · {req.shopName} · {req.category}
                        </p>
                        <h4 className="text-sm font-bold text-slate-900">{req.serviceTitle}</h4>
                        <p className="text-xs font-medium text-blue-700">
                          {getServiceRequestStatusLabel(req.status, lang)}
                        </p>
                      </div>

                      <div className="text-right">
                        <span className="block text-[11px] text-slate-500">
                          {lang === 'hi' ? 'सेवा शुल्क' : 'Service Fee'}
                        </span>
                        {req.quotedAmount && req.quotedAmount > 0 ? (
                          <div>
                            <span className="font-mono text-base font-bold tabular-nums text-slate-900">
                              ₹{req.quotedAmount.toFixed(2)}{' '}
                              <span
                                className={`text-[11px] font-semibold ${
                                  req.paymentStatus === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                ({req.paymentStatus === 'paid'
                                  ? lang === 'hi'
                                    ? 'भुगतान पूर्ण'
                                    : 'Paid'
                                  : lang === 'hi'
                                  ? 'भुगतान बाकी'
                                  : 'Unpaid'}
                                )
                              </span>
                            </span>
                            {req.serviceFeeAmount !== undefined && req.serviceFeeAmount > 0 && (
                              <span className="block text-[10px] font-mono text-slate-500">
                                Base ₹{Number(req.baseAmount || 0).toFixed(0)} + Service Fee ₹
                                {req.serviceFeeAmount.toFixed(0)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs font-semibold text-amber-700">
                            {lang === 'hi' ? 'एडमिन शुल्क तय कर रहे हैं' : 'Awaiting Shop Fee Quote'}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Submitted Details Summary */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs border-t border-slate-200/80 pt-2.5">
                      {Object.entries(req.formValues || {}).map(([k, v]) =>
                        v ? (
                          <div key={k} className="truncate text-slate-700">
                            <span className="text-slate-500">{k}: </span>
                            <span className="font-medium text-slate-900">{v}</span>
                          </div>
                        ) : null
                      )}
                    </div>

                    {req.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 text-[11px]">
                        {req.attachments.map((att) => (
                          <a
                            key={att.id}
                            href={apiUrl(
                              `/api/service-requests/${req.id}/attachment/${att.id}?token=${encodeURIComponent(
                                customerToken
                              )}`
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:border-blue-400"
                          >
                            <FileText className="w-3 h-3 text-blue-600" />
                            <span className="truncate max-w-[160px]">{att.originalFilename}</span>
                          </a>
                        ))}
                      </div>
                    )}

                    {req.adminNote && (
                      <p className="text-xs text-slate-700 bg-white rounded-lg border border-slate-200 px-3 py-2">
                        <strong className="text-slate-900">
                          {lang === 'hi' ? 'शॉप सूचना:' : 'Shop Note:'}
                        </strong>{' '}
                        {req.adminNote}
                      </p>
                    )}

                    {reqErrorMap[req.id] && (
                      <p className="text-xs font-medium text-red-700">{reqErrorMap[req.id]}</p>
                    )}

                    {/* Payment Controls once fee is set */}
                    {canPay && (
                      <div className="rounded-xl border border-blue-200 bg-white p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {lang === 'hi'
                              ? `पेमेंट करें: ₹${req.quotedAmount!.toFixed(2)}`
                              : `Pay Service Fee: ₹${req.quotedAmount!.toFixed(2)}`}
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {config.payment.gateways?.cashfree?.enabled && (
                              <button
                                type="button"
                                disabled={isPaying}
                                onClick={() => void handleServiceGatewayCheckout(req, 'cashfree')}
                                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                <span>Cashfree</span>
                              </button>
                            )}
                            {config.payment.gateways?.razorpay?.enabled && (
                              <button
                                type="button"
                                disabled={isPaying}
                                onClick={() => void handleServiceGatewayCheckout(req, 'razorpay')}
                                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                <span>Razorpay</span>
                              </button>
                            )}
                            {config.loyalty?.enabled && (
                              <button
                                type="button"
                                disabled={isPaying || availPts < requiredPts}
                                onClick={() => void handlePayServiceRequest(req, 'loyalty_points')}
                                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer disabled:opacity-50"
                              >
                                <Award className="w-3.5 h-3.5" />
                                <span>
                                  {availPts >= requiredPts
                                    ? `${requiredPts} pts`
                                    : `${availPts}/${requiredPts} pts`}
                                </span>
                              </button>
                            )}
                            {config.payment.sandboxInstantPayEnabled && (
                              <button
                                type="button"
                                disabled={isPaying}
                                onClick={() => void handlePayServiceRequest(req, 'upi_sandbox')}
                                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                              >
                                {isPaying ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                )}
                                <span>{lang === 'hi' ? 'तुरंत डेमो पे' : 'Instant Pay'}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {gwSession && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                            <span className="font-mono text-slate-600">Order: {gwSession.orderId}</span>
                            {gwSession.checkoutUrl && (
                              <a
                                href={gwSession.checkoutUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white"
                              >
                                Open Payment Page
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={isPaying}
                              onClick={() =>
                                void handleVerifyServiceGateway(req.id, gwSession.gateway, gwSession.orderId)
                              }
                              className="rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-800 cursor-pointer"
                            >
                              Verify Payment
                            </button>
                          </div>
                        )}

                        {config.payment.upiQrEnabled !== false && reqQrMap[req.id] && (
                          <div className="flex items-center gap-3 pt-2 border-t border-slate-100">
                            <img
                              src={reqQrMap[req.id]}
                              alt="Service Fee QR"
                              className="w-20 h-20 rounded-lg border border-slate-200 p-1 bg-white shrink-0"
                            />
                            <div className="space-y-1 text-xs">
                              <p className="font-medium text-slate-700 flex items-center gap-1">
                                <QrCode className="w-3.5 h-3.5 text-blue-600" />
                                <span>
                                  {lang === 'hi'
                                    ? 'UPI QR स्कैन करके पे करें'
                                    : 'Scan UPI QR or open UPI app'}
                                </span>
                              </p>
                              {req.upiUri && (
                                <a
                                  href={req.upiUri}
                                  className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                                >
                                  {lang === 'hi' ? 'UPI ऐप में खोलें →' : 'Open UPI App →'}
                                </a>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Download Ready Certificates / Receipts / Output PDFs */}
                    {(() => {
                      const combined = [
                        ...(req.resultAttachments || []),
                        ...(req.resultAttachment ? [req.resultAttachment] : []),
                      ];
                      const uniqueDocs = combined.filter(
                        (doc, index, arr) => arr.findIndex((d) => d.id === doc.id) === index
                      );
                      if (uniqueDocs.length === 0) return null;
                      return (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 space-y-2">
                          <div className="flex items-center gap-2 text-xs font-bold text-emerald-900">
                            <FileCheck2 className="w-4 h-4 text-emerald-700 shrink-0" />
                            <span>
                              {lang === 'hi'
                                ? `तैयार प्रमाणपत्र / रसीद / PDF उपलब्ध (${uniqueDocs.length}):`
                                : `Ready Certificates / Receipts / PDFs (${uniqueDocs.length}):`}
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            {uniqueDocs.map((doc) => {
                              const viewHref = apiUrl(
                                `/api/service-requests/${req.id}/attachment/${doc.id}?token=${encodeURIComponent(
                                  customerToken
                                )}`
                              );
                              const downloadHref = `${viewHref}&download=1`;
                              return (
                                <div
                                  key={doc.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-white px-3 py-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <span className="inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900 mr-2">
                                      {doc.fieldLabel || 'Certificate / PDF'}
                                    </span>
                                    <span className="font-mono text-slate-800 truncate">
                                      {doc.originalFilename}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <a
                                      href={viewHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="min-h-[30px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                    >
                                      <span>{lang === 'hi' ? 'देखें' : 'View'}</span>
                                    </a>
                                    <a
                                      href={downloadHref}
                                      download={doc.originalFilename}
                                      className="min-h-[30px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                      <span>{lang === 'hi' ? 'डाउनलोड करें' : 'Download'}</span>
                                    </a>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
