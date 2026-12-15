import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BellRing,
  Bot,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Globe,
  Link2,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getServiceRequestStatusLabel } from '../i18n';
import type {
  AnnouncementItem,
  AnnouncementTone,
  DigitalServiceItem,
  FormIntegrationConfig,
  FormIntegrationPreset,
  Language,
  PortalPostLanguage,
  ServiceAutoFeeSettings,
  ServiceFieldType,
  ServiceFormField,
  ServiceRequestItem,
  ServiceRequestStatus,
  ShopConfig,
} from '../types';
import {
  apiUrl,
  computeServiceAutoQuote,
  getAppBasePath,
  normalizeShareSlug,
  resolveSafeAnnouncementHref,
  sanitizeAnnouncementLinkUrl,
} from '../utils/api';
import {
  extractFormSourceFromFile,
  type ExtractedFormSourcePayload,
} from '../utils/documentStudioUtils';
import { AdminPostsPanel } from './AdminPostsPanel';
import { AdminAdsPanel } from './AdminAdsPanel';

interface AdminServicesAndNoticesProps {
  lang: Language;
  token: string;
  isSuperAdmin: boolean;
  shops: ShopConfig[];
  selectedShopId: string;
  liveEventCounter: number;
  onPublicDataChanged: () => void;
  onOpenFormAutomation?: (req: ServiceRequestItem) => void;
}

const REQUEST_STATUSES: ServiceRequestStatus[] = [
  'submitted',
  'quoted',
  'payment_pending',
  'paid',
  'processing',
  'ready',
  'completed',
  'rejected',
];

const FIELD_TYPES: Array<{ value: ServiceFieldType; label: string }> = [
  { value: 'text', label: 'Text Input' },
  { value: 'number', label: 'Number' },
  { value: 'tel', label: 'Mobile Phone' },
  { value: 'email', label: 'Email Address' },
  { value: 'url', label: 'Website / URL' },
  { value: 'date', label: 'Date Picker' },
  { value: 'time', label: 'Time Picker' },
  { value: 'textarea', label: 'Long Address / Details' },
  { value: 'select', label: 'Dropdown Select' },
  { value: 'radio', label: 'Radio Choice' },
  { value: 'checkbox', label: 'Checkbox / Multi-Check' },
  { value: 'file', label: 'File Upload (PDF / Photo)' },
  { value: 'section', label: 'Section Header Divider' },
];

const WEBHOOK_PRESETS: Array<{ value: FormIntegrationPreset; label: string }> = [
  { value: 'custom_rest', label: 'Custom REST API Endpoint' },
  { value: 'google_sheets', label: 'Google Sheets (Apps Script Webhook)' },
  { value: 'supabase', label: 'Supabase REST / Edge Function' },
  { value: 'firebase_rest', label: 'Firebase RTDB REST' },
  { value: 'n8n_zapier', label: 'n8n / Zapier / Make Webhook' },
  { value: 'airtable', label: 'Airtable REST API' },
];

const DEFAULT_INTEGRATION: FormIntegrationConfig = {
  saveToDatabase: true,
  webhookEnabled: false,
  webhookPreset: 'custom_rest',
  webhookUrl: '',
  httpMethod: 'POST',
  authHeaderName: 'Authorization',
  authHeaderValue: '',
  authHeaderConfigured: false,
  customHeadersJson: '',
  notifyOnPaymentUpdate: true,
};

function createEmptyField(index: number): ServiceFormField {
  return {
    id: `field_${Date.now().toString(36)}_${index}`,
    label: '',
    labelHi: '',
    type: 'text',
    required: false,
    placeholder: '',
    helpText: '',
    options: [],
  };
}

