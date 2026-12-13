import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BellRing,
  Briefcase,
  Camera,
  CheckCircle2,
  CreditCard,
  Crop,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileKey2,
  FileText,
  Grid2x2,
  History,
  IdCard,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  Minus,
  Navigation,
  Newspaper,
  Phone,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck,
  Upload,
  User,
  UserPlus,
  UserSquare2,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import { copy, getPaperTypeLabel, getPrinterProfileLabel, getStatusLabel } from '../i18n';
import { BatchPrintWorkspace } from './BatchPrintWorkspace';
import { DeliveryLiveMap } from './DeliveryLiveMap';
import { DigitalServicesPortal } from './DigitalServicesPortal';
import { DocumentStudio, type StudioToolMode } from './DocumentStudio';
import { CustomerChatCallDrawer } from './LiveChatAndCallPanel';
import { MotionGraphicsShowcase } from './MotionGraphicsShowcase';
import { AdSenseScriptLoader, PortalAdBanner } from './PortalAdBanner';
import { PrintPreviewModal } from './PrintPreviewModal';
import { PrintStatus } from './PrintStatus';
import { PublicPostsPortal } from './PublicPostsPortal';
import { ResumeBuilder } from './ResumeBuilder';
import type {
  BlankPageInspection,
  CallSignalEvent,
  ChatMessageItem,
  ColorMode,
  CustomerProfile,
  DeliveryAddress,
  FulfillmentMode,
  Language,
  PaperSize,
  PaperType,
  PaymentGatewayProvider,
  PrintBatch,
  PrintJob,
  PrintOrientation,
  PrintSides,
  PublicConfig,
} from '../types';
import {
  apiUrl,
  getAppBasePath,
  getOrCreateClientDeviceId,
  resolveSafeAnnouncementHref,
} from '../utils/api';
import {
  inspectPdfProtection,
  parsePageRangeNumbers,
  renderPdfPagesAsImages,
  slicePdfByPageRange,
  unlockPdfToFile,
} from '../utils/documentStudioUtils';
import { inspectFileForBlankOrSolidPages } from '../utils/pageContentAnalyzer';
import { generateQrDataUrl } from '../utils/qrHelper';
import { generateJobReceiptPdf } from '../utils/receiptPdf';
import { createSamplePrintPdf } from '../utils/samplePdf';
import { playBlankAlertTone } from '../utils/soundEffects';

interface CashfreeCheckoutResult {
  error?: { message?: string };
  redirect?: boolean;
  paymentDetails?: { paymentMessage?: string };
}

interface CashfreeInstance {
  checkout: (options: {
    paymentSessionId: string;
    redirectTarget?: '_self' | '_blank' | '_top' | '_modal';
  }) => Promise<CashfreeCheckoutResult>;
}

