import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Bot,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck2,
  FilePlus2,
  FolderUp,
  KeyRound,
  Languages,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UploadCloud,
  UserSearch,
  XCircle,
} from 'lucide-react';
import type {
  FormAutomationAttachment,
  FormAutomationFieldMapping,
  FormAutomationInspectResult,
  FormAutomationRun,
  FormAutomationScannedField,
  FormAutomationTemplate,
  Language,
  ServiceRequestItem,
} from '../types';
import { generateSelfMadeDeclarationPdf } from '../utils/formAutomationPdf';

interface CustomerHintItem {
  name: string;
  phone: string;
  fields: Record<string, string>;
}

interface AdminFormAutomationProps {
  lang: Language;
  apiUrl: (path: string) => string;
  authHeaders: Record<string, string>;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

const RUN_STAGE_LABELS: Record<FormAutomationRun['status'], { en: string; hi: string; color: string }> = {
  idle: { en: 'Idle', hi: 'तैयार', color: 'bg-slate-100 text-slate-700' },
  queued_for_pc: { en: 'Queued for PC Software', hi: 'PC सॉफ्टवेयर के लिए कतार में', color: 'bg-blue-100 text-blue-800' },
  opening_portal: { en: 'Opening Portal', hi: 'वेबसाइट खुल रही है', color: 'bg-blue-100 text-blue-800' },
  filling_login: { en: 'Filling Admin Login', hi: 'एडमिन लॉगिन भरा जा रहा है', color: 'bg-indigo-100 text-indigo-800' },
  waiting_captcha: { en: 'Waiting for Admin CAPTCHA', hi: 'कैप्चा (CAPTCHA) की प्रतीक्षा', color: 'bg-amber-100 text-amber-800' },
  waiting_otp: { en: 'Waiting for Admin OTP', hi: 'OTP की प्रतीक्षा', color: 'bg-amber-100 text-amber-800' },
  selecting_service: { en: 'Selecting Target Service', hi: 'सर्विस चुनी जा रही है', color: 'bg-violet-100 text-violet-800' },
  filling_fields: { en: 'Auto-Filling Bilingual Fields', hi: 'हिंदी/अंग्रेजी फॉर्म भरा जा रहा है', color: 'bg-violet-100 text-violet-800' },
  staging_documents: { en: 'Preparing Self-Made Docs', hi: 'दस्तावेज़ अपलोड हेतु तैयार', color: 'bg-sky-100 text-sky-800' },
  awaiting_admin_submit_permission: {
    en: 'Ready — Awaiting Main Admin Submit Permission',
    hi: 'तैयार — फाइनल सबमिट के लिए एडमिन अनुमति बाकी',
    color: 'bg-emerald-100 text-emerald-900',
  },
  submitted: { en: 'Submitted by Admin Permission', hi: 'एडमिन अनुमति से सबमिट हुआ', color: 'bg-emerald-600 text-white' },
  cancelled: { en: 'Cancelled', hi: 'रद्द', color: 'bg-slate-200 text-slate-700' },
  error: { en: 'Error', hi: 'त्रुटि', color: 'bg-red-100 text-red-700' },
};

const AUTH_MODE_BADGES: Record<string, { en: string; hi: string }> = {
  login_captcha_otp: { en: 'ID/Pass + CAPTCHA + OTP', hi: 'ID/पासवर्ड + कैप्चा + OTP' },
  otp_only: { en: 'Mobile/Aadhaar + OTP', hi: 'मोबाइल/आधार + OTP' },
  direct_form: { en: 'Direct Form Auto-Fill', hi: 'सीधा फॉर्म भरें (Direct)' },
};

export const AdminFormAutomation: React.FC<AdminFormAutomationProps> = ({
  lang,
  apiUrl,
  authHeaders,
  onError,
  onSuccess,
}) => {
  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<FormAutomationTemplate[]>([]);
  const [runs, setRuns] = useState<FormAutomationRun[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ServiceRequestItem[]>([]);
  const [customerHints, setCustomerHints] = useState<CustomerHintItem[]>([]);
  const [pcAgentOnline, setPcAgentOnline] = useState(false);
  const [primaryShopName, setPrimaryShopName] = useState('Main Shop');
  const [upgradableCount, setUpgradableCount] = useState(0);
  const [upgradingPack, setUpgradingPack] = useState(false);

  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [selectedRequestId, setSelectedRequestId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [languageMode, setLanguageMode] = useState<'both' | 'hi' | 'en'>('both');

  // Dynamic bilingual prepared form data
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [preparedFields, setPreparedFields] = useState<Record<string, string>>({
    father_name: '',
    mother_name: '',
    address: '',
    annual_income: '',
    casteName: '',
    reason: 'आवश्यक कार्य हेतु (For Official Work)',
  });
  const [generatedDoc, setGeneratedDoc] = useState<{ filename: string; base64: string; dataUrl: string } | null>(null);
  const [extraAttachments, setExtraAttachments] = useState<FormAutomationAttachment[]>([]);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [launchingRun, setLaunchingRun] = useState(false);

  // Interactive CAPTCHA / OTP inputs
  const [captchaInputs, setCaptchaInputs] = useState<Record<string, string>>({});
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});

  // Live Browser DOM Field Scanner state
  const [inspectPending, setInspectPending] = useState<{ requestId: string; targetUrl?: string } | null>(null);
  const [inspectResult, setInspectResult] = useState<FormAutomationInspectResult | null>(null);
  const [selectedScannedIdx, setSelectedScannedIdx] = useState<Record<number, boolean>>({});
  const [showScannerDrawer, setShowScannerDrawer] = useState(false);

  // Template editor modal/panel
  const [editingTpl, setEditingTpl] = useState<FormAutomationTemplate | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);