export const AdminServicesAndNotices: React.FC<AdminServicesAndNoticesProps> = ({
  lang,
  token,
  isSuperAdmin,
  shops,
  selectedShopId,
  liveEventCounter,
  onPublicDataChanged,
  onOpenFormAutomation,
}) => {
  const effectiveShopId =
    selectedShopId === 'all' ? shops[0]?.id || '' : selectedShopId || shops[0]?.id || '';

  const [subView, setSubView] = useState<'requests' | 'posts' | 'builder' | 'notices' | 'ads'>(
    'requests'
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  // Announcements state
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [newNoticeText, setNewNoticeText] = useState('');
  const [newNoticeLinkUrl, setNewNoticeLinkUrl] = useState('');
  const [newNoticeLinkLabel, setNewNoticeLinkLabel] = useState('');
  const [newNoticeTone, setNewNoticeTone] = useState<AnnouncementTone>('info');
  const [newNoticeScope, setNewNoticeScope] = useState<'global' | 'shop'>(
    isSuperAdmin ? 'global' : 'shop'
  );
  const [savingNotice, setSavingNotice] = useState(false);
  const [editingNoticeId, setEditingNoticeId] = useState<string | null>(null);
  const [editNoticeText, setEditNoticeText] = useState('');
  const [editNoticeLinkUrl, setEditNoticeLinkUrl] = useState('');
  const [editNoticeLinkLabel, setEditNoticeLinkLabel] = useState('');
  const [editNoticeTone, setEditNoticeTone] = useState<AnnouncementTone>('info');

  // Service Requests state
  const [requests, setRequests] = useState<ServiceRequestItem[]>([]);
  const [filterServiceId, setFilterServiceId] = useState('');
  const [reqSearch, setReqSearch] = useState('');
  const [exportingFormat, setExportingFormat] = useState<'csv' | 'json' | null>(null);
  const [retryingReqId, setRetryingReqId] = useState<string | null>(null);
  const [quoteDrafts, setQuoteDrafts] = useState<Record<string, string>>({});
  const [quoteBreakdownDrafts, setQuoteBreakdownDrafts] = useState<
    Record<string, { baseAmount: number; serviceFeeAmount: number } | undefined>
  >({});
  const [statusDrafts, setStatusDrafts] = useState<Record<string, ServiceRequestStatus>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [savingReqId, setSavingReqId] = useState<string | null>(null);
  const [resultFiles, setResultFiles] = useState<Record<string, File | null>>({});
  const [resultDocLabels, setResultDocLabels] = useState<Record<string, string>>({});
  const [resultMarkCompleted, setResultMarkCompleted] = useState<Record<string, boolean>>({});
  const [resultSendPrint, setResultSendPrint] = useState<Record<string, boolean>>({});
  const [resultColorMode, setResultColorMode] = useState<Record<string, 'color' | 'bw'>>({});

  // Shop-Wide Automatic Service Fee Rule state
  const [autoFeeEnabled, setAutoFeeEnabled] = useState(false);
  const [autoFeeFlat, setAutoFeeFlat] = useState('30');
  const [autoFeePercent, setAutoFeePercent] = useState('0');
  const [autoFeeApplyNew, setAutoFeeApplyNew] = useState(true);
  const [autoFeeApplyAllShops, setAutoFeeApplyAllShops] = useState(false);
  const [autoFeeConvertDynamic, setAutoFeeConvertDynamic] = useState(true);
  const [savingAutoFee, setSavingAutoFee] = useState(false);

  // Services & AI/Manual Form Builder state
  const [services, setServices] = useState<DigitalServiceItem[]>([]);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [svcTitle, setSvcTitle] = useState('');
  const [svcTitleHi, setSvcTitleHi] = useState('');
  const [svcCategory, setSvcCategory] = useState('Govt Certificate');
  const [svcDescription, setSvcDescription] = useState('');
  const [svcPricingMode, setSvcPricingMode] = useState<
    'free' | 'fixed' | 'auto_plus_fee' | 'quote_later'
  >('quote_later');
  const [svcBasePrice, setSvcBasePrice] = useState('0');
  const [svcFeeFlat, setSvcFeeFlat] = useState('0');
  const [svcFeePercent, setSvcFeePercent] = useState('0');
  const [svcAutoSourceFieldId, setSvcAutoSourceFieldId] = useState('');
  const [svcAllowGuestSubmit, setSvcAllowGuestSubmit] = useState(true);
  const [svcAiGenerated, setSvcAiGenerated] = useState(false);
  const [svcSourceUrl, setSvcSourceUrl] = useState('');
  const [svcActive, setSvcActive] = useState(true);
  const [svcSlug, setSvcSlug] = useState('');
  const [svcUnlisted, setSvcUnlisted] = useState(false);
  const [copiedServiceId, setCopiedServiceId] = useState<string | null>(null);
  const [svcApplyAllShops, setSvcApplyAllShops] = useState(false);
  const [svcIntegrationOpen, setSvcIntegrationOpen] = useState(false);
  const [svcIntegration, setSvcIntegration] = useState<FormIntegrationConfig>(DEFAULT_INTEGRATION);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [aiFormPrompt, setAiFormPrompt] = useState('');
  const [aiFormUrl, setAiFormUrl] = useState('');
  const [aiFormLang, setAiFormLang] = useState<PortalPostLanguage>(() => {
    try {
      const saved = window.localStorage.getItem('pf_ai_form_builder_settings_v1');
      if (saved) {
        const p = JSON.parse(saved) as { language?: PortalPostLanguage };
        if (p.language === 'en' || p.language === 'bilingual' || p.language === 'hi') {
          return p.language;
        }
      }
    } catch {
      // Ignore storage error
    }
    return 'hi';
  });
  const [aiBuilderSettingsOpen, setAiBuilderSettingsOpen] = useState(false);
  const [aiIncludeContact, setAiIncludeContact] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('pf_ai_form_builder_settings_v1');
      if (saved) return (JSON.parse(saved) as { includeContactFields?: boolean }).includeContactFields !== false;
    } catch {}
    return true;
  });
  const [aiIncludeDocs, setAiIncludeDocs] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('pf_ai_form_builder_settings_v1');
      if (saved) return (JSON.parse(saved) as { includeDocumentUploads?: boolean }).includeDocumentUploads !== false;
    } catch {}
    return true;
  });
  const [aiDetailedSections, setAiDetailedSections] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('pf_ai_form_builder_settings_v1');
      if (saved) return (JSON.parse(saved) as { detailedSections?: boolean }).detailedSections !== false;
    } catch {}
    return true;
  });
  const [aiDefaultPricing, setAiDefaultPricing] = useState<'' | 'quote_later' | 'fixed' | 'auto_plus_fee' | 'free'>(() => {
    try {
      const saved = window.localStorage.getItem('pf_ai_form_builder_settings_v1');
      if (saved) {
        const mode = (JSON.parse(saved) as { defaultPricingMode?: string }).defaultPricingMode;
        if (mode === 'quote_later' || mode === 'fixed' || mode === 'auto_plus_fee' || mode === 'free') {
          return mode;
        }
      }
    } catch {}
    return '';
  });
  const [aiRefSource, setAiRefSource] = useState<ExtractedFormSourcePayload | null>(null);
  const [extractingAiFile, setExtractingAiFile] = useState(false);
  const [generatingAiForm, setGeneratingAiForm] = useState(false);
  const [cloningUrlToForm, setCloningUrlToForm] = useState(false);
  const [svcFields, setSvcFields] = useState<ServiceFormField[]>([
    {
      id: 'applicant_name',
      label: 'Applicant Full Name',
      labelHi: 'आवेदक का पूरा नाम',
      type: 'text',
      required: true,
    },
    {
      id: 'mobile',
      label: 'Mobile Number',
      labelHi: 'मोबाइल नंबर',
      type: 'tel',
      required: true,
    },
  ]);
  const [savingService, setSavingService] = useState(false);

  const loadAll = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const bust = `_t=${Date.now()}`;
      const q =
        selectedShopId && selectedShopId !== 'all'
          ? `?shopId=${encodeURIComponent(selectedShopId)}&${bust}`
          : effectiveShopId
          ? `?shopId=${encodeURIComponent(effectiveShopId)}&${bust}`
          : `?${bust}`;
      const reqQ = selectedShopId
        ? `?shopId=${encodeURIComponent(selectedShopId)}&${bust}`
        : `?${bust}`;
      const [svcRes, reqRes, annRes] = await Promise.all([
        fetch(apiUrl(`/api/admin/services${q}`), {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        fetch(apiUrl(`/api/admin/service-requests${reqQ}`), {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        fetch(apiUrl(`/api/admin/announcements${reqQ}`), {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
      ]);

      if (svcRes.ok) {
        const ct = svcRes.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const d = (await svcRes.json()) as {
            services?: DigitalServiceItem[];
            serviceAutoFee?: ServiceAutoFeeSettings;
          };
          setServices(Array.isArray(d.services) ? d.services : []);
          if (d.serviceAutoFee) {
            setAutoFeeEnabled(Boolean(d.serviceAutoFee.enabled));
            setAutoFeeFlat(String(d.serviceAutoFee.flatFee ?? 30));
            setAutoFeePercent(String(d.serviceAutoFee.percentFee ?? 0));
            setAutoFeeApplyNew(d.serviceAutoFee.autoApplyToNewServices !== false);
          }
        } else {
          setErrorMsg(
            lang === 'hi'
              ? 'सर्वर ने वैध JSON डेटा नहीं भेजा (cPanel API रूट जाँचें)।'
              : 'Server returned non-JSON response for services list.'
          );
        }
      } else {
        try {
          const errData = (await svcRes.json()) as { error?: string };
          if (errData?.error) setErrorMsg(errData.error);
        } catch {
          // ignore parse errors
        }
      }
      if (reqRes.ok) {
        const d = (await reqRes.json()) as { requests?: ServiceRequestItem[] };
        const reqList = Array.isArray(d.requests) ? d.requests : [];
        setRequests(reqList);
        const qDrafts: Record<string, string> = {};
        const sDrafts: Record<string, ServiceRequestStatus> = {};
        const nDrafts: Record<string, string> = {};
        for (const r of reqList) {
          qDrafts[r.id] = r.quotedAmount !== null && r.quotedAmount !== undefined ? String(r.quotedAmount) : '';
          sDrafts[r.id] = r.status;
          nDrafts[r.id] = r.adminNote || '';
        }
        setQuoteDrafts(qDrafts);
        setStatusDrafts(sDrafts);
        setNoteDrafts(nDrafts);
      }
      if (annRes.ok) {
        const d = (await annRes.json()) as { announcements?: AnnouncementItem[] };
        setAnnouncements(Array.isArray(d.announcements) ? d.announcements : []);
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'डेटा लोड नहीं हो सका।' : 'Unable to fetch services & notices.');
    } finally {
      setLoading(false);
    }
  }, [token, selectedShopId, effectiveShopId, lang]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, liveEventCounter]);

  async function handleCreateAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!newNoticeText.trim()) return;
    const linkCheck = sanitizeAnnouncementLinkUrl(newNoticeLinkUrl);
    if (!linkCheck.valid) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया सही लिंक डालें (जैसे https://... या /support)।'
          : 'Please enter a valid link URL (e.g. https://... or /support).'
      );
      return;
    }
    setSavingNotice(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch(apiUrl('/api/admin/announcements'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          text: newNoticeText.trim(),
          linkUrl: linkCheck.value || '',
          linkLabel: linkCheck.value ? newNoticeLinkLabel.trim() : '',
          tone: newNoticeTone,
          scope: isSuperAdmin ? newNoticeScope : 'shop',
          shopId: isSuperAdmin && newNoticeScope === 'global' ? 'global' : effectiveShopId,
          active: true,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to publish notice.');
        return;
      }
      setNewNoticeText('');
      setNewNoticeLinkUrl('');
      setNewNoticeLinkLabel('');
      setNoticeMsg(
        lang === 'hi'
          ? 'पब्लिक पोर्टल पर हॉरिज़ॉन्टल सूचना लाइव हो गई!'
          : 'Live horizontal marquee announcement published!'
      );
      onPublicDataChanged();
      await loadAll();
    } finally {
      setSavingNotice(false);
    }
  }

  function startEditAnnouncement(ann: AnnouncementItem) {
    setEditingNoticeId(ann.id);
    setEditNoticeText(ann.text);
    setEditNoticeLinkUrl(ann.linkUrl || '');
    setEditNoticeLinkLabel(ann.linkLabel || '');
    setEditNoticeTone(ann.tone);
    setErrorMsg('');
  }

  async function handleSaveEditAnnouncement(e: React.FormEvent, id: string) {
    e.preventDefault();
    if (!editNoticeText.trim()) return;
    const linkCheck = sanitizeAnnouncementLinkUrl(editNoticeLinkUrl);
    if (!linkCheck.valid) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया सही लिंक डालें (जैसे https://... या /support)।'
          : 'Please enter a valid link URL (e.g. https://... or /support).'
      );
      return;
    }
    setSavingNotice(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl(`/api/admin/announcements/${id}`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          text: editNoticeText.trim(),
          linkUrl: linkCheck.value || '',
          linkLabel: linkCheck.value ? editNoticeLinkLabel.trim() : '',
          tone: editNoticeTone,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(d.error || 'Could not update notice.');
        return;
      }
      setEditingNoticeId(null);
      setNoticeMsg(lang === 'hi' ? 'सूचना अपडेट हो गई।' : 'Announcement updated.');
      onPublicDataChanged();
      await loadAll();
    } finally {
      setSavingNotice(false);
    }
  }

  async function handleToggleAnnouncement(item: AnnouncementItem) {
    const res = await fetch(apiUrl(`/api/admin/announcements/${item.id}`), {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ active: !item.active }),
    });
    if (res.ok) {
      onPublicDataChanged();
      await loadAll();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setErrorMsg(d.error || 'Could not update notice.');
    }
  }

  async function handleDeleteAnnouncement(id: string) {
    const res = await fetch(apiUrl(`/api/admin/announcements/${id}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      onPublicDataChanged();
      await loadAll();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setErrorMsg(d.error || 'Could not delete notice.');
    }
  }

  async function handleSaveServiceRequest(
    reqItem: ServiceRequestItem,
    extra: {
      markPaid?: boolean;
      decision?: 'waive_free' | 'charge_payment' | 'reject';
    } = {}
  ) {
    setSavingReqId(reqItem.id);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const qVal = quoteDrafts[reqItem.id];
      const payload: Record<string, unknown> = {
        status: statusDrafts[reqItem.id] || reqItem.status,
        adminNote: noteDrafts[reqItem.id] ?? '',
      };
      if (extra.decision) payload.decision = extra.decision;
      if (qVal !== undefined && qVal.trim() !== '') {
        payload.quotedAmount = Number(qVal);
        const bd = quoteBreakdownDrafts[reqItem.id];
        if (bd) {
          payload.baseAmount = bd.baseAmount;
          payload.serviceFeeAmount = bd.serviceFeeAmount;
        }
      }
      if (extra.markPaid) payload.markPaid = true;

      const res = await fetch(apiUrl(`/api/admin/service-requests/${reqItem.id}`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not update service request.');
        return;
      }
      setNoticeMsg(
        extra.decision === 'waive_free'
          ? lang === 'hi'
            ? `${reqItem.requestCode}: पेमेंट माफ़ (Free) करके प्रोसेसिंग में भेजा गया।`
            : `${reqItem.requestCode}: Fee waived (Free) and moved to processing.`
          : extra.decision === 'charge_payment'
          ? lang === 'hi'
            ? `${reqItem.requestCode}: ग्राहक को ₹${qVal} पेमेंट रिक्वेस्ट भेजी गई।`
            : `${reqItem.requestCode}: Payment request (₹${qVal}) sent to customer.`
          : lang === 'hi'
          ? `अनुरोध ${reqItem.requestCode} अपडेट किया गया।`
          : `Service request ${reqItem.requestCode} updated.`
      );
      await loadAll();
    } finally {
      setSavingReqId(null);
    }
  }

  async function handleExportRequests(format: 'csv' | 'json') {
    setExportingFormat(format);
    setErrorMsg('');
    try {
      const params = new URLSearchParams();
      params.set('format', format);
      if (selectedShopId) params.set('shopId', selectedShopId);
      if (filterServiceId) params.set('serviceId', filterServiceId);
      const res = await fetch(apiUrl(`/api/admin/service-requests/export?${params.toString()}`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setErrorMsg(lang === 'hi' ? 'डेटा एक्सपोर्ट नहीं हो सका।' : 'Unable to export submissions.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `PrintFlow-Submissions-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setExportingFormat(null);
    }
  }

  async function handleRetryWebhook(reqId: string) {
    setRetryingReqId(reqId);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch(apiUrl(`/api/admin/service-requests/${reqId}/retry-webhook`), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        log?: { statusCode?: number; error?: string };
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error || 'External database sync failed.');
        return;
      }
      if (data.ok) {
        setNoticeMsg(
          lang === 'hi'
            ? `एक्सटर्नल डेटाबेस / Webhook सिंक सफल (HTTP ${data.log?.statusCode || 200})।`
            : `External DB / Webhook synced (HTTP ${data.log?.statusCode || 200}).`
        );
      } else {
        setErrorMsg(data.log?.error || 'Webhook endpoint returned an error.');
      }
      await loadAll();
    } finally {
      setRetryingReqId(null);
    }
  }

  async function handleUploadRequestResult(reqItem: ServiceRequestItem) {
    const file = resultFiles[reqItem.id];
    if (!file) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया तैयार प्रमाणपत्र / ई-स्टाम्प फाइल चुनें।'
          : 'Please choose a ready certificate / document file first.'
      );
      return;
    }
    setSavingReqId(reqItem.id);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append(
        'documentLabel',
        (resultDocLabels[reqItem.id] || '').trim() || 'Certificate / Receipt'
      );
      const shouldComplete = resultMarkCompleted[reqItem.id] !== false;
      fd.append('markCompleted', shouldComplete ? 'true' : 'false');
      fd.append('sendToPrint', resultSendPrint[reqItem.id] ? 'true' : 'false');
      fd.append('colorMode', resultColorMode[reqItem.id] || 'color');

      const res = await fetch(apiUrl(`/api/admin/service-requests/${reqItem.id}/result`), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = (await res.json()) as { printJob?: { code?: string }; error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to upload result document.');
        return;
      }
      setResultFiles((prev) => ({ ...prev, [reqItem.id]: null }));
      setResultDocLabels((prev) => ({ ...prev, [reqItem.id]: '' }));
      setNoticeMsg(
        data.printJob?.code
          ? lang === 'hi'
            ? `दस्तावेज़ ग्राहक के प्रोफाइल में डाला गया और फ्री प्रिंट कतार (${data.printJob.code}) में भेजा गया!`
            : `Document uploaded to customer profile & sent to Free Print (${data.printJob.code})!`
          : lang === 'hi'
          ? 'तैयार PDF / प्रमाणपत्र / रसीद ग्राहक के प्रोफाइल में जोड़ दिया गया।'
          : 'Document / receipt uploaded to customer profile.'
      );
      await loadAll();
    } finally {
      setSavingReqId(null);
    }
  }

  async function handleDeleteResultAttachment(reqId: string, attId: string) {
    setSavingReqId(reqId);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl(`/api/admin/service-requests/${reqId}/result/${attId}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(data.error || 'Failed to remove uploaded document.');
        return;
      }
      await loadAll();
    } finally {
      setSavingReqId(null);
    }
  }

  async function handleDeleteServiceRequest(id: string) {
    const res = await fetch(apiUrl(`/api/admin/service-requests/${id}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      await loadAll();
    }
  }

  async function handleSaveAutoFeeRule(applyToExisting: boolean) {
    setSavingAutoFee(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const payload = {
        shopId: effectiveShopId,
        enabled: applyToExisting ? true : autoFeeEnabled,
        flatFee: Number(autoFeeFlat || 0),
        percentFee: Number(autoFeePercent || 0),
        autoApplyToNewServices: autoFeeApplyNew,
        applyToAllShops: isSuperAdmin && autoFeeApplyAllShops,
        applyToExistingServices: applyToExisting,
        convertDynamicServices: autoFeeConvertDynamic,
      };
      const res = await fetch(apiUrl('/api/admin/services/auto-fee-config'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        updatedServicesCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save automatic service fee rule.');
        return;
      }
      if (applyToExisting) setAutoFeeEnabled(true);
      setNoticeMsg(
        applyToExisting
          ? lang === 'hi'
            ? `ऑटोमैटिक सर्विस फीस सेव होकर ${data.updatedServicesCount ?? 0} सेवाओं पर लागू हो गई!`
            : `Automatic service fee saved & applied to ${data.updatedServicesCount ?? 0} services!`
          : lang === 'hi'
          ? 'ऑटोमैटिक सर्विस फीस नियम सेव हो गया।'
          : 'Automatic service fee rule saved.'
      );
      onPublicDataChanged();
      await loadAll();
    } finally {
      setSavingAutoFee(false);
    }
  }

  function applyAutoFeeToRequestDraft(req: ServiceRequestItem) {
    const rawBase = parseFloat(String(quoteDrafts[req.id] || '0'));
    const baseVal = Number.isFinite(rawBase) && rawBase > 0 ? rawBase : 0;
    const flat = Math.max(0, Number(autoFeeFlat || 0) || 0);
    const pct = Math.max(0, Math.min(100, Number(autoFeePercent || 0) || 0));
    const serviceFee = Math.round((flat + (baseVal * pct) / 100) * 100) / 100;
    const total = Math.round((baseVal + serviceFee) * 100) / 100;
    setQuoteDrafts((prev) => ({ ...prev, [req.id]: String(total) }));
    setQuoteBreakdownDrafts((prev) => ({
      ...prev,
      [req.id]: { baseAmount: baseVal, serviceFeeAmount: serviceFee },
    }));
  }

  function startNewServiceForm() {
    setEditingServiceId(null);
    setSvcTitle('');
    setSvcTitleHi('');
    setSvcCategory('Custom Service');
    setSvcDescription('');
    setSvcPricingMode('quote_later');
    setSvcBasePrice('0');
    setSvcFeeFlat(autoFeeEnabled && autoFeeApplyNew ? autoFeeFlat : '0');
    setSvcFeePercent(autoFeeEnabled && autoFeeApplyNew ? autoFeePercent : '0');
    setSvcAutoSourceFieldId('');
    setSvcAllowGuestSubmit(true);
    setSvcAiGenerated(false);
    setSvcSourceUrl('');
    setSvcIntegration(DEFAULT_INTEGRATION);
    setSvcIntegrationOpen(false);
    setSvcActive(true);
    setSvcSlug('');
    setSvcUnlisted(false);
    setSvcApplyAllShops(false);
    setSvcFields([
      {
        id: 'applicant_name',
        label: 'Applicant Full Name',
        labelHi: 'आवेदक का नाम',
        type: 'text',
        required: true,
      },
      {
        id: 'mobile',
        label: 'Mobile Number',
        labelHi: 'मोबाइल नंबर',
        type: 'tel',
        required: true,
      },
      {
        id: 'document_upload',
        label: 'Supporting Document (PDF / Photo)',
        labelHi: 'संलग्न दस्तावेज़',
        type: 'file',
        required: false,
      },
    ]);
    setBuilderOpen(true);
  }

  function startEditService(svc: DigitalServiceItem) {
    setEditingServiceId(svc.id);
    setSvcTitle(svc.title);
    setSvcTitleHi(svc.titleHi || '');
    setSvcCategory(svc.category);
    setSvcDescription(svc.description);
    setSvcPricingMode(svc.pricingMode);
    setSvcBasePrice(String(svc.basePrice ?? 0));
    setSvcFeeFlat(String(svc.serviceFeeFlat ?? 0));
    setSvcFeePercent(String(svc.serviceFeePercent ?? 0));
    setSvcAutoSourceFieldId(svc.autoFeeSourceFieldId || '');
    setSvcAllowGuestSubmit(svc.allowGuestSubmit !== false);
    setSvcAiGenerated(Boolean(svc.aiGenerated));
    setSvcSourceUrl(svc.sourceUrl || '');
    setSvcIntegration({
      ...DEFAULT_INTEGRATION,
      ...(svc.integrations || {}),
    });
    setSvcIntegrationOpen(Boolean(svc.integrations?.webhookEnabled));
    setSvcActive(svc.active);
    setSvcSlug(svc.slug || '');
    setSvcUnlisted(Boolean(svc.unlisted));
    setSvcApplyAllShops(false);
    setSvcFields(svc.fields.map((f) => ({ ...f, options: f.options ? [...f.options] : [] })));
    setBuilderOpen(true);
  }

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'pf_ai_form_builder_settings_v1',
        JSON.stringify({
          language: aiFormLang,
          includeContactFields: aiIncludeContact,
          includeDocumentUploads: aiIncludeDocs,
          detailedSections: aiDetailedSections,
          defaultPricingMode: aiDefaultPricing,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [aiFormLang, aiIncludeContact, aiIncludeDocs, aiDetailedSections, aiDefaultPricing]);

  async function handleAiReferenceFileChange(file: File | null) {
    if (!file) return;
    setExtractingAiFile(true);
    setErrorMsg('');
    try {
      const extracted = await extractFormSourceFromFile(file);
      if (
        !extracted.extractedText &&
        extracted.images.length === 0 &&
        !extracted.documentBase64
      ) {
        setErrorMsg(
          lang === 'hi'
            ? 'इस फाइल से कोई डेटा पढ़ा नहीं जा सका। कृपया PDF, फोटो, DOCX या TXT फाइल चुनें।'
            : 'Could not read content from that file. Please upload a PDF, image, DOCX, or TXT file.'
        );
        return;
      }
      setAiRefSource(extracted);
      setNoticeMsg(
        lang === 'hi'
          ? `रेफरेंस फाइल तैयार है: ${extracted.filename} — अब "AI फॉर्म बनाएं" दबाएं।`
          : `Reference file ready: ${extracted.filename} — click Generate Form.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : lang === 'hi'
          ? 'फाइल प्रोसेस करने में समस्या आई।'
          : 'Failed to process reference file.'
      );
    } finally {
      setExtractingAiFile(false);
    }
  }

  async function handleAiGenerateForm() {
    if (!aiFormPrompt.trim() && !aiFormUrl.trim() && !aiRefSource) {
      setErrorMsg(
        lang === 'hi'
          ? 'AI फॉर्म बनाने के लिए विषय लिखें, लिंक डालें, या PDF/इमेज/डॉक्यूमेंट अपलोड करें।'
          : 'Enter a topic, paste a public link, or upload a PDF, image, or document to generate the form.'
      );
      return;
    }
    setGeneratingAiForm(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch(apiUrl('/api/admin/services/ai-generate-form'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt: aiFormPrompt.trim(),
          sourceUrl: aiFormUrl.trim(),
          language: aiFormLang,
          documentName: aiRefSource?.filename || undefined,
          documentText: aiRefSource?.extractedText || undefined,
          documentBase64: aiRefSource?.documentBase64 || undefined,
          referenceImages: aiRefSource?.images || [],
          builderSettings: {
            includeContactFields: aiIncludeContact,
            includeDocumentUploads: aiIncludeDocs,
            detailedSections: aiDetailedSections,
            defaultPricingMode: aiDefaultPricing || undefined,
          },
        }),
      });
      const data = (await res.json()) as {
        draft?: {
          title?: string;
          titleHi?: string;
          category?: string;
          description?: string;
          pricingMode?: 'free' | 'fixed' | 'auto_plus_fee' | 'quote_later';
          basePrice?: number;
          fields?: ServiceFormField[];
          sourceUrl?: string;
        };
        error?: string;
      };
      if (!res.ok || !data.draft) {
        setErrorMsg(data.error || 'AI Form Builder failed.');
        return;
      }
      if (!builderOpen) {
        setEditingServiceId(null);
        setBuilderOpen(true);
      }
      setSvcTitle(data.draft.title || 'AI Form');
      setSvcTitleHi(data.draft.titleHi || '');
      setSvcCategory(data.draft.category || 'Application Form');
      setSvcDescription(data.draft.description || '');
      if (data.draft.pricingMode) setSvcPricingMode(data.draft.pricingMode);
      setSvcBasePrice(String(data.draft.basePrice ?? 0));
      if (Array.isArray(data.draft.fields) && data.draft.fields.length > 0) {
        setSvcFields(
          data.draft.fields.map((f) => ({
            ...f,
            options: f.options ? [...f.options] : [],
          }))
        );
      }
      setSvcAiGenerated(true);
      setSvcSourceUrl(data.draft.sourceUrl || aiFormUrl.trim());
      if (!svcSlug.trim() && data.draft.title) {
        setSvcSlug(normalizeShareSlug(data.draft.title));
      }
      setNoticeMsg(
        lang === 'hi'
          ? 'AI ने पूरा फॉर्म तैयार कर दिया है — जांच कर के "सेवा सेव करें" पर क्लिक करें!'
          : 'AI generated the form fields — review and click Save Service!'
      );
    } finally {
      setGeneratingAiForm(false);
    }
  }

  async function handleCloneUrlAndLinkAutomation() {
    const cleanUrl = aiFormUrl.trim();
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया उस वेबसाइट का सही http:// या https:// लिंक डालें जिसका फॉर्म कॉपी करना है।'
          : 'Enter a valid http:// or https:// website URL to copy its live form.'
      );
      return;
    }
    setCloningUrlToForm(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch(apiUrl('/api/admin/form-automation/clone-website'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          portalUrl: cleanUrl,
          name: aiFormPrompt.trim() || undefined,
          createCustomerForm: true,
          shopId: effectiveShopId || undefined,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        clonedFieldCount?: number;
        service?: DigitalServiceItem;
        serviceShareUrl?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not copy form from that website URL.');
        return;
      }
      if (data.serviceShareUrl) {
        const shareFull = `${window.location.origin}${getAppBasePath()}${data.serviceShareUrl}`;
        try {
          await navigator.clipboard.writeText(shareFull);
        } catch {
          // ignore clipboard permission failure
        }
      }
      onPublicDataChanged();
      await loadAll();
      setNoticeMsg(
        lang === 'hi'
          ? `वेबसाइट से ${data.clonedFieldCount ?? 0} फ़ील्ड कॉपी होकर कस्टमर फॉर्म + Auto-Fill टेम्पलेट तैयार हो गया!${
              data.serviceShareUrl ? ` शेयर लिंक: ${data.serviceShareUrl}` : ''
            }`
          : `Copied ${data.clonedFieldCount ?? 0} fields from website! Customer form & Auto-Fill template created.${
              data.serviceShareUrl ? ` Share link copied: ${data.serviceShareUrl}` : ''
            }`
      );
    } finally {
      setCloningUrlToForm(false);
    }
  }

  async function handleTestServiceWebhook() {
    if (!editingServiceId) {
      setErrorMsg(
        lang === 'hi'
          ? 'Webhook टेस्ट करने के लिए पहले फॉर्म सेव करें।'
          : 'Save the form first, then edit it to run Test Webhook.'
      );
      return;
    }
    setTestingWebhook(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch(apiUrl(`/api/admin/services/${editingServiceId}/test-webhook`), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        log?: { statusCode?: number; error?: string };
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error || 'Webhook test failed.');
        return;
      }
      if (data.ok) {
        setNoticeMsg(
          lang === 'hi'
            ? `Webhook कनेक्शन सफल! रिस्पॉन्स कोड: ${data.log?.statusCode || 200}`
            : `Test Webhook succeeded (HTTP ${data.log?.statusCode || 200}).`
        );
      } else {
        setErrorMsg(data.log?.error || 'Webhook test returned an error response.');
      }
    } finally {
      setTestingWebhook(false);
    }
  }

  async function handleSaveService(e: React.FormEvent) {
    e.preventDefault();
    if (!svcTitle.trim()) {
      setErrorMsg(lang === 'hi' ? 'सेवा का नाम आवश्यक है।' : 'Service title is required.');
      return;
    }
    const cleanFields = svcFields
      .filter((f) => f.label.trim().length > 0)
      .map((f, idx) => ({
        ...f,
        id: f.id.trim() || `field_${idx + 1}`,
        label: f.label.trim(),
        labelHi: f.labelHi?.trim() || undefined,
        placeholder: f.placeholder?.trim() || undefined,
        helpText: f.helpText?.trim() || undefined,
        options:
          f.type === 'select' || f.type === 'radio' || f.type === 'checkbox'
            ? (f.options || []).map((o) => o.trim()).filter(Boolean)
            : undefined,
      }));
    if (cleanFields.length === 0) {
      setErrorMsg(
        lang === 'hi'
          ? 'कम से कम 1 फॉर्म फ़ील्ड जोड़ें।'
          : 'Add at least one non-empty form field.'
      );
      return;
    }

    setSavingService(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const payload = {
        shopId: effectiveShopId,
        title: svcTitle.trim(),
        titleHi: svcTitleHi.trim() || undefined,
        category: svcCategory.trim() || 'Custom Service',
        description: svcDescription.trim(),
        pricingMode: svcPricingMode,
        basePrice: Number(svcBasePrice || 0),
        serviceFeeFlat: Number(svcFeeFlat || 0),
        serviceFeePercent: Number(svcFeePercent || 0),
        autoFeeSourceFieldId:
          svcPricingMode === 'auto_plus_fee'
            ? svcAutoSourceFieldId ||
              cleanFields.find((f) => f.id === 'stamp_value')?.id ||
              cleanFields.find((f) => f.type === 'number')?.id ||
              undefined
            : undefined,
        allowGuestSubmit: svcAllowGuestSubmit,
        aiGenerated: svcAiGenerated || undefined,
        sourceUrl: svcSourceUrl.trim() || undefined,
        integrations: svcIntegration,
        slug: normalizeShareSlug(svcSlug) || undefined,
        unlisted: svcUnlisted,
        active: svcActive,
        applyToAllShops: svcApplyAllShops,
        fields: cleanFields,
      };
      const url = editingServiceId
        ? `/api/admin/services/${editingServiceId}`
        : '/api/admin/services';
      const method = editingServiceId ? 'PUT' : 'POST';
      const res = await fetch(apiUrl(url), {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save service.');
        return;
      }
      setBuilderOpen(false);
      setEditingServiceId(null);
      setNoticeMsg(
        lang === 'hi'
          ? 'सेवा व एप्लिकेशन फॉर्म सफलतापूर्वक सेव हो गया।'
          : 'Service & application form template saved.'
      );
      onPublicDataChanged();
      await loadAll();
    } finally {
      setSavingService(false);
    }
  }

  async function handleToggleServiceActive(svc: DigitalServiceItem) {
    const res = await fetch(apiUrl(`/api/admin/services/${svc.id}`), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ active: !svc.active }),
    });
    if (res.ok) {
      onPublicDataChanged();
      await loadAll();
    }
  }

  async function handleDeleteService(id: string) {
    const res = await fetch(apiUrl(`/api/admin/services/${id}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      onPublicDataChanged();
      await loadAll();
    }
  }

  function handleExportServiceJson(svc: DigitalServiceItem) {
    const exportPayload = {
      format: 'printflow-service-form-v1',
      exportedAt: new Date().toISOString(),
      service: {
        code: svc.code,
        title: svc.title,
        titleHi: svc.titleHi || undefined,
        category: svc.category,
        description: svc.description,
        pricingMode: svc.pricingMode,
        basePrice: svc.basePrice,
        serviceFeeFlat: svc.serviceFeeFlat || 0,
        serviceFeePercent: svc.serviceFeePercent || 0,
        autoFeeSourceFieldId: svc.autoFeeSourceFieldId || undefined,
        allowGuestSubmit: svc.allowGuestSubmit !== false,
        aiGenerated: svc.aiGenerated || undefined,
        sourceUrl: svc.sourceUrl || undefined,
        slug: svc.slug || undefined,
        unlisted: Boolean(svc.unlisted),
        active: svc.active,
        fields: svc.fields,
      },
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (svc.code || svc.title || 'form').replace(/[^a-zA-Z0-9_-]+/g, '-');
    a.href = url;
    a.download = `${safeName}-form.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setNoticeMsg(
      lang === 'hi'
        ? `${svc.title} की JSON फाइल डाउनलोड हो गई — इसे cPanel एडमिन पैनल में "Import Form JSON" से अपलोड करें।`
        : `${svc.title} exported as JSON — upload it on cPanel Admin Panel using "Import Form JSON".`
    );
  }

  async function handleImportServiceJsonFile(file: File | null) {
    if (!file) return;
    setSavingService(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      let items: Array<Record<string, unknown>> = [];
      if (Array.isArray(parsed)) {
        items = parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
      } else if (parsed && typeof parsed.service === 'object' && parsed.service) {
        items = [parsed.service as Record<string, unknown>];
      } else if (parsed && Array.isArray(parsed.services)) {
        items = parsed.services.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
      } else if (parsed && typeof parsed.title === 'string' && Array.isArray(parsed.fields)) {
        items = [parsed];
      }

      if (items.length === 0) {
        setErrorMsg(
          lang === 'hi'
            ? 'अमान्य JSON फाइल। कृपया PrintFlow फॉर्म Export JSON या Backup फाइल चुनें।'
            : 'Invalid JSON file. Choose a PrintFlow exported form JSON or backup file.'
        );
        return;
      }

      let importedCount = 0;
      const createdServices: DigitalServiceItem[] = [];
      let lastImportError = '';
      for (const item of items) {
        if (typeof item.title !== 'string' || !Array.isArray(item.fields) || item.fields.length === 0) {
          continue;
        }
        const res = await fetch(apiUrl('/api/admin/services'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          cache: 'no-store',
          body: JSON.stringify({
            shopId: effectiveShopId,
            code: typeof item.code === 'string' ? item.code : undefined,
            title: item.title,
            titleHi: typeof item.titleHi === 'string' ? item.titleHi : undefined,
            category: typeof item.category === 'string' ? item.category : 'Custom Service',
            description: typeof item.description === 'string' ? item.description : '',
            pricingMode: item.pricingMode || 'quote_later',
            basePrice: Number(item.basePrice || 0),
            serviceFeeFlat: Number(item.serviceFeeFlat || 0),
            serviceFeePercent: Number(item.serviceFeePercent || 0),
            autoFeeSourceFieldId:
              typeof item.autoFeeSourceFieldId === 'string' ? item.autoFeeSourceFieldId : undefined,
            allowGuestSubmit: item.allowGuestSubmit !== false,
            aiGenerated: Boolean(item.aiGenerated),
            sourceUrl: typeof item.sourceUrl === 'string' ? item.sourceUrl : undefined,
            slug: typeof item.slug === 'string' ? item.slug : undefined,
            unlisted: Boolean(item.unlisted),
            active: item.active !== false,
            fields: item.fields,
          }),
        });
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          lastImportError =
            lang === 'hi'
              ? 'सर्वर API ने JSON की जगह HTML/अमान्य जवाब दिया — कृपया cPanel पर नया api/index.php व .htaccess अपलोड करें।'
              : 'Server returned HTML/non-JSON instead of saving the form — ensure latest api/index.php & .htaccess are uploaded on cPanel.';
          continue;
        }
        let parsedResp: { service?: DigitalServiceItem; error?: string } | null = null;
        try {
          parsedResp = (await res.json()) as { service?: DigitalServiceItem; error?: string };
        } catch {
          parsedResp = null;
        }
        if (res.ok && parsedResp?.service?.id) {
          importedCount++;
          createdServices.push(parsedResp.service);
        } else {
          lastImportError =
            parsedResp?.error ||
            (lang === 'hi'
              ? `सर्वर त्रुटि (HTTP ${res.status}): फॉर्म सेव नहीं हो सका।`
              : `Server error (HTTP ${res.status}): could not save imported form.`);
        }
      }

      if (importedCount === 0) {
        setErrorMsg(
          lastImportError ||
            (lang === 'hi'
              ? 'JSON से कोई वैध फॉर्म इम्पोर्ट नहीं हो सका।'
              : 'Could not import any valid service form from the selected JSON.')
        );
        return;
      }

      setServices((prev) => {
        const existingIds = new Set(prev.map((s) => s.id));
        const additions = createdServices.filter((s) => !existingIds.has(s.id));
        return [...prev, ...additions];
      });
      const hasUnlisted = createdServices.some((s) => Boolean(s.unlisted));
      setNoticeMsg(
        lang === 'hi'
          ? `${importedCount} फॉर्म सफलतापूर्वक इम्पोर्ट व सेव हो गया!${
              hasUnlisted ? ' (यह फॉर्म डायरेक्ट शेयर लिंक मोड पर है — मुख्य वेबसाइट पर नहीं दिखेगा)' : ''
            }`
          : `Imported & saved ${importedCount} form(s) successfully!${
              hasUnlisted ? ' (Direct Share Link Only — hidden from main website)' : ''
            }`
      );
      onPublicDataChanged();
      await loadAll();
    } catch {
      setErrorMsg(
        lang === 'hi'
          ? 'JSON फाइल पढ़ी नहीं जा सकी।'
          : 'Failed to read or parse JSON file.'
      );
    } finally {
      setSavingService(false);
    }
  }

  function getServiceSharePath(svc: DigitalServiceItem): string {
    const slug = (svc.slug || svc.code || svc.id).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    return `${getAppBasePath()}/${slug}`;
  }

  async function handleCopyServiceLink(svc: DigitalServiceItem) {
    const fullUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${getServiceSharePath(svc)}`
        : getServiceSharePath(svc);
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedServiceId(svc.id);
      window.setTimeout(() => setCopiedServiceId((prev) => (prev === svc.id ? null : prev)), 2000);
      setNoticeMsg(
        lang === 'hi'
          ? `डायरेक्ट फॉर्म लिंक कॉपी हो गया: ${fullUrl}`
          : `Direct form link copied: ${fullUrl}`
      );
    } catch {
      setNoticeMsg(fullUrl);
    }
  }

  function moveField(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= svcFields.length) return;
    setSvcFields((prev) => {
      const next = [...prev];
      const temp = next[idx];
      next[idx] = next[target];
      next[target] = temp;
      return next;
    });
  }

  function duplicateField(idx: number) {
    setSvcFields((prev) => {
      const src = prev[idx];
      if (!src) return prev;
      const copy: ServiceFormField = {
        ...src,
        id: `${src.id}_copy_${Date.now().toString(36).slice(-4)}`,
        options: src.options ? [...src.options] : [],
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  }

  const filteredRequests = requests.filter((r) => {
    if (filterServiceId && r.serviceId !== filterServiceId) return false;
    const q = reqSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      r.requestCode.toLowerCase().includes(q) ||
      r.customerName.toLowerCase().includes(q) ||
      r.customerPhone.toLowerCase().includes(q) ||
      r.serviceTitle.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Sub-navigation for Requests, Posts, Form Builder, Marquee Notices, and Ads */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl">
          <button
            type="button"
            onClick={() => setSubView('requests')}
            className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
              subView === 'requests' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {lang === 'hi' ? 'ग्राहक आवेदन व पेमेंट' : 'Submissions & Fee'} ({requests.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('posts')}
            className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
              subView === 'posts' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {lang === 'hi' ? 'पोस्ट व AI राइटर' : 'Posts & AI Writer'}
          </button>
          <button
            type="button"
            onClick={() => setSubView('builder')}
            className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
              subView === 'builder' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {lang === 'hi' ? 'AI व मैनुअल फॉर्म बिल्डर' : 'AI & Form Builder'} ({services.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('notices')}
            className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
              subView === 'notices' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {lang === 'hi' ? 'पोर्टल फ़्लैश सूचना' : 'Portal Marquee'} ({announcements.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('ads')}
            className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
              subView === 'ads' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {lang === 'hi' ? 'AdSense व विज्ञापन' : 'AdSense & Ads'}
          </button>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadAll()}
          className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {/* VIEW 1: Customer Service Requests Queue */}
      {subView === 'requests' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {lang === 'hi'
                  ? 'फॉर्म सबमिशन, पेमेंट निर्णय व सेवा अनुरोध'
                  : 'Form Submissions, Payment Decisions & Service Queue'}
              </h2>
              <p className="text-xs text-slate-500">
                {lang === 'hi'
                  ? 'सबमिशन के बाद तय करें कि शुल्क लेना है या फ्री रखना है, एक्सटर्नल DB सिंक देखें और CSV/JSON डाउनलोड करें।'
                  : 'Decide after submission whether to charge payment or waive fee, verify external DB sync, or export data.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={exportingFormat !== null || requests.length === 0}
                onClick={() => void handleExportRequests('csv')}
                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-emerald-700" />
                <span>{exportingFormat === 'csv' ? 'Exporting...' : 'Export CSV'}</span>
              </button>
              <button
                type="button"
                disabled={exportingFormat !== null || requests.length === 0}
                onClick={() => void handleExportRequests('json')}
                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-blue-700" />
                <span>{exportingFormat === 'json' ? 'Exporting...' : 'Export JSON'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              type="text"
              value={reqSearch}
              onChange={(e) => setReqSearch(e.target.value)}
              placeholder={
                lang === 'hi'
                  ? 'कोड (SR-...), नाम, मोबाइल या फॉर्म खोजें...'
                  : 'Search code (SR-...), name, phone or form...'
              }
              className="sm:col-span-7 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
            />
            <select
              value={filterServiceId}
              onChange={(e) => setFilterServiceId(e.target.value)}
              className="sm:col-span-5 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
            >
              <option value="">{lang === 'hi' ? 'सभी फॉर्म व सेवाएं' : 'All Forms & Services'}</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </div>

          {filteredRequests.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              {lang === 'hi'
                ? 'इस फ़िल्टर में कोई आवेदन नहीं मिला।'
                : 'No form submissions match this filter.'}
            </p>
          ) : (
            <div className="space-y-4">
              {filteredRequests.map((req) => {
                const isSaving = savingReqId === req.id;
                const latestWebhookLog = req.integrationLogs?.[0];
                const svcMeta = services.find((s) => s.id === req.serviceId);
                return (
                  <div
                    key={req.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-mono text-slate-500">
                          {req.requestCode} · {req.shopName} · {req.customerName} (
                          {req.customerPhone})
                          {req.isGuestSubmission ? ' · Guest' : ''}
                          {req.sourcePostId ? ' · Via Post' : ''}
                        </p>
                        <h3 className="mt-0.5 text-sm font-bold text-slate-900">
                          {req.serviceTitle}
                        </h3>
                        <p className="text-xs font-medium text-blue-700">
                          {getServiceRequestStatusLabel(req.status, lang)} ·{' '}
                          <span
                            className={
                              req.paymentStatus === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                            }
                          >
                            {req.paymentWaived
                              ? lang === 'hi'
                                ? 'शुल्क माफ़ (Free)'
                                : 'Fee Waived (Free)'
                              : req.paymentStatus === 'paid'
                              ? `Paid (${req.utrNumber || 'PAID'})`
                              : req.quotedAmount && req.quotedAmount > 0
                              ? `Payment Pending (₹${req.quotedAmount})`
                              : lang === 'hi'
                              ? 'पेमेंट निर्णय बाकी'
                              : 'Awaiting Fee Decision'}
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap justify-end">
                        {onOpenFormAutomation && (
                          <button
                            type="button"
                            onClick={() => onOpenFormAutomation(req)}
                            className="min-h-[30px] inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100 cursor-pointer whitespace-nowrap shrink-0"
                            title={
                              lang === 'hi'
                                ? 'इस ग्राहक के डेटा को उसी वेबसाइट पर ऑटो-फिल करें'
                                : 'Open website Auto-Fill with this customer submission'
                            }
                          >
                            <Bot className="w-3.5 h-3.5" />
                            <span>{lang === 'hi' ? 'Auto-Fill Website' : 'Auto-Fill Website'}</span>
                          </button>
                        )}
                        {(latestWebhookLog || svcMeta?.integrations?.webhookEnabled) && (
                          <button
                            type="button"
                            disabled={retryingReqId === req.id}
                            onClick={() => void handleRetryWebhook(req.id)}
                            className={`min-h-[30px] inline-flex items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                              latestWebhookLog?.ok
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-amber-200 bg-amber-50 text-amber-800'
                            }`}
                            title={
                              latestWebhookLog
                                ? `${latestWebhookLog.target} (${latestWebhookLog.statusCode || latestWebhookLog.message || ''})`
                                : 'Sync to external DB'
                            }
                          >
                            <Database className="w-3 h-3" />
                            <span>
                              {retryingReqId === req.id
                                ? 'Syncing...'
                                : latestWebhookLog?.ok
                                ? 'DB Synced · Retry'
                                : 'Retry DB Sync'}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteServiceRequest(req.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          title="Delete request"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Form Data */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs bg-white rounded-lg border border-slate-200 p-3">
                      {Object.entries(req.formValues || {}).map(([k, v]) =>
                        v ? (
                          <div key={k}>
                            <span className="text-slate-500">{k}: </span>
                            <span className="font-medium text-slate-900">{v}</span>
                          </div>
                        ) : null
                      )}
                    </div>

                    {/* Customer Uploaded Attachments */}
                    {req.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 text-xs">
                        {req.attachments.map((att) => (
                          <a
                            key={att.id}
                            href={apiUrl(
                              `/api/service-requests/${req.id}/attachment/${att.id}?token=${encodeURIComponent(
                                token
                              )}`
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-blue-700 hover:border-blue-400"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>
                              {att.fieldLabel}: {att.originalFilename}
                            </span>
                          </a>
                        ))}
                      </div>
                    )}

                    {/* Pricing Decision, Status & Admin Note Controls */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-2 border-t border-slate-200">
                      <div className="sm:col-span-3">
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="block text-[11px] font-medium text-slate-600">
                            {lang === 'hi' ? 'सेवा शुल्क (₹)' : 'Quoted Fee (₹)'}
                          </label>
                          {(Number(autoFeeFlat) > 0 || Number(autoFeePercent) > 0) && (
                            <button
                              type="button"
                              onClick={() => applyAutoFeeToRequestDraft(req)}
                              className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                              title={
                                lang === 'hi'
                                  ? 'बेस राशि में ऑटो सर्विस फीस जोड़ें'
                                  : 'Add shop automatic service fee on top of entered amount'
                              }
                            >
                              + Auto Fee
                            </button>
                          )}
                        </div>
                        <input
                          type="number"
                          min={0}
                          step="1"
                          value={quoteDrafts[req.id] ?? ''}
                          onChange={(e) => {
                            setQuoteDrafts((prev) => ({ ...prev, [req.id]: e.target.value }));
                            setQuoteBreakdownDrafts((prev) => ({ ...prev, [req.id]: undefined }));
                          }}
                          placeholder="e.g. 150"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-mono text-slate-900"
                        />
                        {req.serviceFeeAmount !== undefined && req.serviceFeeAmount > 0 && (
                          <p className="mt-0.5 text-[10px] text-slate-500 font-mono">
                            Base ₹{Number(req.baseAmount || 0).toFixed(0)} + Fee ₹
                            {req.serviceFeeAmount.toFixed(0)}
                          </p>
                        )}
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          {lang === 'hi' ? 'आवेदन स्थिति' : 'Status'}
                        </label>
                        <select
                          value={statusDrafts[req.id] || req.status}
                          onChange={(e) =>
                            setStatusDrafts((prev) => ({
                              ...prev,
                              [req.id]: e.target.value as ServiceRequestStatus,
                            }))
                          }
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
                        >
                          {REQUEST_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {getServiceRequestStatusLabel(st, lang)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          {lang === 'hi' ? 'ग्राहक को नोट' : 'Note for Customer'}
                        </label>
                        <input
                          type="text"
                          value={noteDrafts[req.id] ?? ''}
                          onChange={(e) =>
                            setNoteDrafts((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          placeholder={lang === 'hi' ? 'जैसे: स्टाम्प तैयार है...' : 'e.g. Ready at counter...'}
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                        />
                      </div>

                      <div className="sm:col-span-3 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleSaveServiceRequest(req)}
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          {isSaving ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          <span>{lang === 'hi' ? 'सेव करें' : 'Save'}</span>
                        </button>
                      </div>

                      {/* Admin / Shop Owner Payment Decision Bar */}
                      <div className="sm:col-span-12 flex flex-wrap items-center gap-2 pt-1 text-xs">
                        <span className="text-[11px] font-semibold text-slate-600">
                          {lang === 'hi' ? 'पेमेंट निर्णय:' : 'Payment Decision:'}
                        </span>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            void handleSaveServiceRequest(req, { decision: 'charge_payment' })
                          }
                          className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-blue-600 bg-blue-50 px-2.5 font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <span>
                            {lang === 'hi' ? 'पेमेंट रिक्वेस्ट भेजें (₹)' : 'Request Payment (₹)'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            void handleSaveServiceRequest(req, { decision: 'waive_free' })
                          }
                          className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-emerald-600 bg-emerald-50 px-2.5 font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <span>{lang === 'hi' ? 'फ्री करें / शुल्क माफ़' : 'Mark Free / Waive Fee'}</span>
                        </button>
                        {req.paymentStatus !== 'paid' && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleSaveServiceRequest(req, { markPaid: true })}
                            className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                            <span>{lang === 'hi' ? 'कैश पेड' : 'Mark Cash Paid'}</span>
                          </button>
                        )}
                        {req.status !== 'rejected' && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleSaveServiceRequest(req, { decision: 'reject' })}
                            className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 font-semibold text-red-700 hover:bg-red-50 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <span>{lang === 'hi' ? 'अस्वीकार (Reject)' : 'Reject'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Customer Profile Result Upload (Certificates / Receipts / PDFs) + Send to Free Auto-Print */}
                    <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5 text-xs">
                      {(() => {
                        const uploadedResults = [
                          ...(req.resultAttachments || []),
                          ...(req.resultAttachment ? [req.resultAttachment] : []),
                        ].filter((doc, i, arr) => arr.findIndex((d) => d.id === doc.id) === i);
                        if (uploadedResults.length === 0) return null;
                        return (
                          <div className="flex flex-wrap gap-2 pb-2 border-b border-slate-100">
                            {uploadedResults.map((doc) => (
                              <div
                                key={doc.id}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-900"
                              >
                                <span className="font-bold text-[10px] uppercase">
                                  {doc.fieldLabel || 'Output'}
                                </span>
                                <span className="font-mono truncate max-w-[140px]">
                                  {doc.originalFilename}
                                </span>
                                <a
                                  href={apiUrl(
                                    `/api/service-requests/${req.id}/attachment/${doc.id}?token=${encodeURIComponent(
                                      token
                                    )}`
                                  )}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-blue-700 font-semibold hover:underline ml-1"
                                >
                                  {lang === 'hi' ? 'देखें' : 'View'}
                                </a>
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void handleDeleteResultAttachment(req.id, doc.id)}
                                  className="text-red-500 hover:text-red-700 ml-1 cursor-pointer"
                                  title="Delete document"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        );
                      })()}

                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={resultDocLabels[req.id] || 'Certificate / प्रमाणपत्र'}
                            onChange={(e) =>
                              setResultDocLabels((prev) => ({
                                ...prev,
                                [req.id]: e.target.value,
                              }))
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-800"
                            title={lang === 'hi' ? 'दस्तावेज़ का प्रकार' : 'Document Type'}
                          >
                            <option value="Certificate / प्रमाणपत्र">
                              {lang === 'hi' ? 'प्रमाणपत्र (Certificate)' : 'Certificate'}
                            </option>
                            <option value="Receipt / रसीद">
                              {lang === 'hi' ? 'रसीद (Receipt)' : 'Receipt'}
                            </option>
                            <option value="Final PDF / फॉर्म">
                              {lang === 'hi' ? 'तैयार PDF / फॉर्म' : 'Final PDF / Form'}
                            </option>
                            <option value="e-Stamp Paper">e-Stamp Paper</option>
                          </select>

                          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 cursor-pointer hover:border-blue-500">
                            <Upload className="w-3.5 h-3.5 text-blue-600" />
                            <span className="truncate max-w-[170px]">
                              {resultFiles[req.id]?.name ||
                                (lang === 'hi'
                                  ? 'ग्राहक प्रोफाइल हेतु PDF/फाइल चुनें'
                                  : 'Choose PDF / Receipt / Cert')}
                            </span>
                            <input
                              type="file"
                              className="hidden"
                              accept=".pdf,.jpg,.jpeg,.png,.webp"
                              onChange={(e) => {
                                const picked = e.target.files?.[0] || null;
                                setResultFiles((prev) => ({ ...prev, [req.id]: picked }));
                              }}
                            />
                          </label>

                          <label className="inline-flex items-center gap-1 text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={resultMarkCompleted[req.id] !== false}
                              onChange={(e) =>
                                setResultMarkCompleted((prev) => ({
                                  ...prev,
                                  [req.id]: e.target.checked,
                                }))
                              }
                            />
                            <span>
                              {lang === 'hi' ? 'सेवा पूर्ण (Completed) करें' : 'Mark Completed'}
                            </span>
                          </label>

                          <label className="inline-flex items-center gap-1 text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(resultSendPrint[req.id])}
                              onChange={(e) =>
                                setResultSendPrint((prev) => ({ ...prev, [req.id]: e.target.checked }))
                              }
                            />
                            <Printer className="w-3.5 h-3.5 text-blue-600" />
                            <span>
                              {lang === 'hi' ? 'ऑटो-प्रिंट भेजें' : 'Auto-Print'}
                            </span>
                          </label>

                          {resultSendPrint[req.id] && (
                            <select
                              value={resultColorMode[req.id] || 'color'}
                              onChange={(e) =>
                                setResultColorMode((prev) => ({
                                  ...prev,
                                  [req.id]: e.target.value as 'color' | 'bw',
                                }))
                              }
                              className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                            >
                              <option value="color">Color</option>
                              <option value="bw">B&amp;W</option>
                            </select>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isSaving || !resultFiles[req.id]}
                          onClick={() => void handleUploadRequestResult(req)}
                          className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>
                            {lang === 'hi' ? 'प्रोफाइल में अपलोड करें' : 'Upload to Profile'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: Services & Dynamic Application Form Builder */}
      {subView === 'builder' && (
        <div className="space-y-5">
          {/* Shop-Wide Automatic Service Fee Rule */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {lang === 'hi'
                    ? 'ऑटोमैटिक सर्विस फीस सेटिंग (Shop / Admin Auto Fee)'
                    : 'Automatic Service Fee Rule (Shop / Admin)'}
                </h2>
                <p className="text-xs text-slate-500">
                  {lang === 'hi'
                    ? 'यहाँ सेट करें कि हर सेवा (जैसे e-Stamp, PAN, आय/जाति/निवास) पर ग्राहक से कितनी सर्विस फीस अपने आप जुड़े।'
                    : 'Configure a flat (₹) and/or percentage (%) service fee to automatically add onto services and e-Stamp requests.'}
                </p>
              </div>
              <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoFeeEnabled}
                  onChange={(e) => setAutoFeeEnabled(e.target.checked)}
                />
                <span>{lang === 'hi' ? 'ऑटो सर्विस फीस चालू करें' : 'Enable Auto Service Fee'}</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs">
              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700 mb-1">
                  {lang === 'hi' ? 'फ्लैट सर्विस फीस (₹)' : 'Flat Service Fee (₹)'}
                </label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={autoFeeFlat}
                  onChange={(e) => setAutoFeeFlat(e.target.value)}
                  placeholder="30"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-slate-900"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700 mb-1">
                  {lang === 'hi' ? 'प्रतिशत सर्विस फीस (%)' : 'Percentage Fee (%)'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={autoFeePercent}
                  onChange={(e) => setAutoFeePercent(e.target.value)}
                  placeholder="0"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-slate-900"
                />
              </div>

              <div className="sm:col-span-6 flex flex-wrap items-center gap-4 pb-2">
                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoFeeApplyNew}
                    onChange={(e) => setAutoFeeApplyNew(e.target.checked)}
                  />
                  <span>{lang === 'hi' ? 'नई सेवा में ऑटो लागू हो' : 'Auto-fill on new services'}</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoFeeConvertDynamic}
                    onChange={(e) => setAutoFeeConvertDynamic(e.target.checked)}
                  />
                  <span>
                    {lang === 'hi'
                      ? 'e-Stamp जैसी सेवाओं को भी ऑटो-कैलकुलेट करें'
                      : 'Enable auto-calc on e-Stamp / numeric forms'}
                  </span>
                </label>
                {isSuperAdmin && shops.length > 1 && (
                  <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoFeeApplyAllShops}
                      onChange={(e) => setAutoFeeApplyAllShops(e.target.checked)}
                    />
                    <span>{lang === 'hi' ? 'सभी शॉप्स पर लागू करें' : 'All Shops'}</span>
                  </label>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-[11px] font-mono text-slate-500">
                {lang === 'hi' ? 'उदाहरण (₹100 बेस पर):' : 'Preview on ₹100 base:'}{' '}
                <strong className="text-slate-900">
                  ₹100 + ₹
                  {(
                    (Number(autoFeeFlat || 0) || 0) +
                    (100 * (Number(autoFeePercent || 0) || 0)) / 100
                  ).toFixed(2)}{' '}
                  = ₹
                  {(
                    100 +
                    (Number(autoFeeFlat || 0) || 0) +
                    (100 * (Number(autoFeePercent || 0) || 0)) / 100
                  ).toFixed(2)}
                </strong>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingAutoFee}
                  onClick={() => void handleSaveAutoFeeRule(false)}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'नियम सेव करें' : 'Save Default Rule'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingAutoFee}
                  onClick={() => void handleSaveAutoFeeRule(true)}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  {savingAutoFee ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {lang === 'hi'
                      ? 'सभी मौजूदा सेवाओं पर लागू करें'
                      : 'Apply to All Existing Services'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* AI Form Builder Generator Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-blue-600 shrink-0" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {lang === 'hi'
                      ? 'AI ऑटो फॉर्म बिल्डर (Document, Image, PDF या Link से)'
                      : 'AI Auto Form Builder (From Document, Image, PDF or Link)'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {lang === 'hi'
                      ? 'फॉर्म की फोटो, PDF, Word (.docx), टेक्स्ट फाइल, लिंक या विषय दें — AI सभी फ़ील्ड अपने आप बना देगा।'
                      : 'Upload any PDF, form photo, Word (.docx), or text file — or enter a link/topic — AI extracts every field automatically.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <select
                  value={aiFormLang}
                  onChange={(e) => setAiFormLang(e.target.value as PortalPostLanguage)}
                  className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
                >
                  <option value="hi">{lang === 'hi' ? 'हिन्दी (Hindi)' : 'Hindi'}</option>
                  <option value="en">English</option>
                  <option value="bilingual">Hindi + English</option>
                </select>
                <button
                  type="button"
                  onClick={() => setAiBuilderSettingsOpen((v) => !v)}
                  className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                    aiBuilderSettingsOpen
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'बिल्डर सेटिंग' : 'Builder Settings'}</span>
                </button>
              </div>
            </div>

            {aiBuilderSettingsOpen && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <label className="inline-flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aiIncludeContact}
                      onChange={(e) => setAiIncludeContact(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>
                      {lang === 'hi'
                        ? 'नाम व मोबाइल फ़ील्ड ऑटो जोड़ें'
                        : 'Auto-include Name & Mobile'}
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aiIncludeDocs}
                      onChange={(e) => setAiIncludeDocs(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>
                      {lang === 'hi'
                        ? 'फोटो / ID अपलोड फ़ील्ड जोड़ें'
                        : 'Auto-include Document Uploads'}
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aiDetailedSections}
                      onChange={(e) => setAiDetailedSections(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>
                      {lang === 'hi'
                        ? 'सेक्शन हेडिंग्स के साथ बनाएं'
                        : 'Group with Section Headers'}
                    </span>
                  </label>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {lang === 'hi' ? 'डिफ़ॉल्ट शुल्क नियम' : 'Default Pricing Mode'}
                    </label>
                    <select
                      value={aiDefaultPricing}
                      onChange={(e) =>
                        setAiDefaultPricing(
                          e.target.value as '' | 'quote_later' | 'fixed' | 'auto_plus_fee' | 'free'
                        )
                      }
                      className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium text-slate-800"
                    >
                      <option value="">{lang === 'hi' ? 'AI खुद चुने' : 'AI Decides'}</option>
                      <option value="quote_later">
                        {lang === 'hi' ? 'सबमिट के बाद एडमिन तय करे' : 'Admin Quotes Later'}
                      </option>
                      <option value="fixed">{lang === 'hi' ? 'फिक्स शुल्क' : 'Fixed Fee'}</option>
                      <option value="auto_plus_fee">
                        {lang === 'hi' ? 'ऑटो सरकारी शुल्क + सर्विस चार्ज' : 'Auto Cost + Service Fee'}
                      </option>
                      <option value="free">{lang === 'hi' ? 'निःशुल्क (Free)' : 'Free'}</option>
                    </select>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  {lang === 'hi'
                    ? 'नोट: सर्वर की Gemini AI Key सुरक्षा कारणों से AI Studio के Settings > Secrets (या सर्वर .env) में ही सेव होती है।'
                    : 'Server AI credentials are managed securely via AI Studio Settings > Secrets (or your hosting .env).'}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={aiFormPrompt}
                onChange={(e) => setAiFormPrompt(e.target.value)}
                placeholder={
                  lang === 'hi'
                    ? 'विषय लिखें: जैसे स्कॉलरशिप फॉर्म, कोचिंग एडमिशन, या आधार अपडेट...'
                    : 'Topic / instructions (or upload PDF/photo below)...'
                }
                className="sm:col-span-5 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
              />
              <input
                type="url"
                value={aiFormUrl}
                onChange={(e) => setAiFormUrl(e.target.value)}
                placeholder="https://... (Optional link)"
                className="sm:col-span-3 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
              />
              <label className="sm:col-span-2 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-400 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap">
                {extractingAiFile ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                ) : (
                  <Upload className="w-3.5 h-3.5 text-blue-600" />
                )}
                <span>
                  {lang === 'hi' ? 'PDF / फोटो / डॉक' : 'PDF / Img / Doc'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.doc,.txt,.csv,.html,.htm,.md"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    void handleAiReferenceFileChange(f);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              <button
                type="button"
                disabled={generatingAiForm || extractingAiFile || cloningUrlToForm}
                onClick={() => void handleAiGenerateForm()}
                className="sm:col-span-2 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {generatingAiForm ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{lang === 'hi' ? 'AI फॉर्म बनाएं' : 'Generate Form'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2">
              <p className="text-[11px] text-indigo-950">
                {lang === 'hi'
                  ? 'बिना AI के भी ऊपर वेबसाइट URL डालकर सीधे उसके सारे फॉर्म फ़ील्ड कॉपी करें — कस्टमर फॉर्म + Auto-Fill टेम्पलेट दोनों एक क्लिक में बन जाएंगे।'
                  : 'Or paste any website URL above to directly copy its HTML form fields into both a Customer Form and an Auto-Fill Website template.'}
              </p>
              <button
                type="button"
                disabled={cloningUrlToForm || generatingAiForm}
                onClick={() => void handleCloneUrlAndLinkAutomation()}
                className="min-h-[32px] inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3 text-xs font-bold text-white hover:bg-indigo-800 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {cloningUrlToForm ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                <span>
                  {lang === 'hi'
                    ? 'वेबसाइट फॉर्म कॉपी + Auto-Fill बनाएं'
                    : 'Copy Website Form + Auto-Fill'}
                </span>
              </button>
            </div>

            {aiRefSource && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-950">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-blue-700 shrink-0" />
                  <span className="font-semibold truncate">{aiRefSource.filename}</span>
                  <span className="text-[11px] text-blue-700">
                    {aiRefSource.kind === 'pdf' && aiRefSource.pageCount
                      ? `PDF · ${aiRefSource.pageCount} page(s)`
                      : aiRefSource.kind === 'image'
                      ? 'Image ready for AI Vision'
                      : 'Document ready'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setAiRefSource(null)}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'हटाएं' : 'Remove'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {lang === 'hi'
                    ? 'डिजिटल सेवाएं व एप्लिकेशन फॉर्म बिल्डर'
                    : 'Manage Forms, Services & External Integrations'}
                </h2>
                <p className="text-xs text-slate-500">
                  {lang === 'hi'
                    ? 'मैनुअल या AI से फॉर्म बनाएं, हर प्रकार के फ़ील्ड जोड़ें और बाहरी डेटाबेस / Webhook से जोड़ें।'
                    : 'Build forms manually or with AI, configure all field types, guest submission, pricing, and DB webhooks.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0">
                  <Upload className="w-4 h-4 text-blue-600" />
                  <span>{lang === 'hi' ? 'फॉर्म JSON इम्पोर्ट करें' : 'Import Form JSON'}</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      void handleImportServiceJsonFile(f);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={startNewServiceForm}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'नया फॉर्म / सेवा जोड़ें' : 'Add New Form / Service'}</span>
                </button>
              </div>
            </div>

            {builderOpen && (
              <form
                onSubmit={(e) => void handleSaveService(e)}
                className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 sm:p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">
                    {editingServiceId
                      ? lang === 'hi'
                        ? 'सेवा व फॉर्म एडिट करें'
                        : 'Modify Service & Form Format'
                      : lang === 'hi'
                      ? 'नई सेवा व फॉर्म बनाएं'
                      : 'Create New Service & Form Format'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setBuilderOpen(false)}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    {lang === 'hi' ? 'बंद करें' : 'Cancel'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {lang === 'hi' ? 'फॉर्म / सेवा का नाम (English) *' : 'Form / Service Title *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={svcTitle}
                      onChange={(e) => setSvcTitle(e.target.value)}
                      placeholder="e.g. e-Stamp Paper Print"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {lang === 'hi' ? 'नाम (हिन्दी - वैकल्पिक)' : 'Title in Hindi (Optional)'}
                    </label>
                    <input
                      type="text"
                      value={svcTitleHi}
                      onChange={(e) => setSvcTitleHi(e.target.value)}
                      placeholder="जैसे: ई-स्टाम्प पेपर प्रिंट"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {lang === 'hi' ? 'कैटेगरी' : 'Category'}
                    </label>
                    <input
                      type="text"
                      value={svcCategory}
                      onChange={(e) => setSvcCategory(e.target.value)}
                      placeholder="Govt Form / Admission / Job / Legal"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {lang === 'hi' ? 'पेमेंट मोड' : 'Pricing Mode'}
                    </label>
                    <select
                      value={svcPricingMode}
                      onChange={(e) =>
                        setSvcPricingMode(
                          e.target.value as 'free' | 'fixed' | 'auto_plus_fee' | 'quote_later'
                        )
                      }
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-slate-900"
                    >
                      <option value="quote_later">
                        {lang === 'hi'
                          ? 'सबमिट के बाद एडमिन/शॉप शुल्क तय करे'
                          : 'Admin / Shop Owner Decides Fee Later'}
                      </option>
                      <option value="free">
                        {lang === 'hi' ? 'फ्री फॉर्म (कोई शुल्क नहीं)' : 'Free Submission (₹0)'}
                      </option>
                      <option value="fixed">
                        {lang === 'hi'
                          ? 'निश्चित शुल्क + ऑटो सर्विस फीस (Fixed)'
                          : 'Fixed Base + Auto Service Fee'}
                      </option>
                      <option value="auto_plus_fee">
                        {lang === 'hi'
                          ? 'फॉर्म राशि + ऑटो सर्विस फीस (जैसे e-Stamp)'
                          : 'Auto Form Amount + Service Fee'}
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {lang === 'hi' ? 'सरकारी / बेस शुल्क (₹)' : 'Base / Govt Cost (₹)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={svcBasePrice}
                      onChange={(e) => setSvcBasePrice(e.target.value)}
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {lang === 'hi' ? 'ऑटो सर्विस फीस (₹ व %)' : 'Auto Service Fee (₹ Flat + %)'}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={svcFeeFlat}
                        onChange={(e) => setSvcFeeFlat(e.target.value)}
                        placeholder="₹ Flat"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-slate-900"
                      />
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        value={svcFeePercent}
                        onChange={(e) => setSvcFeePercent(e.target.value)}
                        placeholder="% Fee"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-slate-900"
                      />
                    </div>
                  </div>

                  {svcPricingMode === 'auto_plus_fee' && (
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        {lang === 'hi' ? 'राशि वाला फॉर्म फ़ील्ड' : 'Dynamic Amount Field'}
                      </label>
                      <select
                        value={
                          svcAutoSourceFieldId ||
                          svcFields.find((f) => f.id === 'stamp_value')?.id ||
                          svcFields.find((f) => f.type === 'number')?.id ||
                          ''
                        }
                        onChange={(e) => setSvcAutoSourceFieldId(e.target.value)}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-slate-900"
                      >
                        {svcFields
                          .filter((f) => f.type === 'number')
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.label || f.id}
                            </option>
                          ))}
                        {svcFields.every((f) => f.type !== 'number') && (
                          <option value="">
                            {lang === 'hi'
                              ? 'पहले नीचे एक Number फ़ील्ड जोड़ें'
                              : 'Add a Number field below first'}
                          </option>
                        )}
                      </select>
                    </div>
                  )}

                  <div className="sm:col-span-2 flex flex-wrap items-center gap-4 pb-1">
                    <label className="inline-flex items-center gap-1.5 text-slate-800 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={svcActive}
                        onChange={(e) => setSvcActive(e.target.checked)}
                      />
                      <span>{lang === 'hi' ? 'ग्राहक के लिए सक्रिय' : 'Active'}</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-slate-800 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={svcAllowGuestSubmit}
                        onChange={(e) => setSvcAllowGuestSubmit(e.target.checked)}
                      />
                      <span>
                        {lang === 'hi'
                          ? 'बिना लॉगिन सीधे फॉर्म भरने दें (Guest Submit)'
                          : 'Allow Guest Submit without Login'}
                      </span>
                    </label>
                    {isSuperAdmin && !editingServiceId && shops.length > 1 && (
                      <label className="inline-flex items-center gap-1.5 text-slate-800 font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={svcApplyAllShops}
                          onChange={(e) => setSvcApplyAllShops(e.target.checked)}
                        />
                        <span>{lang === 'hi' ? 'सभी शॉप्स में जोड़ें' : 'Add to All Shops'}</span>
                      </label>
                    )}
                    <label className="inline-flex items-center gap-1.5 text-amber-900 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={svcUnlisted}
                        onChange={(e) => setSvcUnlisted(e.target.checked)}
                      />
                      <span>
                        {lang === 'hi'
                          ? 'पूरी वेबसाइट पर न दिखाएं (केवल डायरेक्ट लिंक से खुले)'
                          : 'Hide from Main Website (Direct Share Link Only)'}
                      </span>
                    </label>
                  </div>

                  <div className="sm:col-span-2 lg:col-span-3 grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-5">
                      <label className="block font-medium text-slate-700 mb-1">
                        {lang === 'hi' ? 'कस्टम शेयर लिंक (URL Slug)' : 'Custom Share URL Slug'}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={svcSlug}
                          onChange={(e) => setSvcSlug(e.target.value)}
                          onBlur={() => setSvcSlug((v) => normalizeShareSlug(v))}
                          placeholder="e.g. cm-kamal-yojana or formlink"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setSvcSlug(normalizeShareSlug(svcTitle || 'form-link'))
                          }
                          className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                        >
                          Auto
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] font-mono text-slate-500 truncate">
                        {typeof window !== 'undefined' ? window.location.origin : 'https://yourdomain.com'}
                        {getAppBasePath()}/
                        <strong className="text-blue-700">
                          {normalizeShareSlug(svcSlug) || normalizeShareSlug(svcTitle) || 'formlink'}
                        </strong>
                      </p>
                    </div>
                    <div className="sm:col-span-7">
                      <label className="block font-medium text-slate-700 mb-1">
                        {lang === 'hi' ? 'विवरण / निर्देश' : 'Description / Required Docs Summary'}
                      </label>
                      <input
                        type="text"
                        value={svcDescription}
                        onChange={(e) => setSvcDescription(e.target.value)}
                        placeholder="Short note shown to customer on service card..."
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-slate-900"
                      />
                    </div>
                  </div>
                </div>

                {/* Dynamic Form Format Fields Editor */}
                <div className="space-y-2.5 pt-2 border-t border-blue-200">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">
                      {lang === 'hi'
                        ? 'एप्लिकेशन फॉर्म के फील्ड्स (13 फील्ड टाइप):'
                        : 'Application Form Fields (13 Field Types):'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSvcFields((prev) => [...prev, createEmptyField(prev.length + 1)])
                      }
                      className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-blue-600 bg-white px-2.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? 'फील्ड जोड़ें' : 'Add Field'}</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {svcFields.map((field, idx) => {
                      const needsOptions =
                        field.type === 'select' ||
                        field.type === 'radio' ||
                        field.type === 'checkbox';
                      return (
                        <div
                          key={field.id + idx}
                          className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2 text-xs"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                            <input
                              type="text"
                              value={field.label}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSvcFields((prev) =>
                                  prev.map((f, i) => (i === idx ? { ...f, label: val } : f))
                                );
                              }}
                              placeholder="Field Label (English)"
                              className="sm:col-span-3 min-h-[34px] rounded border border-slate-300 px-2"
                            />
                            <input
                              type="text"
                              value={field.labelHi || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSvcFields((prev) =>
                                  prev.map((f, i) => (i === idx ? { ...f, labelHi: val } : f))
                                );
                              }}
                              placeholder="Hindi Label (Optional)"
                              className="sm:col-span-3 min-h-[34px] rounded border border-slate-300 px-2"
                            />
                            <select
                              value={field.type}
                              onChange={(e) => {
                                const val = e.target.value as ServiceFieldType;
                                setSvcFields((prev) =>
                                  prev.map((f, i) => (i === idx ? { ...f, type: val } : f))
                                );
                              }}
                              className="sm:col-span-2 min-h-[34px] rounded border border-slate-300 px-2 bg-white"
                            >
                              {FIELD_TYPES.map((ft) => (
                                <option key={ft.value} value={ft.value}>
                                  {ft.label}
                                </option>
                              ))}
                            </select>

                            {field.type !== 'section' ? (
                              <label className="sm:col-span-2 inline-flex items-center gap-1.5 text-slate-700 cursor-pointer px-1">
                                <input
                                  type="checkbox"
                                  checked={field.required}
                                  onChange={(e) => {
                                    const req = e.target.checked;
                                    setSvcFields((prev) =>
                                      prev.map((f, i) => (i === idx ? { ...f, required: req } : f))
                                    );
                                  }}
                                />
                                <span>{lang === 'hi' ? 'अनिवार्य' : 'Required'}</span>
                              </label>
                            ) : (
                              <span className="sm:col-span-2 text-[11px] font-medium text-slate-500 px-1">
                                Section Heading
                              </span>
                            )}

                            <div className="sm:col-span-2 flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => duplicateField(idx)}
                                className="p-1 text-slate-500 hover:text-blue-700 cursor-pointer"
                                title="Duplicate field"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveField(idx, -1)}
                                disabled={idx === 0}
                                className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveField(idx, 1)}
                                disabled={idx === svcFields.length - 1}
                                className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSvcFields((prev) => prev.filter((_, i) => i !== idx))
                                }
                                disabled={svcFields.length <= 1}
                                className="p-1 text-red-500 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            {field.type !== 'section' && field.type !== 'file' && (
                              <input
                                type="text"
                                value={field.placeholder || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setSvcFields((prev) =>
                                    prev.map((f, i) => (i === idx ? { ...f, placeholder: val } : f))
                                  );
                                }}
                                placeholder="Placeholder hint..."
                                className="sm:col-span-4 min-h-[32px] rounded border border-slate-200 bg-slate-50 px-2"
                              />
                            )}
                            <input
                              type="text"
                              value={field.helpText || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSvcFields((prev) =>
                                  prev.map((f, i) => (i === idx ? { ...f, helpText: val } : f))
                                );
                              }}
                              placeholder={
                                lang === 'hi' ? 'सहायता संदेश (Help text - वैकल्पिक)' : 'Help text (optional)'
                              }
                              className={`${
                                needsOptions ? 'sm:col-span-4' : 'sm:col-span-8'
                              } min-h-[32px] rounded border border-slate-200 bg-slate-50 px-2`}
                            />
                            {needsOptions && (
                              <input
                                type="text"
                                value={(field.options || []).join(', ')}
                                onChange={(e) => {
                                  const opts = e.target.value.split(',');
                                  setSvcFields((prev) =>
                                    prev.map((f, i) => (i === idx ? { ...f, options: opts } : f))
                                  );
                                }}
                                placeholder="Options comma-separated: A, B, C"
                                className="sm:col-span-4 min-h-[32px] rounded border border-slate-200 bg-slate-50 px-2"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* External Database & Webhook Integration Panel */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSvcIntegrationOpen((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 font-bold text-slate-900 cursor-pointer"
                    >
                      <Database className="w-4 h-4 text-blue-600" />
                      <span>
                        {lang === 'hi'
                          ? 'एक्सटर्नल डेटाबेस / API / Webhook इंटीग्रेशन (Google Sheets, Supabase, Firebase, n8n, REST)'
                          : 'External Database / API / Webhook Integration (Sheets, Supabase, Firebase, n8n, REST)'}
                      </span>
                    </button>
                    <label className="inline-flex items-center gap-1.5 font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={svcIntegration.webhookEnabled}
                        onChange={(e) => {
                          const enabled = e.target.checked;
                          setSvcIntegration((prev) => ({ ...prev, webhookEnabled: enabled }));
                          if (enabled) setSvcIntegrationOpen(true);
                        }}
                      />
                      <span>{lang === 'hi' ? 'लाइव Webhook चालू करें' : 'Enable External Sync'}</span>
                    </label>
                  </div>

                  {svcIntegrationOpen && (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-slate-100">
                      <div className="sm:col-span-4">
                        <label className="block font-medium text-slate-700 mb-1">Preset Type</label>
                        <select
                          value={svcIntegration.webhookPreset}
                          onChange={(e) =>
                            setSvcIntegration((prev) => ({
                              ...prev,
                              webhookPreset: e.target.value as FormIntegrationPreset,
                            }))
                          }
                          className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5"
                        >
                          {WEBHOOK_PRESETS.map((wp) => (
                            <option key={wp.value} value={wp.value}>
                              {wp.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-6">
                        <label className="block font-medium text-slate-700 mb-1">
                          Endpoint / Webhook URL
                        </label>
                        <input
                          type="url"
                          value={svcIntegration.webhookUrl || ''}
                          onChange={(e) =>
                            setSvcIntegration((prev) => ({ ...prev, webhookUrl: e.target.value }))
                          }
                          placeholder="https://script.google.com/... or https://xyz.supabase.co/rest/v1/..."
                          className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2.5 font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block font-medium text-slate-700 mb-1">HTTP Method</label>
                        <select
                          value={svcIntegration.httpMethod || 'POST'}
                          onChange={(e) =>
                            setSvcIntegration((prev) => ({
                              ...prev,
                              httpMethod: e.target.value as 'POST' | 'PUT' | 'PATCH',
                            }))
                          }
                          className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2"
                        >
                          <option value="POST">POST</option>
                          <option value="PUT">PUT</option>
                          <option value="PATCH">PATCH</option>
                        </select>
                      </div>

                      <div className="sm:col-span-4">
                        <label className="block font-medium text-slate-700 mb-1">
                          Auth Header Name
                        </label>
                        <input
                          type="text"
                          value={svcIntegration.authHeaderName || ''}
                          onChange={(e) =>
                            setSvcIntegration((prev) => ({
                              ...prev,
                              authHeaderName: e.target.value,
                            }))
                          }
                          placeholder="Authorization or apikey"
                          className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2.5 font-mono"
                        />
                      </div>
                      <div className="sm:col-span-5">
                        <label className="block font-medium text-slate-700 mb-1">
                          Bearer / API Secret Value
                        </label>
                        <input
                          type="password"
                          value={svcIntegration.authHeaderValue || ''}
                          onChange={(e) =>
                            setSvcIntegration((prev) => ({
                              ...prev,
                              authHeaderValue: e.target.value,
                            }))
                          }
                          placeholder={
                            svcIntegration.authHeaderConfigured
                              ? 'Configured (leave unchanged to keep)'
                              : 'Bearer xxx or API key'
                          }
                          className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2.5 font-mono"
                        />
                      </div>
                      <div className="sm:col-span-3 flex items-end">
                        <button
                          type="button"
                          disabled={testingWebhook || !editingServiceId}
                          onClick={() => void handleTestServiceWebhook()}
                          className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-slate-50 px-3 font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                        >
                          {testingWebhook ? 'Testing...' : 'Test Webhook'}
                        </button>
                      </div>

                      <div className="sm:col-span-8">
                        <label className="block font-medium text-slate-700 mb-1">
                          Custom Headers JSON (Optional)
                        </label>
                        <input
                          type="text"
                          value={svcIntegration.customHeadersJson || ''}
                          onChange={(e) =>
                            setSvcIntegration((prev) => ({
                              ...prev,
                              customHeadersJson: e.target.value,
                            }))
                          }
                          placeholder='{"Prefer":"return=representation"}'
                          className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2.5 font-mono"
                        />
                      </div>
                      <div className="sm:col-span-4 flex items-end gap-3 pb-1.5">
                        <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={svcIntegration.notifyOnPaymentUpdate !== false}
                            onChange={(e) =>
                              setSvcIntegration((prev) => ({
                                ...prev,
                                notifyOnPaymentUpdate: e.target.checked,
                              }))
                            }
                          />
                          <span>Send payment updates too</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingService}
                    className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                  >
                    {savingService ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {editingServiceId
                        ? lang === 'hi'
                          ? 'बदलाव सेव करें'
                          : 'Update Service'
                        : lang === 'hi'
                        ? 'सेवा सेव करें'
                        : 'Save Service'}
                    </span>
                  </button>
                </div>
              </form>
            )}

            {/* Existing Services List */}
            <div className="divide-y divide-slate-200 border-t border-slate-200">
              {services.map((svc) => {
                const quoteInfo = computeServiceAutoQuote(svc);
                return (
                <div
                  key={svc.id}
                  className="py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-mono text-slate-500">
                      {svc.category} · {svc.code} · {svc.fields.length} fields ·{' '}
                      {svc.pricingMode === 'free'
                        ? 'Free (₹0)'
                        : svc.pricingMode === 'fixed'
                        ? quoteInfo.serviceFeeAmount > 0
                          ? `Base ₹${svc.basePrice} + Auto Fee ₹${quoteInfo.serviceFeeAmount} = ₹${quoteInfo.totalAmount ?? svc.basePrice}`
                          : `Fixed ₹${svc.basePrice}`
                        : svc.pricingMode === 'auto_plus_fee'
                        ? `Auto: Form Amount + ₹${svc.serviceFeeFlat || 0} + ${svc.serviceFeePercent || 0}% Fee`
                        : 'Shop Quote Decision'}
                      {svc.allowGuestSubmit !== false ? ' · Guest OK' : ' · Login Req'}
                      {svc.integrations?.webhookEnabled ? ' · DB/Webhook On' : ''}
                      {svc.unlisted ? ' · Direct Link Only (Hidden from Website)' : ''}
                    </p>
                    <h4 className="text-sm font-bold text-slate-900">
                      {svc.title} {svc.titleHi ? `(${svc.titleHi})` : ''}
                    </h4>
                    {svc.description && (
                      <p className="text-xs text-slate-500 truncate max-w-xl">{svc.description}</p>
                    )}
                    <p className="text-[11px] font-mono text-blue-700 truncate max-w-xl mt-0.5">
                      {typeof window !== 'undefined' ? window.location.origin : ''}
                      {getServiceSharePath(svc)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyServiceLink(svc)}
                      className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                      title={lang === 'hi' ? 'डायरेक्ट फॉर्म लिंक कॉपी करें' : 'Copy direct shareable form link'}
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>
                        {copiedServiceId === svc.id
                          ? lang === 'hi'
                            ? 'कॉपी हुआ'
                            : 'Copied'
                          : lang === 'hi'
                          ? 'लिंक कॉपी'
                          : 'Share Link'}
                      </span>
                    </button>
                    <a
                      href={getServiceSharePath(svc)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      title={lang === 'hi' ? 'डायरेक्ट लिंक खोलें' : 'Open direct form page'}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleToggleServiceActive(svc)}
                      className={`min-h-[32px] rounded-lg border px-2.5 text-xs font-semibold cursor-pointer ${
                        svc.active
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-slate-300 bg-slate-100 text-slate-600'
                      }`}
                    >
                      {svc.active ? (lang === 'hi' ? 'सक्रिय' : 'Active') : (lang === 'hi' ? 'निष्क्रिय' : 'Paused')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportServiceJson(svc)}
                      className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      title={lang === 'hi' ? 'cPanel या दूसरी साइट पर भेजने के लिए JSON डाउनलोड करें' : 'Export form JSON for cPanel / backup'}
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-700" />
                      <span>{lang === 'hi' ? 'JSON' : 'Export'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => startEditService(svc)}
                      className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                      <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteService(svc.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                      title="Delete service"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: Posts & AI Content Manager */}
      {subView === 'posts' && (
        <AdminPostsPanel
          lang={lang}
          token={token}
          isSuperAdmin={isSuperAdmin}
          shops={shops}
          selectedShopId={selectedShopId}
          effectiveShopId={effectiveShopId}
          services={services}
          onPublicDataChanged={onPublicDataChanged}
          onServicesChanged={() => void loadAll()}
        />
      )}

      {/* VIEW 5: AdSense & Manual Custom Ads */}
      {subView === 'ads' && (
        <AdminAdsPanel
          lang={lang}
          token={token}
          shopId={effectiveShopId}
          onPublicDataChanged={onPublicDataChanged}
        />
      )}

      {/* VIEW 3: Public Portal Horizontal Marquee Announcements */}
      {subView === 'notices' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <BellRing className="w-4 h-4 text-amber-600" />
              <span>
                {lang === 'hi'
                  ? 'ग्राहक पोर्टल हॉरिज़ॉन्टल फ़्लैश अपडेट (Marquee)'
                  : 'Public Customer Portal Flashing Marquee Updates'}
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {lang === 'hi'
                ? 'यहाँ डाली गई सूचनाएं ग्राहक पब्लिक पोर्टल के सबसे ऊपर लगातार हॉरिज़ॉन्टल पट्टी में फ़्लैश होंगी।'
                : 'Notices published here scroll continuously in the horizontal marquee banner on the public customer portal.'}
            </p>
          </div>

          <form onSubmit={(e) => void handleCreateAnnouncement(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-6">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'सूचना / अपडेट टेक्स्ट *' : 'Announcement Text *'}
              </label>
              <input
                type="text"
                required
                value={newNoticeText}
                onChange={(e) => setNewNoticeText(e.target.value)}
                placeholder={
                  lang === 'hi'
                    ? 'जैसे: आज ई-स्टाम्प व आय/जाति प्रमाणपत्र प्रिंट सुविधा चालू है!'
                    : 'e.g. e-Stamp, PAN & Income/Caste certificates open today!'
                }
                className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs text-slate-900"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'टोन' : 'Tone'}
              </label>
              <select
                value={newNoticeTone}
                onChange={(e) => setNewNoticeTone(e.target.value as AnnouncementTone)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
              >
                <option value="info">{lang === 'hi' ? 'सामान्य (Info)' : 'Info'}</option>
                <option value="urgent">{lang === 'hi' ? 'जरूरी (Urgent)' : 'Urgent'}</option>
                <option value="offer">{lang === 'hi' ? 'ऑफर (Offer)' : 'Offer'}</option>
              </select>
            </div>

            {isSuperAdmin && (
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'hi' ? 'स्कोप' : 'Visibility'}
                </label>
                <select
                  value={newNoticeScope}
                  onChange={(e) => setNewNoticeScope(e.target.value as 'global' | 'shop')}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                >
                  <option value="global">{lang === 'hi' ? 'सभी शॉप्स (Global)' : 'All Shops (Global)'}</option>
                  <option value="shop">{lang === 'hi' ? 'चुनी हुई शॉप' : 'Selected Shop'}</option>
                </select>
              </div>
            )}

            <div className="sm:col-span-6">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                <span className="inline-flex items-center gap-1">
                  <Link2 className="w-3.5 h-3.5 text-blue-600" />
                  <span>{lang === 'hi' ? 'क्लिक करने योग्य लिंक URL (वैकल्पिक)' : 'Clickable Link URL (Optional)'}</span>
                </span>
              </label>
              <input
                type="text"
                value={newNoticeLinkUrl}
                onChange={(e) => setNewNoticeLinkUrl(e.target.value)}
                placeholder={lang === 'hi' ? 'https://... या /support' : 'https://example.com or /support'}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs text-slate-900"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'लिंक बटन नाम (वैकल्पिक)' : 'Link Label (Optional)'}
              </label>
              <input
                type="text"
                maxLength={40}
                value={newNoticeLinkLabel}
                onChange={(e) => setNewNoticeLinkLabel(e.target.value)}
                placeholder={lang === 'hi' ? 'जैसे: अभी खोलें' : 'e.g. Apply Now'}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs text-slate-900"
              />
            </div>

            <div className="sm:col-span-3">
              <button
                type="submit"
                disabled={savingNotice}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
              >
                {savingNotice ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>{lang === 'hi' ? 'फ़्लैश करें' : 'Publish Notice'}</span>
              </button>
            </div>
          </form>

          <div className="divide-y divide-slate-200 border-t border-slate-200">
            {announcements.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                {lang === 'hi' ? 'अभी कोई सूचना नहीं डाली गई है।' : 'No announcements published yet.'}
              </p>
            ) : (
              announcements.map((ann) => {
                const canModify = isSuperAdmin || ann.scope !== 'global';
                const safeLink = resolveSafeAnnouncementHref(ann.linkUrl);
                const isEditing = editingNoticeId === ann.id;
                return (
                  <div key={ann.id} className="py-3 space-y-2.5 text-xs">
                    {isEditing ? (
                      <form
                        onSubmit={(e) => void handleSaveEditAnnouncement(e, ann.id)}
                        className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                      >
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {lang === 'hi' ? 'सूचना टेक्स्ट' : 'Notice Text'}
                          </label>
                          <input
                            type="text"
                            required
                            value={editNoticeText}
                            onChange={(e) => setEditNoticeText(e.target.value)}
                            className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {lang === 'hi' ? 'लिंक URL' : 'Link URL'}
                          </label>
                          <input
                            type="text"
                            value={editNoticeLinkUrl}
                            onChange={(e) => setEditNoticeLinkUrl(e.target.value)}
                            placeholder="https://... or /support"
                            className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {lang === 'hi' ? 'लिंक नाम' : 'Link Label'}
                          </label>
                          <input
                            type="text"
                            maxLength={40}
                            value={editNoticeLinkLabel}
                            onChange={(e) => setEditNoticeLinkLabel(e.target.value)}
                            placeholder={lang === 'hi' ? 'खोलें' : 'Open'}
                            className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {lang === 'hi' ? 'टोन' : 'Tone'}
                          </label>
                          <select
                            value={editNoticeTone}
                            onChange={(e) => setEditNoticeTone(e.target.value as AnnouncementTone)}
                            className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                          >
                            <option value="info">Info</option>
                            <option value="urgent">Urgent</option>
                            <option value="offer">Offer</option>
                          </select>
                        </div>
                        <div className="sm:col-span-12 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingNoticeId(null)}
                            className="min-h-[32px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 cursor-pointer"
                          >
                            {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                          </button>
                          <button
                            type="submit"
                            disabled={savingNotice}
                            className="min-h-[32px] inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>{lang === 'hi' ? 'सेव करें' : 'Save'}</span>
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-mono text-[11px] text-slate-500">
                            {ann.scope === 'global' ? 'GLOBAL' : 'SHOP'} · {ann.tone.toUpperCase()}
                          </p>
                          <p className="font-medium text-slate-900 mt-0.5">{ann.text}</p>
                          {safeLink && (
                            <a
                              href={safeLink.href}
                              target={safeLink.external ? '_blank' : undefined}
                              rel={safeLink.external ? 'noopener noreferrer' : undefined}
                              className="mt-1 inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>{ann.linkLabel ? `${ann.linkLabel}: ` : ''}{ann.linkUrl}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                        {canModify && (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => startEditAnnouncement(ann)}
                              className="min-h-[30px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                              <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleAnnouncement(ann)}
                              className={`min-h-[30px] rounded-lg border px-2.5 font-semibold cursor-pointer ${
                                ann.active
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-300 bg-slate-100 text-slate-600'
                              }`}
                            >
                              {ann.active ? (lang === 'hi' ? 'सक्रिय' : 'Active') : (lang === 'hi' ? 'रुका हुआ' : 'Paused')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteAnnouncement(ann.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
