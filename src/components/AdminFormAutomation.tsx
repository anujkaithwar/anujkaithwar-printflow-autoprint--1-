import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  FilePlus2,
  FolderUp,
  Globe,
  GraduationCap,
  KeyRound,
  Languages,
  Link2,
  Lock,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ScanSearch,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UploadCloud,
  UserSearch,
  Wand2,
  XCircle,
} from 'lucide-react';
import type {
  AutomationBrowserPreference,
  FormAutomationAttachment,
  FormAutomationFieldMapping,
  FormAutomationInspectResult,
  FormAutomationLearnSession,
  FormAutomationRun,
  FormAutomationScannedField,
  FormAutomationTemplate,
  InstalledBrowserInfo,
  Language,
  ServiceRequestItem,
} from '../types';
import { getAppBasePath } from '../utils/api';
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
  initialServiceRequest?: ServiceRequestItem | null;
  onConsumeInitialRequest?: () => void;
  onServicesUpdated?: () => void;
}

const RUN_STAGE_LABELS: Record<FormAutomationRun['status'], { en: string; hi: string; color: string }> = {
  idle: { en: 'Ready', hi: 'तैयार', color: 'bg-slate-100 text-slate-700' },
  queued_for_pc: { en: 'Queued for PC', hi: 'PC के लिए कतार में', color: 'bg-blue-100 text-blue-800' },
  opening_portal: { en: 'Opening Website', hi: 'वेबसाइट खुल रही है', color: 'bg-blue-100 text-blue-800' },
  analyzing_page: { en: 'Reading Page', hi: 'पेज पढ़ा जा रहा है', color: 'bg-cyan-100 text-cyan-800' },
  filling_login: { en: 'Filling Login ID', hi: 'लॉगिन ID भरा जा रहा है', color: 'bg-indigo-100 text-indigo-800' },
  solving_captcha: { en: 'Reading CAPTCHA', hi: 'AI से CAPTCHA पढ़ा जा रहा है', color: 'bg-purple-100 text-purple-800' },
  waiting_captcha: { en: 'Enter CAPTCHA', hi: 'CAPTCHA दर्ज करें', color: 'bg-amber-100 text-amber-800' },
  waiting_otp: { en: 'Enter OTP', hi: 'OTP दर्ज करें', color: 'bg-amber-100 text-amber-800' },
  selecting_service: { en: 'Opening Form', hi: 'फॉर्म खोला जा रहा है', color: 'bg-violet-100 text-violet-800' },
  playing_learned_steps: { en: 'Running Learned Steps', hi: 'सीखे गए स्टेप्स चल रहे हैं', color: 'bg-violet-100 text-violet-900' },
  filling_fields: { en: 'Auto-Filling Form', hi: 'फॉर्म अपने-आप भरा जा रहा है', color: 'bg-violet-100 text-violet-800' },
  waiting_load: { en: 'Waiting Website Load', hi: 'वेबसाइट लोड का इंतज़ार', color: 'bg-amber-100 text-amber-900' },
  staging_documents: { en: 'Attaching Docs', hi: 'दस्तावेज़ जोड़े जा रहे हैं', color: 'bg-sky-100 text-sky-800' },
  verifying_fields: { en: 'Verifying Filled Fields', hi: 'भरे डेटा की जांच हो रही है', color: 'bg-cyan-100 text-cyan-900' },
  awaiting_admin_submit_permission: {
    en: 'Verified — Approve Submit',
    hi: 'जांच पूर्ण — सबमिट अनुमति दें',
    color: 'bg-emerald-100 text-emerald-900',
  },
  submitted: { en: 'Submitted', hi: 'सबमिट हो गया', color: 'bg-emerald-600 text-white' },
  cancelled: { en: 'Stopped', hi: 'रोक दिया गया', color: 'bg-slate-200 text-slate-700' },
  error: { en: 'Error', hi: 'त्रुटि', color: 'bg-red-100 text-red-700' },
};

function mapScannedFieldToMapping(sf: FormAutomationScannedField, index: number): FormAutomationFieldMapping {
  const tag = (sf.tagName || '').toLowerCase();
  const tp = (sf.inputType || '').toLowerCase();
  const rawKey = (sf.suggestedSourceKey || `field_${index + 1}`).trim();
  return {
    id: `auto-${Date.now().toString().slice(-4)}-${index + 1}`,
    portalLabel: (sf.label || sf.nameAttr || sf.idAttr || `Field ${index + 1}`).trim(),
    portalSelector: sf.selector,
    sourceType:
      rawKey === 'customerName' || rawKey === 'customerPhone'
        ? 'customer_profile'
        : 'service_field',
    sourceKey: rawKey || `field_${index + 1}`,
    language: 'both',
    fieldType:
      tag === 'textarea'
        ? 'textarea'
        : tag === 'select'
        ? 'select'
        : tp === 'date'
        ? 'date'
        : tp === 'number'
        ? 'number'
        : tp === 'checkbox'
        ? 'checkbox'
        : tp === 'radio'
        ? 'radio'
        : 'text',
    placeholderHint: sf.placeholder || '',
    ...(Array.isArray(sf.options) && sf.options.length > 0 ? { options: sf.options } : {}),
    ...(sf.waitsForLoad ? { waitsForLoad: true } : {}),
  };
}