declare global {
  interface Window {
    Cashfree?: (opts: { mode: 'sandbox' | 'production' }) => CashfreeInstance;
    Razorpay?: new (options: {
      key: string;
      amount: number;
      currency: string;
      name: string;
      description?: string;
      order_id: string;
      prefill?: { name?: string; contact?: string };
      handler: (response: { razorpay_payment_id?: string }) => void;
    }) => { open: () => void };
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

const scriptLoadPromises = new Map<string, Promise<void>>();

function loadExternalScript(src: string): Promise<void> {
  const existing = scriptLoadPromises.get(src);
  if (existing) return existing;

  const promise = new Promise<void>((resolve, reject) => {
    const already = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null;
    if (already) {
      if (already.dataset.loaded === '1') {
        resolve();
        return;
      }
      already.addEventListener('load', () => resolve(), { once: true });
      already.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => {
      scriptLoadPromises.delete(src);
      reject(new Error(`Failed to load ${src}`));
    };
    document.head.appendChild(script);
  });

  scriptLoadPromises.set(src, promise);
  return promise;
}

function isValidTenDigitPhone(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

const CUSTOMER_SESSION_STORAGE_KEY = 'pf_customer_session_v1';
const CUSTOMER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function readStoredCustomerSession(): { token: string; expiresAt: number } | null {
  try {
    const raw = window.localStorage.getItem(CUSTOMER_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; expiresAt?: unknown };
    if (
      typeof parsed?.token === 'string' &&
      parsed.token.trim().length > 0 &&
      typeof parsed?.expiresAt === 'number' &&
      parsed.expiresAt > Date.now()
    ) {
      return { token: parsed.token, expiresAt: parsed.expiresAt };
    }
    window.localStorage.removeItem(CUSTOMER_SESSION_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

function saveStoredCustomerSession(token: string) {
  try {
    window.localStorage.setItem(
      CUSTOMER_SESSION_STORAGE_KEY,
      JSON.stringify({ token, expiresAt: Date.now() + CUSTOMER_SESSION_TTL_MS })
    );
  } catch {
    // Ignore storage quota / privacy mode error
  }
}

function clearStoredCustomerSession() {
  try {
    window.localStorage.removeItem(CUSTOMER_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage error
  }
}

export { AdSenseScriptLoader };

interface PrintStudioProps {
  lang: Language;
  config: PublicConfig;
  initialJobCode?: string;
  initialBatchCode?: string;
  sourceMode: 'web_upload' | 'kiosk_qr';
  liveJobUpdate: PrintJob | null;
  liveEventCounter?: number;
  liveChatMessage?: ChatMessageItem | null;
  liveCallSignal?: CallSignalEvent | null;
}

export const PrintStudio: React.FC<PrintStudioProps> = ({
  lang,
  config,
  initialJobCode,
  initialBatchCode,
  sourceMode,
  liveJobUpdate,
  liveEventCounter = 0,
  liveChatMessage = null,
  liveCallSignal = null,
}) => {
  const t = copy[lang];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const addMoreSingleRef = useRef<HTMLInputElement | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const printFrameRef = useRef<HTMLIFrameElement | null>(null);

  const [studioPortalTab, setStudioPortalTab] = useState<'print' | 'posts' | 'resume' | 'services'>('print');
  const [pendingServicesAuthResume, setPendingServicesAuthResume] = useState(false);
  const [showSinglePreview, setShowSinglePreview] = useState(false);

  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [updatingOptions, setUpdatingOptions] = useState(false);
  const [paying, setPaying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [blankScanNotice, setBlankScanNotice] = useState('');

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [phoneValidationError, setPhoneValidationError] = useState(false);
  const [pendingEditedUpload, setPendingEditedUpload] = useState<{
    file: File;
    opts?: {
      colorMode?: ColorMode;
      paperSize?: PaperSize;
      paperType?: PaperType;
      isPhotoSheet?: boolean;
      photoCount?: number;
      photoSheetSummary?: string;
    };
  } | null>(null);
  const [lookupInput, setLookupInput] = useState(initialBatchCode || initialJobCode || '');

  // Regular Customer Account state (persisted for 30 days in localStorage until manual logout)
  const [customerToken, setCustomerToken] = useState<string>(
    () => readStoredCustomerSession()?.token || ''
  );
  const [customerProfile, setCustomerProfile] = useState<CustomerProfile | null>(null);
  const [customerRecentJobs, setCustomerRecentJobs] = useState<PrintJob[]>([]);
  const [showCustomerAuthModal, setShowCustomerAuthModal] = useState(false);
  const [customerAuthMode, setCustomerAuthMode] = useState<'login' | 'register'>('login');
  const [custAuthPhone, setCustAuthPhone] = useState('');
  const [custAuthName, setCustAuthName] = useState('');
  const [custAuthPin, setCustAuthPin] = useState('');
  const [custAuthError, setCustAuthError] = useState('');
  const [custAuthLoading, setCustAuthLoading] = useState(false);
  const [showCustomerOrders, setShowCustomerOrders] = useState(false);
  const [showCustomerCerts, setShowCustomerCerts] = useState(false);

  const [activeJob, setActiveJob] = useState<PrintJob | null>(null);
  const [activeBatch, setActiveBatch] = useState<PrintBatch | null>(null);
  const [batchJobs, setBatchJobs] = useState<PrintJob[]>([]);
  const [batchUpdatingJobId, setBatchUpdatingJobId] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [loyaltyPayPhoneInput, setLoyaltyPayPhoneInput] = useState('');
  const [payingWithLoyalty, setPayingWithLoyalty] = useState(false);

  // Loyalty Points state
  const [loyaltyPhoneInput, setLoyaltyPhoneInput] = useState('');
  const [loyaltyBalance, setLoyaltyBalance] = useState<{
    phone: string;
    points: number;
    totalJobsCompleted: number;
  } | null>(null);
  const [checkingLoyalty, setCheckingLoyalty] = useState(false);
  const [claimPhoneInput, setClaimPhoneInput] = useState('');
  const [claimingLoyalty, setClaimingLoyalty] = useState(false);
  const [loyaltyError, setLoyaltyError] = useState('');
  const [downloadingReceipt, setDownloadingReceipt] = useState(false);

  // Payment Gateway Checkout State
  const [gatewaySession, setGatewaySession] = useState<{
    gateway: PaymentGatewayProvider;
    orderId: string;
    environment?: 'sandbox' | 'production';
    checkoutUrl?: string;
    paymentSessionId?: string;
    keyId?: string;
    amountPaise?: number;
    mode: 'live_api' | 'sandbox_demo';
  } | null>(null);
  const [verifyingGateway, setVerifyingGateway] = useState(false);
  const [launchingCheckout, setLaunchingCheckout] = useState(false);
  const autoBrowserPrintedRef = useRef<Set<string>>(new Set());

  // Document & Photo Edit Studio + Password PDF Unlock Modal State
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioMode, setStudioMode] = useState<StudioToolMode>('crop');
  const [studioInitialImg, setStudioInitialImg] = useState<string | undefined>(undefined);
  const [studioInitialName, setStudioInitialName] = useState<string | undefined>(undefined);
  const [studioEditingJobId, setStudioEditingJobId] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);

  const [pendingLockedPdf, setPendingLockedPdf] = useState<File | null>(null);
  const [lockedPdfPwd, setLockedPdfPwd] = useState('');
  const [showLockedPdfPwd, setShowLockedPdfPwd] = useState(false);
  const [lockedPdfError, setLockedPdfError] = useState('');
  const [unlockingLockedPdf, setUnlockingLockedPdf] = useState(false);
  const [unlockProgressText, setUnlockProgressText] = useState('');

  // Home Delivery & COD Checkout State
  const [pendingDeliveryAuthResume, setPendingDeliveryAuthResume] = useState(false);
  const [deliveryPanelExpanded, setDeliveryPanelExpanded] = useState(false);
  const [addrFullName, setAddrFullName] = useState('');
  const [addrPhone, setAddrPhone] = useState('');
  const [addrLine1, setAddrLine1] = useState('');
  const [addrLine2, setAddrLine2] = useState('');
  const [addrLandmark, setAddrLandmark] = useState('');
  const [addrCity, setAddrCity] = useState('');
  const [addrPincode, setAddrPincode] = useState('');
  const [addrLat, setAddrLat] = useState<number | null>(null);
  const [addrLng, setAddrLng] = useState<number | null>(null);
  const [showDeliveryMapPicker, setShowDeliveryMapPicker] = useState(false);
  const [savingDelivery, setSavingDelivery] = useState(false);
  const [locatingDeliveryGps, setLocatingDeliveryGps] = useState(false);
  const [payingCod, setPayingCod] = useState(false);

  // Custom Page Range UX + Browser PDF Subset Slicing State
  const [pageRangeInput, setPageRangeInput] = useState('all');
  const [preparingRange, setPreparingRange] = useState(false);
  const subsetSyncPromiseRef = useRef<Promise<void> | null>(null);
  const originalPdfBytesCacheRef = useRef<{ jobId: string; nonce: number; bytes: Uint8Array } | null>(null);

  useEffect(() => {
    setPageRangeInput(activeJob?.options.pageRange || 'all');
  }, [activeJob?.id, activeJob?.options.pageRange]);

  useEffect(() => {
    if (studioPortalTab === 'resume' && config.accessPermissions?.resumeBuilder === false) {
      setStudioPortalTab('print');
    } else if (studioPortalTab === 'services' && config.accessPermissions?.digitalServices === false) {
      setStudioPortalTab('print');
    }
  }, [studioPortalTab, config.accessPermissions]);

  useEffect(() => {
    if (activeJob?.deliveryAddress) {
      const a = activeJob.deliveryAddress;
      setAddrFullName(a.fullName || '');
      setAddrPhone(a.phone || '');
      setAddrLine1(a.addressLine1 || '');
      setAddrLine2(a.addressLine2 || '');
      setAddrLandmark(a.landmark || '');
      setAddrCity(a.city || '');
      setAddrPincode(a.pincode || '');
      setAddrLat(typeof a.lat === 'number' ? a.lat : null);
      setAddrLng(typeof a.lng === 'number' ? a.lng : null);
      if (activeJob.fulfillmentMode === 'delivery') {
        setDeliveryPanelExpanded(true);
      }
    }
  }, [activeJob?.id, activeJob?.deliveryAddress, activeJob?.fulfillmentMode]);

  useEffect(() => {
    const stored = readStoredCustomerSession();
    if (stored?.token) {
      void refreshCustomerSession(stored.token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (initialBatchCode) {
      void handleLookup(initialBatchCode);
    } else if (initialJobCode) {
      void handleLookup(initialJobCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialJobCode, initialBatchCode]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const returnJob = params.get('job');
    const returnBatch = params.get('batch');
    const returnGateway = params.get('gateway') as PaymentGatewayProvider | null;
    const returnOrderId = params.get('order_id');
    if (returnBatch && returnGateway && returnOrderId && !activeBatch) {
      void (async () => {
        try {
          const res = await fetch(apiUrl(`/api/batches/${encodeURIComponent(returnBatch)}`));
          if (!res.ok) return;
          const data = await res.json();
          if (data.batch) {
            setActiveBatch(data.batch);
            setBatchJobs(data.jobs || []);
            setQrDataUrl(data.qrDataUrl || '');
            if (data.batch.paymentStatus !== 'paid') {
              await verifyBatchGatewayOrder(data.batch.id, returnGateway, returnOrderId);
            }
          }
        } catch {
          // Ignore transient return URL lookup error
        }
      })();
      return;
    }
    if (returnJob && returnGateway && returnOrderId && !activeJob) {
      void (async () => {
        try {
          const res = await fetch(apiUrl(`/api/jobs/${encodeURIComponent(returnJob)}`));
          if (!res.ok) return;
          const data = await res.json();
          if (data.job) {
            setActiveJob(data.job);
            setQrDataUrl(data.qrDataUrl || '');
            if (data.job.paymentStatus !== 'paid') {
              await verifyGatewayOrder(data.job.id, returnGateway, returnOrderId);
            }
          }
        } catch {
          // Ignore transient return URL lookup error
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!liveJobUpdate) return;
    if (activeJob && liveJobUpdate.id === activeJob.id) {
      setActiveJob(liveJobUpdate);
    }
    if (activeBatch) {
      setBatchJobs((prev) =>
        prev.some((j) => j.id === liveJobUpdate.id)
          ? prev.map((j) => (j.id === liveJobUpdate.id ? liveJobUpdate : j))
          : prev
      );
    }
  }, [liveJobUpdate, activeJob, activeBatch]);

  // Auto-open browser print sheet once when bridgeMode is browser_auto and Counter PC Agent is offline
  useEffect(() => {
    if (!activeJob || activeJob.paymentStatus !== 'paid' || activeJob.printStatus !== 'queued') return;
    if (!config.payment.autoPrintOnPayment) return;
    if (config.printers.bridgeMode !== 'browser_auto' || config.printers.pcAgentOnline) return;
    if (autoBrowserPrintedRef.current.has(activeJob.id)) return;
    const isImageOrPdf =
      activeJob.mimeType.startsWith('image/') || activeJob.fileExtension === '.pdf';
    if (!isImageOrPdf) return;
    autoBrowserPrintedRef.current.add(activeJob.id);

    const frame = printFrameRef.current;
    if (!frame) return;
    const triggerDialog = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } catch {
        // Ignore if popup/print blocked by mobile browser
      }
    };
    const timer = setTimeout(triggerDialog, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJob?.id, activeJob?.paymentStatus, activeJob?.printStatus, config.printers.bridgeMode, config.printers.pcAgentOnline]);

  async function refreshBatchSnapshot(batchIdOrCode: string) {
    try {
      const res = await fetch(apiUrl(`/api/batches/${encodeURIComponent(batchIdOrCode)}`));
      if (!res.ok) return;
      const data = await res.json();
      if (data.batch) {
        setActiveJob(null);
        setActiveBatch(data.batch);
        setBatchJobs(Array.isArray(data.jobs) ? data.jobs : []);
        setQrDataUrl(data.qrDataUrl || (data.batch?.upiUri ? await generateQrDataUrl(data.batch.upiUri) : ''));
      }
    } catch {
      // Ignore transient refresh failure
    }
  }

  async function handleLookup(codeOrPin: string) {
    const trimmed = codeOrPin.trim();
    if (!trimmed) return;
    setErrorMsg('');
    setStudioPortalTab('print');
    try {
      if (/^PB-/i.test(trimmed)) {
        const res = await fetch(apiUrl(`/api/batches/${encodeURIComponent(trimmed)}`));
        const data = await res.json();
        if (!res.ok) {
          setErrorMsg(data.error || 'Batch not found');
          return;
        }
        setActiveJob(null);
        setActiveBatch(data.batch);
        setBatchJobs(Array.isArray(data.jobs) ? data.jobs : []);
        setQrDataUrl(
          data.qrDataUrl || (data.batch?.upiUri ? await generateQrDataUrl(data.batch.upiUri) : '')
        );
        return;
      }

      const res = await fetch(apiUrl(`/api/jobs/${encodeURIComponent(trimmed)}`));
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Job not found');
        return;
      }
      if (data.job?.batchId) {
        await refreshBatchSnapshot(data.job.batchId);
        return;
      }
      setActiveBatch(null);
      setBatchJobs([]);
      setActiveJob(data.job);
      setQrDataUrl(data.qrDataUrl || (data.job?.upiUri ? await generateQrDataUrl(data.job.upiUri) : ''));
    } catch {
      setErrorMsg(lang === 'hi' ? 'जॉब खोजने में समस्या आई।' : 'Unable to look up job.');
    }
  }

  async function refreshCustomerSession(tokenToUse?: string) {
    const activeToken = tokenToUse || customerToken;
    if (!activeToken) return;
    try {
      const res = await fetch(apiUrl('/api/customer/me'), {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      if (!res.ok) {
        if (res.status === 401) {
          clearStoredCustomerSession();
          setCustomerToken('');
          setCustomerProfile(null);
          setCustomerRecentJobs([]);
        }
        return;
      }
      const data = await res.json();
      if (data.customer) {
        const cust = data.customer as CustomerProfile;
        saveStoredCustomerSession(activeToken);
        setCustomerProfile(cust);
        setCustomerRecentJobs(Array.isArray(data.recentJobs) ? data.recentJobs : []);
        setCustomerName((prev) => prev || cust.name || '');
        setCustomerPhone((prev) => prev || cust.phone || '');
        const firstAddr = cust.savedAddresses?.[0];
        if (firstAddr) {
          setAddrFullName((prev) => prev || firstAddr.fullName || cust.name || '');
          setAddrPhone((prev) => prev || firstAddr.phone || cust.phone || '');
          setAddrLine1((prev) => prev || firstAddr.addressLine1 || '');
          setAddrLine2((prev) => prev || firstAddr.addressLine2 || '');
          setAddrLandmark((prev) => prev || firstAddr.landmark || '');
          setAddrCity((prev) => prev || firstAddr.city || '');
          setAddrPincode((prev) => prev || firstAddr.pincode || '');
          setAddrLat((prev) => (prev === null && typeof firstAddr.lat === 'number' ? firstAddr.lat : prev));
          setAddrLng((prev) => (prev === null && typeof firstAddr.lng === 'number' ? firstAddr.lng : prev));
        }
      }
    } catch {
      // Keep current session silently if offline
    }
  }

  async function handleCustomerAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCustAuthError('');
    if (!isValidTenDigitPhone(custAuthPhone)) {
      setCustAuthError(
        lang === 'hi'
          ? 'कृपया 10 अंकों का वैध मोबाइल नंबर दर्ज करें।'
          : 'Please enter a valid 10-digit mobile number.'
      );
      return;
    }
    if (!/^\d{4,8}$/.test(custAuthPin.trim())) {
      setCustAuthError(
        lang === 'hi'
          ? 'कृपया 4 से 8 अंकों का PIN दर्ज करें।'
          : 'Please enter a 4 to 8 digit numeric PIN.'
      );
      return;
    }
    if (customerAuthMode === 'register' && custAuthName.trim().length < 2) {
      setCustAuthError(
        lang === 'hi'
          ? 'कृपया कम से कम 2 अक्षरों का नाम दर्ज करें।'
          : 'Please enter your name (at least 2 characters).'
      );
      return;
    }

    setCustAuthLoading(true);
    try {
      const endpoint =
        customerAuthMode === 'register' ? '/api/customer/register' : '/api/customer/login';
      const payload =
        customerAuthMode === 'register'
          ? {
              name: custAuthName.trim(),
              phone: custAuthPhone.trim(),
              pin: custAuthPin.trim(),
              shopId: config.shopId,
            }
          : {
              phone: custAuthPhone.trim(),
              pin: custAuthPin.trim(),
            };
      const res = await fetch(apiUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setCustAuthError(data.error || 'Authentication failed.');
        return;
      }
      if (data.token && data.customer) {
        const cust = data.customer as CustomerProfile;
        saveStoredCustomerSession(data.token);
        setCustomerToken(data.token);
        setCustomerProfile(cust);
        setCustomerRecentJobs(Array.isArray(data.recentJobs) ? data.recentJobs : []);
        setCustomerName(cust.name || '');
        setCustomerPhone(cust.phone || '');
        setPhoneValidationError(false);
        setErrorMsg('');
        setCustAuthPin('');
        setShowCustomerAuthModal(false);

        const firstAddr = cust.savedAddresses?.[0];
        if (firstAddr && !addrLine1) {
          setAddrFullName(firstAddr.fullName || cust.name || '');
          setAddrPhone(firstAddr.phone || cust.phone || '');
          setAddrLine1(firstAddr.addressLine1 || '');
          setAddrLine2(firstAddr.addressLine2 || '');
          setAddrLandmark(firstAddr.landmark || '');
          setAddrCity(firstAddr.city || '');
          setAddrPincode(firstAddr.pincode || '');
          setAddrLat(typeof firstAddr.lat === 'number' ? firstAddr.lat : null);
          setAddrLng(typeof firstAddr.lng === 'number' ? firstAddr.lng : null);
        } else {
          if (!addrFullName) setAddrFullName(cust.name || '');
          if (!addrPhone) setAddrPhone(cust.phone || '');
        }
        if (pendingDeliveryAuthResume) {
          setPendingDeliveryAuthResume(false);
          setDeliveryPanelExpanded(true);
        }
        if (pendingServicesAuthResume) {
          setPendingServicesAuthResume(false);
          setStudioPortalTab('services');
        }
      }
    } catch {
      setCustAuthError(
        lang === 'hi'
          ? 'लॉगिन सर्वर से संपर्क नहीं हो सका।'
          : 'Could not reach customer login service.'
      );
    } finally {
      setCustAuthLoading(false);
    }
  }

  function handleCustomerLogout() {
    clearStoredCustomerSession();
    setCustomerToken('');
    setCustomerProfile(null);
    setCustomerRecentJobs([]);
    setShowCustomerOrders(false);
    setShowCustomerCerts(false);
    setPendingDeliveryAuthResume(false);
    setPendingServicesAuthResume(false);
  }

  function requireValidPhoneOrFocus(): boolean {
    const isPhoneRequired = Boolean(config.payment?.requireCustomerPhone);
    const trimmedPhone = customerPhone.trim();
    if (!isPhoneRequired && trimmedPhone === '') {
      setPhoneValidationError(false);
      return true;
    }
    if (isValidTenDigitPhone(customerPhone)) {
      setPhoneValidationError(false);
      return true;
    }
    setPhoneValidationError(true);
    setErrorMsg(
      !isPhoneRequired && trimmedPhone !== ''
        ? lang === 'hi'
          ? 'कृपया 10 अंकों का सही मोबाइल नंबर दर्ज करें या नंबर बॉक्स खाली छोड़ दें (जरूरी नहीं)।'
          : 'Enter a valid 10-digit mobile number or leave it blank (optional).'
        : lang === 'hi'
        ? 'प्रिंट करने के लिए कृपया 10 अंकों का मोबाइल नंबर दर्ज करें।'
        : 'Please enter a valid 10-digit mobile number before uploading.'
    );
    phoneInputRef.current?.focus();
    phoneInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return false;
  }

  async function runBlankPageInspection(file: File): Promise<BlankPageInspection | null> {
    try {
      const inspection = await inspectFileForBlankOrSolidPages(file);
      if (inspection.isBlankOrSolidColor) {
        playBlankAlertTone();
        const reason =
          inspection.summary ||
          (lang === 'hi'
            ? 'इस फ़ाइल में खाली, पूरा काला या एक ही रंग का पेज मिला है।'
            : 'All-black, blank, or solid single-color page detected without text/images.');
        setBlankScanNotice(
          lang === 'hi'
            ? `AI चेतावनी (${file.name}): ${reason} — शॉप एडमिन की मंजूरी (Approval) के बाद ही प्रिंट होगा।`
            : `AI Page Alert (${file.name}): ${reason} — Printing requires Shop Admin approval.`
        );
      }
      return inspection;
    } catch {
      return null;
    }
  }

  async function uploadBatchFiles(fileInput: FileList | File[]) {
    const list = Array.from(fileInput);
    if (list.length === 0) return;
    setErrorMsg('');
    setBlankScanNotice('');
    if (!requireValidPhoneOrFocus()) return;

    setUploading(true);
    try {
      const blankChecks = await Promise.all(list.map((f) => runBlankPageInspection(f)));
      const form = new FormData();
      for (const f of list) {
        form.append('files[]', f);
      }
      form.append('shopId', config.shopId);
      form.append('source', sourceMode);
      form.append('deviceId', getOrCreateClientDeviceId());
      form.append('blankChecksJson', JSON.stringify(blankChecks));
      if (customerName.trim()) form.append('customerName', customerName.trim());
      form.append('customerPhone', customerPhone.trim());
      if (activeBatch && activeBatch.paymentStatus !== 'paid') {
        form.append('existingBatchId', activeBatch.id);
      } else if (activeJob && activeJob.paymentStatus !== 'paid') {
        form.append('existingJobId', activeJob.id);
      }

      const res = await fetch(apiUrl('/api/jobs/batch'), { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 400 && /mobile|phone/i.test(String(data.error || ''))) {
          setPhoneValidationError(true);
          phoneInputRef.current?.focus();
        }
        setErrorMsg(data.error || 'Batch upload failed');
        return;
      }
      setPendingEditedUpload(null);
      originalPdfBytesCacheRef.current = null;
      setActiveJob(null);
      setActiveBatch(data.batch);
      setBatchJobs(Array.isArray(data.jobs) ? data.jobs : []);
      setPreviewNonce((n) => n + 1);
      setQrDataUrl(data.qrDataUrl || (data.batch?.upiUri ? await generateQrDataUrl(data.batch.upiUri) : ''));
      if (customerToken) {
        void refreshCustomerSession(customerToken);
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'फाइलें अपलोड नहीं हो सकीं।' : 'Could not upload multi-file batch.');
    } finally {
      setUploading(false);
    }
  }

  async function handleFilesSelected(fileInput: FileList | File[]) {
    const arr = Array.from(fileInput);
    if (arr.length === 0) return;
    if (
      (activeBatch && activeBatch.paymentStatus !== 'paid') ||
      (activeJob && activeJob.paymentStatus !== 'paid') ||
      arr.length > 1
    ) {
      await uploadBatchFiles(arr);
      return;
    }
    await uploadFile(arr[0]);
  }

  async function uploadFile(
    file: File,
    opts?: {
      colorMode?: ColorMode;
      paperSize?: PaperSize;
      paperType?: PaperType;
      copies?: number;
      notes?: string;
      isPhotoSheet?: boolean;
      photoCount?: number;
      photoSheetSummary?: string;
      skipPasswordCheck?: boolean;
    }
  ) {
    setErrorMsg('');
    setBlankScanNotice('');
    if (!requireValidPhoneOrFocus()) {
      return;
    }

    const isPdfFile = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (isPdfFile && !opts?.skipPasswordCheck) {
      try {
        const info = await inspectPdfProtection(file);
        if (info.needsPassword) {
          setPendingLockedPdf(file);
          setLockedPdfPwd('');
          setLockedPdfError('');
          setUnlockProgressText('');
          return;
        }
      } catch {
        // Proceed with server upload if PDF inspection couldn't parse exotic header
      }
    }

    setUploading(true);
    try {
      const blankCheck = await runBlankPageInspection(file);
      const form = new FormData();
      form.append('file', file);
      form.append('shopId', config.shopId);
      form.append('colorMode', opts?.colorMode || 'bw');
      form.append('paperSize', opts?.paperSize || 'A4');
      form.append('paperType', opts?.paperType || 'normal');
      if (opts?.isPhotoSheet) form.append('isPhotoSheet', 'true');
      if (typeof opts?.photoCount === 'number' && opts.photoCount > 0) {
        form.append('photoCount', String(opts.photoCount));
      }
      if (opts?.photoSheetSummary) {
        form.append('photoSheetSummary', opts.photoSheetSummary);
      }
      form.append('sides', 'single');
      form.append('copies', String(Math.max(1, opts?.copies || 1)));
      if (opts?.notes) form.append('notes', opts.notes);
      form.append('pageRange', 'all');
      form.append('orientation', 'auto');
      form.append('source', sourceMode);
      form.append('deviceId', getOrCreateClientDeviceId());
      if (blankCheck) {
        form.append('blankPageCheckJson', JSON.stringify(blankCheck));
      }
      if (customerName.trim()) form.append('customerName', customerName.trim());
      form.append('customerPhone', customerPhone.trim());

      const res = await fetch(apiUrl('/api/jobs'), { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 400 && /mobile|phone/i.test(String(data.error || ''))) {
          setPhoneValidationError(true);
          phoneInputRef.current?.focus();
        }
        setErrorMsg(data.error || 'Upload failed');
        return;
      }
      setPendingEditedUpload(null);
      originalPdfBytesCacheRef.current = null;
      setActiveBatch(null);
      setBatchJobs([]);
      setActiveJob(data.job);
      setPreviewNonce((n) => n + 1);
      setQrDataUrl(data.qrDataUrl || (data.job?.upiUri ? await generateQrDataUrl(data.job.upiUri) : ''));
      if (customerToken) {
        void refreshCustomerSession(customerToken);
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'फाइल अपलोड नहीं हो सकी।' : 'Could not upload file.');
    } finally {
      setUploading(false);
    }
  }

  async function replaceActiveJobFile(
    jobId: string,
    file: File,
    opts?: {
      colorMode?: ColorMode;
      paperSize?: PaperSize;
      paperType?: PaperType;
      isPhotoSheet?: boolean;
      photoCount?: number;
      photoSheetSummary?: string;
    }
  ) {
    setErrorMsg('');
    setBlankScanNotice('');
    setUploading(true);
    try {
      const blankCheck = await runBlankPageInspection(file);
      const form = new FormData();
      form.append('file', file);
      if (opts?.colorMode) form.append('colorMode', opts.colorMode);
      if (opts?.paperSize) form.append('paperSize', opts.paperSize);
      if (opts?.paperType) form.append('paperType', opts.paperType);
      if (opts?.isPhotoSheet !== undefined) {
        form.append('isPhotoSheet', opts.isPhotoSheet ? 'true' : 'false');
      }
      if (typeof opts?.photoCount === 'number' && opts.photoCount > 0) {
        form.append('photoCount', String(opts.photoCount));
      }
      if (opts?.photoSheetSummary) {
        form.append('photoSheetSummary', opts.photoSheetSummary);
      }
      if (blankCheck) {
        form.append('blankPageCheckJson', JSON.stringify(blankCheck));
      }

      const res = await fetch(apiUrl(`/api/jobs/${encodeURIComponent(jobId)}/replace-file`), {
        method: 'POST',
        body: form,
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save edited document');
        return;
      }
      originalPdfBytesCacheRef.current = null;
      setPreviewNonce((n) => n + 1);
      if (activeBatch) {
        await refreshBatchSnapshot(activeBatch.id);
      } else {
        setActiveJob(data.job);
        setQrDataUrl(data.qrDataUrl || (data.job?.upiUri ? await generateQrDataUrl(data.job.upiUri) : ''));
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'एडिट की गई फ़ाइल सेव नहीं हो सकी।' : 'Could not save edited document.');
    } finally {
      setUploading(false);
    }
  }

  async function openStudioForJob(job: PrintJob, targetMode: StudioToolMode) {
    setErrorMsg('');
    setStudioEditingJobId(job.id);
    setStudioMode(targetMode);
    setStudioInitialName(job.originalFilename);

    if (job.mimeType.startsWith('image/')) {
      setStudioInitialImg(apiUrl(`/api/jobs/${job.id}/file?original=1&v=${previewNonce}`));
      setStudioOpen(true);
      return;
    }

    if (job.fileExtension === '.pdf') {
      try {
        const res = await fetch(apiUrl(`/api/jobs/${job.id}/file?original=1&v=${previewNonce}`));
        const blob = await res.blob();
        const file = new File([blob], job.originalFilename, { type: 'application/pdf' });
        const pages = await renderPdfPagesAsImages(file, undefined, 1);
        setStudioInitialImg(pages[0] || undefined);
      } catch {
        setStudioInitialImg(undefined);
      }
      setStudioOpen(true);
      return;
    }

    setStudioInitialImg(undefined);
    setStudioOpen(true);
  }

  async function openStudioForActiveJob(targetMode: StudioToolMode) {
    if (!activeJob) return;
    await openStudioForJob(activeJob, targetMode);
  }

  async function handleUpdateBatchJobOption(
    jobId: string,
    patch: {
      colorMode?: ColorMode;
      paperSize?: PaperSize;
      paperType?: PaperType;
      sides?: PrintSides;
      copies?: number;
      pageRange?: string;
    }
  ) {
    const target = batchJobs.find((j) => j.id === jobId);
    if (!target || !activeBatch || activeBatch.paymentStatus === 'paid') return;
    setBatchUpdatingJobId(jobId);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl(`/api/jobs/${jobId}/options`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...target.options, ...patch }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to update file option.');
        return;
      }
      if (data.batch && Array.isArray(data.batchJobs)) {
        setActiveBatch(data.batch);
        setBatchJobs(data.batchJobs);
        if (data.qrDataUrl) setQrDataUrl(data.qrDataUrl);
      } else if (data.job) {
        await refreshBatchSnapshot(activeBatch.id);
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'फाइल विकल्प अपडेट नहीं हो सका।' : 'Could not update batch item.');
    } finally {
      setBatchUpdatingJobId(null);
    }
  }

  async function handleRemoveBatchJob(jobId: string) {
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl(`/api/jobs/${jobId}`), { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not remove file.');
        return;
      }
      if (data.batch && Array.isArray(data.jobs) && data.jobs.length > 0) {
        setActiveBatch(data.batch);
        setBatchJobs(data.jobs);
        if (data.qrDataUrl) setQrDataUrl(data.qrDataUrl);
      } else {
        setActiveBatch(null);
        setBatchJobs([]);
        setQrDataUrl('');
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'फाइल हटाई नहीं जा सकी।' : 'Could not remove file.');
    }
  }

  async function handleBatchDeliveryMode(nextMode: FulfillmentMode) {
    if (!activeBatch) return;
    setErrorMsg('');
    if (nextMode === 'delivery' && !customerToken) {
      setPendingDeliveryAuthResume(true);
      setCustomerAuthMode('login');
      setCustAuthPhone(customerPhone);
      setCustAuthError('');
      setShowCustomerAuthModal(true);
      return;
    }

    let addrPayload: DeliveryAddress | undefined;
    if (nextMode === 'delivery') {
      if (addrLine1.trim().length < 4 || !addrCity.trim() || !/^\d{4,10}$/.test(addrPincode.trim())) {
        setErrorMsg(
          lang === 'hi'
            ? 'कृपया पूरा पता, शहर और पिनकोड दर्ज करें (या GPS से चुनें)।'
            : 'Please fill street address, city, and valid pincode (or use Live GPS).'
        );
        return;
      }
      addrPayload = {
        fullName: (addrFullName || customerProfile?.name || customerName || 'Customer').trim(),
        phone: (addrPhone || customerProfile?.phone || customerPhone).trim(),
        addressLine1: addrLine1.trim(),
        landmark: addrLandmark.trim() || undefined,
        city: addrCity.trim(),
        pincode: addrPincode.trim(),
        lat: typeof addrLat === 'number' ? addrLat : undefined,
        lng: typeof addrLng === 'number' ? addrLng : undefined,
      };
    }

    setSavingDelivery(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customerToken) headers.Authorization = `Bearer ${customerToken}`;
      const res = await fetch(apiUrl(`/api/batches/${activeBatch.id}/delivery`), {
        method: 'POST',
        headers,
        body: JSON.stringify({ fulfillmentMode: nextMode, address: addrPayload }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save batch delivery option.');
        return;
      }
      if (data.batch) {
        setActiveBatch(data.batch);
        setBatchJobs(Array.isArray(data.jobs) ? data.jobs : batchJobs);
        if (data.qrDataUrl) setQrDataUrl(data.qrDataUrl);
      }
      if (nextMode === 'pickup') setDeliveryPanelExpanded(false);
      else setDeliveryPanelExpanded(true);
    } catch {
      setErrorMsg(lang === 'hi' ? 'डिलीवरी विकल्प सेव नहीं हो सका।' : 'Could not update delivery mode.');
    } finally {
      setSavingDelivery(false);
    }
  }

  async function handleBatchPaySandbox() {
    if (!activeBatch) return;
    setErrorMsg('');
    setPaying(true);
    try {
      const res = await fetch(apiUrl(`/api/batches/${activeBatch.id}/pay`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'upi_sandbox' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Batch payment failed.');
        return;
      }
      if (data.batch) setActiveBatch(data.batch);
      if (Array.isArray(data.jobs)) setBatchJobs(data.jobs);
    } catch {
      setErrorMsg(lang === 'hi' ? 'बैच पेमेंट पूरा नहीं हो सका।' : 'Could not confirm batch payment.');
    } finally {
      setPaying(false);
    }
  }

  async function handleBatchPayCod() {
    if (!activeBatch) return;
    if (!customerToken) {
      setPendingDeliveryAuthResume(true);
      setShowCustomerAuthModal(true);
      return;
    }
    setErrorMsg('');
    setPayingCod(true);
    try {
      const res = await fetch(apiUrl(`/api/batches/${activeBatch.id}/pay`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`,
        },
        body: JSON.stringify({ mode: 'cod' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not place COD batch order.');
        return;
      }
      if (data.batch) setActiveBatch(data.batch);
      if (Array.isArray(data.jobs)) setBatchJobs(data.jobs);
    } catch {
      setErrorMsg(lang === 'hi' ? 'COD बैच ऑर्डर विफल रहा।' : 'Could not place COD batch order.');
    } finally {
      setPayingCod(false);
    }
  }

  async function handleBatchPayLoyalty(phoneToSend: string) {
    if (!activeBatch) return;
    setErrorMsg('');
    setPayingWithLoyalty(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customerToken) headers.Authorization = `Bearer ${customerToken}`;
      const res = await fetch(apiUrl(`/api/batches/${activeBatch.id}/pay-loyalty`), {
        method: 'POST',
        headers,
        body: JSON.stringify({ phone: phoneToSend }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not pay batch with loyalty points.');
        return;
      }
      if (data.batch) setActiveBatch(data.batch);
      if (Array.isArray(data.jobs)) setBatchJobs(data.jobs);
      if (typeof data.remainingPoints === 'number') {
        setLoyaltyBalance((prev) =>
          prev
            ? { ...prev, points: data.remainingPoints }
            : { phone: phoneToSend, points: data.remainingPoints, totalJobsCompleted: 0 }
        );
        if (customerToken) void refreshCustomerSession(customerToken);
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'पॉइंट्स भुगतान विफल रहा।' : 'Loyalty redemption failed.');
    } finally {
      setPayingWithLoyalty(false);
    }
  }

  async function verifyBatchGatewayOrder(
    batchId: string,
    gateway: PaymentGatewayProvider,
    orderId: string,
    paymentId?: string
  ) {
    setVerifyingGateway(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl(`/api/batches/${batchId}/gateway/verify`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gateway, orderId, paymentId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Batch gateway verification failed.');
        return;
      }
      if (data.batch) setActiveBatch(data.batch);
      if (Array.isArray(data.jobs)) setBatchJobs(data.jobs);
      setGatewaySession(null);
    } catch {
      setErrorMsg(lang === 'hi' ? 'गेटवे वेरिफिकेशन विफल।' : 'Could not verify gateway.');
    } finally {
      setVerifyingGateway(false);
    }
  }

  async function handleBatchGatewayCheckout(gateway: PaymentGatewayProvider) {
    if (!activeBatch) return;
    setErrorMsg('');
    setPaying(true);
    try {
      const res = await fetch(apiUrl(`/api/batches/${activeBatch.id}/gateway/checkout`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gateway, basePath: getAppBasePath() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not start batch gateway checkout.');
        return;
      }
      if (data.alreadyPaid && data.batch) {
        setActiveBatch(data.batch);
        if (Array.isArray(data.jobs)) setBatchJobs(data.jobs);
        return;
      }
      if (data.mode === 'sandbox_demo' && data.orderId) {
        await verifyBatchGatewayOrder(activeBatch.id, gateway, data.orderId);
        return;
      }
      if (data.orderId) {
        const env = data.environment || config.payment.gatewayEnvironment || 'sandbox';
        setGatewaySession({
          gateway,
          orderId: data.orderId,
          environment: env,
          checkoutUrl: data.checkoutUrl,
          paymentSessionId: data.paymentSessionId,
          keyId: data.keyId,
          amountPaise: data.amountPaise,
          mode: data.mode || 'live_api',
        });
        if (data.checkoutUrl && window.self === window.top) {
          window.location.assign(data.checkoutUrl);
        }
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'गेटवे शुरू नहीं हो सका।' : 'Unable to start payment gateway.');
    } finally {
      setPaying(false);
    }
  }

  // Removed redundant old openStudioForActiveJob block replaced above

  async function handleUnlockPendingPdf(openAsIdCard: boolean) {
    if (!pendingLockedPdf) return;
    if (!lockedPdfPwd) {
      setLockedPdfError(lang === 'hi' ? 'कृपया PDF पासवर्ड लिखें।' : 'Please enter PDF password.');
      return;
    }
    setLockedPdfError('');
    setUnlockingLockedPdf(true);
    try {
      const check = await inspectPdfProtection(pendingLockedPdf, lockedPdfPwd);
      if (check.needsPassword) {
        setLockedPdfError(
          lang === 'hi'
            ? 'पासवर्ड गलत है। कृपया दोबारा जांचें।'
            : 'Incorrect PDF password. Please check and try again.'
        );
        return;
      }
      const unlocked = await unlockPdfToFile(pendingLockedPdf, lockedPdfPwd, (cur, tot) => {
        setUnlockProgressText(
          lang === 'hi' ? `अनलॉक हो रहा है: पेज ${cur} / ${tot}` : `Unlocking page ${cur} of ${tot}...`
        );
      });
      setPendingLockedPdf(null);
      setLockedPdfPwd('');
      setUnlockProgressText('');
      if (openAsIdCard) {
        const imgs = await renderPdfPagesAsImages(unlocked, undefined, 1);
        setStudioEditingJobId(null);
        setStudioMode('idcard');
        setStudioInitialImg(imgs[0]);
        setStudioInitialName(unlocked.name);
        setStudioOpen(true);
      } else {
        await uploadFile(unlocked, { skipPasswordCheck: true });
      }
    } catch {
      setLockedPdfError(lang === 'hi' ? 'PDF अनलॉक करने में त्रुटि आई।' : 'Unable to unlock PDF file.');
    } finally {
      setUnlockingLockedPdf(false);
    }
  }

  async function handleSampleTest() {
    setErrorMsg('');
    if (!requireValidPhoneOrFocus()) {
      return;
    }
    setUploading(true);
    try {
      const pdfFile = await createSamplePrintPdf(config.shopName);
      await uploadFile(pdfFile);
    } catch {
      setErrorMsg('Could not generate sample PDF.');
      setUploading(false);
    }
  }

  function syncPdfSubsetInBackground(job: PrintJob, nextRange: string): Promise<void> {
    if (
      job.paymentStatus === 'paid' ||
      (job.paymentMethod === 'cod' && job.printStatus !== 'awaiting_payment') ||
      (job.fileExtension || '').toLowerCase() !== '.pdf' ||
      (job.detectedPages || 1) <= 1
    ) {
      setPreviewNonce((n) => n + 1);
      return Promise.resolve();
    }
    const selected = parsePageRangeNumbers(nextRange, job.detectedPages);
    if (selected.length === 0 || selected.length >= job.detectedPages) {
      setPreviewNonce((n) => n + 1);
      return Promise.resolve();
    }

    let task: Promise<void> | null = null;
    task = (async () => {
      setPreparingRange(true);
      try {
        let origBytes: Uint8Array;
        const cached = originalPdfBytesCacheRef.current;
        if (cached && cached.jobId === job.id) {
          origBytes = cached.bytes;
        } else {
          const origRes = await fetch(apiUrl(`/api/jobs/${job.id}/file?original=1&v=${previewNonce}`));
          if (!origRes.ok) return;
          origBytes = new Uint8Array(await origRes.arrayBuffer());
          originalPdfBytesCacheRef.current = {
            jobId: job.id,
            nonce: previewNonce,
            bytes: origBytes,
          };
        }

        const sliced = await slicePdfByPageRange(
          origBytes,
          nextRange,
          job.detectedPages,
          job.originalFilename
        );
        if (!sliced.isSubset) {
          setPreviewNonce((n) => n + 1);
          return;
        }
        const form = new FormData();
        form.append('file', sliced.file);
        form.append('pageRange', nextRange);
        await fetch(apiUrl(`/api/jobs/${job.id}/print-subset`), {
          method: 'POST',
          body: form,
        });
        setPreviewNonce((n) => n + 1);
      } catch {
        // Server fallback still handles slicing or Windows SumatraPDF page-range
      } finally {
        setPreparingRange(false);
        if (subsetSyncPromiseRef.current === task) {
          subsetSyncPromiseRef.current = null;
        }
      }
    })();

    subsetSyncPromiseRef.current = task;
    return task;
  }

  async function updateOption(patch: {
    colorMode?: ColorMode;
    paperSize?: PaperSize;
    paperType?: PaperType;
    sides?: PrintSides;
    copies?: number;
    pageRange?: string;
    orientation?: PrintOrientation;
  }): Promise<PrintJob | null> {
    if (
      !activeJob ||
      activeJob.paymentStatus === 'paid' ||
      (activeJob.paymentMethod === 'cod' && activeJob.printStatus !== 'awaiting_payment')
    ) {
      return activeJob;
    }
    const normalizedPatch = { ...patch };
    if (typeof normalizedPatch.pageRange === 'string') {
      const cleaned = normalizedPatch.pageRange.trim();
      normalizedPatch.pageRange = cleaned === '' ? 'all' : cleaned;
    }
    setUpdatingOptions(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl(`/api/jobs/${activeJob.id}/options`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...activeJob.options, ...normalizedPatch }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Update failed');
        return null;
      }
      setActiveJob(data.job);
      setQrDataUrl(data.qrDataUrl || (data.job?.upiUri ? await generateQrDataUrl(data.job.upiUri) : ''));
      if (typeof normalizedPatch.pageRange === 'string' && data.job) {
        await syncPdfSubsetInBackground(data.job, normalizedPatch.pageRange);
      }
      return data.job as PrintJob;
    } catch {
      setErrorMsg(lang === 'hi' ? 'सेटिंग अपडेट नहीं हो सकी।' : 'Failed to update print options.');
      return null;
    } finally {
      setUpdatingOptions(false);
    }
  }

  async function commitPendingRangeAndSubset(): Promise<void> {
    if (
      activeJob &&
      activeJob.paymentStatus !== 'paid' &&
      !(activeJob.paymentMethod === 'cod' && activeJob.printStatus !== 'awaiting_payment')
    ) {
      const desired = pageRangeInput.trim() || 'all';
      const current = (activeJob.options.pageRange || 'all').trim();
      if (desired !== current) {
        await updateOption({ pageRange: desired });
      }
    }
    if (subsetSyncPromiseRef.current) {
      await subsetSyncPromiseRef.current;
    }
  }

  useEffect(() => {
    if (
      !activeJob ||
      activeJob.paymentStatus === 'paid' ||
      (activeJob.paymentMethod === 'cod' && activeJob.printStatus !== 'awaiting_payment')
    ) {
      return;
    }
    const trimmed = pageRangeInput.trim();
    const current = (activeJob.options.pageRange || 'all').trim();
    if (!trimmed || trimmed === current) return;
    if (!/^(\d+(-\d+)?(\s*,\s*\d+(-\d+)?)*|all)$/i.test(trimmed)) return;

    const timer = window.setTimeout(() => {
      void updateOption({ pageRange: trimmed });
    }, 650);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageRangeInput, activeJob?.id, activeJob?.paymentStatus, activeJob?.paymentMethod, activeJob?.printStatus]);

  async function handlePayment(mode: 'upi_sandbox') {
    if (!activeJob) return;
    setErrorMsg('');
    setPaying(true);
    try {
      await commitPendingRangeAndSubset();
      const res = await fetch(apiUrl(`/api/jobs/${activeJob.id}/pay`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Payment verification failed');
        return;
      }
      setActiveJob(data.job);
    } catch {
      setErrorMsg(lang === 'hi' ? 'पेमेंट वेरिफाई नहीं हो सका।' : 'Could not confirm payment.');
    } finally {
      setPaying(false);
    }
  }

  function applySavedAddressToForm(a: DeliveryAddress) {
    setAddrFullName(a.fullName || customerProfile?.name || '');
    setAddrPhone(a.phone || customerProfile?.phone || '');
    setAddrLine1(a.addressLine1 || '');
    setAddrLine2(a.addressLine2 || '');
    setAddrLandmark(a.landmark || '');
    setAddrCity(a.city || '');
    setAddrPincode(a.pincode || '');
    setAddrLat(typeof a.lat === 'number' ? a.lat : null);
    setAddrLng(typeof a.lng === 'number' ? a.lng : null);
  }

  function handleFillDeliveryGps() {
    if (!navigator.geolocation) {
      setErrorMsg(
        lang === 'hi'
          ? 'इस डिवाइस में GPS उपलब्ध नहीं है।'
          : 'GPS geolocation is unavailable on this browser.'
      );
      return;
    }
    setLocatingDeliveryGps(true);
    setErrorMsg('');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setAddrLat(lat);
        setAddrLng(lng);
        try {
          const res = await fetch(
            apiUrl(`/api/maps/geocode?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`)
          );
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            top?: { formattedAddress?: string; city?: string; pincode?: string; landmark?: string };
          };
          if (res.ok && data.ok && data.top) {
            if (data.top.formattedAddress && !addrLine1.trim()) setAddrLine1(data.top.formattedAddress);
            if (data.top.city && !addrCity.trim()) setAddrCity(data.top.city);
            if (data.top.pincode && !addrPincode.trim()) setAddrPincode(data.top.pincode);
            if (data.top.landmark && !addrLandmark.trim()) setAddrLandmark(data.top.landmark);
          }
        } catch {
          // GPS coords saved even if reverse geocode fails
        } finally {
          setLocatingDeliveryGps(false);
          setShowDeliveryMapPicker(true);
        }
      },
      (err) => {
        setLocatingDeliveryGps(false);
        setErrorMsg(
          err.message ||
            (lang === 'hi' ? 'GPS लोकेशन नहीं मिल सकी।' : 'Could not fetch GPS coordinates.')
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
    );
  }

  async function handleSetFulfillmentMode(nextMode: FulfillmentMode, addressOverride?: DeliveryAddress) {
    if (!activeJob) return;
    setErrorMsg('');
    if (nextMode === 'delivery' && !customerToken) {
      setPendingDeliveryAuthResume(true);
      setCustomerAuthMode('login');
      setCustAuthPhone(customerPhone);
      setCustAuthError('');
      setShowCustomerAuthModal(true);
      return;
    }

    let addrPayload: DeliveryAddress | undefined = addressOverride;
    if (nextMode === 'delivery' && !addrPayload) {
      if (addrLine1.trim().length < 4 || !addrCity.trim() || !/^\d{4,10}$/.test(addrPincode.trim())) {
        setErrorMsg(
          lang === 'hi'
            ? 'कृपया पूरा पता, शहर और पिनकोड दर्ज करें (या GPS से चुनें)।'
            : 'Please fill street address, city, and valid pincode (or use Live GPS).'
        );
        return;
      }
      addrPayload = {
        fullName: (addrFullName || customerProfile?.name || customerName || 'Customer').trim(),
        phone: (addrPhone || customerProfile?.phone || customerPhone).trim(),
        addressLine1: addrLine1.trim(),
        addressLine2: addrLine2.trim() || undefined,
        landmark: addrLandmark.trim() || undefined,
        city: addrCity.trim(),
        pincode: addrPincode.trim(),
        lat: typeof addrLat === 'number' ? addrLat : undefined,
        lng: typeof addrLng === 'number' ? addrLng : undefined,
      };
    }

    setSavingDelivery(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customerToken) headers.Authorization = `Bearer ${customerToken}`;
      const res = await fetch(apiUrl(`/api/jobs/${activeJob.id}/delivery`), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fulfillmentMode: nextMode,
          address: addrPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not update delivery option.');
        return;
      }
      if (data.job) {
        setActiveJob(data.job);
        setQrDataUrl(data.qrDataUrl || (data.job.upiUri ? await generateQrDataUrl(data.job.upiUri) : ''));
      }
      if (nextMode === 'pickup') {
        setDeliveryPanelExpanded(false);
      } else {
        setDeliveryPanelExpanded(true);
        if (customerToken) void refreshCustomerSession(customerToken);
      }
    } catch {
      setErrorMsg(
        lang === 'hi' ? 'डिलीवरी विकल्प अपडेट नहीं हो सका।' : 'Could not save delivery option.'
      );
    } finally {
      setSavingDelivery(false);
    }
  }

  async function handleCodPayment() {
    if (!activeJob) return;
    if (!customerToken) {
      setPendingDeliveryAuthResume(true);
      setShowCustomerAuthModal(true);
      return;
    }
    setErrorMsg('');
    setPayingCod(true);
    try {
      await commitPendingRangeAndSubset();
      const res = await fetch(apiUrl(`/api/jobs/${activeJob.id}/pay`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`,
        },
        body: JSON.stringify({ mode: 'cod' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not place Cash on Delivery order.');
        return;
      }
      if (data.job) setActiveJob(data.job);
      void refreshCustomerSession(customerToken);
    } catch {
      setErrorMsg(
        lang === 'hi'
          ? 'कैश ऑन डिलीवरी ऑर्डर कन्फर्म नहीं हो सका।'
          : 'Could not confirm Cash on Delivery order.'
      );
    } finally {
      setPayingCod(false);
    }
  }

  async function handlePayWithLoyalty() {
    if (!activeJob) return;
    const phoneToSend = (customerProfile?.phone || customerPhone || loyaltyPayPhoneInput).trim();
    if (!customerToken && !isValidTenDigitPhone(phoneToSend)) {
      setErrorMsg(
        lang === 'hi'
          ? 'पॉइंट्स से पेमेंट करने के लिए कृपया अपना 10 अंकों का मोबाइल नंबर दर्ज करें।'
          : 'Please enter your registered 10-digit mobile number to redeem points.'
      );
      return;
    }
    setErrorMsg('');
    setPayingWithLoyalty(true);
    try {
      await commitPendingRangeAndSubset();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customerToken) {
        headers.Authorization = `Bearer ${customerToken}`;
      }
      const res = await fetch(apiUrl(`/api/jobs/${activeJob.id}/pay-loyalty`), {
        method: 'POST',
        headers,
        body: JSON.stringify({ phone: phoneToSend }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not pay with loyalty points.');
        return;
      }
      if (data.job) setActiveJob(data.job);
      if (typeof data.remainingPoints === 'number') {
        setLoyaltyBalance((prev) =>
          prev
            ? { ...prev, points: data.remainingPoints }
            : { phone: phoneToSend, points: data.remainingPoints, totalJobsCompleted: 0 }
        );
        if (customerToken) {
          void refreshCustomerSession(customerToken);
        }
      }
    } catch {
      setErrorMsg(
        lang === 'hi'
          ? 'पॉइंट्स से पेमेंट पूरा नहीं हो सका।'
          : 'Could not complete loyalty points payment.'
      );
    } finally {
      setPayingWithLoyalty(false);
    }
  }

  async function verifyGatewayOrder(
    jobId: string,
    gateway: PaymentGatewayProvider,
    orderId: string,
    paymentId?: string
  ) {
    setVerifyingGateway(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl(`/api/jobs/${jobId}/gateway/verify`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gateway, orderId, paymentId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Gateway payment verification failed.');
        return;
      }
      if (data.job) {
        setActiveJob(data.job);
        setGatewaySession(null);
      }
    } catch {
      setErrorMsg(
        lang === 'hi'
          ? 'गेटवे पेमेंट वेरिफाई नहीं हो सका।'
          : 'Could not verify gateway payment status.'
      );
    } finally {
      setVerifyingGateway(false);
    }
  }

  async function launchCashfreeCheckout(
    paymentSessionId: string,
    environment: 'sandbox' | 'production',
    jobId: string,
    orderId: string,
    preferredTarget?: '_modal' | '_self' | '_top' | '_blank'
  ) {
    setLaunchingCheckout(true);
    setErrorMsg('');
    try {
      await loadExternalScript('https://sdk.cashfree.com/js/v3/cashfree.js');
      if (typeof window.Cashfree !== 'function') {
        throw new Error('Cashfree SDK unavailable.');
      }
      const inIframe = window.self !== window.top;
      const target = preferredTarget || (inIframe ? '_modal' : '_self');
      const cashfree = window.Cashfree({ mode: environment });
      const result = await cashfree.checkout({
        paymentSessionId,
        redirectTarget: target,
      });
      if (result?.error) {
        setErrorMsg(result.error.message || 'Cashfree checkout could not open.');
      } else if (result?.paymentDetails) {
        await verifyGatewayOrder(jobId, 'cashfree', orderId);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : lang === 'hi'
          ? 'Cashfree पेमेंट पेज लोड नहीं हो सका।'
          : 'Could not load Cashfree checkout page.'
      );
    } finally {
      setLaunchingCheckout(false);
    }
  }

  async function launchRazorpayCheckout(
    orderId: string,
    keyId: string,
    amountPaise: number,
    job: PrintJob
  ) {
    setLaunchingCheckout(true);
    setErrorMsg('');
    try {
      await loadExternalScript('https://checkout.razorpay.com/v1/checkout.js');
      if (typeof window.Razorpay !== 'function') {
        throw new Error('Razorpay SDK unavailable.');
      }
      const rzp = new window.Razorpay({
        key: keyId,
        amount: amountPaise,
        currency: 'INR',
        name: config.shopName,
        description: `Print Job ${job.code}`,
        order_id: orderId,
        prefill: {
          name: job.customerName || undefined,
          contact: job.customerPhone || undefined,
        },
        handler: (response) => {
          void verifyGatewayOrder(job.id, 'razorpay', orderId, response.razorpay_payment_id);
        },
      });
      rzp.open();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not open Razorpay checkout.');
    } finally {
      setLaunchingCheckout(false);
    }
  }

  async function handleGatewayCheckout(gateway: PaymentGatewayProvider) {
    if (!activeJob) return;
    setErrorMsg('');
    setPaying(true);
    try {
      await commitPendingRangeAndSubset();
      const res = await fetch(apiUrl(`/api/jobs/${activeJob.id}/gateway/checkout`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gateway, basePath: getAppBasePath() }),
      });
      const data = (await res.json()) as {
        alreadyPaid?: boolean;
        job?: PrintJob;
        mode?: 'live_api' | 'sandbox_demo';
        gateway?: PaymentGatewayProvider;
        environment?: 'sandbox' | 'production';
        orderId?: string;
        paymentSessionId?: string;
        checkoutUrl?: string;
        keyId?: string;
        amountPaise?: number;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error || `Could not start ${gateway.toUpperCase()} checkout.`);
        return;
      }
      if (data.alreadyPaid && data.job) {
        setActiveJob(data.job);
        return;
      }
      if (data.mode === 'sandbox_demo' && data.orderId) {
        await verifyGatewayOrder(activeJob.id, gateway, data.orderId);
        return;
      }
      if (data.orderId) {
        const env = data.environment || config.payment.gatewayEnvironment || 'sandbox';
        setGatewaySession({
          gateway,
          orderId: data.orderId,
          environment: env,
          checkoutUrl: data.checkoutUrl,
          paymentSessionId: data.paymentSessionId,
          keyId: data.keyId,
          amountPaise: data.amountPaise,
          mode: data.mode || 'live_api',
        });

        if (gateway === 'cashfree' && data.paymentSessionId) {
          await launchCashfreeCheckout(data.paymentSessionId, env, activeJob.id, data.orderId);
        } else if (gateway === 'razorpay' && data.keyId && data.amountPaise) {
          await launchRazorpayCheckout(data.orderId, data.keyId, data.amountPaise, activeJob);
        } else if (data.checkoutUrl && window.self === window.top) {
          window.location.assign(data.checkoutUrl);
        }
      }
    } catch {
      setErrorMsg(
        lang === 'hi'
          ? 'पेमेंट गेटवे शुरू नहीं हो सका।'
          : 'Unable to connect to payment gateway.'
      );
    } finally {
      setPaying(false);
    }
  }

  async function handleCheckLoyalty(phoneToSearch?: string) {
    const raw = (phoneToSearch ?? loyaltyPhoneInput).trim();
    if (raw.replace(/\D/g, '').length < 6) {
      setLoyaltyError(
        lang === 'hi' ? 'कृपया सही मोबाइल नंबर दर्ज करें।' : 'Enter a valid 6+ digit mobile number.'
      );
      return;
    }
    setCheckingLoyalty(true);
    setLoyaltyError('');
    try {
      const res = await fetch(apiUrl(`/api/loyalty/balance?phone=${encodeURIComponent(raw)}`));
      const data = await res.json();
      if (!res.ok) {
        setLoyaltyError(data.error || 'Unable to check loyalty points.');
        return;
      }
      setLoyaltyBalance({
        phone: data.phone,
        points: data.points || 0,
        totalJobsCompleted: data.totalJobsCompleted || 0,
      });
    } catch {
      setLoyaltyError(lang === 'hi' ? 'पॉइंट्स लोड नहीं हो सके।' : 'Could not check loyalty balance.');
    } finally {
      setCheckingLoyalty(false);
    }
  }

  async function handleClaimLoyalty(e: React.FormEvent) {
    e.preventDefault();
    if (!activeJob) return;
    setLoyaltyError('');
    setClaimingLoyalty(true);
    try {
      const res = await fetch(apiUrl(`/api/jobs/${activeJob.id}/claim-loyalty`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: claimPhoneInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoyaltyError(data.error || 'Could not claim points.');
        return;
      }
      setActiveJob(data.job);
      setLoyaltyBalance({
        phone: claimPhoneInput.trim(),
        points: data.balance || 0,
        totalJobsCompleted: (loyaltyBalance?.totalJobsCompleted || 0) + 1,
      });
      setClaimPhoneInput('');
    } catch {
      setLoyaltyError(lang === 'hi' ? 'पॉइंट्स सेव नहीं हो सके।' : 'Failed to save points.');
    } finally {
      setClaimingLoyalty(false);
    }
  }

  function handlePrintDocument() {
    if (!activeJob) return;
    const isImageOrPdf =
      activeJob.mimeType.startsWith('image/') || activeJob.fileExtension === '.pdf';
    if (isImageOrPdf && printFrameRef.current?.contentWindow) {
      try {
        printFrameRef.current.contentWindow.focus();
        printFrameRef.current.contentWindow.print();
        return;
      } catch {
        // Fallback to standard page print
      }
    }
    window.print();
  }

  async function handleDownloadReceiptPdf() {
    if (!activeJob) return;
    setDownloadingReceipt(true);
    setErrorMsg('');
    try {
      const pdfBytes = await generateJobReceiptPdf(activeJob, config);
      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `PrintFlow-Receipt-${activeJob.code}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setErrorMsg(
        lang === 'hi'
          ? 'PDF रसीद तैयार करने में समस्या आई।'
          : 'Could not generate PDF receipt.'
      );
    } finally {
      setDownloadingReceipt(false);
    }
  }

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const isPaid = activeJob?.paymentStatus === 'paid';
  const isCodConfirmed = Boolean(
    activeJob?.paymentMethod === 'cod' && activeJob?.printStatus !== 'awaiting_payment'
  );
  const isOrderConfirmed = isPaid || isCodConfirmed;
  const isImage = activeJob?.mimeType.startsWith('image/');
  const isPdf = activeJob?.fileExtension === '.pdf';

  return (
    <div className="space-y-6">
      <AdSenseScriptLoader adsense={config.adsense} />

      {/* Horizontal Flashing Marquee Banner (Main Admin / Shop Owner Updates) */}
      {(config.announcements?.length || 0) > 0 && (
        <div
          aria-label="Shop Announcements"
          className="rounded-xl border border-slate-200 bg-slate-900 text-white px-3 py-2 flex items-center gap-3 overflow-hidden"
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-300 whitespace-nowrap shrink-0">
            <BellRing className="w-3.5 h-3.5 animate-pulse" />
            <span>{lang === 'hi' ? 'सूचना' : 'Notice'}</span>
          </span>
          <div className="pf-marquee-viewport flex-1 min-w-0">
            <div className="pf-marquee-track gap-8 pr-8 text-xs font-medium">
              {config.announcements!.map((ann) => {
                const safeLink = resolveSafeAnnouncementHref(ann.linkUrl);
                const dotColor =
                  ann.tone === 'urgent'
                    ? 'bg-rose-400'
                    : ann.tone === 'offer'
                    ? 'bg-emerald-400'
                    : 'bg-sky-400';
                return (
                  <span key={`a1-${ann.id}`} className="inline-flex items-center gap-2 shrink-0">
                    <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                    {safeLink ? (
                      <a
                        href={safeLink.href}
                        target={safeLink.external ? '_blank' : undefined}
                        rel={safeLink.external ? 'noopener noreferrer' : undefined}
                        className="inline-flex items-center gap-2 hover:text-amber-200 transition-colors"
                      >
                        <span className="underline decoration-white/40 underline-offset-2">{ann.text}</span>
                        <span className="inline-flex items-center gap-1 rounded bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300 hover:bg-white/25">
                          <span>{ann.linkLabel || (lang === 'hi' ? 'लिंक खोलें' : 'Open Link')}</span>
                          <ExternalLink className="w-3 h-3" />
                        </span>
                      </a>
                    ) : (
                      <span>{ann.text}</span>
                    )}
                  </span>
                );
              })}
              {config.announcements!.map((ann) => {
                const safeLink = resolveSafeAnnouncementHref(ann.linkUrl);
                const dotColor =
                  ann.tone === 'urgent'
                    ? 'bg-rose-400'
                    : ann.tone === 'offer'
                    ? 'bg-emerald-400'
                    : 'bg-sky-400';
                return (
                  <span
                    key={`a2-${ann.id}`}
                    aria-hidden="true"
                    className="pf-marquee-clone inline-flex items-center gap-2 shrink-0"
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                    {safeLink ? (
                      <a
                        href={safeLink.href}
                        target={safeLink.external ? '_blank' : undefined}
                        rel={safeLink.external ? 'noopener noreferrer' : undefined}
                        tabIndex={-1}
                        className="inline-flex items-center gap-2 hover:text-amber-200 transition-colors"
                      >
                        <span className="underline decoration-white/40 underline-offset-2">{ann.text}</span>
                        <span className="inline-flex items-center gap-1 rounded bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300 hover:bg-white/25">
                          <span>{ann.linkLabel || (lang === 'hi' ? 'लिंक खोलें' : 'Open Link')}</span>
                          <ExternalLink className="w-3 h-3" />
                        </span>
                      </a>
                    ) : (
                      <span>{ann.text}</span>
                    )}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {config.websiteTheme?.bannerText && (
        <div
          style={{
            backgroundColor: config.websiteTheme.primaryColor || '#2563eb',
          }}
          className="rounded-xl px-4 py-2.5 text-xs sm:text-sm font-semibold text-white flex items-center justify-between gap-2 shadow-xs"
        >
          <span>{config.websiteTheme.bannerText}</span>
          <span className="text-[11px] opacity-90 font-mono shrink-0">{config.shopName}</span>
        </div>
      )}

      {/* After Effects-Style Motion Graphics Customer Showcase (Configured in Admin Panel) */}
      <MotionGraphicsShowcase
        lang={lang}
        shopName={config.shopName}
        shopAddress={config.shopAddress}
        shopTagline={config.shopTagline}
        theme={config.websiteTheme}
        resumeEnabled={config.accessPermissions?.resumeBuilder !== false}
        servicesEnabled={config.accessPermissions?.digitalServices !== false}
        postsCount={config.posts?.length || 0}
        onQuickAction={(tab) => {
          setStudioPortalTab(tab);
          window.setTimeout(() => {
            document
              .getElementById('studio-workspace-tabs')
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 50);
        }}
        onUploadClick={() => {
          setStudioPortalTab('print');
          window.setTimeout(() => {
            fileInputRef.current?.click();
          }, 60);
        }}
      />

      {/* Header + Lookup Bar */}
      <section
        className={`flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 ${
          config.websiteTheme?.templateId === 'vibrant_kiosk'
            ? 'rounded-2xl p-5 sm:p-6 border border-blue-200 bg-white/95 shadow-xs'
            : config.websiteTheme?.templateId === 'classic_ledger'
            ? 'rounded-xl p-5 border-2 border-slate-300 bg-white'
            : config.websiteTheme?.templateId === 'emerald_print'
            ? 'rounded-2xl p-5 border border-emerald-200 bg-white/95'
            : config.websiteTheme?.templateId === 'minimal_mono'
            ? 'border-b-2 border-slate-900'
            : 'border-b border-slate-200'
        }`}
      >
        <div className="max-w-2xl">
          <p
            style={{ color: config.websiteTheme?.primaryColor || '#1d4ed8' }}
            className="text-xs font-semibold mb-1.5"
          >
            {config.shopName} · {config.shopAddress}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            {t.heroTitle}
          </h1>
          <p className="mt-2 text-sm sm:text-base text-slate-600 leading-relaxed">
            {t.heroSubtitle}
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleLookup(lookupInput);
          }}
          className="flex items-center gap-2 w-full lg:w-auto shrink-0"
        >
          <div className="relative flex-1 lg:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={lookupInput}
              onChange={(e) => setLookupInput(e.target.value)}
              placeholder={t.lookupPlaceholder}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.lookupBtn}
          </button>
        </form>
      </section>

      {/* Regular Customer Login & History Bar */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:px-5 space-y-3">
        {!customerProfile ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                <User className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs sm:text-sm font-semibold text-slate-900">
                  {lang === 'hi'
                    ? 'नियमित कस्टमर हैं? लॉगिन या रजिस्टर करें'
                    : 'Regular Customer? Sign in or Create Account'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {lang === 'hi'
                    ? 'हर प्रिंट पर मोबाइल नंबर अपने-आप भरें, लॉयल्टी पॉइंट्स और पुराने ऑर्डर देखें।'
                    : 'Auto-fill your mobile number, track print history & view loyalty points.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setCustomerAuthMode('login');
                  setCustAuthPhone(customerPhone);
                  setCustAuthError('');
                  setShowCustomerAuthModal(true);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'कस्टमर लॉगिन' : 'Customer Login'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomerAuthMode('register');
                  setCustAuthPhone(customerPhone);
                  setCustAuthName(customerName);
                  setCustAuthError('');
                  setShowCustomerAuthModal(true);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'नया अकाउंट' : 'Register'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                      {lang === 'hi' ? 'स्वागत है,' : 'Welcome,'} {customerProfile.name}{' '}
                      <span className="font-mono text-xs text-slate-500">
                        ({customerProfile.phone})
                      </span>
                    </p>
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                      <ShieldCheck className="w-3 h-3" />
                      <span>{lang === 'hi' ? '30 दिन ऑटो-लॉगिन' : '30-Day Auto-Login'}</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-800 font-medium tabular-nums">
                    {lang === 'hi' ? 'लॉयल्टी पॉइंट्स:' : 'Loyalty Points:'}{' '}
                    <strong className="font-mono">{customerProfile.loyaltyPoints} pts</strong> ·{' '}
                    {customerProfile.totalJobsCompleted}{' '}
                    {lang === 'hi' ? 'पूर्ण प्रिंट' : 'completed prints'}
                  </p>
                </div>
              </div>

              {(() => {
                const profileDocs = (customerProfile.serviceRequests || []).flatMap((sr) => {
                  const combined = [
                    ...(sr.resultAttachments || []),
                    ...(sr.resultAttachment ? [sr.resultAttachment] : []),
                  ];
                  const unique = combined.filter(
                    (d, idx, arr) => arr.findIndex((x) => x.id === d.id) === idx
                  );
                  return unique.map((doc) => ({ sr, doc }));
                });
                const savedResumeCount = customerProfile.resumes?.length || 0;
                return (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setShowCustomerCerts((v) => !v);
                        setShowCustomerOrders(false);
                        void refreshCustomerSession();
                      }}
                      className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                        showCustomerCerts
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <FileCheck2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>
                        {lang === 'hi' ? 'सर्टिफिकेट / PDF' : 'Certificates / PDFs'} ({profileDocs.length})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setStudioPortalTab('resume')}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FileText className="w-3.5 h-3.5 text-indigo-600" />
                      <span>
                        {lang === 'hi' ? 'मेरे रेज़्यूमे' : 'My Resumes'} ({savedResumeCount})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowCustomerOrders((v) => !v);
                        setShowCustomerCerts(false);
                        void refreshCustomerSession();
                      }}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <History className="w-3.5 h-3.5 text-blue-600" />
                      <span>
                        {lang === 'hi' ? 'मेरे ऑर्डर' : 'My Orders'} ({customerRecentJobs.length})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleCustomerLogout}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? 'लॉगआउट' : 'Logout'}</span>
                    </button>
                  </div>
                );
              })()}
            </div>

            {showCustomerCerts && (() => {
              const profileDocs = (customerProfile.serviceRequests || []).flatMap((sr) => {
                const combined = [
                  ...(sr.resultAttachments || []),
                  ...(sr.resultAttachment ? [sr.resultAttachment] : []),
                ];
                const unique = combined.filter(
                  (d, idx, arr) => arr.findIndex((x) => x.id === d.id) === idx
                );
                return unique.map((doc) => ({ sr, doc }));
              });
              return (
                <div className="pt-2.5 border-t border-slate-100 space-y-2">
                  <p className="text-xs font-bold text-slate-800">
                    {lang === 'hi'
                      ? 'पूर्ण सेवाओं के प्रमाणपत्र, रसीदें व तैयार PDF (यहीं से डाउनलोड करें):'
                      : 'Completed Service Certificates, Receipts & Output PDFs:'}
                  </p>
                  {profileDocs.length === 0 ? (
                    <p className="text-xs text-slate-500 py-1">
                      {lang === 'hi'
                        ? 'अभी किसी पूर्ण सेवा का PDF / प्रमाणपत्र अपलोड नहीं हुआ है।'
                        : 'No completed service PDFs or certificates uploaded yet.'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {profileDocs.map(({ sr, doc }) => {
                        const dlUrl = apiUrl(
                          `/api/service-requests/${sr.id}/attachment/${doc.id}?token=${encodeURIComponent(
                            customerToken
                          )}&download=1`
                        );
                        return (
                          <div
                            key={`${sr.id}-${doc.id}`}
                            className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900 mr-1.5">
                                {doc.fieldLabel || 'Certificate / PDF'}
                              </span>
                              <span className="font-semibold text-slate-900 truncate">
                                {sr.serviceTitle}
                              </span>
                              <p className="text-[11px] font-mono text-slate-600 truncate mt-0.5">
                                {sr.requestCode} · {doc.originalFilename}
                              </p>
                            </div>
                            <a
                              href={dlUrl}
                              download={doc.originalFilename}
                              className="min-h-[32px] inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-800 shrink-0"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{lang === 'hi' ? 'डाउनलोड' : 'Download'}</span>
                            </a>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {showCustomerOrders && (
              <div className="pt-2 border-t border-slate-100">
                {customerRecentJobs.length === 0 ? (
                  <p className="text-xs text-slate-500 py-1">
                    {lang === 'hi'
                      ? 'अभी तक कोई प्रिंट ऑर्डर नहीं मिला।'
                      : 'No print orders found for this mobile number yet.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {customerRecentJobs.slice(0, 6).map((j) => (
                      <button
                        key={j.id}
                        type="button"
                        onClick={() => {
                          setShowCustomerOrders(false);
                          void handleLookup(j.code);
                        }}
                        className="text-left rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 hover:border-blue-400 hover:bg-blue-50/40 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {j.code}
                          </span>
                          <span className="font-mono text-xs font-semibold tabular-nums text-slate-800">
                            ₹{j.pricingBreakdown.totalAmount.toFixed(2)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-700 truncate">
                          {j.originalFilename}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {getStatusLabel(j.printStatus, lang)} ·{' '}
                          {j.paymentStatus === 'paid'
                            ? lang === 'hi'
                              ? 'पेमेंट पूर्ण'
                              : 'Paid'
                            : lang === 'hi'
                            ? 'पेमेंट बाकी'
                            : 'Unpaid'}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Workspace Switcher: Print vs Posts & Schemes vs Free Resume Builder vs Digital Services & Forms */}
      <div
        id="studio-workspace-tabs"
        className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2 scroll-mt-4"
      >
        <button
          type="button"
          onClick={() => setStudioPortalTab('print')}
          style={
            studioPortalTab === 'print' && config.websiteTheme?.primaryColor
              ? { backgroundColor: config.websiteTheme.primaryColor }
              : undefined
          }
          className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl px-4 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            studioPortalTab === 'print'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Printer className="w-4 h-4" />
          <span>{lang === 'hi' ? 'प्रिंट व फोटो स्टूडियो (Multi-File)' : 'Print & Photo Studio (Multi-File)'}</span>
        </button>
        <button
          type="button"
          onClick={() => setStudioPortalTab('posts')}
          style={
            studioPortalTab === 'posts' && config.websiteTheme?.primaryColor
              ? { backgroundColor: config.websiteTheme.primaryColor }
              : undefined
          }
          className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl px-4 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            studioPortalTab === 'posts'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Newspaper className="w-4 h-4" />
          <span>
            {lang === 'hi' ? 'पोस्ट, योजना व अपडेट' : 'Posts & Updates'}
            {config.posts && config.posts.length > 0 ? ` (${config.posts.length})` : ''}
          </span>
        </button>
        {config.accessPermissions?.resumeBuilder !== false && (
          <button
            type="button"
            onClick={() => setStudioPortalTab('resume')}
            style={
              studioPortalTab === 'resume' && config.websiteTheme?.accentColor
                ? { backgroundColor: config.websiteTheme.accentColor }
                : undefined
            }
            className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl px-4 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              studioPortalTab === 'resume'
                ? 'bg-indigo-600 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>
              {lang === 'hi'
                ? 'रेज़्यूमे बिल्डर (फ्री बनाएं · केवल प्रिंट पेमेंट)'
                : 'Resume Builder (Free · Pay to Print)'}
            </span>
          </button>
        )}
        {config.accessPermissions?.digitalServices !== false && (
          <button
            type="button"
            onClick={() => setStudioPortalTab('services')}
            style={
              studioPortalTab === 'services' && config.websiteTheme?.primaryColor
                ? { backgroundColor: config.websiteTheme.primaryColor }
                : undefined
            }
            className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl px-4 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              studioPortalTab === 'services'
                ? 'bg-blue-600 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Briefcase className="w-4 h-4" />
            <span>
              {lang === 'hi'
                ? 'ऑनलाइन फॉर्म, ई-स्टाम्प व सेवाएं'
                : 'Forms, e-Stamp & Services'}
            </span>
          </button>
        )}
      </div>

      {/* Top Portal Banner (AdSense & Custom Shop Ads) */}
      <PortalAdBanner
        shopId={config.shopId}
        adsense={config.adsense}
        placement="top"
        lang={lang}
      />

      {blankScanNotice && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm font-medium text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{blankScanNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setBlankScanNotice('')}
            className="text-amber-700 hover:text-amber-950 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
          {errorMsg}
        </div>
      )}

      {studioPortalTab === 'posts' ? (
        <PublicPostsPortal
          lang={lang}
          config={config}
          posts={config.posts || []}
          services={config.services || []}
          customerToken={customerToken}
          customerProfile={customerProfile}
          onRequireLogin={() => {
            setCustomerAuthMode('login');
            setCustAuthPhone(customerPhone);
            setCustAuthError('');
            setShowCustomerAuthModal(true);
          }}
          onOpenServicesTab={() => setStudioPortalTab('services')}
        />
      ) : studioPortalTab === 'services' ? (
        <DigitalServicesPortal
          lang={lang}
          config={config}
          customerToken={customerToken}
          customerProfile={customerProfile}
          liveEventCounter={liveEventCounter}
          onRequireLogin={() => {
            setPendingServicesAuthResume(true);
            setCustomerAuthMode('login');
            setCustAuthPhone(customerPhone);
            setCustAuthError('');
            setShowCustomerAuthModal(true);
          }}
          onRefreshCustomerSession={() => void refreshCustomerSession()}
        />
      ) : studioPortalTab === 'resume' ? (
        <ResumeBuilder
          lang={lang}
          customerToken={customerToken}
          customerProfile={customerProfile}
          savedResumes={customerProfile?.resumes || []}
          pricing={config.pricing}
          onRequireLogin={() => {
            setCustomerAuthMode('login');
            setCustAuthPhone(customerPhone);
            setCustAuthError('');
            setShowCustomerAuthModal(true);
          }}
          onRefreshCustomerSession={() => void refreshCustomerSession()}
          onPayAndPrintResume={async (resumePdfFile, opts) => {
            setStudioPortalTab('print');
            await uploadFile(resumePdfFile, {
              colorMode: opts.colorMode,
              paperSize: opts.paperSize,
              copies: opts.copies,
              notes: opts.notes,
              skipPasswordCheck: true,
            });
          }}
        />
      ) : (
        <>
      {pendingEditedUpload && !activeJob && !activeBatch && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs sm:text-sm text-emerald-950">
            <span className="font-semibold">
              {lang === 'hi' ? 'एडिट की गई फ़ाइल तैयार है:' : 'Edited file ready to upload:'}{' '}
            </span>
            <span className="font-mono">{pendingEditedUpload.file.name}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={uploading}
              onClick={() => {
                const pending = pendingEditedUpload;
                if (pending) {
                  void uploadFile(pending.file, {
                    ...pending.opts,
                    skipPasswordCheck: true,
                  });
                }
              }}
              className="min-h-[36px] rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
            >
              {lang === 'hi' ? 'अपलोड व प्रिंट करें' : 'Upload & Print Now'}
            </button>
            <button
              type="button"
              onClick={() => setPendingEditedUpload(null)}
              className="min-h-[36px] rounded-lg border border-emerald-300 px-2.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      {activeBatch && batchJobs.length > 0 ? (
        <BatchPrintWorkspace
          lang={lang}
          config={config}
          batch={activeBatch}
          jobs={batchJobs}
          qrDataUrl={qrDataUrl}
          customerToken={customerToken}
          customerProfile={customerProfile}
          customerPhone={customerPhone}
          loyaltyBalance={loyaltyBalance}
          uploading={uploading}
          updatingJobId={batchUpdatingJobId}
          paying={paying}
          payingCod={payingCod}
          payingWithLoyalty={payingWithLoyalty}
          verifyingGateway={verifyingGateway}
          launchingCheckout={launchingCheckout}
          gatewaySession={gatewaySession}
          onAddMoreFiles={(files) => void uploadBatchFiles(files)}
          onUpdateJobOption={(jobId, patch) => void handleUpdateBatchJobOption(jobId, patch)}
          onRemoveJob={(jobId) => void handleRemoveBatchJob(jobId)}
          onEditJobInStudio={(job) => void openStudioForJob(job, 'crop')}
          onResetBatch={() => {
            setActiveBatch(null);
            setBatchJobs([]);
            setQrDataUrl('');
            setErrorMsg('');
          }}
          onPaySandbox={() => void handleBatchPaySandbox()}
          onPayCod={() => void handleBatchPayCod()}
          onPayLoyalty={(phoneToSend) => void handleBatchPayLoyalty(phoneToSend)}
          onGatewayCheckout={(gw) => void handleBatchGatewayCheckout(gw)}
          onLaunchCashfree={(psId, env, oid, tgt) => {
            if (activeBatch) void launchCashfreeCheckout(psId, env, activeBatch.id, oid, tgt);
          }}
          onLaunchRazorpay={() => {
            // Razorpay checkout handled via verify fallback or modal
            if (gatewaySession && activeBatch) {
              void verifyBatchGatewayOrder(activeBatch.id, gatewaySession.gateway, gatewaySession.orderId);
            }
          }}
          onVerifyGateway={(gw, oid) => {
            if (activeBatch) void verifyBatchGatewayOrder(activeBatch.id, gw, oid);
          }}
          onSetDeliveryMode={(mode) => void handleBatchDeliveryMode(mode)}
          onRequireCustomerLogin={() => {
            setPendingDeliveryAuthResume(true);
            setCustomerAuthMode('login');
            setCustAuthPhone(customerPhone);
            setCustAuthError('');
            setShowCustomerAuthModal(true);
          }}
          deliveryForm={{
            expanded: deliveryPanelExpanded,
            setExpanded: setDeliveryPanelExpanded,
            fullName: addrFullName,
            setFullName: setAddrFullName,
            phone: addrPhone,
            setPhone: setAddrPhone,
            line1: addrLine1,
            setLine1: setAddrLine1,
            landmark: addrLandmark,
            setLandmark: setAddrLandmark,
            city: addrCity,
            setCity: setAddrCity,
            pincode: addrPincode,
            setPincode: setAddrPincode,
            lat: addrLat,
            lng: addrLng,
            setCoords: (lat, lng) => {
              setAddrLat(lat);
              setAddrLng(lng);
            },
            showMapPicker: showDeliveryMapPicker,
            setShowMapPicker: setShowDeliveryMapPicker,
            savingDelivery,
            locatingGps: locatingDeliveryGps,
            onFillGps: handleFillDeliveryGps,
            onApplySavedAddress: applySavedAddressToForm,
          }}
          onJobLiveUpdate={(updated) => {
            setBatchJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
          }}
        />
      ) : !activeJob ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Dropzone */}
          <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  {t.customerName}
                </label>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder={lang === 'hi' ? 'जैसे: राहुल शर्मा' : 'e.g. Rahul Sharma'}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1.5">
                  <span className="inline-flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5 text-blue-600" />
                    <span>{t.customerPhone}</span>
                    {config.payment?.requireCustomerPhone && (
                      <span className="text-red-600 font-bold" aria-hidden="true">
                        *
                      </span>
                    )}
                  </span>
                  {config.payment?.requireCustomerPhone ? (
                    <span className="text-[11px] font-semibold text-red-600">
                      {lang === 'hi' ? 'अनिवार्य' : 'Required'}
                    </span>
                  ) : (
                    <span className="text-[11px] font-medium text-slate-500">
                      {lang === 'hi' ? '(वैकल्पिक — जरूरी नहीं)' : '(Optional)'}
                    </span>
                  )}
                </label>
                <input
                  ref={phoneInputRef}
                  type="tel"
                  required={Boolean(config.payment?.requireCustomerPhone)}
                  value={customerPhone}
                  onChange={(e) => {
                    const next = e.target.value;
                    setCustomerPhone(next);
                    if (
                      isValidTenDigitPhone(next) ||
                      (!config.payment?.requireCustomerPhone && next.trim() === '')
                    ) {
                      setPhoneValidationError(false);
                      setErrorMsg('');
                    }
                  }}
                  placeholder={
                    config.payment?.requireCustomerPhone
                      ? '+91 98XXXXXXXX'
                      : lang === 'hi'
                      ? 'वैकल्पिक (+91 98XXXXXXXX)'
                      : 'Optional (+91 98XXXXXXXX)'
                  }
                  className={`w-full min-h-[44px] rounded-lg border px-3 text-sm text-slate-900 font-mono tabular-nums focus:outline-none ${
                    phoneValidationError
                      ? 'border-red-500 bg-red-50/40 focus:border-red-600'
                      : 'border-slate-300 focus:border-blue-600'
                  }`}
                />
                <p
                  className={`mt-1 text-[11px] ${
                    phoneValidationError ? 'text-red-600 font-medium' : 'text-slate-500'
                  }`}
                >
                  {config.payment?.requireCustomerPhone
                    ? lang === 'hi'
                      ? 'प्रिंट अपलोड करने के लिए 10 अंकों का मोबाइल नंबर ज़रूरी है।'
                      : 'A valid 10-digit mobile number is required before printing.'
                    : lang === 'hi'
                    ? 'मोबाइल नंबर डालना जरूरी नहीं है — बिना नंबर डाले भी सीधे अपलोड व प्रिंट कर सकते हैं।'
                    : 'Optional — you can upload and print directly without entering a mobile number.'}
                </p>
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  void handleFilesSelected(e.dataTransfer.files);
                }
              }}
              onClick={() => {
                if (!requireValidPhoneOrFocus()) return;
                fileInputRef.current?.click();
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  if (!requireValidPhoneOrFocus()) return;
                  fileInputRef.current?.click();
                }
              }}
              className={`rounded-xl border-2 border-dashed p-8 sm:p-12 text-center transition-colors cursor-pointer ${
                dragActive
                  ? 'border-blue-600 bg-blue-50/70'
                  : 'border-slate-300 bg-slate-50/60 hover:border-blue-500 hover:bg-slate-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                accept={config.formats.allowedExtensions.join(',')}
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void handleFilesSelected(e.target.files);
                  }
                  e.target.value = '';
                }}
              />

              <div className="mx-auto w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center mb-4">
                {uploading ? <Loader2 className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
              </div>
              <p className="text-base font-semibold text-slate-900">
                {uploading ? t.uploading : t.uploadTitle}
              </p>
              <p className="mt-1.5 text-sm text-slate-600">
                {lang === 'hi'
                  ? `एक या कई PDF, फोटो व इमेज एक साथ चुनें (ऑटो प्रिंटर रूटिंग) · Max ${config.formats.maxFileSizeMb} MB`
                  : `Upload 1 or multiple PDFs, photos & docs together (auto printer routing) · Max ${config.formats.maxFileSizeMb} MB`}
              </p>
              <p className="mt-3 text-xs font-mono text-slate-500">
                {config.formats.allowedExtensions.map((ext) => ext.replace('.', '').toUpperCase()).join(' · ')}
              </p>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  {lang === 'hi'
                    ? 'एडिट व स्मार्ट प्रिंट टूल्स (अपलोड से पहले या बाद में):'
                    : 'Document & Photo Edit Tools:'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                {[
                  {
                    id: 'camera' as StudioToolMode,
                    icon: <Camera className="w-3.5 h-3.5 text-blue-600" />,
                    label: lang === 'hi' ? 'कैमरा फोटो' : 'Camera Photo',
                  },
                  {
                    id: 'crop' as StudioToolMode,
                    icon: <Crop className="w-3.5 h-3.5 text-blue-600" />,
                    label: lang === 'hi' ? 'फोटो क्रॉप' : 'Crop / Edit',
                  },
                  {
                    id: 'collage' as StudioToolMode,
                    icon: <LayoutGrid className="w-3.5 h-3.5 text-blue-600" />,
                    label: lang === 'hi' ? 'कोलाज बनाएं' : 'Collage Maker',
                  },
                  {
                    id: 'passport' as StudioToolMode,
                    icon: <UserSquare2 className="w-3.5 h-3.5 text-blue-600" />,
                    label: lang === 'hi' ? 'पासपोर्ट + अन्य फोटो' : 'Passport + Image (1 Page)',
                  },
                  {
                    id: 'a4grid' as StudioToolMode,
                    icon: <Grid2x2 className="w-3.5 h-3.5 text-blue-600" />,
                    label: lang === 'hi' ? 'A4 में कई इमेज' : 'Images per A4',
                  },
                  {
                    id: 'idcard' as StudioToolMode,
                    icon: <IdCard className="w-3.5 h-3.5 text-blue-600" />,
                    label: lang === 'hi' ? 'ID कार्ड (1 पेज)' : 'ID Card 1-Page',
                  },
                  {
                    id: 'unlock' as StudioToolMode,
                    icon: <FileKey2 className="w-3.5 h-3.5 text-amber-600" />,
                    label: lang === 'hi' ? 'लॉक्ड PDF खोलें' : 'Unlock PDF',
                  },
                ].map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => {
                      setStudioEditingJobId(null);
                      setStudioInitialImg(undefined);
                      setStudioInitialName(undefined);
                      setStudioMode(tool.id);
                      setStudioOpen(true);
                    }}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-800 hover:bg-blue-50 hover:border-blue-300 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {tool.icon}
                    <span>{tool.label}</span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <span className="text-xs text-slate-500">
                  {lang === 'hi'
                    ? 'तुरंत डेमो देखने के लिए सैंपल डॉक्यूमेंट आज़माएं:'
                    : 'Want to try the complete QR pay & auto-print flow?'}
                </span>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => void handleSampleTest()}
                  className="min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <FileText className="w-4 h-4 text-blue-600" />
                  <span>{t.sampleBtn}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right: Live Rate Card & Supported Printers */}
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-6">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {lang === 'hi' ? 'प्रिंटिंग दरें (ऑटोमैटिक बिलिंग)' : 'Transparent Per-Page Rates'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {lang === 'hi' ? 'एडमिन पैनल से सभी दरें बदली जा सकती हैं' : 'Live rates synced from Admin settings'}
              </p>
              <div className="mt-4 divide-y divide-slate-100 border-t border-b border-slate-100 text-sm">
                <div className="py-3 flex items-center justify-between">
                  <span className="text-slate-700">{t.bwLabel} (A4)</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    ₹{config.pricing.bwPerPage.toFixed(2)} / page
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-slate-700">{t.colorLabel} (A4)</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    ₹{config.pricing.colorPerPage.toFixed(2)} / page
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-slate-700">{t.doubleSide}</span>
                  <span className="font-mono font-semibold tabular-nums text-emerald-700">
                    -{config.pricing.duplexDiscountPercent}%
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-slate-700">
                    {lang === 'hi' ? 'पासपोर्ट / मल्टी फोटो (1 फोटो)' : 'Per Photo (Multi-Photo Sheet)'}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    ₹{(config.pricing.photoPerUnitRate ?? 5).toFixed(2)} / photo
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-slate-700">Photo 4×6 Glossy</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    ₹{config.pricing.photo4x6Rate.toFixed(2)} / sheet
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between text-xs">
                  <span className="text-slate-600">
                    {lang === 'hi' ? 'पेपर अपग्रेड (80 / 100 GSM / ग्लॉसी)' : 'Paper Quality (80 / 100 GSM / Glossy)'}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-slate-800">
                    +₹{config.pricing.paper80GsmExtra ?? 1} / +₹{config.pricing.paper100GsmExtra ?? 3} / +₹
                    {config.pricing.paperGlossyExtra ?? 15}
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-slate-700">A3 Large Format</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {config.pricing.a3Multiplier}× A4 rate
                  </span>
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                  {lang === 'hi' ? 'प्रिंटर व PC लाइव स्थिति' : 'Printer & PC Live Status'}
                </h3>
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                    config.printers.pcAgentOnline ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      config.printers.pcAgentOnline ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                    }`}
                  />
                  {config.printers.pcAgentOnline
                    ? lang === 'hi'
                      ? `PC लाइव (${config.printers.agentDeviceName || 'Counter'})`
                      : `PC Online (${config.printers.agentDeviceName || 'Counter'})`
                    : config.printers.bridgeMode === 'ipp_network' && config.printers.ippEndpointConfigured
                    ? lang === 'hi'
                      ? 'नेटवर्क प्रिंटर मोड'
                      : 'Network IPP Mode'
                    : lang === 'hi'
                    ? 'PC एजेंट ऑफलाइन'
                    : 'PC Agent Offline'}
                </span>
              </div>
              <div className="space-y-2.5 text-xs text-slate-600">
                <div className="flex items-center justify-between py-1">
                  <span>{t.bwLabel}</span>
                  <span className="font-mono text-slate-900 truncate max-w-[200px]">
                    {config.printers.bwPrinterName}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1">
                  <span>{t.colorLabel}</span>
                  <span className="font-mono text-slate-900 truncate max-w-[200px]">
                    {config.printers.colorPrinterName}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1">
                  <span>{lang === 'hi' ? 'फोटो प्रिंटर' : 'Photo Printer'}</span>
                  <span className="font-mono text-slate-900 truncate max-w-[200px]">
                    {config.printers.photoPrinterName || config.printers.colorPrinterName}
                  </span>
                </div>
                {config.printers.ippEndpointConfigured && (
                  <div className="flex items-center justify-between py-1">
                    <span className="inline-flex items-center gap-1">
                      <Wifi className="w-3.5 h-3.5 text-blue-600" />
                      <span>Network IP</span>
                    </span>
                    <span className="font-mono text-blue-700 truncate max-w-[200px]">
                      {config.printers.ippEndpointPreview}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between py-1">
                  <span>{lang === 'hi' ? 'पेपर ट्रे शेष' : 'Paper Tray'}</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {config.printers.paperTrayRemaining} sheets
                  </span>
                </div>
              </div>
            </div>

            {config.loyalty?.enabled && (
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Award className="w-4 h-4 text-amber-600" />
                    <span>{lang === 'hi' ? 'लॉयल्टी पॉइंट्स रिवॉर्ड' : 'Loyalty Rewards'}</span>
                  </div>
                  <span className="text-[11px] font-mono font-semibold text-amber-700">
                    +{config.loyalty.earnRate}{' '}
                    {config.loyalty.earnMode === 'per_page'
                      ? lang === 'hi'
                        ? 'pts/पेज'
                        : 'pts/page'
                      : config.loyalty.earnMode === 'per_job'
                      ? lang === 'hi'
                        ? 'pts/प्रिंट'
                        : 'pts/job'
                      : lang === 'hi'
                      ? 'pts/₹1'
                      : 'pts/₹1'}
                  </span>
                </div>

                <p className="text-xs text-slate-600">
                  {lang === 'hi'
                    ? 'प्रत्येक प्रिंट जॉब पूरा होने पर पॉइंट्स पाएं। अपना बैलेंस देखने के लिए मोबाइल नंबर डालें:'
                    : 'Earn points automatically on every completed print job. Check your balance by phone:'}
                </p>

                <div className="flex gap-2">
                  <input
                    type="tel"
                    value={loyaltyPhoneInput || customerPhone}
                    onChange={(e) => setLoyaltyPhoneInput(e.target.value)}
                    placeholder="+91 98XXXXXXXX"
                    className="flex-1 min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={checkingLoyalty}
                    onClick={() => void handleCheckLoyalty(loyaltyPhoneInput || customerPhone)}
                    className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {checkingLoyalty
                      ? '...'
                      : lang === 'hi'
                      ? 'बैलेंस देखें'
                      : 'Check Points'}
                  </button>
                </div>

                {loyaltyError && <p className="text-xs text-red-700">{loyaltyError}</p>}

                {loyaltyBalance && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-medium text-slate-700">
                        {lang === 'hi' ? 'उपलब्ध पॉइंट्स' : 'Saved Balance'}
                      </span>
                      <span className="block text-[11px] text-slate-500 font-mono">
                        {loyaltyBalance.totalJobsCompleted}{' '}
                        {lang === 'hi' ? 'प्रिंट पूर्ण' : 'prints completed'}
                      </span>
                    </div>
                    <span className="text-lg font-bold font-mono tabular-nums text-amber-800">
                      {loyaltyBalance.points} pts
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Document Preview & Print Options */}
          <div className="lg:col-span-7 space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-slate-900">{activeJob.code}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(activeJob.fileSizeBytes)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {activeJob.detectedPages} {lang === 'hi' ? 'पेज' : 'pages'}
                    </span>
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-slate-900 truncate">
                    {activeJob.originalFilename}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!isOrderConfirmed && (
                    <>
                      <input
                        ref={addMoreSingleRef}
                        type="file"
                        multiple
                        className="hidden"
                        accept={config.formats.allowedExtensions.join(',')}
                        onChange={(e) => {
                          if (e.target.files && e.target.files.length > 0) {
                            void uploadBatchFiles(e.target.files);
                          }
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => addMoreSingleRef.current?.click()}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                      >
                        {uploading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        <span>{lang === 'hi' ? 'और फाइलें जोड़ें' : 'Add More Files'}</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveJob(null);
                      setActiveBatch(null);
                      setBatchJobs([]);
                      setQrDataUrl('');
                      setErrorMsg('');
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t.newPrintBtn}</span>
                  </button>
                </div>
              </div>

              {activeJob.blankApprovalStatus === 'pending_approval' && (
                <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      {lang === 'hi'
                        ? 'AI पेज जांच चेतावनी: खाली, पूरा काला या एक रंग का पेज मिला'
                        : 'AI Page Alert: Blank / All-Black / Solid Color Page Detected'}
                    </p>
                    <p className="text-[11px] text-amber-900 mt-0.5">
                      {activeJob.blankPageCheck?.summary ||
                        (lang === 'hi'
                          ? 'प्रिंटर स्याही बचाने के लिए यह जॉब शॉप एडमिन की मंजूरी के बाद ही प्रिंट होगा।'
                          : 'Held for Shop Admin review & approval before printing to prevent wasted ink/paper.')}
                    </p>
                  </div>
                </div>
              )}

              {/* Unpaid Job Quick Edit Bar */}
              {!isOrderConfirmed && (isImage || isPdf) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void openStudioForActiveJob('camera')}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-blue-50 hover:border-blue-300 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-blue-600" />
                    <span>{lang === 'hi' ? 'कैमरा फोटो' : 'Camera Photo'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openStudioForActiveJob('crop')}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-blue-50 hover:border-blue-300 cursor-pointer"
                  >
                    <Crop className="w-3.5 h-3.5 text-blue-600" />
                    <span>{lang === 'hi' ? 'क्रॉप / एडिट करें' : 'Crop / Edit'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openStudioForActiveJob('collage')}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-blue-50 hover:border-blue-300 cursor-pointer"
                  >
                    <LayoutGrid className="w-3.5 h-3.5 text-blue-600" />
                    <span>{lang === 'hi' ? 'फोटो कोलाज' : 'Collage'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openStudioForActiveJob('passport')}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-blue-50 hover:border-blue-300 cursor-pointer"
                  >
                    <UserSquare2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>{lang === 'hi' ? 'पासपोर्ट फोटो बनाएं' : 'Make Passport Sheet'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openStudioForActiveJob('a4grid')}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-blue-50 hover:border-blue-300 cursor-pointer"
                  >
                    <Grid2x2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>{lang === 'hi' ? 'A4 में कई इमेज' : 'Images per A4'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openStudioForActiveJob('idcard')}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-blue-50 hover:border-blue-300 cursor-pointer"
                  >
                    <IdCard className="w-3.5 h-3.5 text-blue-600" />
                    <span>{lang === 'hi' ? 'ID कार्ड (आगे+पीछे)' : 'ID Card 1-Page'}</span>
                  </button>
                </div>
              )}

              {/* Document Preview Window */}
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2">
                  <span className="text-xs font-semibold text-slate-700">
                    {lang === 'hi'
                      ? `डॉक्यूमेंट प्रीव्यू (${activeJob.printablePages}/${activeJob.detectedPages} पेज)`
                      : `Document Preview (${activeJob.printablePages}/${activeJob.detectedPages} pages)`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSinglePreview(true)}
                    className="min-h-[30px] inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'प्रिंट प्रीव्यू देखें' : 'Full Print Preview'}</span>
                  </button>
                </div>
                {isImage ? (
                  <img
                    src={apiUrl(`/api/jobs/${activeJob.id}/file?v=${previewNonce}`)}
                    alt={activeJob.originalFilename}
                    className="w-full max-h-72 object-contain mx-auto bg-white"
                  />
                ) : isPdf ? (
                  <iframe
                    key={`pdf-preview-${activeJob.id}-${previewNonce}`}
                    src={apiUrl(`/api/jobs/${activeJob.id}/file?forPrint=1&v=${previewNonce}#toolbar=0`)}
                    title={activeJob.originalFilename}
                    className="w-full h-72 bg-white"
                  />
                ) : (
                  <div className="p-8 text-center">
                    <ImageIcon className="w-9 h-9 text-slate-400 mx-auto mb-2" />
                    <p className="text-sm font-medium text-slate-800">{activeJob.originalFilename}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {activeJob.fileExtension.toUpperCase()} · Ready for spooling on {activeJob.assignedPrinter}
                    </p>
                  </div>
                )}
              </div>

              {/* Hidden iframe used for instant browser print dispatch */}
              <iframe
                ref={printFrameRef}
                src={apiUrl(`/api/jobs/${activeJob.id}/file?forPrint=1&v=${previewNonce}`)}
                title="print-dispatch-frame"
                className="hidden"
              />

              {/* Print Options Controls */}
              <div className="mt-6 space-y-5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">{t.optionsTitle}</h3>
                  {updatingOptions && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-blue-700">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      {lang === 'hi' ? 'अपडेट हो रहा है...' : 'Updating...'}
                    </span>
                  )}
                </div>

                {/* Color Mode */}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-2">{t.colorMode}</label>
                  <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                    <button
                      type="button"
                      disabled={isOrderConfirmed}
                      onClick={() => void updateOption({ colorMode: 'bw' })}
                      className={`min-h-[44px] rounded-lg px-3 py-2 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                        activeJob.options.colorMode === 'bw'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t.bwLabel} · ₹{config.pricing.bwPerPage}
                    </button>
                    <button
                      type="button"
                      disabled={isOrderConfirmed}
                      onClick={() => void updateOption({ colorMode: 'color' })}
                      className={`min-h-[44px] rounded-lg px-3 py-2 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                        activeJob.options.colorMode === 'color'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t.colorLabel} · ₹{config.pricing.colorPerPage}
                    </button>
                  </div>
                </div>

                {/* Paper Size */}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-2">{t.paperSize}</label>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {(['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'] as PaperSize[]).map((size) => (
                      <button
                        key={size}
                        type="button"
                        disabled={isOrderConfirmed}
                        onClick={() => void updateOption({ paperSize: size })}
                        className={`min-h-[44px] rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                          activeJob.options.paperSize === size
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {size.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Paper Quality & Automatic Printer Property */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <label className="block text-xs font-medium text-slate-600">
                      {lang === 'hi' ? 'पेपर क्वालिटी (Paper Type)' : 'Paper Quality'}
                    </label>
                    {activeJob.printerProfile && (
                      <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                        {lang === 'hi' ? 'ऑटो प्रिंटर:' : 'Auto Printer:'}{' '}
                        {getPrinterProfileLabel(activeJob.printerProfile, lang)}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { id: 'normal', labelEn: 'Normal', labelHi: 'नॉर्मल', extra: 0 },
                        {
                          id: 'gsm_80',
                          labelEn: '80 GSM',
                          labelHi: '80 GSM',
                          extra: config.pricing.paper80GsmExtra ?? 1,
                        },
                        {
                          id: 'gsm_100',
                          labelEn: '100 GSM',
                          labelHi: '100 GSM',
                          extra: config.pricing.paper100GsmExtra ?? 3,
                        },
                        {
                          id: 'glossy',
                          labelEn: 'Glossy Photo',
                          labelHi: 'ग्लॉसी फोटो',
                          extra: config.pricing.paperGlossyExtra ?? 15,
                        },
                      ] as const
                    ).map((pq) => {
                      const activePt = activeJob.options.paperType || 'normal';
                      return (
                        <button
                          key={pq.id}
                          type="button"
                          disabled={isOrderConfirmed}
                          onClick={() => void updateOption({ paperType: pq.id })}
                          className={`min-h-[44px] rounded-lg border px-2.5 py-1.5 text-left text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                            activePt === pq.id
                              ? 'border-blue-600 bg-blue-50 text-blue-800'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="block">{lang === 'hi' ? pq.labelHi : pq.labelEn}</span>
                          <span className="block text-[10px] font-mono text-slate-500">
                            {pq.extra > 0 ? `+₹${pq.extra}/sheet` : 'Standard'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Sides & Copies */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-2">{t.sides}</label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
                      <button
                        type="button"
                        disabled={isOrderConfirmed}
                        onClick={() => void updateOption({ sides: 'single' })}
                        className={`min-h-[44px] rounded-lg px-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                          activeJob.options.sides === 'single'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t.singleSide}
                      </button>
                      <button
                        type="button"
                        disabled={isOrderConfirmed}
                        onClick={() => void updateOption({ sides: 'double' })}
                        className={`min-h-[44px] rounded-lg px-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                          activeJob.options.sides === 'double'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t.doubleSide}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-2">{t.copies}</label>
                    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-1">
                      <button
                        type="button"
                        disabled={isOrderConfirmed || activeJob.options.copies <= 1}
                        onClick={() =>
                          void updateOption({ copies: Math.max(1, activeJob.options.copies - 1) })
                        }
                        className="w-11 h-11 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-700 disabled:opacity-40 cursor-pointer"
                        aria-label="Decrease copies"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="font-mono text-base font-bold tabular-nums text-slate-900">
                        {activeJob.options.copies}
                      </span>
                      <button
                        type="button"
                        disabled={isOrderConfirmed}
                        onClick={() => void updateOption({ copies: activeJob.options.copies + 1 })}
                        className="w-11 h-11 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-700 disabled:opacity-40 cursor-pointer"
                        aria-label="Increase copies"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Page Range & Orientation */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">
                      {t.pageRange}
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        disabled={isOrderConfirmed}
                        value={pageRangeInput}
                        onChange={(e) => setPageRangeInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void updateOption({ pageRange: pageRangeInput });
                          }
                        }}
                        onBlur={() => {
                          const target = pageRangeInput.trim() || 'all';
                          if (target !== (activeJob.options.pageRange || 'all').trim()) {
                            void updateOption({ pageRange: target });
                          }
                        }}
                        placeholder="all or 1-3, 5"
                        className="flex-1 min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm font-mono text-slate-900 disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
                      />
                      {!isOrderConfirmed && (
                        <button
                          type="button"
                          disabled={updatingOptions || preparingRange}
                          onClick={() => void updateOption({ pageRange: pageRangeInput })}
                          className="min-h-[44px] rounded-lg border border-blue-600 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {preparingRange
                            ? '...'
                            : lang === 'hi'
                            ? 'लागू करें'
                            : 'Apply'}
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] font-mono text-slate-500">
                      {preparingRange
                        ? lang === 'hi'
                          ? 'चुने गए पेज तैयार हो रहे हैं...'
                          : 'Preparing selected PDF pages...'
                        : lang === 'hi'
                        ? `प्रिंट होने वाले पेज: ${activeJob.printablePages} / ${activeJob.detectedPages}`
                        : `Selected to print: ${activeJob.printablePages} / ${activeJob.detectedPages} pages`}
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">
                      {t.orientation}
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
                      {(['auto', 'portrait', 'landscape'] as PrintOrientation[]).map((orient) => (
                        <button
                          key={orient}
                          type="button"
                          disabled={isOrderConfirmed}
                          onClick={() => void updateOption({ orientation: orient })}
                          className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                            activeJob.options.orientation === orient
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600'
                          }`}
                        >
                          {orient === 'auto'
                            ? t.orientAuto
                            : orient === 'portrait'
                            ? t.orientPortrait
                            : t.orientLandscape}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Live Bill, UPI QR & Auto-Print Status */}
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-semibold text-slate-900">{t.summaryTitle}</h3>
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                  activeJob.printStatus === 'completed'
                    ? 'text-emerald-700'
                    : activeJob.printStatus === 'printing'
                    ? 'text-blue-700'
                    : 'text-amber-700'
                }`}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{getStatusLabel(activeJob.printStatus, lang)}</span>
              </span>
            </div>

            {/* Price Breakdown */}
            <div className="space-y-2.5 text-sm">
              {activeJob.options.isPhotoSheet &&
              (activeJob.pricingBreakdown.photoCount || activeJob.options.photoCount) ? (
                <>
                  <div className="flex justify-between text-slate-700 font-medium">
                    <span>
                      {lang === 'hi' ? 'फोटो गिनती (Per Photo)' : 'Photo Count Billing'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-900">
                      {activeJob.options.photoCount || activeJob.pricingBreakdown.photoCount} ×{' '}
                      {activeJob.options.copies} × ₹
                      {(activeJob.pricingBreakdown.photoUnitRate ?? config.pricing.photoPerUnitRate ?? 5).toFixed(2)}{' '}
                      = ₹{(activeJob.pricingBreakdown.photoCharge ?? 0).toFixed(2)}
                    </span>
                  </div>
                  {activeJob.options.photoSheetSummary && (
                    <p className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-[11px] font-mono text-slate-600">
                      {activeJob.options.photoSheetSummary}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="flex justify-between text-slate-600">
                    <span>{t.printablePages}</span>
                    <span className="font-mono tabular-nums text-slate-900">
                      {activeJob.printablePages} × {activeJob.options.copies} copies
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>{t.unitRate}</span>
                    <span className="font-mono tabular-nums text-slate-900">
                      ₹{(activeJob.pricingBreakdown.unitRate * activeJob.pricingBreakdown.multiplier).toFixed(2)}
                    </span>
                  </div>
                </>
              )}
              {(activeJob.pricingBreakdown.paperSurcharge ?? 0) > 0 && (
                <div className="flex justify-between text-slate-700">
                  <span>
                    {lang === 'hi' ? 'पेपर क्वालिटी' : 'Paper Quality'} (
                    {getPaperTypeLabel(activeJob.options.paperType, lang)})
                  </span>
                  <span className="font-mono tabular-nums text-slate-900">
                    +₹{(activeJob.pricingBreakdown.paperSurcharge ?? 0).toFixed(2)}
                  </span>
                </div>
              )}
              {activeJob.pricingBreakdown.duplexDiscount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>{t.duplexDiscount}</span>
                  <span className="font-mono tabular-nums">
                    -₹{activeJob.pricingBreakdown.duplexDiscount.toFixed(2)}
                  </span>
                </div>
              )}
              {(activeJob.photoApprovalStatus === 'pending_approval' ||
                (config.payment.requirePhotoAdminApproval !== false &&
                  (activeJob.options.isPhotoSheet ||
                    activeJob.options.paperType === 'glossy' ||
                    activeJob.options.paperSize === 'Photo_4x6' ||
                    (activeJob.mimeType.startsWith('image/') && activeJob.options.colorMode === 'color')))) && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">
                  {lang === 'hi'
                    ? 'फोटो प्रिंट नियम: पेमेंट के बाद शॉप एडमिन के Approve करने पर ही प्रिंटर शुरू होगा।'
                    : 'Photo Print Policy: Starts printing after Shop Admin reviews & approves.'}
                </div>
              )}
              {(activeJob.pricingBreakdown.deliveryCharge ?? 0) > 0 && (
                <div className="flex justify-between text-blue-700">
                  <span className="inline-flex items-center gap-1">
                    <Truck className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'होम डिलीवरी शुल्क' : 'Home Delivery Charge'}</span>
                  </span>
                  <span className="font-mono tabular-nums font-semibold">
                    +₹{(activeJob.pricingBreakdown.deliveryCharge ?? 0).toFixed(2)}
                  </span>
                </div>
              )}
              {config.loyalty?.enabled && (activeJob.loyaltyPointsEarned ?? 0) > 0 && (
                <div className="flex justify-between text-amber-700 text-xs pt-1">
                  <span className="inline-flex items-center gap-1 font-medium">
                    <Award className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'लॉयल्टी पॉइंट्स रिवॉर्ड' : 'Loyalty Points'}</span>
                  </span>
                  <span className="font-mono font-semibold tabular-nums">
                    +{activeJob.loyaltyPointsEarned} pts {lang === 'hi' ? '(प्रिंट पर)' : 'on print'}
                  </span>
                </div>
              )}
              <div className="pt-3 border-t border-slate-200 flex items-baseline justify-between">
                <span className="font-semibold text-slate-900">{t.totalPayable}</span>
                <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                  ₹{activeJob.pricingBreakdown.totalAmount.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Payment Gateways, Home Delivery Selector, UPI QR or Confirmed Auto-Print Card */}
            {!isOrderConfirmed ? (
              <div className="pt-4 border-t border-slate-100 space-y-4">
                {/* Home Delivery Selector (Active when enabled in Admin Settings) */}
                {config.delivery?.enabled && (() => {
                  const minPages = Math.max(1, config.delivery.minPages || 100);
                  const totalOrderedPages = activeJob.printablePages * Math.max(1, activeJob.options.copies);
                  const eligible = totalOrderedPages >= minPages;
                  const isDeliverySelected = activeJob.fulfillmentMode === 'delivery';
                  const deliveryFee = Number(config.delivery.deliveryCharge || 0);

                  return (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                          <Truck className="w-4 h-4 text-blue-600" />
                          <span>
                            {lang === 'hi' ? 'डिलीवरी विकल्प चुनें' : 'Pickup or Home Delivery'}
                          </span>
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                            eligible
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {eligible
                            ? lang === 'hi'
                              ? `डिलीवरी उपलब्ध (${totalOrderedPages} पेज)`
                              : `Unlocked (${totalOrderedPages} pages)`
                            : lang === 'hi'
                            ? `${minPages}+ पेज आवश्यक (${totalOrderedPages}/${minPages})`
                            : `${minPages}+ pages needed (${totalOrderedPages}/${minPages})`}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={savingDelivery}
                          onClick={() => void handleSetFulfillmentMode('pickup')}
                          className={`min-h-[42px] rounded-xl border p-2 text-left text-xs transition-colors cursor-pointer ${
                            !isDeliverySelected && !deliveryPanelExpanded
                              ? 'border-blue-600 bg-white text-blue-900 shadow-xs'
                              : 'border-slate-200 bg-white/70 text-slate-700 hover:bg-white'
                          }`}
                        >
                          <span className="block font-bold">
                            {lang === 'hi' ? 'शॉप काउंटर पिकअप' : 'Shop Counter Pickup'}
                          </span>
                          <span className="block text-[10px] text-slate-500">
                            {lang === 'hi' ? 'फ्री · तुरंत कलेक्ट करें' : 'Free · Collect at shop'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={savingDelivery || !eligible}
                          onClick={() => {
                            if (!customerToken) {
                              setPendingDeliveryAuthResume(true);
                              setCustomerAuthMode('login');
                              setCustAuthPhone(customerPhone);
                              setCustAuthError('');
                              setShowCustomerAuthModal(true);
                              return;
                            }
                            setDeliveryPanelExpanded(true);
                          }}
                          className={`min-h-[42px] rounded-xl border p-2 text-left text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                            isDeliverySelected || deliveryPanelExpanded
                              ? 'border-blue-600 bg-blue-50/70 text-blue-900 shadow-xs'
                              : 'border-slate-200 bg-white/70 text-slate-700 hover:bg-white'
                          }`}
                        >
                          <span className="block font-bold">
                            {lang === 'hi' ? 'होम डिलीवरी' : 'Home Delivery'}
                          </span>
                          <span className="block text-[10px] text-slate-600 font-mono">
                            {deliveryFee > 0 ? `+₹${deliveryFee.toFixed(0)} fee` : 'Free delivery'}
                            {!customerToken ? (lang === 'hi' ? ' · लॉगिन जरूरी' : ' · Login required') : ''}
                          </span>
                        </button>
                      </div>

                      {!eligible && (
                        <p className="text-[11px] text-amber-800">
                          {lang === 'hi'
                            ? `होम डिलीवरी के लिए कम से कम ${minPages} पेज (पेज × कॉपी) प्रिंट करना आवश्यक है। अभी ${Math.max(
                                1,
                                minPages - totalOrderedPages
                              )} पेज और जोड़ें।`
                            : `Add ${Math.max(
                                1,
                                minPages - totalOrderedPages
                              )} more page(s) or copies to unlock ${minPages}+ page Home Delivery.`}
                        </p>
                      )}

                      {eligible && !customerToken && (
                        <p className="text-[11px] text-slate-600">
                          {lang === 'hi'
                            ? 'होम डिलीवरी का पता देने और ऑर्डर ट्रैक करने के लिए कृपया पहले कस्टमर लॉगिन करें।'
                            : 'Customer login is required to enter delivery address & track your delivery.'}
                        </p>
                      )}

                      {eligible && customerToken && (deliveryPanelExpanded || isDeliverySelected) && (
                        <div className="pt-2 border-t border-slate-200 space-y-2.5">
                          {customerProfile?.savedAddresses && customerProfile.savedAddresses.length > 0 && (
                            <div className="space-y-1">
                              <span className="text-[11px] font-semibold text-slate-600">
                                {lang === 'hi' ? 'सेव किए गए पते:' : 'Saved Addresses:'}
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {customerProfile.savedAddresses.map((sa, idx) => (
                                  <button
                                    key={sa.id || idx}
                                    type="button"
                                    onClick={() => applySavedAddressToForm(sa)}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:border-blue-500 cursor-pointer"
                                  >
                                    {sa.city || sa.pincode}: {sa.addressLine1.slice(0, 22)}...
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800">
                              {lang === 'hi' ? 'डिलीवरी का पता (Address)' : 'Delivery Address Details'}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={locatingDeliveryGps}
                                onClick={handleFillDeliveryGps}
                                className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer disabled:opacity-50"
                              >
                                {locatingDeliveryGps ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Navigation className="w-3 h-3" />
                                )}
                                <span>{lang === 'hi' ? 'लाइव GPS भरें' : 'Use Live GPS'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowDeliveryMapPicker((v) => !v)}
                                className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                              >
                                <MapPin className="w-3 h-3 text-red-600" />
                                <span>{lang === 'hi' ? 'मैप पर चुनें' : 'Pick on Map'}</span>
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <input
                              type="text"
                              value={addrFullName}
                              onChange={(e) => setAddrFullName(e.target.value)}
                              placeholder={lang === 'hi' ? 'पूरा नाम *' : 'Full Name *'}
                              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
                            />
                            <input
                              type="tel"
                              value={addrPhone}
                              onChange={(e) => setAddrPhone(e.target.value)}
                              placeholder={lang === 'hi' ? 'डिलीवरी मोबाइल नंबर *' : 'Delivery Phone *'}
                              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-slate-900"
                            />
                            <input
                              type="text"
                              value={addrLine1}
                              onChange={(e) => setAddrLine1(e.target.value)}
                              placeholder={lang === 'hi' ? 'मकान नंबर / गली / मोहल्ला *' : 'House No / Street / Area *'}
                              className="sm:col-span-2 min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
                            />
                            <input
                              type="text"
                              value={addrLandmark}
                              onChange={(e) => setAddrLandmark(e.target.value)}
                              placeholder={lang === 'hi' ? 'नज़दीकी पहचान (Landmark)' : 'Landmark (Optional)'}
                              className="sm:col-span-2 min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
                            />
                            <input
                              type="text"
                              value={addrCity}
                              onChange={(e) => setAddrCity(e.target.value)}
                              placeholder={lang === 'hi' ? 'शहर / कस्बा *' : 'City / Town *'}
                              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
                            />
                            <input
                              type="text"
                              inputMode="numeric"
                              value={addrPincode}
                              onChange={(e) => setAddrPincode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                              placeholder={lang === 'hi' ? 'पिनकोड *' : 'Pincode *'}
                              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-slate-900"
                            />
                          </div>

                          {typeof addrLat === 'number' && typeof addrLng === 'number' && (
                            <p className="text-[11px] font-mono text-emerald-700">
                              ✓ GPS Pin: {addrLat.toFixed(5)}, {addrLng.toFixed(5)}
                            </p>
                          )}

                          {showDeliveryMapPicker && (
                            <div className="rounded-xl border border-slate-200 bg-white p-2">
                              <DeliveryLiveMap
                                mode="picker"
                                lang={lang}
                                shopLocation={config.delivery.shopLocation || null}
                                pickerLocation={
                                  typeof addrLat === 'number' && typeof addrLng === 'number'
                                    ? { lat: addrLat, lng: addrLng }
                                    : null
                                }
                                onPickLocation={(loc) => {
                                  setAddrLat(loc.lat);
                                  setAddrLng(loc.lng);
                                  if (loc.formattedAddress) setAddrLine1(loc.formattedAddress);
                                  if (loc.city) setAddrCity(loc.city);
                                  if (loc.pincode) setAddrPincode(loc.pincode);
                                  if (loc.landmark) setAddrLandmark(loc.landmark);
                                }}
                                heightClass="h-[220px]"
                              />
                            </div>
                          )}

                          <button
                            type="button"
                            disabled={savingDelivery}
                            onClick={() => void handleSetFulfillmentMode('delivery')}
                            className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                          >
                            {savingDelivery ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isDeliverySelected
                                ? lang === 'hi'
                                  ? 'डिलीवरी पता अपडेट करें'
                                  : 'Update Delivery Address'
                                : lang === 'hi'
                                ? `पता सेव करें व होम डिलीवरी चुनें${deliveryFee > 0 ? ` (+₹${deliveryFee})` : ''}`
                                : `Save Address & Confirm Delivery${deliveryFee > 0 ? ` (+₹${deliveryFee})` : ''}`}
                            </span>
                          </button>

                          {isDeliverySelected && activeJob.deliveryAddress && (
                            <p className="text-[11px] font-semibold text-emerald-700">
                              ✓{' '}
                              {lang === 'hi'
                                ? 'होम डिलीवरी सक्रिय! अब नीचे ऑनलाइन पेमेंट या Cash on Delivery चुनें।'
                                : 'Home Delivery active! Complete via online payment or Cash on Delivery below.'}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
                {/* Online Payment Gateways (Cashfree, Razorpay, PhonePe, Paytm) */}
                {(() => {
                  const gateways = config.payment.gateways;
                  const enabledList: Array<{ id: PaymentGatewayProvider; label: string }> = [];
                  if (gateways?.cashfree?.enabled || config.payment.activeGateway === 'cashfree') {
                    enabledList.push({ id: 'cashfree', label: 'Cashfree (UPI / Card / NetBanking)' });
                  }
                  if (gateways?.razorpay?.enabled || config.payment.activeGateway === 'razorpay') {
                    enabledList.push({ id: 'razorpay', label: 'Razorpay Checkout' });
                  }
                  if (gateways?.phonepe?.enabled || config.payment.activeGateway === 'phonepe') {
                    enabledList.push({ id: 'phonepe', label: 'PhonePe Business PG' });
                  }
                  if (gateways?.paytm?.enabled || config.payment.activeGateway === 'paytm') {
                    enabledList.push({ id: 'paytm', label: 'Paytm Payment Gateway' });
                  }
                  if (enabledList.length === 0) return null;

                  // Put shop's primary active gateway first
                  enabledList.sort((a, b) =>
                    a.id === config.payment.activeGateway ? -1 : b.id === config.payment.activeGateway ? 1 : 0
                  );

                  return (
                    <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900">
                          {lang === 'hi' ? 'ऑनलाइन पेमेंट गेटवे से भुगतान करें' : 'Pay via Online Gateway'}
                        </span>
                        <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-white text-blue-700 border border-blue-200">
                          {config.payment.gatewayEnvironment}
                        </span>
                      </div>

                      <div className="space-y-2">
                        {enabledList.map((gw, idx) => (
                          <button
                            key={gw.id}
                            type="button"
                            disabled={paying || verifyingGateway}
                            onClick={() => void handleGatewayCheckout(gw.id)}
                            className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                              idx === 0
                                ? 'bg-slate-900 text-white hover:bg-slate-800'
                                : 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {paying ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <CreditCard className="w-4 h-4" />
                            )}
                            <span>
                              {lang === 'hi'
                                ? `${gw.label} से ₹${activeJob.pricingBreakdown.totalAmount.toFixed(2)} पे करें`
                                : `Pay ₹${activeJob.pricingBreakdown.totalAmount.toFixed(2)} via ${gw.label}`}
                            </span>
                          </button>
                        ))}
                      </div>

                      {gatewaySession && (
                        <div className="rounded-lg border border-blue-300 bg-white p-3 space-y-2.5">
                          <p className="text-xs font-medium text-slate-700">
                            Order Created: <span className="font-mono font-semibold">{gatewaySession.orderId}</span>
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {gatewaySession.gateway === 'cashfree' && gatewaySession.paymentSessionId && (
                              <>
                                <button
                                  type="button"
                                  disabled={launchingCheckout || verifyingGateway}
                                  onClick={() =>
                                    void launchCashfreeCheckout(
                                      gatewaySession.paymentSessionId!,
                                      gatewaySession.environment || config.payment.gatewayEnvironment || 'sandbox',
                                      activeJob.id,
                                      gatewaySession.orderId,
                                      '_modal'
                                    )
                                  }
                                  className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                                >
                                  {launchingCheckout ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <CreditCard className="w-3.5 h-3.5" />
                                  )}
                                  <span>{lang === 'hi' ? 'Cashfree पेज खोलें' : 'Pay Now on Cashfree'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={launchingCheckout || verifyingGateway}
                                  onClick={() =>
                                    void launchCashfreeCheckout(
                                      gatewaySession.paymentSessionId!,
                                      gatewaySession.environment || config.payment.gatewayEnvironment || 'sandbox',
                                      activeJob.id,
                                      gatewaySession.orderId,
                                      window.self !== window.top ? '_blank' : '_self'
                                    )
                                  }
                                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-blue-600 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer disabled:opacity-50"
                                >
                                  <span>{lang === 'hi' ? 'फुल पेज में खोलें' : 'Full Page Checkout'}</span>
                                </button>
                              </>
                            )}
                            {gatewaySession.gateway === 'razorpay' && gatewaySession.keyId && gatewaySession.amountPaise && (
                              <button
                                type="button"
                                disabled={launchingCheckout || verifyingGateway}
                                onClick={() =>
                                  void launchRazorpayCheckout(
                                    gatewaySession.orderId,
                                    gatewaySession.keyId!,
                                    gatewaySession.amountPaise!,
                                    activeJob
                                  )
                                }
                                className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                <span>Open Razorpay Checkout</span>
                              </button>
                            )}
                            {gatewaySession.checkoutUrl && (
                              <a
                                href={gatewaySession.checkoutUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                <span>Open {gatewaySession.gateway.toUpperCase()} Link</span>
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={verifyingGateway}
                              onClick={() =>
                                void verifyGatewayOrder(
                                  activeJob.id,
                                  gatewaySession.gateway,
                                  gatewaySession.orderId
                                )
                              }
                              className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
                            >
                              {verifyingGateway ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              <span>Verify Payment Status</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {config.payment.upiQrEnabled !== false && (
                  <div className="text-center">
                    <p className="text-xs font-medium text-slate-600 mb-3">{t.scanToPay}</p>
                    {qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt="UPI Payment QR Code"
                        className="w-52 h-52 mx-auto rounded-xl border border-slate-200 p-2 bg-white"
                      />
                    ) : (
                      <div className="w-52 h-52 mx-auto rounded-xl border border-slate-200 flex items-center justify-center bg-slate-50">
                        <QrCode className="w-10 h-10 text-slate-400" />
                      </div>
                    )}
                    <p className="mt-2 text-xs font-mono text-slate-500">
                      UPI: {config.payment.upiId}
                    </p>
                    <a
                      href={activeJob.upiUri}
                      className="mt-3 inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-blue-600 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                    >
                      <CreditCard className="w-4 h-4" />
                      <span>{t.openUpiApp}</span>
                    </a>
                    <p className="mt-2 text-[11px] text-slate-500">
                      {lang === 'hi'
                        ? 'QR स्कैन या UPI पेमेंट के बाद दुकानदार/एडमिन आपका प्रिंट तुरंत जारी करेंगे।'
                        : 'After paying via UPI QR, the shop owner confirms & dispatches your print.'}
                    </p>
                  </div>
                )}

                {config.loyalty?.enabled && activeJob.pricingBreakdown.totalAmount > 0 && (() => {
                  const requiredPoints = Math.max(1, Math.ceil(activeJob.pricingBreakdown.totalAmount * 10));
                  const availablePoints =
                    loyaltyBalance?.points ??
                    activeJob.loyaltyCustomerBalance ??
                    customerProfile?.loyaltyPoints ??
                    0;
                  const canAfford = availablePoints >= requiredPoints;
                  const needsPhoneConfirm = !customerToken && !isValidTenDigitPhone(customerPhone);

                  return (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-amber-950">
                          <Award className="w-4 h-4 text-amber-700 shrink-0" />
                          <span>
                            {lang === 'hi'
                              ? 'लॉयल्टी पॉइंट्स से प्रिंट करें'
                              : 'Pay & Print with Loyalty Points'}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-amber-800">
                          10 Points = ₹1
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-lg bg-white/90 border border-amber-200/80 p-2.5 text-xs">
                        <div>
                          <span className="block text-[11px] text-slate-500">
                            {lang === 'hi' ? 'आपके पॉइंट्स' : 'Your Points'}
                          </span>
                          <span className="font-mono font-bold tabular-nums text-slate-900">
                            {availablePoints} pts (₹{(availablePoints / 10).toFixed(2)})
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="block text-[11px] text-slate-500">
                            {lang === 'hi' ? 'प्रिंट के लिए ज़रूरी' : 'Required Points'}
                          </span>
                          <span className="font-mono font-bold tabular-nums text-amber-800">
                            {requiredPoints} pts
                          </span>
                        </div>
                      </div>

                      {needsPhoneConfirm && (
                        <div className="flex gap-2">
                          <input
                            type="tel"
                            value={loyaltyPayPhoneInput}
                            onChange={(e) => setLoyaltyPayPhoneInput(e.target.value)}
                            placeholder={
                              lang === 'hi' ? 'अपना 10 अंकों का मोबाइल नंबर लिखें' : 'Confirm 10-digit mobile number'
                            }
                            className="flex-1 min-h-[38px] rounded-lg border border-amber-300 bg-white px-3 text-xs font-mono text-slate-900 focus:border-amber-600 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={checkingLoyalty}
                            onClick={() => void handleCheckLoyalty(loyaltyPayPhoneInput)}
                            className="min-h-[38px] rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                          >
                            {checkingLoyalty ? '...' : lang === 'hi' ? 'चेक करें' : 'Check'}
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={payingWithLoyalty || !canAfford}
                        onClick={() => void handlePayWithLoyalty()}
                        className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-amber-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {payingWithLoyalty ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Award className="w-4 h-4" />
                        )}
                        <span>
                          {canAfford
                            ? lang === 'hi'
                              ? `${requiredPoints} पॉइंट्स से ₹${activeJob.pricingBreakdown.totalAmount.toFixed(2)} पे व प्रिंट करें`
                              : `Pay ${requiredPoints} Points (₹${activeJob.pricingBreakdown.totalAmount.toFixed(2)}) & Print`
                            : lang === 'hi'
                            ? `${requiredPoints - availablePoints} और पॉइंट्स की आवश्यकता है`
                            : `Need ${requiredPoints - availablePoints} more points`}
                        </span>
                      </button>
                    </div>
                  );
                })()}

                {activeJob.fulfillmentMode === 'delivery' &&
                  activeJob.deliveryAddress &&
                  config.delivery?.enabled &&
                  config.delivery.cashOnDeliveryEnabled && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 space-y-2">
                      <div className="flex items-center justify-between text-xs text-emerald-950">
                        <span className="inline-flex items-center gap-1.5 font-bold">
                          <Wallet className="w-4 h-4 text-emerald-700" />
                          <span>
                            {lang === 'hi'
                              ? 'कैश ऑन डिलीवरी (Cash on Delivery)'
                              : 'Cash on Delivery (COD)'}
                          </span>
                        </span>
                        <span className="font-mono font-bold">
                          ₹{activeJob.pricingBreakdown.totalAmount.toFixed(2)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={payingCod}
                        onClick={() => void handleCodPayment()}
                        className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {payingCod ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Truck className="w-4 h-4" />
                        )}
                        <span>
                          {lang === 'hi'
                            ? 'Cash on Delivery ऑर्डर कन्फर्म करें'
                            : 'Place Cash on Delivery (COD) Order'}
                        </span>
                      </button>
                    </div>
                  )}

                {config.payment.sandboxInstantPayEnabled && (
                  <div className="space-y-2.5 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={paying}
                      onClick={() => void handlePayment('upi_sandbox')}
                      className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {paying ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                      <span>{t.instantDemoPay}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="pt-4 border-t border-slate-100 space-y-4">
                {isCodConfirmed && !isPaid && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-2 font-semibold">
                      <Wallet className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>
                        {lang === 'hi'
                          ? 'Cash on Delivery ऑर्डर कन्फर्म हो गया! डिलीवरी पर कैश भुगतान करें:'
                          : 'Cash on Delivery Order Confirmed — Pay cash on delivery:'}
                      </span>
                    </div>
                    <span className="font-mono font-bold text-sm shrink-0">
                      ₹{activeJob.pricingBreakdown.totalAmount.toFixed(2)}
                    </span>
                  </div>
                )}
                <PrintStatus
                  jobId={activeJob.id}
                  lang={lang}
                  initialJob={activeJob}
                  pcAgentOnlineFallback={config.printers.pcAgentOnline}
                  agentDeviceNameFallback={config.printers.agentDeviceName}
                  ippEndpointConfigured={config.printers.ippEndpointConfigured}
                  ippEndpointPreview={config.printers.ippEndpointPreview}
                  onStatusUpdate={(updatedJob) => setActiveJob(updatedJob)}
                />

                {activeJob.printStatus !== 'completed' && activeJob.printStatus !== 'cancelled' && (
                  <p className="text-[11px] text-slate-500 text-center">
                    {lang === 'hi'
                      ? 'प्रिंट कतार की स्थिति केवल शॉप ओनर / एडमिन या काउंटर प्रिंटर द्वारा अपडेट की जाती है।'
                      : 'Print status is updated exclusively by the Shop Owner / Admin or counter printer.'}
                  </p>
                )}

                {activeJob.utrNumber && (
                  <p className="text-[11px] text-slate-500 font-mono text-center">
                    UTR: {activeJob.utrNumber} · {activeJob.assignedPrinter}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-3 text-center">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <span className="block text-xs text-slate-500">{t.jobCodeLabel}</span>
                    <span className="mt-1 block text-lg font-bold font-mono tabular-nums text-slate-900">
                      {activeJob.code}
                    </span>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <span className="block text-xs text-slate-500">{t.pinLabel}</span>
                    <span className="mt-1 block text-lg font-bold font-mono tabular-nums text-blue-700">
                      {activeJob.pin}
                    </span>
                  </div>
                </div>

                {config.loyalty?.enabled && (activeJob.loyaltyPointsEarned ?? 0) > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                        <Award className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>
                          {activeJob.printStatus === 'completed'
                            ? lang === 'hi'
                              ? `+${activeJob.loyaltyPointsEarned} लॉयल्टी पॉइंट्स मिले!`
                              : `+${activeJob.loyaltyPointsEarned} Loyalty Points Earned!`
                            : lang === 'hi'
                            ? `प्रिंट पूरा होते ही +${activeJob.loyaltyPointsEarned} पॉइंट्स जुड़ेंगे`
                            : `Earning +${activeJob.loyaltyPointsEarned} points once printed...`}
                        </span>
                      </div>
                      {activeJob.loyaltyCustomerBalance !== undefined && (
                        <span className="font-mono text-xs font-bold tabular-nums text-amber-900">
                          {lang === 'hi' ? 'कुल:' : 'Balance:'} {activeJob.loyaltyCustomerBalance} pts
                        </span>
                      )}
                    </div>

                    {activeJob.printStatus === 'completed' && !activeJob.customerPhone && (
                      <form onSubmit={(e) => void handleClaimLoyalty(e)} className="space-y-2 pt-1">
                        <p className="text-[11px] text-amber-800">
                          {lang === 'hi'
                            ? 'अपने मोबाइल नंबर पर ये पॉइंट्स सेव करें:'
                            : 'Enter your mobile number to save these points to your account:'}
                        </p>
                        <div className="flex gap-2">
                          <input
                            type="tel"
                            required
                            value={claimPhoneInput}
                            onChange={(e) => setClaimPhoneInput(e.target.value)}
                            placeholder="+91 98XXXXXXXX"
                            className="flex-1 min-h-[38px] rounded-lg border border-amber-300 bg-white px-3 text-xs font-mono text-slate-900 focus:border-amber-600 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={claimingLoyalty}
                            className="min-h-[38px] rounded-lg bg-amber-700 px-3.5 text-xs font-semibold text-white hover:bg-amber-800 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {claimingLoyalty
                              ? '...'
                              : lang === 'hi'
                              ? 'पॉइंट्स सेव करें'
                              : 'Claim Points'}
                          </button>
                        </div>
                        {loyaltyError && <p className="text-[11px] text-red-700">{loyaltyError}</p>}
                      </form>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={downloadingReceipt}
                    onClick={() => void handleDownloadReceiptPdf()}
                    className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {downloadingReceipt ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>{lang === 'hi' ? 'Print Receipt (रसीद PDF)' : 'Print Receipt'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePrintDocument}
                    className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{lang === 'hi' ? 'डॉक्यूमेंट प्रिंट करें' : 'Print Document'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
        </>
      )}

      {/* Password-Protected PDF Unlock Prompt */}
      {pendingLockedPdf && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {lang === 'hi' ? 'पासवर्ड से सुरक्षित PDF' : 'Password-Protected PDF'}
                  </h3>
                  <p className="text-xs text-slate-500 truncate max-w-[260px]">
                    {pendingLockedPdf.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingLockedPdf(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {lang === 'hi'
                ? 'प्रिंट करने के लिए PDF पासवर्ड दर्ज करें (e-Aadhaar के लिए नाम के पहले 4 CAPITAL अक्षर + जन्म वर्ष)। पासवर्ड सिर्फ आपके डिवाइस पर ही अनलॉक करने के लिए उपयोग होता है।'
                : 'Enter the PDF password to unlock it for printing (for e-Aadhaar: first 4 CAPITAL letters of name + birth year). Your password stays strictly in your browser.'}
            </p>

            <div className="flex gap-2">
              <input
                type={showLockedPdfPwd ? 'text' : 'password'}
                value={lockedPdfPwd}
                onChange={(e) => setLockedPdfPwd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleUnlockPendingPdf(false);
                  }
                }}
                placeholder={lang === 'hi' ? 'PDF पासवर्ड लिखें...' : 'Enter PDF password...'}
                className="flex-1 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setShowLockedPdfPwd((v) => !v)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {showLockedPdfPwd ? (lang === 'hi' ? 'छुपाएं' : 'Hide') : (lang === 'hi' ? 'दिखाएं' : 'Show')}
              </button>
            </div>

            {lockedPdfError && (
              <p className="text-xs font-medium text-red-700">{lockedPdfError}</p>
            )}
            {unlockProgressText && (
              <p className="text-xs font-medium text-blue-700 flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{unlockProgressText}</span>
              </p>
            )}

            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={unlockingLockedPdf}
                onClick={() => void handleUnlockPendingPdf(false)}
                className="w-full min-h-[44px] rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
              >
                {lang === 'hi' ? 'अनलॉक करें व सीधे प्रिंट के लिए अपलोड करें' : 'Unlock & Upload Full PDF to Print'}
              </button>
              <button
                type="button"
                disabled={unlockingLockedPdf}
                onClick={() => void handleUnlockPendingPdf(true)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                {lang === 'hi'
                  ? 'अनलॉक करके ID कार्ड (आगे-पीछे 1 पेज) में क्रॉप करें'
                  : 'Unlock & Crop Front/Back as 1-Page ID Card'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Document & Photo Edit Studio Modal */}
      {studioOpen && (
        <DocumentStudio
          lang={lang}
          initialMode={studioMode}
          initialImageUrl={studioInitialImg}
          initialFilename={studioInitialName}
          pricing={config.pricing}
          onClose={() => {
            setStudioOpen(false);
            setStudioEditingJobId(null);
          }}
          onExportReady={async (editedFile, recOpts) => {
            setStudioOpen(false);
            if (studioEditingJobId) {
              const targetId = studioEditingJobId;
              setStudioEditingJobId(null);
              await replaceActiveJobFile(targetId, editedFile, recOpts);
            } else if (
              (Boolean(config.payment?.requireCustomerPhone) || customerPhone.trim() !== '') &&
              !isValidTenDigitPhone(customerPhone)
            ) {
              setPendingEditedUpload({ file: editedFile, opts: recOpts });
              requireValidPhoneOrFocus();
            } else {
              await uploadFile(editedFile, {
                ...recOpts,
                skipPasswordCheck: true,
              });
            }
          }}
        />
      )}

      {/* Regular Customer Login / Register Modal */}
      {showCustomerAuthModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                  {customerAuthMode === 'login' ? (
                    <LogIn className="w-5 h-5" />
                  ) : (
                    <UserPlus className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {customerAuthMode === 'login'
                      ? lang === 'hi'
                        ? 'नियमित कस्टमर लॉगिन'
                        : 'Regular Customer Login'
                      : lang === 'hi'
                      ? 'नया कस्टमर अकाउंट बनाएं'
                      : 'Create Customer Account'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {lang === 'hi'
                      ? 'अपने मोबाइल नंबर व PIN से तुरंत लॉगिन करें'
                      : 'Sign in with your mobile number & 4-8 digit PIN'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomerAuthModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 rounded-lg border border-slate-200 p-1 bg-slate-50">
              <button
                type="button"
                onClick={() => {
                  setCustomerAuthMode('login');
                  setCustAuthError('');
                }}
                className={`min-h-[36px] rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  customerAuthMode === 'login'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lang === 'hi' ? 'लॉगिन' : 'Login'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomerAuthMode('register');
                  setCustAuthError('');
                }}
                className={`min-h-[36px] rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  customerAuthMode === 'register'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lang === 'hi' ? 'रजिस्टर करें' : 'Register'}
              </button>
            </div>

            <form onSubmit={(e) => void handleCustomerAuthSubmit(e)} className="space-y-3">
              {customerAuthMode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.customerName}
                  </label>
                  <input
                    type="text"
                    required
                    value={custAuthName}
                    onChange={(e) => setCustAuthName(e.target.value)}
                    placeholder={lang === 'hi' ? 'आपका पूरा नाम' : 'Full Name'}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.customerPhone}
                </label>
                <input
                  type="tel"
                  required
                  value={custAuthPhone}
                  onChange={(e) => setCustAuthPhone(e.target.value)}
                  placeholder="+91 98XXXXXXXX"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'hi' ? 'सुरक्षा PIN (4-8 अंक)' : 'Security PIN (4-8 digits)'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  minLength={4}
                  maxLength={8}
                  value={custAuthPin}
                  onChange={(e) => setCustAuthPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  placeholder="****"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tracking-widest text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {custAuthError && (
                <p className="text-xs font-medium text-red-700">{custAuthError}</p>
              )}

              <button
                type="submit"
                disabled={custAuthLoading}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
              >
                {custAuthLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {customerAuthMode === 'login'
                    ? lang === 'hi'
                      ? 'लॉगिन करें'
                      : 'Sign In'
                    : lang === 'hi'
                    ? 'अकाउंट बनाएं व लॉगिन करें'
                    : 'Register & Sign In'}
                </span>
              </button>
            </form>
          </div>
        </div>
      )}

      {showSinglePreview && activeJob && (
        <PrintPreviewModal
          lang={lang}
          items={[
            {
              id: activeJob.id,
              filename: activeJob.originalFilename,
              url: apiUrl(`/api/jobs/${activeJob.id}/file?forPrint=1&v=${previewNonce}`),
              mimeType: activeJob.mimeType,
              detectedPages: activeJob.detectedPages,
              pageRange: pageRangeInput || activeJob.options.pageRange || 'all',
              colorMode: activeJob.options.colorMode,
              paperSize: activeJob.options.paperSize,
              copies: activeJob.options.copies,
            },
          ]}
          title={lang === 'hi' ? 'प्रिंट प्रीव्यू (Print Preview)' : 'Print Preview'}
          onClose={() => setShowSinglePreview(false)}
        />
      )}

      {/* Bottom Portal Banner (AdSense & Custom Shop Ads) */}
      <PortalAdBanner
        shopId={config.shopId}
        adsense={config.adsense}
        placement="bottom"
        lang={lang}
      />

      {/* Live Shop <-> Customer Device Messaging & Voice Call Drawer */}
      <CustomerChatCallDrawer
        lang={lang}
        shopId={config.shopId}
        shopName={config.shopName}
        chatEnabled={config.accessPermissions?.chatSystem !== false}
        voiceCallEnabled={
          config.voiceCallEnabled !== false && config.accessPermissions?.voiceCall !== false
        }
        customerName={customerProfile?.name || customerName || activeJob?.customerName}
        customerPhone={customerProfile?.phone || customerPhone || activeJob?.customerPhone}
        isRegisteredCustomer={Boolean(customerProfile)}
        customerToken={customerToken}
        liveChatMessage={liveChatMessage}
        liveCallSignal={liveCallSignal}
      />
    </div>
  );
};