  const importFileRef = useRef<HTMLInputElement | null>(null);
  const extraAttachInputRef = useRef<HTMLInputElement | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/admin/form-automation'), { headers: authHeaders });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to load Form Automation workspace');
      }
      const data = await res.json();
      setTemplates(Array.isArray(data.templates) ? data.templates : []);
      setRuns(Array.isArray(data.runs) ? data.runs : []);
      setServiceRequests(Array.isArray(data.serviceRequests) ? data.serviceRequests : []);
      setCustomerHints(Array.isArray(data.customerHints) ? data.customerHints : []);
      setPcAgentOnline(Boolean(data.primaryShopAgentOnline));
      setPrimaryShopName(String(data.primaryShopName || 'Main Shop'));
      setUpgradableCount(Number(data.upgradableCount || 0));
      setInspectPending(data.inspectPending || null);
      if (data.inspectResult) {
        setInspectResult(data.inspectResult);
        setSelectedScannedIdx((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          const all: Record<number, boolean> = {};
          (data.inspectResult.fields || []).forEach((_: unknown, idx: number) => {
            all[idx] = true;
          });
          return all;
        });
      }
      setSelectedTemplateId((prev) => prev || data.templates?.[0]?.id || '');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load form automation');
    } finally {
      setLoading(false);
    }
  }, [apiUrl, authHeaders, onError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Poll every 2.2s while any run OR DOM scan is in progress
  const hasActiveRun = useMemo(
    () => Boolean(inspectPending) || runs.some((r) => !['submitted', 'cancelled', 'error', 'idle'].includes(r.status)),
    [runs, inspectPending]
  );

  useEffect(() => {
    if (!hasActiveRun) return;
    const timer = window.setInterval(() => {
      void loadData();
    }, 2200);
    return () => window.clearInterval(timer);
  }, [hasActiveRun, loadData]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    templates.forEach((t) => {
      if (t.category) set.add(t.category);
    });
    return ['ALL', ...Array.from(set)];
  }, [templates]);

  const filteredTemplates = useMemo(() => {
    if (categoryFilter === 'ALL') return templates;
    return templates.filter((t) => t.category === categoryFilter);
  }, [templates, categoryFilter]);

  const activeTemplate = useMemo(
    () =>
      filteredTemplates.find((t) => t.id === selectedTemplateId) ||
      templates.find((t) => t.id === selectedTemplateId) ||
      filteredTemplates[0] ||
      templates[0] ||
      null,
    [filteredTemplates, templates, selectedTemplateId]
  );

  const matchingCustomerHints = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return [];
    return customerHints
      .filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q))
      .slice(0, 6);
  }, [customerHints, customerSearch]);

  const handleApplyCustomerHint = (hint: CustomerHintItem) => {
    setCustomerName(hint.name || '');
    setCustomerPhone(hint.phone || '');
    setPreparedFields((prev) => ({ ...prev, ...hint.fields }));
    setCustomerSearch('');
    setGeneratedDoc(null);
    onSuccess(lang === 'hi' ? `${hint.name} का पिछला डेटा भर दिया गया!` : `Pre-filled saved data for ${hint.name}!`);
  };

  const handleSelectServiceRequest = (reqId: string) => {
    setSelectedRequestId(reqId);
    const sr = serviceRequests.find((r) => r.id === reqId);
    if (!sr) return;
    setCustomerName(sr.customerName || '');
    setCustomerPhone(sr.customerPhone || '');
    const merged: Record<string, string> = { ...preparedFields };
    for (const [k, v] of Object.entries(sr.formValues || {})) {
      if (typeof v === 'string') merged[k] = v;
    }
    setPreparedFields(merged);
    setGeneratedDoc(null);
  };

  const buildRenderedDeclarationText = () => {
    const raw =
      activeTemplate?.selfDocBodyTemplate ||
      'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह प्रमाणित करता/करती हूँ कि समस्त विवरण सत्य हैं।';
    const lookup: Record<string, string> = {
      customerName: customerName || '________',
      customerPhone: customerPhone || '________',
      fatherName: preparedFields.father_name || preparedFields.fatherName || '________',
      address: preparedFields.address || '________',
      incomeAmount: preparedFields.annual_income || preparedFields.incomeAmount || '________',
      casteName: preparedFields.casteName || preparedFields.caste || '________',
      dob: preparedFields.dob || '________',
      instituteName: preparedFields.instituteName || '________',
    };
    return raw.replace(/\{\{(\w+)\}\}/g, (_, key: string) => lookup[key] || preparedFields[key] || '________');
  };

  const handleGenerateSelfMadeDoc = async () => {
    if (!activeTemplate) return;
    setGeneratingPdf(true);
    try {
      const pdf = await generateSelfMadeDeclarationPdf({
        title: activeTemplate.selfDocTitle || 'स्वप्रमाणित घोषणा पत्र (Self Declaration)',
        templateName: activeTemplate.name,
        runCode: `DOC-${Date.now().toString().slice(-4)}`,
        customerName: customerName || 'Applicant',
        customerPhone: customerPhone || '',
        bodyText: buildRenderedDeclarationText(),
        preparedData: { customerName, customerPhone, ...preparedFields },
      });
      setGeneratedDoc(pdf);
      onSuccess(
        lang === 'hi'
          ? 'स्वप्रमाणित घोषणा पत्र (Self-Made PDF) तैयार हो गया!'
          : 'Self-Declaration PDF generated & attached for portal upload!'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'PDF generation failed');
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleExtraFilesPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 5);
    e.target.value = '';
    if (files.length === 0) return;
    const loaded: FormAutomationAttachment[] = [];
    for (const f of files) {
      if (f.size > 1500000) {
        onError(`${f.name} is larger than 1.5 MB.`);
        continue;
      }
      const base64 = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const raw = String(reader.result || '');
          const idx = raw.indexOf('base64,');
          resolve(idx >= 0 ? raw.slice(idx + 7) : raw);
        };
        reader.readAsDataURL(f);
      });
      loaded.push({
        filename: f.name,
        mimeType: f.type || 'application/octet-stream',
        base64,
        label: f.name,
      });
    }
    if (loaded.length > 0) {
      setExtraAttachments((prev) => [...prev, ...loaded].slice(0, 6));
      onSuccess(`${loaded.length} attachment(s) staged for portal upload.`);
    }
  };

  const handleLaunchAutomationRun = async () => {
    if (!activeTemplate) {
      onError('Select a portal template first.');
      return;
    }
    if (!customerName.trim()) {
      onError(lang === 'hi' ? 'आवेदक का नाम भरें।' : 'Enter applicant name before launching.');
      return;
    }
    setLaunchingRun(true);
    try {
      let docPayload = generatedDoc;
      if (!docPayload) {
        docPayload = await generateSelfMadeDeclarationPdf({
          title: activeTemplate.selfDocTitle || 'स्वप्रमाणित घोषणा पत्र (Self Declaration)',
          templateName: activeTemplate.name,
          runCode: `FA-${Date.now().toString().slice(-4)}`,
          customerName,
          customerPhone,
          bodyText: buildRenderedDeclarationText(),
          preparedData: { customerName, customerPhone, ...preparedFields },
        });
        setGeneratedDoc(docPayload);
      }

      const res = await fetch(apiUrl('/api/admin/form-automation/runs'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          templateId: activeTemplate.id,
          serviceRequestId: selectedRequestId || undefined,
          customerName,
          customerPhone,
          languageMode,
          preparedData: {
            customerName,
            customerPhone,
            ...preparedFields,
          },
          generatedDocName: docPayload.filename,
          generatedDocBase64: docPayload.base64,
          extraAttachments,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to launch automation run');
      onSuccess(
        lang === 'hi'
          ? `फॉर्म ऑटोमेशन (${data.run.runCode}) PC सॉफ्टवेयर के लिए कतार में जोड़ा गया!`
          : `Guided Automation (${data.run.runCode}) queued for your Windows PC Software!`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to start automation');
    } finally {
      setLaunchingRun(false);
    }
  };

  const handleRunAction = async (
    runId: string,
    action: 'submit_captcha' | 'submit_otp' | 'approve_submit' | 'cancel'
  ) => {
    try {
      const payload: Record<string, unknown> = { action };
      if (action === 'submit_captcha') payload.captchaInput = captchaInputs[runId] || '';
      if (action === 'submit_otp') payload.otpInput = otpInputs[runId] || '';

      const res = await fetch(apiUrl(`/api/admin/form-automation/runs/${encodeURIComponent(runId)}/action`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Action failed');
      onSuccess(
        action === 'approve_submit'
          ? lang === 'hi'
            ? 'फाइनल सबमिट की अनुमति दे दी गई!'
            : 'Final submission approved!'
          : lang === 'hi'
          ? 'इनपुट भेजा गया।'
          : 'Step input submitted.'
      );
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Run action error');
    }
  };

  const handleUpgradeBuiltinPack = async () => {
    setUpgradingPack(true);
    try {
      const res = await fetch(apiUrl('/api/admin/form-automation/upgrade-presets'), {
        method: 'POST',
        headers: authHeaders,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upgrade failed');
      onSuccess(
        lang === 'hi'
          ? `सरकारी फॉर्म पैक अपग्रेड पूरा! ${data.addedCount || 0} नए पोर्टल जोड़े गए व ${data.upgradedCount || 0} टेम्पलेट अपडेट हुए।`
          : `Govt Form Pack upgraded! Added ${data.addedCount || 0} portals & upgraded ${data.upgradedCount || 0} templates (ID/Passwords preserved).`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Preset upgrade failed');
    } finally {
      setUpgradingPack(false);
    }
  };

  const handleExportPack = () => {
    const safeExport = templates.map((t) => ({
      ...t,
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
    }));
    const blob = new Blob([JSON.stringify({ version: 2, templates: safeExport }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `printflow-govt-form-templates-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onSuccess('Exported portal template pack JSON (without login passwords).');
  };

  const handleImportPackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.templates) ? parsed.templates : [];
      if (arr.length === 0) throw new Error('Invalid template JSON file.');
      const res = await fetch(apiUrl('/api/admin/form-automation/import'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ templates: arr }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      onSuccess(`Imported / upgraded ${data.importedCount || 0} form template(s)!`);
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Invalid JSON pack');
    }
  };

  const handleRequestDomScan = async (targetUrl?: string) => {
    if (!pcAgentOnline) {
      onError(
        lang === 'hi'
          ? 'पहले अपने Windows PC पर PrintFlow Admin PC Software खोलें ताकि लाइव ब्राउज़र स्कैन हो सके।'
          : 'Open PrintFlow Admin PC Software on your Windows PC first to scan live browser forms.'
      );
      return;
    }
    try {
      setShowScannerDrawer(true);
      const res = await fetch(apiUrl('/api/admin/form-automation/inspect'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ targetUrl: targetUrl || activeTemplate?.portalUrl || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Inspect request failed');
      setInspectPending(data.inspectPending || { requestId: 'pending' });
      setInspectResult(null);
      setSelectedScannedIdx({});
      onSuccess(
        lang === 'hi'
          ? 'PC ब्राउज़र फॉर्म स्कैन शुरू किया गया — 3-5 सेकंड प्रतीक्षा करें...'
          : 'Scanning active PC browser form fields — please wait 3–5 seconds...'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Scan trigger error');
    }
  };

  const applyScannedFieldsToEditor = (mode: 'merge_active' | 'create_new') => {
    if (!inspectResult) return;
    const picked: FormAutomationFieldMapping[] = inspectResult.fields
      .filter((_, idx) => selectedScannedIdx[idx])
      .map((sf: FormAutomationScannedField, i: number) => ({
        id: `scan-${Date.now().toString().slice(-4)}-${i + 1}`,
        portalLabel: sf.label || sf.nameAttr || sf.idAttr || `Field ${i + 1}`,
        portalSelector: sf.selector,
        sourceType:
          sf.suggestedSourceKey === 'customerName' || sf.suggestedSourceKey === 'customerPhone'
            ? 'customer_profile'
            : 'service_field',
        sourceKey: sf.suggestedSourceKey || `field_${i + 1}`,
        language: 'both',
        fieldType:
          sf.tagName.toLowerCase() === 'textarea'
            ? 'textarea'
            : sf.tagName.toLowerCase() === 'select'
            ? 'select'
            : sf.inputType === 'date'
            ? 'date'
            : sf.inputType === 'number'
            ? 'number'
            : 'text',
        placeholderHint: sf.placeholder || '',
      }));

    if (picked.length === 0) {
      onError('Select at least one detected field.');
      return;
    }

    const base =
      mode === 'merge_active' && activeTemplate
        ? {
            ...activeTemplate,
            captchaSelector: inspectResult.detectedCaptchaSelector || activeTemplate.captchaSelector,
            submitButtonSelector: inspectResult.detectedSubmitSelector || activeTemplate.submitButtonSelector,
            selfDeclarationUploadSelector:
              inspectResult.detectedFileSelectors?.[0] || activeTemplate.selfDeclarationUploadSelector,
            fieldMappings: [
              ...activeTemplate.fieldMappings,
              ...picked.filter(
                (p) => !activeTemplate.fieldMappings.some((ex) => ex.portalSelector === p.portalSelector)
              ),
            ],
          }
        : {
            id: '',
            version: 2,
            name: inspectResult.pageTitle || 'Custom Govt / Online Form',
            nameHi: inspectResult.pageTitle || 'नया ऑनलाइन फॉर्म',
            category: 'Custom / Scanned Form',
            portalType: 'custom' as const,
            authMode: 'direct_form' as const,
            portalUrl: inspectResult.pageUrl || 'https://',
            loginUrl: inspectResult.pageUrl || 'https://',
            usernameSelector: 'input[name*="user" i], input[id*="user" i]',
            passwordSelector: 'input[type="password"]',
            captchaSelector: inspectResult.detectedCaptchaSelector || 'img[src*="captcha" i], img[id*="captcha" i]',
            loginSubmitSelector: inspectResult.detectedSubmitSelector || 'button[type="submit"], input[type="submit"]',
            otpPromptKeywords: ['otp', 'verification code', 'ओटीपी'],
            serviceSelectKeywords: [],
            selfDeclarationUploadSelector: inspectResult.detectedFileSelectors?.[0] || 'input[type="file"]',
            submitButtonSelector: inspectResult.detectedSubmitSelector || 'button[type="submit"], input[type="submit"]',
            portalUsername: '',
            portalPassword: '',
            selfDocTitle: 'स्वप्रमाणित घोषणा पत्र (Self Declaration)',
            selfDocBodyTemplate:
              'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि दी गई सभी जानकारी सत्य है।',
            fieldMappings: picked,
            active: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };

    setEditingTpl(base);
    setShowScannerDrawer(false);
    onSuccess(
      lang === 'hi'
        ? `${picked.length} ऑटो-स्कैन किए गए फ़ील्ड एडिटर में जोड़े गए! अब Save दबाएं।`
        : `Loaded ${picked.length} live scanned fields into Template Editor! Review & Save.`
    );
  };

  const startNewTemplate = () => {
    const now = new Date().toISOString();
    setEditingTpl({
      id: '',
      version: 2,
      name: '',
      nameHi: '',
      category: 'e-District / CSC',
      portalType: 'custom',
      authMode: 'login_captcha_otp',
      portalUrl: 'https://',
      loginUrl: 'https://',
      usernameSelector: 'input[name*="user" i], input[id*="user" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[src*="captcha" i], img[id*="captcha" i]',
      loginSubmitSelector: 'button[type="submit"], input[type="submit"]',
      otpPromptKeywords: ['otp', 'verification code', 'ओटीपी'],
      serviceSelectKeywords: [],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'button[type="submit"], input[type="submit"]',
      portalUsername: '',
      portalPassword: '',
      selfDocTitle: 'स्वप्रमाणित घोषणा पत्र (Self Declaration)',
      selfDocBodyTemplate:
        'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि दी गई जानकारी सत्य है।',
      fieldMappings: [
        {
          id: 'f1',
          portalLabel: 'Applicant Name / प्रार्थी का नाम',
          portalSelector: 'input[name*="name" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'f2',
          portalLabel: 'Mobile Number / मोबाइल नंबर',
          portalSelector: 'input[name*="mobile" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    });
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTpl) return;
    setSavingTpl(true);
    try {
      const res = await fetch(apiUrl('/api/admin/form-automation/templates'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(editingTpl),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save template');
      setEditingTpl(null);
      setSelectedTemplateId(data.template.id);
      onSuccess(lang === 'hi' ? 'पोर्टल ऑटोमेशन टेम्पलेट सेव/अपग्रेड हो गया।' : 'Portal Automation template saved / upgraded.');
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleDeleteTemplate = async (tplId: string) => {
    try {
      const res = await fetch(apiUrl(`/api/admin/form-automation/templates/${encodeURIComponent(tplId)}`), {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!res.ok) throw new Error('Delete failed');
      onSuccess('Template deleted.');
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Delete error');
    }
  };

  // Dynamic fields computed from activeTemplate.fieldMappings (deduped by sourceKey, excluding customerName/customerPhone which have top cards)
  const dynamicMappingFields = useMemo(() => {
    if (!activeTemplate) return [];
    const seen = new Set<string>(['customerName', 'customerPhone']);
    const list: FormAutomationFieldMapping[] = [];
    for (const fm of activeTemplate.fieldMappings) {
      if (!fm.sourceKey || seen.has(fm.sourceKey) || fm.sourceType === 'static') continue;
      seen.add(fm.sourceKey);
      list.push(fm);
    }
    return list;
  }, [activeTemplate]);

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading Main Admin Form Automation Console...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Main Admin Security, Multi-Portal & Upgrade Header */}
      <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-blue-50 to-slate-50 p-5 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5 max-w-3xl">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-indigo-700 px-2.5 py-1 text-[11px] font-bold text-white uppercase tracking-wide">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Main Admin Exclusive</span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                pcAgentOnline ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${pcAgentOnline ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span>
                {primaryShopName} PC Software: {pcAgentOnline ? 'ONLINE & READY' : 'OFFLINE (Open PC App)'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-white border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700">
              {templates.length} Portals Ready
            </span>
          </div>
          <h2 className="text-lg font-bold text-slate-900">
            {lang === 'hi'
              ? 'ऑल-इन-वन सरकारी व ऑनलाइन फॉर्म ऑटोमेशन (Upgradable · हिंदी + English)'
              : 'All-in-One Govt & Online Form Automation Engine (Upgradable)'}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            {lang === 'hi'
              ? 'e-District (आय/जाति/निवास/राशन), आयुष्मान, पीएम-किसान, ई-श्रम, पैन कार्ड, ड्राइविंग लाइसेंस, स्कॉलरशिप व किसी भी नए पोर्टल के फॉर्म भरें। लाइव ब्राउज़र स्कैनर से नए वेबसाइट फ़ील्ड 1 क्लिक में जोड़ें और पैक अपग्रेड करें—CAPTCHA, OTP व Final Submit हमेशा Main Admin के नियंत्रण में रहते हैं।'
              : 'Supports e-District, Ration Card, Ayushman, PM-KISAN, e-Shram, PAN, Sarathi DL, Birth/Death, Scholarship & any custom form. Live DOM scanner auto-discovers fields on new govt sites so templates stay upgradable. CAPTCHA, OTP & final Submit stay 100% Main Admin controlled.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={upgradingPack}
            onClick={() => void handleUpgradeBuiltinPack()}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer border ${
              upgradableCount > 0
                ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <ArrowUpCircle className="w-3.5 h-3.5" />
            <span>
              {upgradingPack
                ? 'Upgrading...'
                : upgradableCount > 0
                ? `Upgrade Pack (${upgradableCount} updates)`
                : lang === 'hi'
                ? 'सरकारी पैक अपग्रेड करें'
                : 'Sync Govt Presets'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleRequestDomScan()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-white px-3 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-50 cursor-pointer"
          >
            <ScanSearch className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'लाइव पेज स्कैन (Upgrade Fields)' : 'Scan Open Browser Form'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportPack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            title="Export Templates JSON Pack"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>

          <button
            type="button"
            onClick={() => importFileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            title="Import / Upgrade Templates JSON Pack"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import</span>
          </button>
          <input ref={importFileRef} type="file" accept=".json,application/json" className="hidden" onChange={handleImportPackFile} />

          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={startNewTemplate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'नया पोर्टल' : 'New Portal'}</span>
          </button>
        </div>
      </div>

      {/* Live Browser DOM Field Scanner Drawer */}
      {showScannerDrawer && (
        <div className="rounded-2xl border-2 border-sky-300 bg-white p-5 shadow-lg space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ScanSearch className="w-4 h-4 text-sky-600" />
                <span>
                  {lang === 'hi'
                    ? 'लाइव ब्राउज़र DOM फ़ील्ड स्कैनर (किसी भी नए सरकारी/ऑनलाइन फॉर्म को ऑटो-मैप करें)'
                    : 'Live Browser DOM Field Scanner (Auto-Discover & Upgrade Form Fields)'}
                </span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {inspectPending
                  ? 'Waiting for Windows PC Software to inspect open Edge/Chrome form tab...'
                  : inspectResult
                  ? `Scanned: ${inspectResult.pageTitle} (${inspectResult.pageUrl})`
                  : 'Open any govt/college/job form in the PC Automation browser window and click Scan Now.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRequestDomScan(activeTemplate?.portalUrl)}
                className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
              >
                {inspectPending ? 'Scanning...' : 'Re-Scan Open Tab'}
              </button>
              <button
                type="button"
                onClick={() => setShowScannerDrawer(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          {inspectPending && !inspectResult && (
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-4 text-xs text-sky-800 flex items-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Reading live input, dropdown, captcha & file upload controls from your Windows PC browser...</span>
            </div>
          )}

          {inspectResult && (
            <div className="space-y-3">
              <div className="text-xs text-slate-600 flex flex-wrap gap-3">
                <span>Detected Inputs: <strong>{inspectResult.fields.length}</strong></span>
                {inspectResult.detectedCaptchaSelector && (
                  <span className="font-mono text-emerald-700">CAPTCHA: {inspectResult.detectedCaptchaSelector}</span>
                )}
                {inspectResult.detectedSubmitSelector && (
                  <span className="font-mono text-indigo-700">Submit: {inspectResult.detectedSubmitSelector}</span>
                )}
              </div>

              <div className="max-h-60 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {inspectResult.fields.map((f, idx) => (
                  <label key={idx} className="flex items-center gap-3 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedScannedIdx[idx])}
                      onChange={(e) => setSelectedScannedIdx((prev) => ({ ...prev, [idx]: e.target.checked }))}
                    />
                    <span className="font-semibold text-slate-800 w-44 truncate">{f.label}</span>
                    <span className="font-mono text-[11px] text-slate-500 flex-1 truncate">{f.selector}</span>
                    <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-mono text-indigo-700">
                      → {f.suggestedSourceKey}
                    </span>
                  </label>
                ))}
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                {activeTemplate && (
                  <button
                    type="button"
                    onClick={() => applyScannedFieldsToEditor('merge_active')}
                    className="rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                  >
                    Upgrade "{activeTemplate.name}" with Selected Fields
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => applyScannedFieldsToEditor('create_new')}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  Create New Form Template from Scan
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Template Editor Form Modal/Drawer */}
      {editingTpl && (
        <form
          onSubmit={handleSaveTemplate}
          className="rounded-2xl border-2 border-indigo-300 bg-white p-5 shadow-lg space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900">
              {editingTpl.id ? `Edit / Upgrade Portal Template (${editingTpl.name})` : 'Create New Portal Automation Template'}
            </h3>
            <button
              type="button"
              onClick={() => setEditingTpl(null)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Portal / Service Name (EN)</label>
              <input
                type="text"
                required
                value={editingTpl.name}
                onChange={(e) => setEditingTpl({ ...editingTpl, name: e.target.value })}
                placeholder="UP e-District Income Certificate"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Hindi Name (हिंदी नाम)</label>
              <input
                type="text"
                value={editingTpl.nameHi || ''}
                onChange={(e) => setEditingTpl({ ...editingTpl, nameHi: e.target.value })}
                placeholder="आय प्रमाण पत्र"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Category</label>
              <input
                type="text"
                value={editingTpl.category}
                onChange={(e) => setEditingTpl({ ...editingTpl, category: e.target.value })}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Login / Auth Flow Mode</label>
              <select
                value={editingTpl.authMode || 'login_captcha_otp'}
                onChange={(e) =>
                  setEditingTpl({
                    ...editingTpl,
                    authMode: e.target.value as FormAutomationTemplate['authMode'],
                  })
                }
                className="w-full h-10 rounded-lg border border-slate-300 px-2.5 text-xs bg-white"
              >
                <option value="login_captcha_otp">ID + Password + CAPTCHA + OTP</option>
                <option value="otp_only">Mobile / Aadhaar + OTP Only</option>
                <option value="direct_form">Direct Form Auto-Fill (No Login / Already Logged In)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Portal / Form URL</label>
              <input
                type="url"
                required
                value={editingTpl.portalUrl}
                onChange={(e) => setEditingTpl({ ...editingTpl, portalUrl: e.target.value, loginUrl: e.target.value })}
                placeholder="https://edistrict.up.gov.in/edistrictup/"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Admin Portal Login ID</label>
              <input
                type="text"
                value={editingTpl.portalUsername}
                onChange={(e) => setEditingTpl({ ...editingTpl, portalUsername: e.target.value })}
                placeholder="CSC / e-District User ID"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Admin Portal Password</label>
              <input
                type="password"
                value={editingTpl.portalPassword}
                onChange={(e) => setEditingTpl({ ...editingTpl, portalPassword: e.target.value })}
                placeholder="Stored masked on server"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Service Menu Keywords (comma separated)</label>
              <input
                type="text"
                value={(editingTpl.serviceSelectKeywords || []).join(', ')}
                onChange={(e) =>
                  setEditingTpl({
                    ...editingTpl,
                    serviceSelectKeywords: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="आय प्रमाण पत्र, Income Certificate"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Username CSS Selector</label>
              <input
                type="text"
                value={editingTpl.usernameSelector}
                onChange={(e) => setEditingTpl({ ...editingTpl, usernameSelector: e.target.value })}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">CAPTCHA Image CSS Selector</label>
              <input
                type="text"
                value={editingTpl.captchaSelector}
                onChange={(e) => setEditingTpl({ ...editingTpl, captchaSelector: e.target.value })}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Login Submit Selector</label>
              <input
                type="text"
                value={editingTpl.loginSubmitSelector}
                onChange={(e) => setEditingTpl({ ...editingTpl, loginSubmitSelector: e.target.value })}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Document File Upload Selector</label>
              <input
                type="text"
                value={editingTpl.selfDeclarationUploadSelector || 'input[type="file"]'}
                onChange={(e) => setEditingTpl({ ...editingTpl, selfDeclarationUploadSelector: e.target.value })}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Final Submit Button Selector</label>
              <input
                type="text"
                value={editingTpl.submitButtonSelector}
                onChange={(e) => setEditingTpl({ ...editingTpl, submitButtonSelector: e.target.value })}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Self-Declaration Document Template (variables:{' '}
              <code>{'{{customerName}}, {{fatherName}}, {{address}}, {{incomeAmount}}, {{dob}}'}</code>)
            </label>
            <textarea
              rows={2}
              value={editingTpl.selfDocBodyTemplate}
              onChange={(e) => setEditingTpl({ ...editingTpl, selfDocBodyTemplate: e.target.value })}
              className="w-full rounded-lg border border-slate-300 p-2.5 text-xs"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Field Mappings (CSS Selector ← Customer Data)</span>
              <button
                type="button"
                onClick={() =>
                  setEditingTpl({
                    ...editingTpl,
                    fieldMappings: [
                      ...editingTpl.fieldMappings,
                      {
                        id: `fm-${Date.now()}`,
                        portalLabel: 'New Field',
                        portalSelector: 'input[name*="field"]',
                        sourceType: 'service_field',
                        sourceKey: 'custom_field',
                        language: 'both',
                        fieldType: 'text',
                      },
                    ],
                  })
                }
                className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
              >
                + Add Field Mapping
              </button>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {editingTpl.fieldMappings.map((fm: FormAutomationFieldMapping, idx: number) => (
                <div key={fm.id} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-lg border border-slate-200">
                  <input
                    type="text"
                    value={fm.portalLabel}
                    onChange={(e) => {
                      const next = [...editingTpl.fieldMappings];
                      next[idx] = { ...fm, portalLabel: e.target.value };
                      setEditingTpl({ ...editingTpl, fieldMappings: next });
                    }}
                    placeholder="Portal Label"
                    className="col-span-3 h-8 rounded border border-slate-300 px-2 text-[11px]"
                  />
                  <input
                    type="text"
                    value={fm.portalSelector}
                    onChange={(e) => {
                      const next = [...editingTpl.fieldMappings];
                      next[idx] = { ...fm, portalSelector: e.target.value };
                      setEditingTpl({ ...editingTpl, fieldMappings: next });
                    }}
                    placeholder="CSS Selector"
                    className="col-span-4 h-8 rounded border border-slate-300 px-2 text-[11px] font-mono"
                  />
                  <input
                    type="text"
                    value={fm.sourceKey}
                    onChange={(e) => {
                      const next = [...editingTpl.fieldMappings];
                      next[idx] = { ...fm, sourceKey: e.target.value };
                      setEditingTpl({ ...editingTpl, fieldMappings: next });
                    }}
                    placeholder="Data Key"
                    className="col-span-2 h-8 rounded border border-slate-300 px-2 text-[11px] font-mono"
                  />
                  <select
                    value={fm.fieldType || 'text'}
                    onChange={(e) => {
                      const next = [...editingTpl.fieldMappings];
                      next[idx] = {
                        ...fm,
                        fieldType: e.target.value as FormAutomationFieldMapping['fieldType'],
                      };
                      setEditingTpl({ ...editingTpl, fieldMappings: next });
                    }}
                    className="col-span-2 h-8 rounded border border-slate-300 px-1.5 text-[11px] bg-white"
                  >
                    <option value="text">Text</option>
                    <option value="textarea">Textarea</option>
                    <option value="date">Date</option>
                    <option value="number">Number</option>
                    <option value="select">Select</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const next = editingTpl.fieldMappings.filter((_, i) => i !== idx);
                      setEditingTpl({ ...editingTpl, fieldMappings: next });
                    }}
                    className="col-span-1 text-red-500 hover:text-red-700 flex justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingTpl(null)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingTpl}
              className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-60"
            >
              {savingTpl ? 'Saving...' : 'Save Portal Template'}
            </button>
          </div>
        </form>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Portal Catalog, Customer Lookup & Dynamic Bilingual Form */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Bot className="w-4 h-4 text-indigo-600" />
              <span>{lang === 'hi' ? '1. सरकारी पोर्टल व फॉर्म डेटा चुनें' : '1. Select Portal & Applicant Data'}</span>
            </h3>
            {activeTemplate && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTpl(activeTemplate)}
                  className="text-[11px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                >
                  Edit / Upgrade
                </button>
                {!activeTemplate.id.startsWith('auto-edistrict-') && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteTemplate(activeTemplate.id)}
                    className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                  >
                    Delete
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Category Filter Tabs */}
          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategoryFilter(cat);
                  const first = cat === 'ALL' ? templates[0] : templates.find((t) => t.category === cat);
                  if (first) setSelectedTemplateId(first.id);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer border ${
                  categoryFilter === cat
                    ? 'bg-indigo-600 text-white border-indigo-700'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {cat === 'ALL' ? 'All Portals' : cat}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {lang === 'hi' ? 'सरकारी वेबसाइट / फॉर्म चुनें' : 'Target Portal / Govt Form'}
              </label>
              <select
                value={activeTemplate?.id || selectedTemplateId}
                onChange={(e) => {
                  setSelectedTemplateId(e.target.value);
                  setGeneratedDoc(null);
                }}
                className="w-full h-11 rounded-xl border border-slate-300 px-3 text-xs font-medium bg-white"
              >
                {filteredTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {lang === 'hi' && t.nameHi ? t.nameHi : t.name}
                    {t.authMode === 'direct_form' ? ' [Direct Fill]' : t.portalUsername ? ` (${t.portalUsername})` : ''}
                  </option>
                ))}
              </select>
              {activeTemplate && (
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="truncate font-mono">{activeTemplate.portalUrl}</span>
                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                    {AUTH_MODE_BADGES[activeTemplate.authMode || 'login_captcha_otp']?.[lang === 'hi' ? 'hi' : 'en']}
                  </span>
                </div>
              )}
            </div>

            {/* Quick Customer Lookup from Service Requests & Saved Customer Accounts */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
                <UserSearch className="w-3.5 h-3.5 text-indigo-600" />
                <span>{lang === 'hi' ? 'ग्राहक प्रोफाइल / सर्विस रिक्वेस्ट से ऑटो-भरें' : 'Auto-Fill from Customer Vault / Request'}</span>
              </div>
              <select
                value={selectedRequestId}
                onChange={(e) => handleSelectServiceRequest(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs bg-white"
              >
                <option value="">-- Choose Customer Service Request --</option>
                {serviceRequests.map((sr) => (
                  <option key={sr.id} value={sr.id}>
                    {sr.requestCode} · {sr.customerName} ({sr.customerPhone}) — {sr.serviceTitle}
                  </option>
                ))}
              </select>

              <div className="relative">
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder={lang === 'hi' ? 'या मोबाइल नंबर / नाम से पुराना ग्राहक खोजें...' : 'Or search saved customer by Phone / Name...'}
                  className="w-full h-8 rounded-lg border border-slate-300 px-2.5 text-xs bg-white"
                />
                {matchingCustomerHints.length > 0 && (
                  <div className="mt-1 rounded-lg border border-indigo-200 bg-white divide-y divide-slate-100 shadow-sm">
                    {matchingCustomerHints.map((ch) => (
                      <button
                        key={ch.phone}
                        type="button"
                        onClick={() => handleApplyCustomerHint(ch)}
                        className="w-full text-left px-2.5 py-1.5 text-xs hover:bg-indigo-50 flex items-center justify-between cursor-pointer"
                      >
                        <span className="font-semibold text-slate-800">{ch.name}</span>
                        <span className="font-mono text-[11px] text-slate-500">{ch.phone}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Core Identity Fields */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Applicant Name / आवेदक नाम</label>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="प्रार्थी का नाम / Name"
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Mobile Number / मोबाइल</label>
                <input
                  type="text"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="9876543210"
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs font-mono"
                />
              </div>
            </div>

            {/* Dynamic Template-Driven Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {dynamicMappingFields.map((fm) => {
                const isTextarea = fm.fieldType === 'textarea' || fm.sourceKey === 'address';
                return (
                  <div key={fm.id} className={isTextarea ? 'sm:col-span-2' : ''}>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1 truncate" title={fm.portalLabel}>
                      {fm.portalLabel}
                    </label>
                    {isTextarea ? (
                      <textarea
                        rows={2}
                        value={preparedFields[fm.sourceKey] || ''}
                        onChange={(e) => setPreparedFields({ ...preparedFields, [fm.sourceKey]: e.target.value })}
                        placeholder={fm.placeholderHint || fm.portalLabel}
                        className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                      />
                    ) : (
                      <input
                        type={fm.fieldType === 'date' ? 'date' : fm.fieldType === 'number' ? 'text' : 'text'}
                        value={preparedFields[fm.sourceKey] || ''}
                        onChange={(e) => setPreparedFields({ ...preparedFields, [fm.sourceKey]: e.target.value })}
                        placeholder={fm.placeholderHint || fm.portalLabel}
                        className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <Languages className="w-3.5 h-3.5 text-indigo-600" />
                <span>Form Language:</span>
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                {(
                  [
                    { id: 'both', label: 'Hindi + EN' },
                    { id: 'hi', label: 'हिंदी' },
                    { id: 'en', label: 'English' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLanguageMode(opt.id)}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      languageMode === opt.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Self-Made Declaration PDF + Multi-Document Staging */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                  <FileCheck2 className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'स्वप्रमाणित PDF व अतिरिक्त दस्तावेज़' : 'Self-Declaration PDF & Extra Docs'}</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => extraAttachInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                  >
                    <FolderUp className="w-3 h-3" />
                    <span>+ Docs</span>
                  </button>
                  <button
                    type="button"
                    disabled={generatingPdf}
                    onClick={() => void handleGenerateSelfMadeDoc()}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>{generatingPdf ? 'Building...' : generatedDoc ? 'Rebuild PDF' : 'Generate PDF'}</span>
                  </button>
                </div>
              </div>
              <input
                ref={extraAttachInputRef}
                type="file"
                multiple
                accept=".pdf,image/*"
                className="hidden"
                onChange={handleExtraFilesPicked}
              />
              {generatedDoc && (
                <div className="flex items-center justify-between bg-white rounded-lg border border-emerald-200 px-2.5 py-1.5 text-[11px]">
                  <span className="font-mono text-emerald-800 truncate">{generatedDoc.filename} (Ready)</span>
                  <a
                    href={generatedDoc.dataUrl}
                    download={generatedDoc.filename}
                    className="inline-flex items-center gap-1 text-blue-700 font-semibold hover:underline shrink-0"
                  >
                    <Download className="w-3 h-3" />
                    <span>Preview</span>
                  </a>
                </div>
              )}
              {extraAttachments.length > 0 && (
                <div className="space-y-1">
                  {extraAttachments.map((att, idx) => (
                    <div key={idx} className="flex items-center justify-between bg-white rounded-md border border-emerald-200 px-2 py-1 text-[11px]">
                      <span className="inline-flex items-center gap-1 text-slate-700 truncate">
                        <FilePlus2 className="w-3 h-3 text-emerald-700 shrink-0" />
                        <span className="truncate">{att.filename}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setExtraAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-red-500 hover:text-red-700 text-[10px] font-semibold cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={launchingRun || !activeTemplate}
              onClick={() => void handleLaunchAutomationRun()}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-60"
            >
              <Play className="w-4 h-4" />
              <span>
                {launchingRun
                  ? 'Queueing Guided Run...'
                  : lang === 'hi'
                  ? 'PC सॉफ्टवेयर पर स्मार्ट फॉर्म ऑटोमेशन चलाएं'
                  : 'Launch Guided Form Automation on Admin PC'}
              </span>
            </button>
          </div>
        </div>

        {/* Right: Live Automation Runs & Human-in-the-Loop Controls */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'hi'
                  ? '2. लाइव ऑटोमेशन कंट्रोल (CAPTCHA / OTP व एडमिन सबमिट अनुमति)'
                  : '2. Live Portal Run Controls (CAPTCHA, OTP & Final Submit Permission)'}
              </h3>
              <span className="text-[11px] font-mono text-slate-500">{runs.length} run(s)</span>
            </div>

            {runs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                {lang === 'hi'
                  ? 'बाईं ओर से कोई पोर्टल व ग्राहक विवरण चुनकर "स्मार्ट फॉर्म ऑटोमेशन चलाएं" दबाएं।'
                  : 'Select a portal template and applicant details on the left, then click Launch Guided Form Automation.'}
              </div>
            ) : (
              <div className="space-y-4">
                {runs.map((run) => {
                  const stageMeta = RUN_STAGE_LABELS[run.status] || RUN_STAGE_LABELS.idle;
                  return (
                    <div key={run.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-slate-900">{run.runCode}</span>
                            <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${stageMeta.color}`}>
                              {lang === 'hi' ? stageMeta.hi : stageMeta.en}
                            </span>
                            {run.requestCode && (
                              <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-mono text-slate-700">
                                {run.requestCode}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-semibold text-slate-800 mt-1">
                            {run.templateName} · {run.customerName} ({run.customerPhone || 'No phone'})
                          </p>
                          <p className="text-[11px] text-slate-600 mt-0.5">{run.statusMessage}</p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <a
                            href={run.portalUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Portal</span>
                          </a>
                          {!['submitted', 'cancelled', 'error'].includes(run.status) && (
                            <button
                              type="button"
                              onClick={() => void handleRunAction(run.id, 'cancel')}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Stop</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {run.status === 'waiting_captcha' && (
                        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
                          <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                            <KeyRound className="w-4 h-4" />
                            <span>
                              {lang === 'hi'
                                ? 'पोर्टल पर दिख रहा CAPTCHA कोड देखकर यहाँ दर्ज करें:'
                                : 'Read CAPTCHA from portal window & enter below to log in:'}
                            </span>
                          </div>
                          {run.captchaPreviewBase64 && (
                            <img
                              src={
                                run.captchaPreviewBase64.startsWith('data:')
                                  ? run.captchaPreviewBase64
                                  : `data:image/png;base64,${run.captchaPreviewBase64}`
                              }
                              alt="Portal CAPTCHA Preview"
                              className="h-14 rounded-lg border border-amber-300 bg-white p-1"
                            />
                          )}
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={captchaInputs[run.id] || ''}
                              onChange={(e) => setCaptchaInputs({ ...captchaInputs, [run.id]: e.target.value })}
                              placeholder="Enter exact CAPTCHA characters"
                              className="flex-1 h-10 rounded-lg border border-amber-300 bg-white px-3 text-sm font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => void handleRunAction(run.id, 'submit_captcha')}
                              className="h-10 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                            >
                              Submit CAPTCHA & Login
                            </button>
                          </div>
                        </div>
                      )}

                      {run.status === 'waiting_otp' && (
                        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
                          <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                            <Lock className="w-4 h-4" />
                            <span>
                              {lang === 'hi'
                                ? 'पोर्टल ने OTP मांगा है — मोबाइल/ईमेल पर आया OTP डालें:'
                                : 'Portal requested OTP — enter verification code to continue:'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={otpInputs[run.id] || ''}
                              onChange={(e) => setOtpInputs({ ...otpInputs, [run.id]: e.target.value })}
                              placeholder="Enter OTP"
                              className="flex-1 h-10 rounded-lg border border-amber-300 bg-white px-3 text-sm font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => void handleRunAction(run.id, 'submit_otp')}
                              className="h-10 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                            >
                              Verify OTP & Auto-Fill
                            </button>
                          </div>
                        </div>
                      )}

                      {run.status === 'awaiting_admin_submit_permission' && (
                        <div className="rounded-xl border-2 border-emerald-400 bg-emerald-50 p-3.5 space-y-2.5">
                          <div className="flex items-center gap-2 text-xs font-bold text-emerald-950">
                            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                            <span>
                              {lang === 'hi'
                                ? 'सभी विवरण और स्वप्रमाणित दस्तावेज़ पोर्टल पर भर दिए गए हैं! कृपया पोर्टल स्क्रीन जांचकर फाइनल सबमिट की अनुमति दें।'
                                : 'All bilingual fields & self-declaration documents are staged! Inspect the portal screen and grant permission to submit.'}
                            </span>
                          </div>
                          {run.stagingFolderPath && (
                            <p className="text-[11px] font-mono text-emerald-800 flex items-center gap-1.5">
                              <UploadCloud className="w-3.5 h-3.5 shrink-0" />
                              <span>Staging Folder: {run.stagingFolderPath}</span>
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleRunAction(run.id, 'approve_submit')}
                            className="w-full h-11 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                          >
                            {lang === 'hi'
                              ? '✓ Main Admin अनुमति: अभी फाइनल फॉर्म सबमिट करें'
                              : '✓ Main Admin Permission: Approve & Submit Final Form'}
                          </button>
                        </div>
                      )}

                      {Array.isArray(run.logs) && run.logs.length > 0 && (
                        <div className="rounded-lg bg-slate-900 text-slate-200 p-2.5 max-h-28 overflow-y-auto space-y-1 font-mono text-[10px]">
                          {run.logs.slice(-6).map((lg, i) => (
                            <div key={i} className="flex items-start gap-2">
                              <span className="text-slate-500 shrink-0">
                                {new Date(lg.timestamp).toLocaleTimeString()}
                              </span>
                              <span
                                className={
                                  lg.level === 'error'
                                    ? 'text-red-400'
                                    : lg.level === 'ok'
                                    ? 'text-emerald-400'
                                    : lg.level === 'warn'
                                    ? 'text-amber-300'
                                    : 'text-slate-200'
                                }
                              >
                                {lg.message}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