export const AdminFormAutomation: React.FC<AdminFormAutomationProps> = ({
  lang,
  apiUrl,
  authHeaders,
  onError,
  onSuccess,
  initialServiceRequest,
  onConsumeInitialRequest,
  onServicesUpdated,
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

  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [selectedRequestId, setSelectedRequestId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [languageMode, setLanguageMode] = useState<'both' | 'hi' | 'en'>('both');

  // Dynamic form values
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [preparedFields, setPreparedFields] = useState<Record<string, string>>({});
  const [generatedDoc, setGeneratedDoc] = useState<{ filename: string; base64: string; dataUrl: string } | null>(null);
  const [extraAttachments, setExtraAttachments] = useState<FormAutomationAttachment[]>([]);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [launchingRun, setLaunchingRun] = useState(false);

  // Interactive CAPTCHA / OTP + Log visibility
  const [captchaInputs, setCaptchaInputs] = useState<Record<string, string>>({});
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [expandedLogsRunIds, setExpandedLogsRunIds] = useState<Record<string, boolean>>({});

  // Unified Simple Auto-Learn Studio state
  const [showAutoLearnPanel, setShowAutoLearnPanel] = useState(false);
  const [autoLearnName, setAutoLearnName] = useState('');
  const [autoLearnUrl, setAutoLearnUrl] = useState('');
  const [autoCreateOnScan, setAutoCreateOnScan] = useState(true);
  const [inspectPending, setInspectPending] = useState<{ requestId: string; targetUrl?: string } | null>(null);
  const [inspectResult, setInspectResult] = useState<FormAutomationInspectResult | null>(null);
  const [selectedScannedIdx, setSelectedScannedIdx] = useState<Record<number, boolean>>({});
  const [learnSession, setLearnSession] = useState<FormAutomationLearnSession | null>(null);
  const [learnWorking, setLearnWorking] = useState(false);
  const [autoBuilding, setAutoBuilding] = useState(false);
  const [cloningWebsiteDirect, setCloningWebsiteDirect] = useState(false);
  const [creatingLinkedForm, setCreatingLinkedForm] = useState(false);
  const [lastLinkedSharePath, setLastLinkedSharePath] = useState<{ templateId: string; path: string; title: string } | null>(null);
  const autoConsumedScanIdRef = useRef<string>('');
  const autoTargetModeRef = useRef<'create_new' | 'update_active'>('create_new');

  // Collapsible Advanced Settings Drawer (Presets, Import/Export, Browser Selection, Raw Selector Editor)
  const [showAdvancedTools, setShowAdvancedTools] = useState(false);
  const [installedBrowsers, setInstalledBrowsers] = useState<InstalledBrowserInfo[]>([]);
  const [browserPreference, setBrowserPreference] = useState<AutomationBrowserPreference>({ mode: 'auto' });
  const [selectedBrowserId, setSelectedBrowserId] = useState<string>('auto');
  const [customBrowserPath, setCustomBrowserPath] = useState<string>('');
  const [scanningBrowsers, setScanningBrowsers] = useState(false);
  const browserPrefInitializedRef = useRef(false);
  const [editingTpl, setEditingTpl] = useState<FormAutomationTemplate | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);

  const importFileRef = useRef<HTMLInputElement | null>(null);
  const extraAttachInputRef = useRef<HTMLInputElement | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/admin/form-automation'), { headers: authHeaders });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to load Form Automation');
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
      setLearnSession(data.learnSession || null);

      const bList: InstalledBrowserInfo[] = Array.isArray(data.installedBrowsers) ? data.installedBrowsers : [];
      setInstalledBrowsers(bList);
      if (data.browserPreference) {
        const bp = data.browserPreference as AutomationBrowserPreference;
        setBrowserPreference(bp);
        if (!browserPrefInitializedRef.current) {
          browserPrefInitializedRef.current = true;
          if (bp.mode === 'custom_path' && bp.executablePath) {
            setSelectedBrowserId('custom');
            setCustomBrowserPath(bp.executablePath);
          } else if (bp.mode === 'browser_id' && bp.browserId) {
            setSelectedBrowserId(bp.browserId);
          } else {
            setSelectedBrowserId('auto');
          }
        }
      }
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

  const hasActiveRun = useMemo(
    () =>
      Boolean(inspectPending) ||
      Boolean(learnSession?.active) ||
      runs.some((r) => !['submitted', 'cancelled', 'error', 'idle'].includes(r.status)),
    [runs, inspectPending, learnSession]
  );

  useEffect(() => {
    if (!hasActiveRun) return;
    const timer = window.setInterval(() => {
      void loadData();
    }, 1800);
    return () => window.clearInterval(timer);
  }, [hasActiveRun, loadData]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0] || null,
    [templates, selectedTemplateId]
  );

  useEffect(() => {
    if (loading || !initialServiceRequest) return;
    const req = initialServiceRequest;
    const matchedTpl =
      templates.find((t) => t.linkedServiceId && t.linkedServiceId === req.serviceId) ||
      templates.find((t) =>
        req.serviceTitle &&
        (t.name.toLowerCase().includes(req.serviceTitle.toLowerCase()) ||
          req.serviceTitle.toLowerCase().includes(t.name.toLowerCase()))
      ) ||
      templates[0];
    if (matchedTpl) {
      setSelectedTemplateId(matchedTpl.id);
    }
    setSelectedRequestId(req.id);
    setCustomerName(req.customerName || '');
    setCustomerPhone(req.customerPhone || '');
    const merged: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.formValues || {})) {
      if (typeof v === 'string') merged[k] = v;
    }
    setPreparedFields(merged);
    setGeneratedDoc(null);
    onSuccess(
      lang === 'hi'
        ? `${req.customerName} (${req.serviceTitle}) का डेटा ऑटो-भरने के लिए तैयार है! नीचे समीक्षा कर Start दबाएं।`
        : `Loaded ${req.customerName}'s submission (${req.serviceTitle}) for website auto-fill!`
    );
    onConsumeInitialRequest?.();
  }, [loading, initialServiceRequest, templates, lang, onSuccess, onConsumeInitialRequest]);

  const buildAndSaveFromInspect = useCallback(
    async (
      scan: FormAutomationInspectResult,
      mode: 'create_new' | 'update_active',
      onlySelected = false
    ) => {
      const picked = scan.fields
        .filter((_, idx) => (!onlySelected ? true : Boolean(selectedScannedIdx[idx])))
        .map((sf, i) => mapScannedFieldToMapping(sf, i));

      if (picked.length === 0) {
        onError(
          lang === 'hi'
            ? 'इस पेज पर कोई फॉर्म फ़ील्ड नहीं मिला — पहले वेबसाइट में फॉर्म खोलें और फिर स्कैन करें।'
            : 'No form input fields found on that page. Open the form page inside the browser first, then scan.'
        );
        return;
      }

      setAutoBuilding(true);
      try {
        const cleanTitle = (autoLearnName || scan.pageTitle || 'Auto-Learned Form')
          .replace(/\s*\|\s*.*$/, '')
          .trim()
          .slice(0, 80);

        const payload: Partial<FormAutomationTemplate> =
          mode === 'update_active' && activeTemplate
            ? {
                ...activeTemplate,
                captchaSelector: scan.detectedCaptchaSelector || activeTemplate.captchaSelector,
                submitButtonSelector: scan.detectedSubmitSelector || activeTemplate.submitButtonSelector,
                selfDeclarationUploadSelector:
                  scan.detectedFileSelectors?.[0] || activeTemplate.selfDeclarationUploadSelector,
                fieldMappings: [
                  ...activeTemplate.fieldMappings,
                  ...picked.filter(
                    (p) => !activeTemplate.fieldMappings.some((ex) => ex.portalSelector === p.portalSelector)
                  ),
                ].slice(0, 35),
                learnedVerified: true,
                lastLearnedAt: new Date().toISOString(),
              }
            : {
                id: '',
                version: 2,
                name: cleanTitle || 'Auto-Learned Form',
                nameHi: cleanTitle || 'ऑटो-लर्न फॉर्म',
                category: 'Auto-Learned Forms',
                portalType: 'custom',
                authMode: scan.detectedLoginPage ? 'login_captcha_otp' : 'direct_form',
                portalUrl: scan.pageUrl || autoLearnUrl || 'https://',
                loginUrl: scan.pageUrl || autoLearnUrl || 'https://',
                loginGatewaySelector: scan.detectedGatewaySelector || '',
                loginGatewayKeywords: scan.detectedGatewayLabel ? [scan.detectedGatewayLabel, 'Login'] : ['Login'],
                usernameSelector: 'input[name*="user" i], input[id*="user" i]',
                passwordSelector: 'input[type="password"]',
                captchaSelector: scan.detectedCaptchaSelector || 'img[src*="captcha" i], img[id*="captcha" i]',
                autoSolveCaptcha: true,
                loginSubmitSelector: scan.detectedSubmitSelector || 'button[type="submit"], input[type="submit"]',
                otpPromptKeywords: ['otp', 'verification code', 'ओटीपी'],
                serviceSelectKeywords: [],
                selfDeclarationUploadSelector: scan.detectedFileSelectors?.[0] || 'input[type="file"]',
                submitButtonSelector: scan.detectedSubmitSelector || 'button[type="submit"], input[type="submit"]',
                portalUsername: '',
                portalPassword: '',
                selfDocTitle: `${cleanTitle || 'Form'} — स्वप्रमाणित घोषणा पत्र`,
                selfDocBodyTemplate:
                  'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि समस्त विवरण सत्य है।',
                fieldMappings: picked.slice(0, 35),
                learnedVerified: true,
                lastLearnedAt: new Date().toISOString(),
                active: true,
              };

        const res = await fetch(apiUrl('/api/admin/form-automation/templates'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not auto-create form');

        if (data.template?.id) {
          setSelectedTemplateId(data.template.id);
        }
        setShowAutoLearnPanel(false);
        setAutoLearnName('');
        onSuccess(
          lang === 'hi'
            ? `बधाई हो! "${data.template?.name || cleanTitle}" ऑटो-लर्न हो गया और ${picked.length} फ़ील्ड अपने-आप नीचे बन गए हैं।`
            : `Auto-learned "${data.template?.name || cleanTitle}" & created ${picked.length} form field(s) automatically!`
        );
        await loadData();
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Failed to build form fields');
      } finally {
        setAutoBuilding(false);
      }
    },
    [
      activeTemplate,
      apiUrl,
      authHeaders,
      autoLearnName,
      autoLearnUrl,
      lang,
      loadData,
      onError,
      onSuccess,
      selectedScannedIdx,
    ]
  );

  // Automatically convert finished scan into ready form fields when Auto-Create is enabled
  useEffect(() => {
    if (
      !autoCreateOnScan ||
      !inspectResult ||
      inspectPending ||
      autoConsumedScanIdRef.current === inspectResult.requestId
    ) {
      return;
    }
    if (showAutoLearnPanel || autoTargetModeRef.current === 'update_active') {
      autoConsumedScanIdRef.current = inspectResult.requestId;
      void buildAndSaveFromInspect(inspectResult, autoTargetModeRef.current, false);
    }
  }, [inspectResult, inspectPending, autoCreateOnScan, showAutoLearnPanel, buildAndSaveFromInspect]);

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
    onSuccess(lang === 'hi' ? `${hint.name} का पिछला डेटा भर दिया गया!` : `Loaded saved data for ${hint.name}!`);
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
          ? 'स्वप्रमाणित घोषणा पत्र PDF तैयार हो गया!'
          : 'Self-Declaration PDF created and attached!'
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
      onSuccess(`${loaded.length} document(s) attached.`);
    }
  };

  const handleLaunchAutomationRun = async () => {
    if (!activeTemplate) {
      onError('Select a form first.');
      return;
    }
    if (!customerName.trim()) {
      onError(lang === 'hi' ? 'आवेदक का नाम दर्ज करें।' : 'Enter applicant name first.');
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

      const matchedBrowser = installedBrowsers.find((b) => b.id === selectedBrowserId);
      const res = await fetch(apiUrl('/api/admin/form-automation/runs'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          templateId: activeTemplate.id,
          serviceRequestId: selectedRequestId || undefined,
          browserId: selectedBrowserId,
          ...(selectedBrowserId === 'custom' && customBrowserPath.trim()
            ? { browserExecutablePath: customBrowserPath.trim(), browserName: 'Custom Browser' }
            : matchedBrowser
            ? { browserExecutablePath: matchedBrowser.executablePath, browserName: matchedBrowser.name }
            : {}),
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
          ? `ऑटो-फ़िल (${data.run.runCode}) PC पर शुरू किया गया!`
          : `Auto-Fill (${data.run.runCode}) started on your PC!`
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
    action: 'submit_captcha' | 'submit_otp' | 'approve_submit' | 'reverify' | 'cancel'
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
            ? 'फाइनल सबमिट अनुमति भेजी गई!'
            : 'Final submit approved!'
          : action === 'reverify'
          ? lang === 'hi'
            ? 'वेबसाइट पर सभी फ़ील्ड दोबारा भरकर जांचे जा रहे हैं...'
            : 'Re-checking & re-verifying filled fields on the live website...'
          : lang === 'hi'
          ? 'इनपुट भेजा गया।'
          : 'Submitted.'
      );
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleCloneWebsiteDirect = async () => {
    const url = autoLearnUrl.trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      onError(
        lang === 'hi'
          ? 'सीधे वेबसाइट फॉर्म कॉपी करने के लिए सही https:// वेबसाइट लिंक डालें।'
          : 'Enter a valid https:// website URL to copy its form.'
      );
      return;
    }
    setCloningWebsiteDirect(true);
    try {
      const res = await fetch(apiUrl('/api/admin/form-automation/clone-website'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          portalUrl: url,
          name: autoLearnName.trim() || undefined,
          createCustomerForm: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not copy form from that URL.');
      }
      if (data.template?.id) {
        setSelectedTemplateId(data.template.id);
      }
      if (data.service?.slug && data.template?.id) {
        const sharePath = `${getAppBasePath()}/${data.service.slug}`;
        setLastLinkedSharePath({
          templateId: data.template.id,
          path: sharePath,
          title: data.service.title || data.template.name,
        });
      }
      onServicesUpdated?.();
      setShowAutoLearnPanel(false);
      setAutoLearnName('');
      onSuccess(
        lang === 'hi'
          ? `वेबसाइट फॉर्म कॉपी हो गया (${data.fieldsCount || 0} फ़ील्ड)! ग्राहक डेटा कलेक्शन फॉर्म व शेयर लिंक भी तैयार है।`
          : `Copied website form (${data.fieldsCount || 0} fields) and created your linked Customer Collection Form!`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to clone website form.');
    } finally {
      setCloningWebsiteDirect(false);
    }
  };

  const handleCreateOrCopyLinkedCustomerForm = async () => {
    if (!activeTemplate) return;
    setCreatingLinkedForm(true);
    try {
      const res = await fetch(apiUrl('/api/admin/form-automation/create-linked-service'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ templateId: activeTemplate.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.service) {
        throw new Error(data.error || 'Could not create linked customer form.');
      }
      const sharePath = `${getAppBasePath()}/${data.service.slug || data.service.code}`;
      const fullUrl = `${window.location.origin}${sharePath}`;
      setLastLinkedSharePath({
        templateId: activeTemplate.id,
        path: sharePath,
        title: data.service.title || activeTemplate.name,
      });
      try {
        await navigator.clipboard.writeText(fullUrl);
      } catch {
        // Fallback if clipboard blocked
      }
      onServicesUpdated?.();
      onSuccess(
        lang === 'hi'
          ? `ग्राहक डेटा कलेक्शन फॉर्म लिंक तैयार और कॉपी हो गया: ${fullUrl}`
          : `Customer Form Link ready & copied: ${fullUrl}`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not link customer form.');
    } finally {
      setCreatingLinkedForm(false);
    }
  };

  // 1-Click Auto-Learn (Scan URL or Open Tab -> Auto-Create Form Fields)
  const handleStartAutoScanLearn = async (mode: 'create_new' | 'update_active') => {
    if (!pcAgentOnline) {
      onError(
        lang === 'hi'
          ? 'पहले अपने Windows PC पर PrintFlow Admin PC Software खोलें।'
          : 'Open PrintFlow Admin PC Software on your Windows PC first.'
      );
      return;
    }
    const cleanUrl = autoLearnUrl.trim();
    const validUrl = cleanUrl && /^https?:\/\//i.test(cleanUrl) ? cleanUrl : undefined;
    if (mode === 'create_new' && cleanUrl && !validUrl) {
      onError(lang === 'hi' ? 'सही वेबसाइट लिंक (https://...) डालें।' : 'Enter a valid https:// website link.');
      return;
    }

    autoTargetModeRef.current = mode;
    autoConsumedScanIdRef.current = '';
    setShowAutoLearnPanel(true);
    try {
      const res = await fetch(apiUrl('/api/admin/form-automation/inspect'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          targetUrl: mode === 'update_active' ? activeTemplate?.portalUrl : validUrl,
          forceNavigate: mode === 'create_new' && Boolean(validUrl),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Scan start failed');
      setInspectPending(data.inspectPending || { requestId: 'pending' });
      setInspectResult(null);
      setSelectedScannedIdx({});
      onSuccess(
        lang === 'hi'
          ? 'PC ब्राउज़र फॉर्म को पढ़ रहा है और उसके फ़ील्ड बना रहा है (3–5 सेकंड)...'
          : 'Scanning form on PC & creating fields automatically (3–5 seconds)...'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Auto-learn scan error');
    }
  };

  // Step-by-Step Interactive Click + Form Learn Mode
  const handleStartInteractiveLearn = async () => {
    if (!pcAgentOnline) {
      onError(
        lang === 'hi'
          ? 'पहले अपने Windows PC पर PrintFlow Admin PC Software खोलें।'
          : 'Start PrintFlow Admin PC Software on Windows first.'
      );
      return;
    }
    const url = autoLearnUrl.trim() || activeTemplate?.portalUrl || '';
    if (!url || !/^https?:\/\//i.test(url)) {
      onError(lang === 'hi' ? 'सिखाने के लिए वेबसाइट लिंक (https://...) डालें।' : 'Enter a valid portal https:// URL to teach.');
      return;
    }
    setLearnWorking(true);
    try {
      const matchedBrowser = installedBrowsers.find((b) => b.id === selectedBrowserId);
      const res = await fetch(apiUrl('/api/admin/form-automation/learn/start'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          portalName: autoLearnName.trim() || 'Learned Form',
          portalUrl: url,
          browserId: selectedBrowserId,
          ...(selectedBrowserId === 'custom' && customBrowserPath.trim()
            ? { browserExecutablePath: customBrowserPath.trim() }
            : matchedBrowser
            ? { browserExecutablePath: matchedBrowser.executablePath }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not start Learn Mode');
      setLearnSession(data.learnSession);
      onSuccess(
        lang === 'hi'
          ? 'लर्निंग चालू! अब PC ब्राउज़र में लॉगिन कर फॉर्म खोलें और फिर "Finish & Create Fields" दबाएं।'
          : 'Learning active! Open the form in PC browser, then click "Finish & Create Fields".'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Learn start failed');
    } finally {
      setLearnWorking(false);
    }
  };

  const handleFinishInteractiveLearn = async () => {
    setLearnWorking(true);
    try {
      await fetch(apiUrl('/api/admin/form-automation/learn/stop'), { method: 'POST', headers: authHeaders });
      const events = learnSession?.events || [];
      if (events.length > 0) {
        const res = await fetch(apiUrl('/api/admin/form-automation/learn/compile'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            templateId: learnSession?.templateId || undefined,
            portalName: learnSession?.portalName || autoLearnName || 'Learned Form',
            portalUrl: learnSession?.portalUrl || autoLearnUrl,
            autoSolveCaptcha: true,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not save learned form');
        setLearnSession(null);
        if (data.template?.id) setSelectedTemplateId(data.template.id);

        // If operator clicked through menus to reach the form without typing into every box yet, automatically scan the open form tab to pull ALL fields!
        if ((data.fieldsCount || 0) < 2) {
          autoTargetModeRef.current = 'update_active';
          autoConsumedScanIdRef.current = '';
          const inspRes = await fetch(apiUrl('/api/admin/form-automation/inspect'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ forceNavigate: false }),
          });
          if (inspRes.ok) {
            const inspData = await inspRes.json();
            setInspectPending(inspData.inspectPending || { requestId: 'pending' });
            setInspectResult(null);
            onSuccess(
              lang === 'hi'
                ? 'क्लिक स्टेप्स सेव हुए — अब खुले फॉर्म के सभी फ़ील्ड ऑटो-स्कैन हो रहे हैं...'
                : 'Navigation saved — now auto-scanning all form fields on the open tab...'
            );
            await loadData();
            return;
          }
        }
        setShowAutoLearnPanel(false);
        onSuccess(
          lang === 'hi'
            ? `फॉर्म ऑटो-लर्न पूरा! ${data.fieldsCount} फ़ील्ड बन गए हैं।`
            : `Learned form saved with ${data.fieldsCount} field(s)!`
        );
        await loadData();
      } else {
        await fetch(apiUrl('/api/admin/form-automation/learn/clear'), { method: 'POST', headers: authHeaders }).catch(() => {});
        setLearnSession(null);
        await handleStartAutoScanLearn('create_new');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Compile failed');
    } finally {
      setLearnWorking(false);
    }
  };

  const handleClearLearnSession = async () => {
    await fetch(apiUrl('/api/admin/form-automation/learn/clear'), { method: 'POST', headers: authHeaders }).catch(() => {});
    setLearnSession(null);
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
      onSuccess(`Synced Govt Presets (+${data.addedCount || 0} new, ${data.upgradedCount || 0} updated).`);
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
    a.download = `printflow-form-templates-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportPackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.templates) ? parsed.templates : [];
      if (arr.length === 0) throw new Error('Invalid template JSON file.');
      const res = await fetch(apiUrl('/api/admin/form-automation/import'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ templates: arr }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      onSuccess(`Imported ${data.importedCount || 0} form template(s).`);
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Invalid JSON pack');
    }
  };

  const handleSaveBrowserChoice = async (nextId: string, nextCustomPath = customBrowserPath) => {
    setSelectedBrowserId(nextId);
    const matched = installedBrowsers.find((b) => b.id === nextId);
    const payload =
      nextId === 'auto'
        ? { mode: 'auto' }
        : nextId === 'custom'
        ? { mode: 'custom_path', browserId: 'custom', browserName: 'Custom Browser', executablePath: nextCustomPath.trim() }
        : {
            mode: 'browser_id',
            browserId: nextId,
            browserName: matched?.name || nextId.toUpperCase(),
            ...(matched?.executablePath ? { executablePath: matched.executablePath } : {}),
          };
    try {
      const res = await fetch(apiUrl('/api/admin/form-automation/browser'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.browserPreference) {
        setBrowserPreference(data.browserPreference);
        onSuccess(`Automation browser: ${matched?.name || nextId}`);
      }
    } catch {
      // Non-fatal
    }
  };

  const handleRefreshInstalledBrowsers = async () => {
    if (!pcAgentOnline) return;
    setScanningBrowsers(true);
    try {
      await fetch(apiUrl('/api/admin/form-automation/browsers/refresh'), { method: 'POST', headers: authHeaders });
      window.setTimeout(() => void loadData().finally(() => setScanningBrowsers(false)), 2400);
    } catch {
      setScanningBrowsers(false);
    }
  };

  const startNewTemplate = () => {
    const now = new Date().toISOString();
    setEditingTpl({
      id: '',
      version: 2,
      name: '',
      nameHi: '',
      category: 'Custom Form',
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
        'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि दी गई सभी जानकारी सत्य है।',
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
      onSuccess(lang === 'hi' ? 'फॉर्म टेम्पलेट सेव हो गया।' : 'Form template saved.');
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
      onSuccess('Form removed.');
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Delete error');
    }
  };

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
        Loading Simple Form Automation...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Simple Top Bar */}
      <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-white to-slate-50 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                pcAgentOnline ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${pcAgentOnline ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span>
                {primaryShopName} PC: {pcAgentOnline ? 'ONLINE' : 'OFFLINE'}
              </span>
            </span>
            <span className="text-[11px] font-semibold text-slate-500">
              {templates.length} {lang === 'hi' ? 'फॉर्म तैयार' : 'Forms Ready'}
            </span>
          </div>
          <h2 className="text-lg font-bold text-slate-900">
            {lang === 'hi'
              ? 'सरल स्मार्ट फॉर्म ऑटोमेशन (Auto-Learn + Auto-Fill)'
              : 'Simple Form Automation (Auto-Learn & Auto-Fill)'}
          </h2>
          <p className="text-xs text-slate-600">
            {lang === 'hi'
              ? 'कोई भी ऑनलाइन फॉर्म लिंक डालें — सिस्टम खुद फॉर्म सीखकर नीचे फ़ील्ड बना देगा, फिर 1 क्लिक में ऑटो-भर देगा।'
              : 'Paste any form URL or open tab — PrintFlow automatically learns its fields, builds the form below, and auto-fills it on PC.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAutoLearnPanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer shadow-sm transition ${
              learnSession?.active || inspectPending
                ? 'bg-rose-600 text-white animate-pulse'
                : 'bg-indigo-700 text-white hover:bg-indigo-800'
            }`}
          >
            {learnSession?.active ? <Radio className="w-4 h-4" /> : <Wand2 className="w-4 h-4" />}
            <span>
              {learnSession?.active
                ? `Learning (${learnSession.events.length})...`
                : inspectPending
                ? lang === 'hi'
                  ? 'फॉर्म पढ़ा जा रहा है...'
                  : 'Scanning Form...'
                : lang === 'hi'
                ? '+ नया फॉर्म ऑटो-लर्न करें'
                : '+ Auto-Learn New Form'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowAdvancedTools((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'सेटिंग्स / टूल्स' : 'Tools'}</span>
            {showAdvancedTools ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Collapsible Advanced Tools Bar (kept tucked away by default so UI stays clean) */}
      {showAdvancedTools && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700">
              {lang === 'hi' ? 'एडवांस पोर्टल व ब्राउज़र सेटिंग्स' : 'Advanced Portals, Import/Export & Browser Setup'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={upgradingPack}
                onClick={() => void handleUpgradeBuiltinPack()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <ArrowUpCircle className="w-3.5 h-3.5" />
                <span>{upgradableCount > 0 ? `Update Govt Pack (${upgradableCount})` : 'Sync Govt Presets'}</span>
              </button>
              <button
                type="button"
                onClick={handleExportPack}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export</span>
              </button>
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import</span>
              </button>
              <input ref={importFileRef} type="file" accept=".json,application/json" className="hidden" onChange={handleImportPackFile} />
              <button
                type="button"
                onClick={startNewTemplate}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Manual Template</span>
              </button>
              {activeTemplate && (
                <>
                  <button
                    type="button"
                    onClick={() => setEditingTpl(activeTemplate)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 cursor-pointer"
                  >
                    Edit Current Selectors
                  </button>
                  {!activeTemplate.id.startsWith('auto-edistrict-') && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteTemplate(activeTemplate.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center pt-2 border-t border-slate-100">
            <div className="md:col-span-3 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <Globe className="w-3.5 h-3.5 text-indigo-600" />
              <span>{lang === 'hi' ? 'PC ब्राउज़र:' : 'PC Browser:'}</span>
            </div>
            <div className="md:col-span-7">
              <select
                value={selectedBrowserId}
                onChange={(e) => void handleSaveBrowserChoice(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="auto">Auto-Detect Edge / Chrome / Brave (Recommended)</option>
                {installedBrowsers.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} {b.version ? `(v${b.version})` : ''} — {b.cdpSupported ? 'Ready' : 'No CDP'}
                  </option>
                ))}
                <option value="custom">Custom .exe Path...</option>
              </select>
              {selectedBrowserId === 'custom' && (
                <div className="flex gap-1.5 mt-1.5">
                  <input
                    type="text"
                    value={customBrowserPath}
                    onChange={(e) => setCustomBrowserPath(e.target.value)}
                    placeholder="C:\Program Files\...\chrome.exe"
                    className="flex-1 h-8 rounded border border-slate-300 px-2 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveBrowserChoice('custom', customBrowserPath)}
                    className="rounded bg-indigo-700 px-3 text-xs font-semibold text-white cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              )}
            </div>
            <div className="md:col-span-2 flex justify-end">
              <button
                type="button"
                disabled={scanningBrowsers}
                onClick={() => void handleRefreshInstalledBrowsers()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${scanningBrowsers ? 'animate-spin' : ''}`} />
                <span>Detect</span>
              </button>
            </div>
          </div>
          {browserPreference.mode !== 'auto' && browserPreference.browserName && (
            <p className="text-[11px] text-slate-500">Active browser: {browserPreference.browserName}</p>
          )}
        </div>
      )}

      {/* Simple Auto-Learn Panel (1-Click Scan -> Auto-Build Form Fields + Interactive Step Recorder) */}
      {(showAutoLearnPanel || learnSession?.active || inspectPending) && (
        <div className="rounded-2xl border-2 border-indigo-400 bg-white p-5 shadow-md space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-600" />
                <span>
                  {lang === 'hi'
                    ? 'फॉर्म ऑटो-लर्न स्टूडियो (खुद फॉर्म समझकर फ़ील्ड बनाएं)'
                    : 'Auto-Learn Form (Scan Website & Auto-Create Form Fields)'}
                </span>
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {lang === 'hi'
                  ? 'वेबसाइट लिंक डालें (या PC ब्राउज़र में खुले फॉर्म को स्कैन करें) — सारे इनपुट, ड्रॉपडाउन और तारीख अपने-आप बन जाएंगे।'
                  : 'Enter the form link below (or leave blank to scan the tab currently open on your PC) — all inputs & dropdowns will be created automatically.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAutoLearnPanel(false)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Close
            </button>
          </div>

          {!learnSession ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {lang === 'hi' ? 'फॉर्म का नाम (वैकल्पिक)' : 'Form Name (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={autoLearnName}
                    onChange={(e) => setAutoLearnName(e.target.value)}
                    placeholder={lang === 'hi' ? 'जैसे: स्कॉलरशिप / निवास फॉर्म' : 'e.g. Scholarship / Exam Form'}
                    className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs"
                  />
                </div>
                <div className="md:col-span-8">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {lang === 'hi' ? 'वेबसाइट / फॉर्म लिंक (खुले टैब के लिए खाली छोड़ें)' : 'Form Website URL (leave blank to learn open PC tab)'}
                  </label>
                  <input
                    type="url"
                    value={autoLearnUrl}
                    onChange={(e) => setAutoLearnUrl(e.target.value)}
                    placeholder="https://example.gov.in/form"
                    className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateOnScan}
                    onChange={(e) => setAutoCreateOnScan(e.target.checked)}
                  />
                  <span>
                    {lang === 'hi'
                      ? 'स्कैन पूरा होते ही फॉर्म फ़ील्ड अपने-आप बना दें (1-Click)'
                      : 'Automatically create form & fields right after scan'}
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={cloningWebsiteDirect}
                    onClick={() => void handleCloneWebsiteDirect()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-60"
                  >
                    <Globe className="w-4 h-4" />
                    <span>
                      {cloningWebsiteDirect
                        ? lang === 'hi'
                          ? 'वेबसाइट कॉपी हो रही है...'
                          : 'Copying Form...'
                        : lang === 'hi'
                        ? '⚡ वेबसाइट फॉर्म कॉपी + ग्राहक फॉर्म बनाएं'
                        : '⚡ Copy Website URL → Customer Form'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(inspectPending) || autoBuilding}
                    onClick={() => void handleStartAutoScanLearn('create_new')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-60"
                  >
                    <ScanSearch className="w-4 h-4" />
                    <span>
                      {inspectPending || autoBuilding
                        ? lang === 'hi'
                          ? 'स्कैन व फ़ील्ड बन रहे हैं...'
                          : 'Scanning & Building...'
                        : lang === 'hi'
                        ? 'PC ब्राउज़र में स्कैन करें'
                        : 'Scan in PC Browser'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={learnWorking}
                    onClick={() => void handleStartInteractiveLearn()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-800 hover:bg-rose-100 cursor-pointer disabled:opacity-60"
                  >
                    <GraduationCap className="w-4 h-4" />
                    <span>{lang === 'hi' ? 'लॉगिन/क्लिक सिखाएं' : 'Learn Login + Clicks'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs">
                <div className="flex items-center gap-2 text-rose-900 font-semibold">
                  <Radio className="w-4 h-4 animate-pulse text-rose-600" />
                  <span>
                    {lang === 'hi'
                      ? `रिकॉर्डिंग चालू (${learnSession.events.length} स्टेप) — PC ब्राउज़र में लॉगिन कर फॉर्म खोलें`
                      : `Recording (${learnSession.events.length} actions) — open the form in your PC browser`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={learnWorking}
                    onClick={() => void handleClearLearnSession()}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={learnWorking}
                    onClick={() => void handleFinishInteractiveLearn()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <Square className="w-3 h-3" />
                    <span>{learnWorking ? 'Creating Fields...' : lang === 'hi' ? 'पूरा करें व फ़ील्ड बनाएं' : 'Finish & Create Fields'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {inspectPending && (
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-xs text-sky-900 flex items-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              <span>
                {lang === 'hi'
                  ? 'PC सॉफ्टवेयर वेबसाइट के सभी फ़ील्ड और ड्रॉपडाउन पढ़ रहा है...'
                  : 'Reading form inputs, dropdowns, and buttons from your PC browser...'}
              </span>
            </div>
          )}

          {inspectResult && !autoCreateOnScan && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between text-xs text-slate-700">
                <span>
                  Found <strong>{inspectResult.fields.length}</strong> fields on <strong>{inspectResult.pageTitle}</strong>
                </span>
                <button
                  type="button"
                  disabled={autoBuilding}
                  onClick={() => void buildAndSaveFromInspect(inspectResult, 'create_new', true)}
                  className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  {autoBuilding ? 'Building...' : 'Create Form Fields Now'}
                </button>
              </div>
              <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {inspectResult.fields.map((f, idx) => (
                  <label key={idx} className="flex items-center gap-2.5 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedScannedIdx[idx])}
                      onChange={(e) => setSelectedScannedIdx((prev) => ({ ...prev, [idx]: e.target.checked }))}
                    />
                    <span className="font-semibold text-slate-800 flex-1 truncate">{f.label}</span>
                    {f.waitsForLoad && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Wait Load
                      </span>
                    )}
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono text-slate-600">
                      {f.tagName === 'select' ? `Dropdown (${f.options?.length || 0})` : f.inputType}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional Raw Selector Editor (only shown when explicitly opened via Tools) */}
      {editingTpl && (
        <form onSubmit={handleSaveTemplate} className="rounded-2xl border-2 border-indigo-300 bg-white p-5 shadow-lg space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900">
              {editingTpl.id ? `Edit Form Template (${editingTpl.name})` : 'New Manual Form Template'}
            </h3>
            <button type="button" onClick={() => setEditingTpl(null)} className="text-xs font-semibold text-slate-500 cursor-pointer">
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Form Name</label>
              <input
                type="text"
                required
                value={editingTpl.name}
                onChange={(e) => setEditingTpl({ ...editingTpl, name: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Portal URL</label>
              <input
                type="url"
                required
                value={editingTpl.portalUrl}
                onChange={(e) => setEditingTpl({ ...editingTpl, portalUrl: e.target.value, loginUrl: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Auth Mode</label>
              <select
                value={editingTpl.authMode || 'login_captcha_otp'}
                onChange={(e) => setEditingTpl({ ...editingTpl, authMode: e.target.value as FormAutomationTemplate['authMode'] })}
                className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs bg-white"
              >
                <option value="login_captcha_otp">ID + Password + CAPTCHA + OTP</option>
                <option value="otp_only">Mobile/Aadhaar + OTP</option>
                <option value="direct_form">Direct Form Auto-Fill</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Saved Login ID</label>
              <input
                type="text"
                value={editingTpl.portalUsername}
                onChange={(e) => setEditingTpl({ ...editingTpl, portalUsername: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Saved Password</label>
              <input
                type="password"
                value={editingTpl.portalPassword}
                onChange={(e) => setEditingTpl({ ...editingTpl, portalPassword: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-300 px-3 text-xs font-mono"
              />
            </div>
          </div>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {editingTpl.fieldMappings.map((fm, idx) => (
              <div key={fm.id} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-lg">
                <input
                  type="text"
                  value={fm.portalLabel}
                  onChange={(e) => {
                    const next = [...editingTpl.fieldMappings];
                    next[idx] = { ...fm, portalLabel: e.target.value };
                    setEditingTpl({ ...editingTpl, fieldMappings: next });
                  }}
                  className="col-span-3 h-8 rounded border border-slate-300 px-2 text-xs"
                />
                <input
                  type="text"
                  value={fm.portalSelector}
                  onChange={(e) => {
                    const next = [...editingTpl.fieldMappings];
                    next[idx] = { ...fm, portalSelector: e.target.value };
                    setEditingTpl({ ...editingTpl, fieldMappings: next });
                  }}
                  className="col-span-4 h-8 rounded border border-slate-300 px-2 text-xs font-mono"
                />
                <select
                  value={fm.fieldType || 'text'}
                  onChange={(e) => {
                    const next = [...editingTpl.fieldMappings];
                    next[idx] = { ...fm, fieldType: e.target.value as FormAutomationFieldMapping['fieldType'] };
                    setEditingTpl({ ...editingTpl, fieldMappings: next });
                  }}
                  className="col-span-2 h-8 rounded border border-slate-300 px-1.5 text-xs bg-white"
                >
                  <option value="text">Text</option>
                  <option value="textarea">Textarea</option>
                  <option value="select">Dropdown</option>
                  <option value="date">Date</option>
                  <option value="number">Number</option>
                  <option value="radio">Radio</option>
                  <option value="checkbox">Checkbox</option>
                </select>
                <label className="col-span-2 inline-flex items-center gap-1 text-[10px] font-semibold text-slate-700 cursor-pointer" title="Wait for website load/AJAX after filling this field">
                  <input
                    type="checkbox"
                    checked={Boolean(fm.waitsForLoad)}
                    onChange={(e) => {
                      const next = [...editingTpl.fieldMappings];
                      next[idx] = { ...fm, waitsForLoad: e.target.checked };
                      setEditingTpl({ ...editingTpl, fieldMappings: next });
                    }}
                  />
                  <span>Wait</span>
                </label>
                <button
                  type="button"
                  onClick={() => setEditingTpl({ ...editingTpl, fieldMappings: editingTpl.fieldMappings.filter((_, i) => i !== idx) })}
                  className="col-span-1 text-red-500 flex justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditingTpl(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold cursor-pointer">
              Cancel
            </button>
            <button type="submit" disabled={savingTpl} className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-semibold text-white cursor-pointer">
              {savingTpl ? 'Saving...' : 'Save Template'}
            </button>
          </div>
        </form>
      )}

      {/* Main Clean 2-Step Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Step 1 (Pick/Learn Form) + Step 2 (Auto-Created Fields) */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Bot className="w-4 h-4 text-indigo-600" />
              <span>{lang === 'hi' ? '1. फॉर्म चुनें व डेटा भरें' : '1. Choose Form & Fill Details'}</span>
            </h3>
            {activeTemplate && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={creatingLinkedForm}
                  onClick={() => void handleCreateOrCopyLinkedCustomerForm()}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                  title="Create or copy the public Customer Data Collection Form link synced with this website"
                >
                  <Link2 className="w-3 h-3" />
                  <span>
                    {creatingLinkedForm
                      ? '...'
                      : lang === 'hi'
                      ? 'ग्राहक फॉर्म लिंक'
                      : 'Customer Form Link'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(inspectPending) || autoBuilding}
                  onClick={() => void handleStartAutoScanLearn('update_active')}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                  title="Re-scan currently open browser tab and update this form's fields automatically"
                >
                  <RefreshCw className={`w-3 h-3 ${inspectPending ? 'animate-spin' : ''}`} />
                  <span>{lang === 'hi' ? 'फ़ील्ड री-लर्न करें' : 'Re-Learn Fields'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Select Form Dropdown */}
          <div>
            <select
              value={activeTemplate?.id || selectedTemplateId}
              onChange={(e) => {
                setSelectedTemplateId(e.target.value);
                setGeneratedDoc(null);
              }}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-xs font-semibold bg-white text-slate-800"
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {lang === 'hi' && t.nameHi ? t.nameHi : t.name} ({t.fieldMappings.length} fields)
                </option>
              ))}
            </select>
            {activeTemplate && (
              <p className="mt-1 text-[11px] font-mono text-slate-500 truncate">{activeTemplate.portalUrl}</p>
            )}
            {lastLinkedSharePath && activeTemplate && lastLinkedSharePath.templateId === activeTemplate.id && (
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-900">
                <span className="font-mono truncate">
                  {window.location.origin}
                  {lastLinkedSharePath.path}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}${lastLinkedSharePath.path}`;
                    void navigator.clipboard.writeText(url);
                    onSuccess(`Copied ${url}`);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-white border border-emerald-300 px-2 py-0.5 text-[10px] font-bold text-emerald-800 cursor-pointer shrink-0"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
              </div>
            )}
          </div>

          {/* Compact Customer Auto-Fill Lookup */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
              <UserSearch className="w-3.5 h-3.5 text-indigo-600" />
              <span>{lang === 'hi' ? 'ग्राहक से ऑटो-भरें (वैकल्पिक)' : 'Quick Auto-Fill from Customer (Optional)'}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={selectedRequestId}
                onChange={(e) => handleSelectServiceRequest(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
              >
                <option value="">-- Service Request --</option>
                {serviceRequests.map((sr) => (
                  <option key={sr.id} value={sr.id}>
                    {sr.customerName} · {sr.serviceTitle}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder={lang === 'hi' ? 'नाम या मोबाइल खोजें...' : 'Search Name / Phone...'}
                className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs bg-white"
              />
            </div>
            {matchingCustomerHints.length > 0 && (
              <div className="rounded-lg border border-indigo-200 bg-white divide-y divide-slate-100 shadow-sm">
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

          {/* Primary Name & Mobile */}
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
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Mobile / मोबाइल</label>
              <input
                type="text"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="9876543210"
                className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs font-mono"
              />
            </div>
          </div>

          {/* Auto-Generated Dynamic Form Fields */}
          {dynamicMappingFields.length > 0 && (
            <div className="space-y-2.5 pt-1 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-indigo-900">
                  {lang === 'hi'
                    ? `फॉर्म के ऑटो-बने फ़ील्ड (${dynamicMappingFields.length})`
                    : `Auto-Learned Form Fields (${dynamicMappingFields.length})`}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {dynamicMappingFields.map((fm) => {
                  const isTextarea = fm.fieldType === 'textarea' || fm.sourceKey === 'address';
                  const hasDropdownOpts = fm.fieldType === 'select' && Array.isArray(fm.options) && fm.options.length > 0;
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
                      ) : hasDropdownOpts ? (
                        <select
                          value={preparedFields[fm.sourceKey] || ''}
                          onChange={(e) => setPreparedFields({ ...preparedFields, [fm.sourceKey]: e.target.value })}
                          className="w-full h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
                        >
                          <option value="">-- Select {fm.portalLabel} --</option>
                          {fm.options!.map((opt, oi) => (
                            <option key={oi} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={fm.fieldType === 'date' ? 'date' : 'text'}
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
            </div>
          )}

          {/* Compact Language + Self-Declaration PDF + Launch */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-600">
              <Languages className="w-3.5 h-3.5 text-indigo-600" />
              <span>Language:</span>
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

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                <FileCheck2 className="w-4 h-4" />
                <span>{lang === 'hi' ? 'दस्तावेज़ व PDF' : 'Documents & Self-PDF'}</span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => extraAttachInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                >
                  <FolderUp className="w-3 h-3" />
                  <span>+ Attach Files</span>
                </button>
                <button
                  type="button"
                  disabled={generatingPdf}
                  onClick={() => void handleGenerateSelfMadeDoc()}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{generatingPdf ? 'Building...' : generatedDoc ? 'PDF Ready' : 'Make PDF'}</span>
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
                <span className="font-mono text-emerald-800 truncate">{generatedDoc.filename}</span>
                <a href={generatedDoc.dataUrl} download={generatedDoc.filename} className="inline-flex items-center gap-1 text-blue-700 font-semibold hover:underline shrink-0">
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
                      className="text-red-500 text-[10px] font-semibold cursor-pointer"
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
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-60"
          >
            <Play className="w-4 h-4" />
            <span>
              {launchingRun
                ? 'Starting...'
                : lang === 'hi'
                ? 'PC पर फॉर्म ऑटो-भरना शुरू करें'
                : 'Start Auto-Fill on Windows PC'}
            </span>
          </button>
        </div>

        {/* Right: Step 2 Live CAPTCHA / OTP & Final Submit Control */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'hi' ? '2. लाइव कंट्रोल (CAPTCHA / OTP व फाइनल सबमिट)' : '2. Live Controls (CAPTCHA, OTP & Submit Approval)'}
            </h3>
            <span className="text-[11px] font-mono text-slate-500">{runs.length} run(s)</span>
          </div>

          {runs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-xs text-slate-500">
              {lang === 'hi'
                ? 'बाईं ओर कोई फॉर्म चुनें (या "+ नया फॉर्म ऑटो-लर्न करें" दबाएं), विवरण भरें और Start Auto-Fill दबाएं।'
                : 'Choose a form on the left (or click "+ Auto-Learn New Form"), fill details, and click Start Auto-Fill.'}
            </div>
          ) : (
            <div className="space-y-3">
              {runs.map((run) => {
                const stageMeta = RUN_STAGE_LABELS[run.status] || RUN_STAGE_LABELS.idle;
                const logsOpen = Boolean(expandedLogsRunIds[run.id]);
                return (
                  <div key={run.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-slate-900">{run.runCode}</span>
                          <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${stageMeta.color}`}>
                            {lang === 'hi' ? stageMeta.hi : stageMeta.en}
                          </span>
                          {run.aiSolvedCaptchaText && (
                            <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-purple-900">
                              AI CAPTCHA: {run.aiSolvedCaptchaText}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-slate-800 mt-1">
                          {run.templateName} · {run.customerName}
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
                          <span>Open Site</span>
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
                          <span>{lang === 'hi' ? 'CAPTCHA कोड दर्ज करें:' : 'Enter CAPTCHA code to continue:'}</span>
                        </div>
                        {run.captchaPreviewBase64 && (
                          <img
                            src={
                              run.captchaPreviewBase64.startsWith('data:')
                                ? run.captchaPreviewBase64
                                : `data:image/png;base64,${run.captchaPreviewBase64}`
                            }
                            alt="CAPTCHA Preview"
                            className="h-14 rounded-lg border border-amber-300 bg-white p-1"
                          />
                        )}
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={captchaInputs[run.id] || ''}
                            onChange={(e) => setCaptchaInputs({ ...captchaInputs, [run.id]: e.target.value })}
                            placeholder="CAPTCHA"
                            className="flex-1 h-10 rounded-lg border border-amber-300 bg-white px-3 text-sm font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRunAction(run.id, 'submit_captcha')}
                            className="h-10 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                          >
                            Submit CAPTCHA
                          </button>
                        </div>
                      </div>
                    )}

                    {run.status === 'waiting_otp' && (
                      <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                          <Lock className="w-4 h-4" />
                          <span>{lang === 'hi' ? 'मोबाइल OTP डालें:' : 'Enter OTP code:'}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={otpInputs[run.id] || ''}
                            onChange={(e) => setOtpInputs({ ...otpInputs, [run.id]: e.target.value })}
                            placeholder="OTP"
                            className="flex-1 h-10 rounded-lg border border-amber-300 bg-white px-3 text-sm font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRunAction(run.id, 'submit_otp')}
                            className="h-10 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                          >
                            Verify OTP
                          </button>
                        </div>
                      </div>
                    )}

                    {run.status === 'awaiting_admin_submit_permission' && (
                      <div className="rounded-xl border-2 border-emerald-400 bg-emerald-50 p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-bold text-emerald-950">
                            <ShieldCheck className="w-4 h-4 text-emerald-700" />
                            <span>
                              {lang === 'hi'
                                ? 'फॉर्म भर दिया गया व जांच पूरी हुई! फाइनल सबमिट की अनुमति दें।'
                                : 'Form filled & verified on website! Review verification below and approve submit.'}
                            </span>
                          </div>
                          {run.verificationReport && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                                run.verificationReport.allVerified
                                  ? 'bg-emerald-200 text-emerald-950'
                                  : 'bg-amber-200 text-amber-950'
                              }`}
                            >
                              {run.verificationReport.allVerified ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {run.verificationReport.matchedCount}/{run.verificationReport.totalChecked}{' '}
                                {lang === 'hi' ? 'सत्यापित' : 'Verified'}
                              </span>
                            </span>
                          )}
                        </div>

                        {run.verificationReport && run.verificationReport.fields.length > 0 && (
                          <div className="rounded-lg border border-emerald-200 bg-white overflow-hidden">
                            <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 text-[11px]">
                              {run.verificationReport.fields.map((vf, idx) => (
                                <div
                                  key={idx}
                                  className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0 flex-1">
                                    <span className="font-semibold text-slate-800">{vf.label}: </span>
                                    <span className="text-slate-600 break-all">
                                      {vf.actual || (lang === 'hi' ? '(खाली)' : '(empty)')}
                                    </span>
                                    {!vf.matched && vf.expected && (
                                      <span className="ml-1.5 text-[10px] text-amber-700">
                                        (Expected: {vf.expected})
                                      </span>
                                    )}
                                  </div>
                                  <span
                                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                      vf.status === 'matched'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-amber-100 text-amber-900'
                                    }`}
                                  >
                                    {vf.status === 'matched' ? 'Matched' : vf.status === 'missing' ? 'Missing' : 'Check'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {run.stagingFolderPath && (
                          <p className="text-[11px] font-mono text-emerald-800 flex items-center gap-1.5">
                            <UploadCloud className="w-3.5 h-3.5 shrink-0" />
                            <span>Docs Folder: {run.stagingFolderPath}</span>
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleRunAction(run.id, 'reverify')}
                            className="h-11 rounded-xl border border-emerald-600 bg-white px-3.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>{lang === 'hi' ? 'दोबारा जांचें' : 'Re-Check & Re-Fill'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRunAction(run.id, 'approve_submit')}
                            className="flex-1 h-11 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                          >
                            {lang === 'hi' ? '✓ अभी फाइनल सबमिट करें' : '✓ Approve & Final Submit'}
                          </button>
                        </div>
                      </div>
                    )}

                    {Array.isArray(run.logs) && run.logs.length > 0 && (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedLogsRunIds((prev) => ({ ...prev, [run.id]: !prev[run.id] }))
                          }
                          className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          {logsOpen ? 'Hide step details' : `View step details (${run.logs.length})`}
                        </button>
                        {logsOpen && (
                          <div className="mt-1.5 rounded-lg bg-slate-900 text-slate-200 p-2.5 max-h-28 overflow-y-auto space-y-1 font-mono text-[10px]">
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
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
