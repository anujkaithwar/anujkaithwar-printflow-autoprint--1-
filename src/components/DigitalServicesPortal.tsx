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
  Search,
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
import { PortalAdBanner } from './PortalAdBanner';

export interface GatewaySessionInfo {
  gateway: PaymentGatewayProvider;
  orderId: string;
  checkoutUrl?: string;
  paymentSessionId?: string;
  keyId?: string;
  amountPaise?: number;
}

interface ServiceFormRunnerProps {
  lang: Language;
  service: DigitalServiceItem;
  shopId: string;
  sourcePostId?: string;
  customerToken: string;
  customerProfile: CustomerProfile | null;
  onRequireLogin: () => void;
  onSubmitted?: (reqItem: ServiceRequestItem) => void;
}

export const ServiceFormRunner: React.FC<ServiceFormRunnerProps> = ({
  lang,
  service,
  shopId,
  sourcePostId,
  customerToken,
  customerProfile,
  onRequireLogin,
  onSubmitted,
}) => {
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [formFiles, setFormFiles] = useState<Record<string, File | null>>({});
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const allowGuest = service.allowGuestSubmit !== false;
  const mustLogin = !customerToken && !allowGuest;

  useEffect(() => {
    setFormValues(() => {
      const next: Record<string, string> = {};
      for (const f of service.fields) {
        if (f.type === 'section') continue;
        if (f.defaultValue) {
          next[f.id] = f.defaultValue;
        } else if (
          customerProfile &&
          (f.type === 'tel' || /mobile|phone|contact/i.test(f.id) || /mobile|phone/i.test(f.label))
        ) {
          next[f.id] = customerProfile.phone || '';
        } else if (
          customerProfile &&
          /applicant|party|name/i.test(f.id) &&
          !/father|second/i.test(f.id)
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
  }, [service.id, service.fields, customerProfile]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (mustLogin) {
      onRequireLogin();
      return;
    }
    setSubmitError('');
    setSubmitSuccess('');

    let cleanGuestPhone = '';
    if (!customerToken) {
      cleanGuestPhone = guestPhone.replace(/\D/g, '').slice(-10);
      if (guestName.trim().length < 2 || cleanGuestPhone.length !== 10) {
        setSubmitError(
          lang === 'hi'
            ? 'सबमिट करने के लिए कृपया अपना नाम व 10 अंकों का मोबाइल नंबर लिखें।'
            : 'Enter your full name and valid 10-digit mobile number to submit.'
        );
        return;
      }
    }

    for (const f of service.fields) {
      if (f.type === 'section') continue;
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
      fd.append('serviceId', service.id);
      fd.append('shopId', shopId);
      if (sourcePostId) fd.append('sourcePostId', sourcePostId);
      if (customerToken) {
        if (customerProfile?.name) fd.append('customerName', customerProfile.name);
      } else {
        fd.append('customerName', guestName.trim());
        fd.append('customerPhone', cleanGuestPhone);
      }
      fd.append('formValues', JSON.stringify(formValues));
      for (const f of service.fields) {
        const fileObj = formFiles[f.id];
        if (fileObj) {
          fd.append(`file_${f.id}`, fileObj);
        }
      }

      const res = await fetch(apiUrl('/api/customer/service-requests'), {
        method: 'POST',
        headers: customerToken ? { Authorization: `Bearer ${customerToken}` } : undefined,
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
            ? `फॉर्म (${data.request.requestCode}) सफलतापूर्वक सबमिट हो गया! यह कोड स्टेटस देखने व पेमेंट के लिए सुरक्षित रखें।`
            : `Submitted! Save code ${data.request.requestCode} to track fee decisions or pay.`
        );
        const cleared: Record<string, string> = {};
        for (const f of service.fields) {
          if (f.type !== 'section') cleared[f.id] = '';
        }
        setFormValues(cleared);
        setFormFiles({});
        onSubmitted?.(data.request);
      }
    } catch {
      setSubmitError(
        lang === 'hi' ? 'फॉर्म सबमिट करने में त्रुटि आई।' : 'Unable to submit form right now.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  const liveQuote = computeServiceAutoQuote(service, formValues);

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <p className="text-[11px] font-medium text-blue-700">
            {service.category} · {service.fields.filter((f) => f.type !== 'section').length}{' '}
            {lang === 'hi' ? 'फील्ड्स' : 'fields'}
          </p>
          <h2 className="mt-0.5 text-lg font-bold text-slate-900">
            {lang === 'hi' && service.titleHi ? service.titleHi : service.title}
          </h2>
          {service.description && (
            <p className="mt-1 text-xs text-slate-600">{service.description}</p>
          )}
        </div>
        <div className="text-right shrink-0">
          <span className="block text-[11px] text-slate-500">
            {lang === 'hi' ? 'कुल शुल्क' : 'Form / Service Fee'}
          </span>
          <span className="font-mono text-sm font-bold text-slate-900">
            {service.pricingMode === 'free'
              ? lang === 'hi'
                ? 'निःशुल्क (Free)'
                : 'Free (₹0)'
              : liveQuote.isAutomatic && liveQuote.totalAmount !== null
              ? `₹${liveQuote.totalAmount.toFixed(2)}`
              : service.pricingMode === 'auto_plus_fee'
              ? lang === 'hi'
                ? 'राशि भरने पर ऑटो जुड़ेगा'
                : 'Auto-calculated'
              : lang === 'hi'
              ? 'सबमिट के बाद एडमिन तय करेंगे'
              : 'Admin Decides After Submit'}
          </span>
          {liveQuote.isAutomatic && liveQuote.serviceFeeAmount > 0 && (
            <span className="block text-[10px] font-mono text-slate-500">
              Base ₹{liveQuote.baseAmount.toFixed(0)} + Fee ₹{liveQuote.serviceFeeAmount.toFixed(0)}
            </span>
          )}
        </div>
      </div>

      {!customerToken && allowGuest && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {lang === 'hi' ? 'आपका नाम (संपर्क हेतु) *' : 'Your Full Name *'}
            </label>
            <input
              type="text"
              required
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder={lang === 'hi' ? 'अपना पूरा नाम लिखें' : 'Full Name'}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-slate-900"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {lang === 'hi' ? 'मोबाइल नंबर (10 अंक) *' : '10-digit Mobile Number *'}
            </label>
            <input
              type="tel"
              required
              inputMode="numeric"
              maxLength={10}
              value={guestPhone}
              onChange={(e) => setGuestPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder="98XXXXXXXX"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-slate-900"
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {service.fields.map((field) => {
          const labelText = lang === 'hi' && field.labelHi ? field.labelHi : field.label;

          if (field.type === 'section') {
            return (
              <div
                key={field.id}
                className="sm:col-span-2 pt-2 border-b border-slate-200 pb-1.5"
              >
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  {labelText}
                </h4>
                {field.helpText && (
                  <p className="text-[11px] text-slate-500 mt-0.5">{field.helpText}</p>
                )}
              </div>
            );
          }

          const fullSpan =
            field.type === 'textarea' ||
            field.type === 'file' ||
            field.type === 'radio' ||
            field.type === 'checkbox';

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
                  <option value="">{lang === 'hi' ? '-- चुनें --' : '-- Select --'}</option>
                  {(field.options || []).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : field.type === 'radio' ? (
                <div className="flex flex-wrap gap-3 pt-1">
                  {(field.options || ['Yes', 'No']).map((opt) => (
                    <label
                      key={opt}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer"
                    >
                      <input
                        type="radio"
                        name={`radio_${field.id}`}
                        required={field.required}
                        checked={(formValues[field.id] || '') === opt}
                        onChange={() =>
                          setFormValues((prev) => ({ ...prev, [field.id]: opt }))
                        }
                      />
                      <span>{opt}</span>
                    </label>
                  ))}
                </div>
              ) : field.type === 'checkbox' ? (
                field.options && field.options.length > 0 ? (
                  <div className="flex flex-wrap gap-3 pt-1">
                    {field.options.map((opt) => {
                      const selectedList = (formValues[field.id] || '')
                        .split(', ')
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const checked = selectedList.includes(opt);
                      return (
                        <label
                          key={opt}
                          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const nextList = e.target.checked
                                ? [...selectedList, opt]
                                : selectedList.filter((x) => x !== opt);
                              setFormValues((prev) => ({
                                ...prev,
                                [field.id]: nextList.join(', '),
                              }));
                            }}
                          />
                          <span>{opt}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formValues[field.id] === 'Yes'}
                      onChange={(e) =>
                        setFormValues((prev) => ({
                          ...prev,
                          [field.id]: e.target.checked ? 'Yes' : '',
                        }))
                      }
                    />
                    <span>{field.placeholder || labelText}</span>
                  </label>
                )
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
                    field.type === 'number' ||
                    field.type === 'tel' ||
                    field.type === 'email' ||
                    field.type === 'url' ||
                    field.type === 'date' ||
                    field.type === 'time'
                      ? field.type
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

              {field.helpText && (
                <p className="mt-1 text-[11px] text-slate-500">{field.helpText}</p>
              )}
            </div>
          );
        })}
      </div>

      {liveQuote.isAutomatic &&
        (liveQuote.totalAmount !== null || service.pricingMode === 'auto_plus_fee') && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-slate-600">
              {lang === 'hi' ? 'बेस:' : 'Base:'}{' '}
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
          {service.pricingMode === 'free'
            ? lang === 'hi'
              ? 'यह फॉर्म पूरी तरह निःशुल्क है।'
              : 'This form is free of charge.'
            : liveQuote.isAutomatic
            ? lang === 'hi'
              ? 'सबमिट करते ही कुल शुल्क अपने आप जुड़कर तुरंत पेमेंट के लिए तैयार हो जाएगा।'
              : 'Total fee is calculated automatically on submit.'
            : lang === 'hi'
            ? 'सबमिट के बाद दुकानदार/एडमिन तय करेंगे कि पेमेंट लेना है या फ्री करना है।'
            : 'After submission, Admin / Shop Owner decides fee or marks free.'}
        </p>

        {!mustLogin ? (
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>{lang === 'hi' ? 'फॉर्म सबमिट करें' : 'Submit Form'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onRequireLogin}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogIn className="w-4 h-4" />
            <span>{lang === 'hi' ? 'सबमिट करने के लिए लॉगिन करें' : 'Sign In to Submit'}</span>
          </button>
        )}
      </div>
    </form>
  );
};

interface ServiceRequestCardProps {
  lang: Language;
  req: ServiceRequestItem;
  config: PublicConfig;
  customerToken: string;
  customerProfile: CustomerProfile | null;
  qrDataUrl?: string;
  isPaying: boolean;
  errorMsg?: string;
  gwSession?: GatewaySessionInfo;
  onPaySandboxOrPoints: (req: ServiceRequestItem, mode: 'upi_sandbox' | 'loyalty_points') => void;
  onGatewayCheckout: (req: ServiceRequestItem, gw: PaymentGatewayProvider) => void;
  onVerifyGateway: (req: ServiceRequestItem, gw: PaymentGatewayProvider, orderId: string) => void;
}

export const ServiceRequestCard: React.FC<ServiceRequestCardProps> = ({
  lang,
  req,
  config,
  customerToken,
  customerProfile,
  qrDataUrl,
  isPaying,
  errorMsg,
  gwSession,
  onPaySandboxOrPoints,
  onGatewayCheckout,
  onVerifyGateway,
}) => {
  const canPay =
    req.paymentStatus !== 'paid' &&
    typeof req.quotedAmount === 'number' &&
    req.quotedAmount > 0 &&
    req.status !== 'rejected';
  const requiredPts = req.quotedAmount ? Math.max(1, Math.ceil(req.quotedAmount * 10)) : 0;
  const availPts = customerProfile?.loyaltyPoints ?? 0;

  const authQuery = customerToken
    ? `token=${encodeURIComponent(customerToken)}`
    : `code=${encodeURIComponent(req.requestCode)}&phone=${encodeURIComponent(req.customerPhone)}`;

  const combined = [
    ...(req.resultAttachments || []),
    ...(req.resultAttachment ? [req.resultAttachment] : []),
  ];
  const uniqueDocs = combined.filter(
    (doc, index, arr) => arr.findIndex((d) => d.id === doc.id) === index
  );

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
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
          {req.paymentWaived ? (
            <span className="text-xs font-bold text-emerald-700">
              {lang === 'hi' ? 'शुल्क माफ़ (Free)' : 'Fee Waived (Free)'}
            </span>
          ) : req.quotedAmount && req.quotedAmount > 0 ? (
            <div>
              <span className="font-mono text-base font-bold tabular-nums text-slate-900">
                ₹{req.quotedAmount.toFixed(2)}{' '}
                <span
                  className={`text-[11px] font-semibold ${
                    req.paymentStatus === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  (
                  {req.paymentStatus === 'paid'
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
                  Base ₹{Number(req.baseAmount || 0).toFixed(0)} + Fee ₹
                  {req.serviceFeeAmount.toFixed(0)}
                </span>
              )}
            </div>
          ) : (
            <span className="text-xs font-semibold text-amber-700">
              {lang === 'hi' ? 'एडमिन निर्णय की प्रतीक्षा' : 'Awaiting Admin Decision'}
            </span>
          )}
        </div>
      </div>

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
              href={apiUrl(`/api/service-requests/${req.id}/attachment/${att.id}?${authQuery}`)}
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

      {errorMsg && <p className="text-xs font-medium text-red-700">{errorMsg}</p>}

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
                  onClick={() => onGatewayCheckout(req, 'cashfree')}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Cashfree</span>
                </button>
              )}
              {config.payment.gateways?.razorpay?.enabled && (
                <button
                  type="button"
                  disabled={isPaying}
                  onClick={() => onGatewayCheckout(req, 'razorpay')}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Razorpay</span>
                </button>
              )}
              {customerToken && config.loyalty?.enabled && (
                <button
                  type="button"
                  disabled={isPaying || availPts < requiredPts}
                  onClick={() => onPaySandboxOrPoints(req, 'loyalty_points')}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>
                    {availPts >= requiredPts ? `${requiredPts} pts` : `${availPts}/${requiredPts} pts`}
                  </span>
                </button>
              )}
              {config.payment.sandboxInstantPayEnabled && (
                <button
                  type="button"
                  disabled={isPaying}
                  onClick={() => onPaySandboxOrPoints(req, 'upi_sandbox')}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50 whitespace-nowrap"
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
                onClick={() => onVerifyGateway(req, gwSession.gateway, gwSession.orderId)}
                className="rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-800 cursor-pointer"
              >
                Verify Payment
              </button>
            </div>
          )}

          {config.payment.upiQrEnabled !== false && qrDataUrl && (
            <div className="flex items-center gap-3 pt-2 border-t border-slate-100">
              <img
                src={qrDataUrl}
                alt="Service Fee QR"
                className="w-20 h-20 rounded-lg border border-slate-200 p-1 bg-white shrink-0"
              />
              <div className="space-y-1 text-xs">
                <p className="font-medium text-slate-700 flex items-center gap-1">
                  <QrCode className="w-3.5 h-3.5 text-blue-600" />
                  <span>
                    {lang === 'hi' ? 'UPI QR स्कैन करके पे करें' : 'Scan UPI QR or open UPI app'}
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

      {uniqueDocs.length > 0 && (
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
                `/api/service-requests/${req.id}/attachment/${doc.id}?${authQuery}`
              );
              const downloadHref = `${viewHref}&download=1`;
              return (
                <div
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-white px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-bold text-[10px] uppercase text-emerald-900 mr-2">
                      {doc.fieldLabel || 'Output'}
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
      )}
    </div>
  );
};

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
  const [requests, setRequests] = useState<ServiceRequestItem[]>([]);
  const [guestRequests, setGuestRequests] = useState<ServiceRequestItem[]>([]);
  const [lookupCode, setLookupCode] = useState('');
  const [lookupPhone, setLookupPhone] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');

  const [loadingRequests, setLoadingRequests] = useState(false);
  const [reqQrMap, setReqQrMap] = useState<Record<string, string>>({});
  const [payingReqId, setPayingReqId] = useState<string | null>(null);
  const [reqErrorMap, setReqErrorMap] = useState<Record<string, string>>({});
  const [gatewaySessionMap, setGatewaySessionMap] = useState<Record<string, GatewaySessionInfo>>(
    {}
  );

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

  const refreshQrsForList = useCallback(async (list: ServiceRequestItem[]) => {
    const nextQrs: Record<string, string> = {};
    for (const r of list) {
      if (r.upiUri && r.paymentStatus !== 'paid' && r.quotedAmount && r.quotedAmount > 0) {
        try {
          nextQrs[r.id] = await generateQrDataUrl(r.upiUri);
        } catch {
          // Ignore QR errors
        }
      }
    }
    setReqQrMap((prev) => ({ ...prev, ...nextQrs }));
  }, []);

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
      await refreshQrsForList(list);
    } catch {
      // Keep existing list
    } finally {
      setLoadingRequests(false);
    }
  }, [customerToken, refreshQrsForList]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests, liveEventCounter]);

  async function handleLookupRequest(e: React.FormEvent) {
    e.preventDefault();
    const cleanPhone = lookupPhone.replace(/\D/g, '').slice(-10);
    if (!lookupCode.trim() || cleanPhone.length !== 10) {
      setLookupError(
        lang === 'hi'
          ? 'सही रिक्वेस्ट कोड (SR-...) व 10 अंकों का मोबाइल नंबर डालें।'
          : 'Enter Request Code (SR-...) and 10-digit Mobile Number.'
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
      const data = (await res.json()) as { request?: ServiceRequestItem; error?: string };
      if (!res.ok || !data.request) {
        setLookupError(data.error || 'No submission found.');
        return;
      }
      const found = data.request;
      setGuestRequests((prev) => [found, ...prev.filter((r) => r.id !== found.id)]);
      await refreshQrsForList([found]);
    } finally {
      setLookupLoading(false);
    }
  }

  function updateLocalRequest(updated: ServiceRequestItem) {
    setGuestRequests((prev) =>
      prev.some((r) => r.id === updated.id)
        ? prev.map((r) => (r.id === updated.id ? updated : r))
        : prev
    );
  }

  async function handlePayServiceRequest(
    reqItem: ServiceRequestItem,
    mode: 'upi_sandbox' | 'loyalty_points'
  ) {
    setPayingReqId(reqItem.id);
    setReqErrorMap((prev) => ({ ...prev, [reqItem.id]: '' }));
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
        setReqErrorMap((prev) => ({
          ...prev,
          [reqItem.id]: data.error || 'Payment failed.',
        }));
        return;
      }
      if (data.request) updateLocalRequest(data.request);
      await loadRequests();
      if (customerToken) onRefreshCustomerSession();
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
    setPayingReqId(reqItem.id);
    setReqErrorMap((prev) => ({ ...prev, [reqItem.id]: '' }));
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
        setReqErrorMap((prev) => ({
          ...prev,
          [reqItem.id]: data.error || 'Could not start gateway checkout.',
        }));
        return;
      }
      if (data.alreadyPaid) {
        if (data.request) updateLocalRequest(data.request);
        await loadRequests();
        return;
      }
      if (data.mode === 'sandbox_demo' && data.orderId) {
        await handleVerifyServiceGateway(reqItem, gateway, data.orderId);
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
    reqItem: ServiceRequestItem,
    gateway: PaymentGatewayProvider,
    orderId: string
  ) {
    setPayingReqId(reqItem.id);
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
        setReqErrorMap((prev) => ({
          ...prev,
          [reqItem.id]: data.error || 'Gateway verification failed.',
        }));
        return;
      }
      if (data.request) updateLocalRequest(data.request);
      setGatewaySessionMap((prev) => {
        const copyMap = { ...prev };
        delete copyMap[reqItem.id];
        return copyMap;
      });
      await loadRequests();
      if (customerToken) onRefreshCustomerSession();
    } catch {
      setReqErrorMap((prev) => ({
        ...prev,
        [reqItem.id]: lang === 'hi' ? 'वेरिफिकेशन विफल रहा।' : 'Verification failed.',
      }));
    } finally {
      setPayingReqId(null);
    }
  }

  const displayedRequests = customerToken ? requests : guestRequests;

  return (
    <div className="space-y-6">
      {!customerToken && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'hi'
                ? 'ऑनलाइन फॉर्म, ई-स्टाम्प, PAN, आय/जाति/निवास व डिजिटल सेवाएं'
                : 'Online Forms, e-Stamp, PAN & Digital Shop Services'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              {lang === 'hi'
                ? 'आप बिना लॉगिन भी फॉर्म भर सकते हैं या अपने खाते से सभी पुराने आवेदन ट्रैक कर सकते हैं।'
                : 'Submit forms directly as a guest or sign in to keep full history synced to your account.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onRequireLogin}
            className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs sm:text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogIn className="w-4 h-4" />
            <span>{lang === 'hi' ? 'कस्टमर लॉगिन करें' : 'Customer Sign In'}</span>
          </button>
        </div>
      )}

      {/* Services Directory + Dynamic Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Available Services List + Sidebar Ad */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {lang === 'hi' ? 'उपलब्ध फॉर्म व सेवाएं' : 'Available Forms & Services'}
                </h2>
                <p className="text-xs text-slate-500">
                  {config.shopName} · {services.length}{' '}
                  {lang === 'hi' ? 'सक्रिय' : 'active'}
                </p>
              </div>
              <Sparkles className="w-4 h-4 text-blue-600 shrink-0" />
            </div>

            {services.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                {lang === 'hi'
                  ? 'इस शॉप के लिए अभी कोई सेवा या फॉर्म सक्रिय नहीं है।'
                  : 'No forms or services are active for this shop yet.'}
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
                            if (svc.pricingMode === 'free') {
                              return lang === 'hi' ? 'फ्री' : 'Free';
                            }
                            const q = computeServiceAutoQuote(svc);
                            if (svc.pricingMode === 'fixed' && q.totalAmount !== null) {
                              return `₹${q.totalAmount.toFixed(0)}`;
                            }
                            if (svc.pricingMode === 'auto_plus_fee') {
                              return lang === 'hi' ? 'ऑटो शुल्क' : 'Auto Fee';
                            }
                            return lang === 'hi' ? 'एडमिन तय करेंगे' : 'Quote';
                          })()}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <PortalAdBanner
            shopId={config.shopId}
            adsense={config.adsense}
            placement="form_sidebar"
            lang={lang}
          />
        </div>

        {/* Right: Application Form for Selected Service */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          {!selectedService ? (
            <div className="py-12 text-center text-sm text-slate-500">
              {lang === 'hi'
                ? 'आवेदन करने के लिए बाईं ओर से कोई फॉर्म या सेवा चुनें।'
                : 'Select a form or service on the left to fill and submit.'}
            </div>
          ) : (
            <ServiceFormRunner
              lang={lang}
              service={selectedService}
              shopId={config.shopId}
              customerToken={customerToken}
              customerProfile={customerProfile}
              onRequireLogin={onRequireLogin}
              onSubmitted={(reqItem) => {
                void refreshQrsForList([reqItem]);
                if (customerToken) {
                  void loadRequests();
                } else {
                  setGuestRequests((prev) => [reqItem, ...prev]);
                  setLookupCode(reqItem.requestCode);
                  setLookupPhone(reqItem.customerPhone);
                }
              }}
            />
          )}
        </div>
      </div>

      {/* Track / Pay Form Submission by Code (for Guest & Logged-in users) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {customerToken
                ? lang === 'hi'
                  ? 'मेरे फॉर्म व सेवा आवेदन (My Submissions)'
                  : 'My Form Submissions & Fee Status'
                : lang === 'hi'
                ? 'फॉर्म स्टेटस देखें व पेमेंट करें (Request Code + Mobile)'
                : 'Track Form Decision & Pay Online (Request Code + Mobile)'}
            </h3>
            <p className="text-xs text-slate-500">
              {lang === 'hi'
                ? 'एडमिन/शॉप द्वारा तय शुल्क देखें, पेमेंट करें व तैयार प्रमाणपत्र डाउनलोड करें।'
                : 'Check fee decision, pay online when requested, and download certificates.'}
            </p>
          </div>

          {customerToken && (
            <button
              type="button"
              disabled={loadingRequests}
              onClick={() => void loadRequests()}
              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRequests ? 'animate-spin' : ''}`} />
              <span>{lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => void handleLookupRequest(e)}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
        >
          <div className="sm:col-span-5">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              {lang === 'hi' ? 'आवेदन कोड (Request Code)' : 'Request Code'}
            </label>
            <input
              type="text"
              value={lookupCode}
              onChange={(e) => setLookupCode(e.target.value.toUpperCase())}
              placeholder="SR-12345"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono text-slate-900"
            />
          </div>
          <div className="sm:col-span-4">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              {lang === 'hi' ? 'मोबाइल नंबर (10 अंक)' : '10-digit Mobile Number'}
            </label>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={10}
              value={lookupPhone}
              onChange={(e) => setLookupPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder="98XXXXXXXX"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono text-slate-900"
            />
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={lookupLoading}
              className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {lookupLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span>{lang === 'hi' ? 'स्टेटस खोजें' : 'Lookup Status'}</span>
            </button>
          </div>
        </form>

        {lookupError && <p className="text-xs font-medium text-red-700">{lookupError}</p>}

        {displayedRequests.length === 0 ? (
          <p className="text-xs text-slate-500 py-5 text-center">
            {lang === 'hi'
              ? 'अभी कोई फॉर्म सबमिशन चयनित नहीं है।'
              : 'No form submissions loaded yet.'}
          </p>
        ) : (
          <div className="space-y-4">
            {displayedRequests.map((req) => (
              <ServiceRequestCard
                key={req.id}
                lang={lang}
                req={req}
                config={config}
                customerToken={customerToken}
                customerProfile={customerProfile}
                qrDataUrl={reqQrMap[req.id]}
                isPaying={payingReqId === req.id}
                errorMsg={reqErrorMap[req.id]}
                gwSession={gatewaySessionMap[req.id]}
                onPaySandboxOrPoints={(item, mode) => void handlePayServiceRequest(item, mode)}
                onGatewayCheckout={(item, gw) => void handleServiceGatewayCheckout(item, gw)}
                onVerifyGateway={(item, gw, oid) => void handleVerifyServiceGateway(item, gw, oid)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
