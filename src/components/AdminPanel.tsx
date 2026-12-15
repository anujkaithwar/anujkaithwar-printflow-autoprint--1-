import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  Bell,
  Bluetooth,
  Cable,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  Copy,
  CreditCard,
  Crop,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileKey2,
  FileText,
  Grid2x2,
  IdCard,
  IndianRupee,
  KeyRound,
  Laptop,
  LayoutGrid,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Megaphone,
  MessageSquare,
  Monitor,
  Navigation,
  Network,
  Package,
  Palette,
  PhoneCall,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Trash2,
  Truck,
  Upload,
  Usb,
  UserSquare2,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import {
  copy,
  getDeliveryStatusLabel,
  getDispatchStageLabel,
  getPaperTypeLabel,
  getPrinterProfileLabel,
  getStatusLabel,
} from '../i18n';
import {
  inspectPdfProtection,
  parsePageRangeNumbers,
  readFileAsDataUrl,
  renderPdfPagesAsImages,
  slicePdfByPageRange,
  unlockPdfToFile,
} from '../utils/documentStudioUtils';
import {
  filterAndSortJobs,
  getJobFileCategory,
  type FileTypeFilter,
  type JobSortBy,
  type JobStatusFilter,
} from '../utils/jobFilters';
import { apiUrl, getAppBasePath } from '../utils/api';
import { generateQrDataUrl } from '../utils/qrHelper';
import { AdminFormAutomation } from './AdminFormAutomation';
import { AdminIntegrationsHub } from './AdminIntegrationsHub';
import { AdminServicesAndNotices } from './AdminServicesAndNotices';
import { DeliveryLiveMap } from './DeliveryLiveMap';
import { DocumentStudio, type StudioToolMode } from './DocumentStudio';
import { AdminMessagesWorkspace } from './LiveChatAndCallPanel';
import {
  MOTION_TEMPLATE_CATALOG,
  MotionGraphicsShowcase,
} from './MotionGraphicsShowcase';
import { PrintPreviewModal, type PreviewFileTarget } from './PrintPreviewModal';
import { PrintStatus } from './PrintStatus';
import {
  ensureAudioUnlocked,
  playBlankAlertTone,
  playMessageTone,
  startLoopingCallRingtone,
} from '../utils/soundEffects';
import {
  cacheOfflineAdminRole,
  detectLocalPcRuntimePrinters,
  fetchOfflineSnapshot,
  flushOfflineOutbox,
  getOfflineOutbox,
  loadCachedOfflineAdminRole,
  loadOfflineSnapshot,
  queueOfflineMutation,
  sendOfflineDirectPrintToLocalPc,
} from '../utils/offlineSyncEngine';

const AdminStatsView = lazy(() =>
  import('./AdminStats').then((mod) => ({ default: mod.AdminStats }))
);
import type {
  AdminCustomerSummary,
  AdminRole,
  AuthStatus,
  BusinessSettings,
  CallSignalEvent,
  ChatChannelType,
  ChatMessageItem,
  CommissionOverviewResponse,
  DeliveryStatus,
  GatewayEnvironment,
  IntegrationStatus,
  Language,
  MotionGraphicsTemplateId,
  MotionIntensityLevel,
  PaperType,
  PaymentGatewayProvider,
  PlatformCommissionSettings,
  PrintBatch,
  PrinterConnectionType,
  PrintJob,
  ServiceRequestItem,
  ShopAccessPermissions,
  ShopConfig,
  ShopWebsiteTheme,
  SystemPrinterInfo,
  WebsiteHeaderStyle,
  WebsiteTemplateId,
} from '../types';

interface AdminPanelProps {
  lang: Language;
  onSettingsUpdated: () => void;
  liveEventCounter: number;
  liveChatMessage?: ChatMessageItem | null;
  liveCallSignal?: CallSignalEvent | null;
  onExitAdminView?: () => void;
}

interface AdminStats {
  totalJobs: number;
  paidJobs: number;
  completedJobs: number;
  pendingJobs: number;
  whatsappJobs: number;
  totalRevenue: number;
  totalCommission?: number;
  totalShopNet?: number;
  totalPagesPrinted: number;
}

const ALL_EXTENSIONS = [
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.txt',
  '.csv',
];

export const AdminPanel: React.FC<AdminPanelProps> = ({
  lang,
  onSettingsUpdated,
  liveEventCounter,
  liveChatMessage,
  liveCallSignal,
  onExitAdminView,
}) => {
  const t = copy[lang];
  const printFrameRef = useRef<HTMLIFrameElement | null>(null);

  const [token, setTokenState] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem('pf_admin_token_v1') || '';
  });
  const setToken = useCallback((next: string) => {
    setTokenState(next);
    if (typeof window !== 'undefined') {
      if (next) {
        window.localStorage.setItem('pf_admin_token_v1', next);
      } else {
        window.localStorage.removeItem('pf_admin_token_v1');
      }
    }
  }, []);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authRole, setAuthRole] = useState<AdminRole>('super_admin');
  const [scopedShopId, setScopedShopId] = useState<string | null>(null);
  const [loginMode, setLoginMode] = useState<AdminRole>('super_admin');
  const [loginShopId, setLoginShopId] = useState<string>('');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [currentPasscodeInput, setCurrentPasscodeInput] = useState('');
  const [newPasscodeInput, setNewPasscodeInput] = useState('');
  const [passcodeChangeError, setPasscodeChangeError] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [isOfflineMode, setIsOfflineMode] = useState<boolean>(
    () => typeof navigator !== 'undefined' && navigator.onLine === false
  );
  const [offlineOutboxCount, setOfflineOutboxCount] = useState<number>(() =>
    getOfflineOutbox().length
  );
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [offlineSyncMsg, setOfflineSyncMsg] = useState('');
  const lastOfflineSnapAtRef = useRef<number>(0);

  const [activeSubTab, setActiveSubTab] = useState<
    | 'queue'
    | 'portal'
    | 'services'
    | 'stats'
    | 'customers'
    | 'commission'
    | 'shops'
    | 'messages'
    | 'settings'
    | 'clients'
    | 'automation'
    | 'integrations'
  >('queue');
  const [automationLaunchRequest, setAutomationLaunchRequest] = useState<ServiceRequestItem | null>(
    null
  );

  const [shops, setShops] = useState<ShopConfig[]>([]);
  const [selectedShopId, setSelectedShopId] = useState<string>('all');
  const [editingShopId, setEditingShopId] = useState<string>('');

  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const [updatingJobId, setUpdatingJobId] = useState<string | null>(null);
  const [monitoredJobId, setMonitoredJobId] = useState<string | null>(null);
  const [dismissedAutoMonitorId, setDismissedAutoMonitorId] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [settings, rawSetSettings] = useState<BusinessSettings | null>(null);
  const [mainWebsiteName, setMainWebsiteName] = useState<string>('PrintFlow');
  const loadedMainWebsiteNameRef = useRef<string>('PrintFlow');
  const settingsLoadedShopIdRef = useRef<string>('');
  const settingsDirtyRef = useRef<boolean>(false);
  const [hasUnsavedSettings, setHasUnsavedSettings] = useState<boolean>(false);
  const [integrations, setIntegrations] = useState<IntegrationStatus | null>(null);

  // Shop-Scoped Customers State
  const [customers, setCustomers] = useState<AdminCustomerSummary[]>([]);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customersError, setCustomersError] = useState('');

  // Commission Ledger & Settlement State
  const [commissionOverview, setCommissionOverview] = useState<CommissionOverviewResponse | null>(null);
  const [commissionLoading, setCommissionLoading] = useState(false);
  const [commUpiForm, setCommUpiForm] = useState<PlatformCommissionSettings>({
    adminCommissionUpiId: '',
    adminCommissionPayeeName: 'PrintFlow Platform Admin',
    commissionNote: '',
  });
  const commFormSyncedRef = useRef(false);
  const [commSettingsSaving, setCommSettingsSaving] = useState(false);
  const [payoutShopId, setPayoutShopId] = useState('');
  const [payoutAmount, setPayoutAmount] = useState('');
  const [payoutUtr, setPayoutUtr] = useState('');
  const [payoutNote, setPayoutNote] = useState('');
  const [payoutSubmitting, setPayoutSubmitting] = useState(false);
  const [commAdminUpiQrDataUrl, setCommAdminUpiQrDataUrl] = useState('');
  const [commMessage, setCommMessage] = useState('');
  const [commError, setCommError] = useState('');

  const [filterStatus, setFilterStatus] = useState<JobStatusFilter>('all');
  const [filterFileType, setFilterFileType] = useState<FileTypeFilter>('all');
  const [sortBy, setSortBy] = useState<JobSortBy>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [copiedUrl, setCopiedUrl] = useState('');

  const setSettings = useCallback((next: BusinessSettings | null, markDirty = true) => {
    rawSetSettings(next);
    if (markDirty && next) {
      settingsDirtyRef.current = true;
      setHasUnsavedSettings(true);
      setSaveNotice('');
      setSaveError('');
    } else if (!markDirty) {
      settingsDirtyRef.current = false;
      setHasUnsavedSettings(false);
    }
  }, []);

  // New Shop Creation & Owner Password State (Main Admin Only)
  const [newShopName, setNewShopName] = useState('');
  const [newShopAddress, setNewShopAddress] = useState('');
  const [newShopUpiId, setNewShopUpiId] = useState('');
  const [newShopPayee, setNewShopPayee] = useState('');
  const [newShopWa, setNewShopWa] = useState('+91');
  const [newShopBwRate, setNewShopBwRate] = useState('2');
  const [newShopColorRate, setNewShopColorRate] = useState('10');
  const [newShopCommissionPercent, setNewShopCommissionPercent] = useState('10');
  const [newShopOwnerPassword, setNewShopOwnerPassword] = useState('');
  const [creatingShop, setCreatingShop] = useState(false);
  const [shopError, setShopError] = useState('');
  const [shopOwnerPasswordDrafts, setShopOwnerPasswordDrafts] = useState<Record<string, string>>({});
  const [updatingOwnerPasswordShopId, setUpdatingOwnerPasswordShopId] = useState<string | null>(null);
  const [shopOwnerPasswordNotice, setShopOwnerPasswordNotice] = useState<{
    shopId: string;
    ok: boolean;
    text: string;
  } | null>(null);

  // QR previews for Multi-Shop & Android Client
  const [shopQrMap, setShopQrMap] = useState<Record<string, { counter: string; wa: string }>>({});

  // Payment Gateways & System Printer Discovery State
  const [activeGatewayTab, setActiveGatewayTab] = useState<'cashfree' | 'razorpay' | 'phonepe' | 'paytm'>('cashfree');
  const [testingGateway, setTestingGateway] = useState(false);
  const [gatewayTestResult, setGatewayTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [systemPrinters, setSystemPrinters] = useState<SystemPrinterInfo[]>([]);
  const [showOfflinePrinters, setShowOfflinePrinters] = useState(false);
  const [systemPrinterMeta, setSystemPrinterMeta] = useState<{
    osPlatform: string;
    osPrinterCount: number;
    agentPrinterCount: number;
    registeredPrinterCount?: number;
    readyCount?: number;
    totalDetectedCount?: number;
    filteredOutCount?: number;
    pcAgentOnline?: boolean;
    agentSyncedAt: string | null;
  } | null>(null);
  const [scanningPrinters, setScanningPrinters] = useState(false);
  const [printerPickupPanel, setPrinterPickupPanel] = useState<'none' | 'network' | 'windows_pc'>('none');
  const [pickupNotice, setPickupNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [lanTargetInput, setLanTargetInput] = useState('');
  const [lanPrinterNameInput, setLanPrinterNameInput] = useState('');
  const [lanConnType, setLanConnType] = useState<PrinterConnectionType>('wifi');
  const [lanAssignRole, setLanAssignRole] = useState<'' | 'bw' | 'color' | 'photo'>('');
  const [probingLan, setProbingLan] = useState(false);
  const [scanningLanSubnet, setScanningLanSubnet] = useState(false);
  const [lanDiscoveredList, setLanDiscoveredList] = useState<SystemPrinterInfo[]>([]);
  const [customPrinterMode, setCustomPrinterMode] = useState<{
    bw: boolean;
    color: boolean;
    photo: boolean;
  }>({ bw: false, color: false, photo: false });
  const [testingNetworkPrinter, setTestingNetworkPrinter] = useState(false);
  const [networkPrintResult, setNetworkPrintResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [browserAutoPrintEnabled, setBrowserAutoPrintEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('printflow_admin_browser_autoprint') === '1';
  });
  const autoPrintedJobsRef = useRef<Set<string>>(new Set());
  const seenPaidIdsRef = useRef<Set<string>>(new Set());
  const seenBlankAlertIdsRef = useRef<Set<string>>(new Set());
  const initializedPayFeedRef = useRef(false);
  const [voiceCallEnabledGlobal, setVoiceCallEnabledGlobal] = useState<boolean>(true);
  const [globalIncomingCall, setGlobalIncomingCall] = useState<CallSignalEvent | null>(null);
  const [pendingAutoAcceptCall, setPendingAutoAcceptCall] = useState<CallSignalEvent | null>(null);
  const [adminPolledCallSignals, setAdminPolledCallSignals] = useState<CallSignalEvent[]>([]);
  const globalCallSinceRef = useRef<string>('');
  const globalSeenCallIdsRef = useRef<Set<string>>(new Set());
  const globalIceBufferRef = useRef<Record<string, RTCIceCandidateInit[]>>({});
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [chatJumpTarget, setChatJumpTarget] = useState<{
    channel: ChatChannelType;
    shopId: string;
    deviceId?: string;
  } | null>(null);
  const [savingPermsShopId, setSavingPermsShopId] = useState<string | null>(null);
  const [paySoundEnabled, setPaySoundEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem('printflow_admin_pay_sound') !== '0';
  });
  const paySoundEnabledRef = useRef<boolean>(paySoundEnabled);
  const [paymentToast, setPaymentToast] = useState<{
    id: string;
    code: string;
    customerName: string;
    amount: number;
    method: string;
    paidAt: string;
    originalFilename: string;
  } | null>(null);

  // Auto-Print Yes / No Confirmation Popup State
  const [pendingAutoPrintConfirm, setPendingAutoPrintConfirm] = useState<
    | { type: 'job'; job: PrintJob }
    | { type: 'enable_auto_payment' }
    | { type: 'enable_browser_autoprint' }
    | null
  >(null);

  // Admin / Shop Owner Free Print Portal State
  const portalFileInputRef = useRef<HTMLInputElement | null>(null);
  const [portalFile, setPortalFile] = useState<File | null>(null);
  const [portalPreviewUrl, setPortalPreviewUrl] = useState<string>('');
  const [portalDetectedPages, setPortalDetectedPages] = useState<number>(1);
  const [portalLockedPdf, setPortalLockedPdf] = useState<File | null>(null);
  const [portalPdfPwd, setPortalPdfPwd] = useState<string>('');
  const [showPortalPdfPwd, setShowPortalPdfPwd] = useState<boolean>(false);
  const [portalPdfUnlockErr, setPortalPdfUnlockErr] = useState<string>('');
  const [portalUnlocking, setPortalUnlocking] = useState<boolean>(false);
  const [portalUnlockProgress, setPortalUnlockProgress] = useState<string>('');
  const [portalStudioOpen, setPortalStudioOpen] = useState<boolean>(false);
  const [portalStudioMode, setPortalStudioMode] = useState<StudioToolMode>('crop');
  const [portalStudioInitImg, setPortalStudioInitImg] = useState<string | undefined>(undefined);
  const [portalShopId, setPortalShopId] = useState<string>('');
  const [portalColorMode, setPortalColorMode] = useState<'bw' | 'color'>('bw');
  const [portalPaperSize, setPortalPaperSize] = useState<'A4' | 'A3' | 'Letter' | 'Legal' | 'Photo_4x6'>('A4');
  const [portalPaperType, setPortalPaperType] = useState<PaperType>('normal');
  const [portalPhotoMeta, setPortalPhotoMeta] = useState<{
    isPhotoSheet: boolean;
    photoCount: number;
    photoSheetSummary?: string;
  } | null>(null);
  const [portalSides, setPortalSides] = useState<'single' | 'double'>('single');
  const [portalCopies, setPortalCopies] = useState<number>(1);
  const [portalPageRange, setPortalPageRange] = useState<string>('all');
  const [portalOrientation, setPortalOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [portalCustomerName, setPortalCustomerName] = useState<string>('');
  const [portalNotes, setPortalNotes] = useState<string>('');
  const [portalSubmitting, setPortalSubmitting] = useState<boolean>(false);
  const [portalError, setPortalError] = useState<string>('');
  const [portalResultJob, setPortalResultJob] = useState<PrintJob | null>(null);
  const [portalBatchQueue, setPortalBatchQueue] = useState<
    Array<{
      file: File;
      detectedPages?: number;
      colorMode: 'bw' | 'color';
      paperSize: 'A4' | 'A3' | 'Letter' | 'Legal' | 'Photo_4x6';
      paperType: PaperType;
      copies: number;
      isPhotoSheet?: boolean;
      photoCount?: number;
      photoSheetSummary?: string;
    }>
  >([]);
  const [portalBatchResult, setPortalBatchResult] = useState<{
    batch: PrintBatch;
    jobs: PrintJob[];
  } | null>(null);
  const [portalPreviewModal, setPortalPreviewModal] = useState<{
    items: PreviewFileTarget[];
    initialIndex: number;
  } | null>(null);

  // Delivery Management & Rider Live GPS State
  const [expandedDeliveryJobId, setExpandedDeliveryJobId] = useState<string | null>(null);
  const [updatingDeliveryJobId, setUpdatingDeliveryJobId] = useState<string | null>(null);
  const [activeRiderJobId, setActiveRiderJobId] = useState<string | null>(null);
  const [riderGpsNotice, setRiderGpsNotice] = useState<string>('');
  const [locatingShopGps, setLocatingShopGps] = useState<boolean>(false);
  const riderWatchIdRef = useRef<number | null>(null);
  const lastRiderPostAtRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (portalPreviewUrl) {
        URL.revokeObjectURL(portalPreviewUrl);
      }
    };
  }, [portalPreviewUrl]);

  useEffect(() => {
    if (!token && riderWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(riderWatchIdRef.current);
      riderWatchIdRef.current = null;
      setActiveRiderJobId(null);
    }
  }, [token]);

  useEffect(() => {
    return () => {
      if (riderWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(riderWatchIdRef.current);
        riderWatchIdRef.current = null;
      }
    };
  }, []);

  const playPaymentChime = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [880, 1174.66].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.12);
        gain.gain.setValueAtTime(0.001, now + idx * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.12 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.12);
        osc.stop(now + idx * 0.12 + 0.3);
      });
      setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 900);
    } catch {
      // Ignore Web Audio restriction before first gesture
    }
  }, []);
  const isPreviewDomain =
    typeof window !== 'undefined' &&
    /(?:\.run\.app|localhost|127\.0\.0\.1)/i.test(window.location.hostname);
  const [targetWebsiteUrl, setTargetWebsiteUrl] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    const saved = window.localStorage.getItem('pf_target_website_url') || '';
    if (saved) return saved;
    if (!/(?:\.run\.app|localhost|127\.0\.0\.1)/i.test(window.location.hostname)) {
      return `${window.location.origin}${getAppBasePath()}`;
    }
    return '';
  });
  const effectiveClientServerUrl = (() => {
    const raw = targetWebsiteUrl.trim();
    if (!raw) {
      return typeof window !== 'undefined' ? `${window.location.origin}${getAppBasePath()}` : '';
    }
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return withProto.replace(/\/admin\/?$/i, '').replace(/\/+$/, '');
  })();

  const hydrateFromOfflineSnapshot = useCallback(
    (forceSyncSettings = false) => {
      const snap = loadOfflineSnapshot();
      const cachedAuth = loadCachedOfflineAdminRole();
      if (!snap) return false;
      const roleVal: AdminRole =
        cachedAuth?.role === 'shop_owner' ? 'shop_owner' : 'super_admin';
      const scopedId = roleVal === 'shop_owner' ? cachedAuth?.shopId || snap.shops[0]?.id || null : null;
      const visibleShops =
        roleVal === 'shop_owner' && scopedId
          ? snap.shops.filter((s) => s.id === scopedId)
          : snap.shops;
      setAuthRole(roleVal);
      setScopedShopId(scopedId);
      setShops(visibleShops);
      setJobs(
        roleVal === 'shop_owner' && scopedId
          ? snap.jobs.filter((j) => j.shopId === scopedId)
          : snap.jobs
      );
      setCustomers(snap.customers || []);
      const targetEditId =
        roleVal === 'shop_owner' && scopedId
          ? scopedId
          : editingShopId && visibleShops.some((s) => s.id === editingShopId)
          ? editingShopId
          : visibleShops[0]?.id || '';
      if (targetEditId) {
        setEditingShopId((prev) => prev || targetEditId);
        const editTarget = visibleShops.find((s) => s.id === targetEditId);
        if (editTarget && (forceSyncSettings || !settingsDirtyRef.current)) {
          settingsLoadedShopIdRef.current = targetEditId;
          setSettings(editTarget.settings, false);
        }
      }
      setOfflineOutboxCount(getOfflineOutbox().length);
      return true;
    },
    [editingShopId, setSettings]
  );

  const fetchAuthStatus = useCallback(async (currentToken: string) => {
    try {
      const res = await fetch(apiUrl('/api/auth/status'), {
        headers: currentToken ? { Authorization: `Bearer ${currentToken}` } : {},
      });
      if (res.ok) {
        const data = (await res.json()) as AuthStatus & {
          offlineMode?: boolean;
          offlineToken?: string;
        };
        setIsOfflineMode(Boolean(data.offlineMode));
        setAuthStatus(data);
        if (Array.isArray(data.shops) && data.shops.length > 0) {
          setLoginShopId((prev) =>
            prev && data.shops?.some((s) => s.id === prev) ? prev : data.shops![0].id
          );
        }
        if (data.authenticated && data.offlineToken && !currentToken) {
          setToken(data.offlineToken);
        }
        if (data.authenticated && data.role) {
          setAuthRole(data.role);
          setScopedShopId(data.role === 'shop_owner' ? data.shopId || null : null);
          cacheOfflineAdminRole({
            role: data.role,
            shopId: data.shopId || null,
            shopName: data.shopName || null,
          });
        }
        if (!data.authenticated && currentToken) {
          setToken('');
          setAuthRole('super_admin');
          setScopedShopId(null);
        }
      }
    } catch {
      setIsOfflineMode(true);
      const cachedAuth = loadCachedOfflineAdminRole();
      const snap = loadOfflineSnapshot();
      if (snap && cachedAuth && currentToken) {
        const offRole: AdminRole =
          cachedAuth.role === 'shop_owner' ? 'shop_owner' : 'super_admin';
        setAuthRole(offRole);
        setScopedShopId(offRole === 'shop_owner' ? cachedAuth.shopId || snap.shops[0]?.id || null : null);
        setAuthStatus({
          configured: true,
          envControlled: false,
          authenticated: true,
          role: offRole,
          shopId: cachedAuth.shopId || null,
          shopName: cachedAuth.shopName || null,
          shops: snap.shops.map((s) => ({
            id: s.id,
            slug: s.slug,
            shopName: s.settings.shopName,
            ownerPasswordConfigured: Boolean(s.ownerPasswordConfigured),
          })),
        });
        hydrateFromOfflineSnapshot(true);
      } else {
        setAuthStatus((prev) =>
          prev || {
            configured: true,
            envControlled: false,
            authenticated: Boolean(snap && cachedAuth && currentToken),
          }
        );
      }
    }
  }, [hydrateFromOfflineSnapshot, setToken]);

  const fetchAdminData = useCallback(
    async (activeToken: string, queueFilterShopId?: string, forceSyncSettings = false) => {
      if (!activeToken) return;
      const scope =
        authRole === 'shop_owner' && scopedShopId
          ? scopedShopId
          : queueFilterShopId || selectedShopId || 'all';
      try {
        const [jobsRes, intRes, callCfgRes] = await Promise.all([
          fetch(apiUrl(`/api/admin/jobs?shopId=${encodeURIComponent(scope)}`), {
            headers: { Authorization: `Bearer ${activeToken}` },
            cache: 'no-store',
          }),
          fetch(apiUrl('/api/admin/integration-status'), {
            headers: { Authorization: `Bearer ${activeToken}` },
            cache: 'no-store',
          }),
          fetch(apiUrl('/api/chat/call-settings')).catch(() => null),
        ]);
        if (callCfgRes && callCfgRes.ok) {
          const callCfgData = (await callCfgRes.json().catch(() => null)) as { enabled?: boolean } | null;
          if (callCfgData && typeof callCfgData.enabled === 'boolean') {
            setVoiceCallEnabledGlobal(callCfgData.enabled);
          }
        }
        if (jobsRes.status === 401) {
          setToken('');
          setAuthRole('super_admin');
          setScopedShopId(null);
          setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
          return;
        }
        if (jobsRes.ok) {
          setIsOfflineMode(false);
          const data = await jobsRes.json();
          const loadedJobs = (data.jobs || []) as PrintJob[];
          const loadedShops = (data.shops || []) as ShopConfig[];
          const serverRole: AdminRole = data.role === 'shop_owner' ? 'shop_owner' : 'super_admin';
          const serverScopedId: string | null =
            serverRole === 'shop_owner'
              ? data.scopedShopId || loadedShops[0]?.id || null
              : null;
          setAuthRole(serverRole);
          setScopedShopId(serverScopedId);
          cacheOfflineAdminRole({
            role: serverRole,
            shopId: serverScopedId,
            shopName: loadedShops[0]?.settings?.shopName || null,
          });
          if (serverRole === 'shop_owner' && serverScopedId) {
            setSelectedShopId(serverScopedId);
            setPortalShopId(serverScopedId);
            const ownerPerms = loadedShops[0]?.accessPermissions;
            setActiveSubTab((prev) => {
              if (prev === 'shops') return 'queue';
              if (prev === 'automation' && ownerPerms?.formAutomation !== true) return 'queue';
              if (prev === 'services' && ownerPerms?.digitalServices === false) return 'queue';
              if (prev === 'stats' && ownerPerms?.analytics === false) return 'queue';
              if (prev === 'integrations' && ownerPerms?.apiSettings !== true) return 'queue';
              if (prev === 'messages' && ownerPerms?.chatSystem === false) return 'queue';
              return prev;
            });
          }
          setJobs(loadedJobs);
          setShops(loadedShops);
          setStats(data.stats || null);
          if (typeof data.mainWebsiteName === 'string' && data.mainWebsiteName.trim()) {
            const cleanBrand = data.mainWebsiteName.trim();
            loadedMainWebsiteNameRef.current = cleanBrand;
            if (!settingsDirtyRef.current || forceSyncSettings) {
              setMainWebsiteName(cleanBrand);
            }
          }

          let hasNewBlankAlert = false;
          for (const bj of loadedJobs) {
            if (bj.blankApprovalStatus === 'pending_approval' && !seenBlankAlertIdsRef.current.has(bj.id)) {
              seenBlankAlertIdsRef.current.add(bj.id);
              hasNewBlankAlert = true;
            }
          }
          if (hasNewBlankAlert && paySoundEnabledRef.current) {
            playBlankAlertTone();
          }

          if (Date.now() - lastOfflineSnapAtRef.current > 25_000) {
            lastOfflineSnapAtRef.current = Date.now();
            void fetchOfflineSnapshot(
              apiUrl,
              { Authorization: `Bearer ${activeToken}` },
              serverScopedId || scope
            ).catch(() => {});
          }

          const paidChronological = loadedJobs
            .filter((j) => j.paymentStatus === 'paid')
            .slice()
            .sort((a, b) => {
              const ta = new Date(a.paidAt || a.createdAt).getTime();
              const tb = new Date(b.paidAt || b.createdAt).getTime();
              return ta - tb;
            });

          let latestUnseenPaid: PrintJob | null = null;
          for (const pj of paidChronological) {
            if (seenPaidIdsRef.current.has(pj.id)) continue;
            seenPaidIdsRef.current.add(pj.id);
            if (!initializedPayFeedRef.current) {
              const paidMs = pj.paidAt ? new Date(pj.paidAt).getTime() : 0;
              if (!paidMs || Date.now() - paidMs > 90_000) {
                continue;
              }
            }
            latestUnseenPaid = pj;
          }
          initializedPayFeedRef.current = true;

          if (latestUnseenPaid) {
            setPaymentToast({
              id: latestUnseenPaid.id,
              code: latestUnseenPaid.code,
              customerName: latestUnseenPaid.customerName || 'Customer',
              amount: latestUnseenPaid.pricingBreakdown?.totalAmount ?? 0,
              method: latestUnseenPaid.paymentMethod || 'upi_qr',
              paidAt: latestUnseenPaid.paidAt || new Date().toISOString(),
              originalFilename: latestUnseenPaid.originalFilename,
            });
            if (paySoundEnabledRef.current) {
              playPaymentChime();
            }
          }

          const targetEditId =
            serverRole === 'shop_owner' && serverScopedId
              ? serverScopedId
              : editingShopId && loadedShops.some((s) => s.id === editingShopId)
              ? editingShopId
              : loadedShops[0]?.id || '';
          setEditingShopId((prev) => (prev === targetEditId ? prev : targetEditId));
          const editTarget = loadedShops.find((s) => s.id === targetEditId);
          const needsInitialLoad = Boolean(
            editTarget &&
              (!settingsLoadedShopIdRef.current || settingsLoadedShopIdRef.current !== targetEditId)
          );
          if (editTarget && (forceSyncSettings || (needsInitialLoad && !settingsDirtyRef.current))) {
            settingsLoadedShopIdRef.current = targetEditId;
            setSettings(editTarget.settings, false);
          }
        }
        if (intRes.ok) {
          const iData = (await intRes.json()) as IntegrationStatus;
          setIntegrations(iData);
        }
      } catch {
        setIsOfflineMode(true);
        hydrateFromOfflineSnapshot(forceSyncSettings);
      }
    },
    [authRole, scopedShopId, selectedShopId, editingShopId, playPaymentChime, setSettings, hydrateFromOfflineSnapshot, setToken]
  );

  const handleGlobalCallSignal = useCallback(
    (rawEv: CallSignalEvent) => {
      if (!rawEv || globalSeenCallIdsRef.current.has(rawEv.id)) return;
      globalSeenCallIdsRef.current.add(rawEv.id);
      const mySenderRole = authRole === 'shop_owner' ? 'shop_owner' : 'super_admin';
      if (rawEv.fromRole === mySenderRole) return;
      if (authRole === 'shop_owner' && scopedShopId && rawEv.shopId !== scopedShopId) return;

      let ev = rawEv;
      if (ev.channel === 'shop_customer' && (!ev.fromPhone || ev.fromName === 'Customer')) {
        const matchedJob = ev.deviceId
          ? jobs.find((j) => j.deviceId === ev.deviceId && j.shopId === ev.shopId) ||
            jobs.find((j) => j.deviceId === ev.deviceId)
          : undefined;
        const fallbackPhone = ev.fromPhone || matchedJob?.customerPhone || '';
        const matchedCust = fallbackPhone
          ? customers.find((c) => c.phone === fallbackPhone.replace(/\D/g, '').slice(-10))
          : undefined;
        const resolvedName =
          matchedCust?.name ||
          (ev.fromName && ev.fromName !== 'Customer' ? ev.fromName : matchedJob?.customerName) ||
          ev.fromName ||
          'Customer';
        ev = {
          ...ev,
          fromName: resolvedName,
          ...(fallbackPhone ? { fromPhone: matchedCust?.phone || fallbackPhone } : {}),
          ...(ev.isRegisteredCustomer || matchedCust?.registered
            ? { isRegisteredCustomer: true }
            : {}),
        };
      }

      if (ev.type === 'ice' && ev.payload) {
        const list = globalIceBufferRef.current[ev.callId] || [];
        if (list.length < 40) {
          globalIceBufferRef.current[ev.callId] = [...list, ev.payload as RTCIceCandidateInit];
        }
      }

      setAdminPolledCallSignals((prev) => [...prev.slice(-50), ev]);

      if (ev.type === 'offer') {
        setGlobalIncomingCall(ev);
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          try {
            const callerLine = ev.fromPhone ? `${ev.fromName} (${ev.fromPhone})` : ev.fromName;
            const n = new Notification(
              lang === 'hi' ? '📞 कस्टमर वॉइस कॉल आ रही है' : '📞 Incoming Customer Call',
              {
                body: `${callerLine}${ev.isRegisteredCustomer ? ' ★ Registered' : ''} — ${
                  lang === 'hi' ? 'कॉल उठाने के लिए क्लिक करें' : 'Click to answer'
                }`,
                tag: `pf-call-${ev.callId}`,
                requireInteraction: true,
              }
            );
            n.onclick = () => {
              window.focus();
              n.close();
            };
          } catch {
            // Ignore browser Notification restriction
          }
        }
        return;
      }

      if (ev.type === 'hangup' || ev.type === 'reject') {
        setGlobalIncomingCall((prev) => (prev && prev.callId === ev.callId ? null : prev));
      }
    },
    [authRole, scopedShopId, jobs, customers, lang]
  );

  useEffect(() => {
    if (!globalIncomingCall) return;
    const stopRingtone = startLoopingCallRingtone();
    const originalTitle = document.title;
    const callerTag = globalIncomingCall.fromPhone
      ? `${globalIncomingCall.fromName} (${globalIncomingCall.fromPhone})`
      : globalIncomingCall.fromName || 'Customer';
    let flip = false;
    document.title = `📞 कॉल: ${callerTag}`;
    const titleTimer = window.setInterval(() => {
      flip = !flip;
      document.title = flip ? originalTitle : `📞 Incoming Call: ${callerTag}`;
    }, 900);

    return () => {
      stopRingtone();
      window.clearInterval(titleTimer);
      document.title = originalTitle;
    };
  }, [globalIncomingCall?.id, globalIncomingCall?.fromName, globalIncomingCall?.fromPhone]);

  useEffect(() => {
    if (token && liveCallSignal) {
      handleGlobalCallSignal(liveCallSignal);
    }
  }, [token, liveCallSignal, handleGlobalCallSignal]);

  useEffect(() => {
    if (!token || !authStatus?.authenticated) return;
    const pollIncomingCalls = async () => {
      try {
        const res = await fetch(
          apiUrl(`/api/chat/call/poll?since=${encodeURIComponent(globalCallSinceRef.current)}`),
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          voiceCallEnabled?: boolean;
          signals?: CallSignalEvent[];
          serverTime?: string;
        };
        if (typeof data.voiceCallEnabled === 'boolean') {
          setVoiceCallEnabledGlobal(data.voiceCallEnabled);
        }
        if (data.serverTime) globalCallSinceRef.current = data.serverTime;
        for (const sig of data.signals || []) {
          handleGlobalCallSignal(sig);
        }
      } catch {
        // Silent retry
      }
    };
    void pollIncomingCalls();
    const timer = window.setInterval(pollIncomingCalls, globalIncomingCall ? 1300 : 2100);
    return () => window.clearInterval(timer);
  }, [token, authStatus?.authenticated, globalIncomingCall, handleGlobalCallSignal]);

  const fetchCustomers = useCallback(
    async (activeToken: string, shopScope?: string) => {
      if (!activeToken) return;
      const scope =
        authRole === 'shop_owner' && scopedShopId
          ? scopedShopId
          : shopScope || selectedShopId || 'all';
      setCustomersLoading(true);
      setCustomersError('');
      try {
        const res = await fetch(
          apiUrl(`/api/admin/customers?shopId=${encodeURIComponent(scope)}`),
          { headers: { Authorization: `Bearer ${activeToken}` } }
        );
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setCustomersError(data.error || 'Could not load shop customers.');
          return;
        }
        const data = (await res.json()) as { customers?: AdminCustomerSummary[] };
        setCustomers(Array.isArray(data.customers) ? data.customers : []);
      } catch {
        setCustomersError('Network error while loading customers.');
      } finally {
        setCustomersLoading(false);
      }
    },
    [authRole, scopedShopId, selectedShopId]
  );

  const fetchCommissionOverview = useCallback(
    async (activeToken: string, forceSyncForm = false) => {
      if (!activeToken) return;
      setCommissionLoading(true);
      try {
        const res = await fetch(apiUrl('/api/admin/commission'), {
          headers: { Authorization: `Bearer ${activeToken}` },
        });
        if (!res.ok) return;
        const data = (await res.json()) as CommissionOverviewResponse;
        setCommissionOverview(data);
        if (!commFormSyncedRef.current || forceSyncForm) {
          commFormSyncedRef.current = true;
          setCommUpiForm({
            adminCommissionUpiId: data.platformSettings?.adminCommissionUpiId || '',
            adminCommissionPayeeName:
              data.platformSettings?.adminCommissionPayeeName || 'PrintFlow Platform Admin',
            commissionNote: data.platformSettings?.commissionNote || '',
          });
        }
        const firstLedger = data.shops?.[0];
        if (firstLedger) {
          setPayoutShopId((prev) =>
            prev && data.shops.some((l) => l.shopId === prev) ? prev : firstLedger.shopId
          );
          if (firstLedger.pendingDue > 0) {
            setPayoutAmount((prev) => (prev ? prev : String(firstLedger.pendingDue.toFixed(2))));
          }
        }
      } catch {
        // Ignore transient network error
      } finally {
        setCommissionLoading(false);
      }
    },
    []
  );

  const fetchSystemPrinters = useCallback(
    async (activeToken: string, targetShopId: string, includeOffline = showOfflinePrinters) => {
      if (!activeToken || !targetShopId) return;
      setScanningPrinters(true);
      try {
        const res = await fetch(
          apiUrl(
            `/api/admin/printers/system?shopId=${encodeURIComponent(targetShopId)}&includeOffline=${
              includeOffline ? '1' : '0'
            }`
          ),
          {
            headers: { Authorization: `Bearer ${activeToken}` },
            cache: 'no-store',
          }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            printers?: SystemPrinterInfo[];
            osPlatform?: string;
            osPrinterCount?: number;
            agentPrinterCount?: number;
            registeredPrinterCount?: number;
            readyCount?: number;
            totalDetectedCount?: number;
            filteredOutCount?: number;
            pcAgentOnline?: boolean;
            agentSyncedAt?: string | null;
          };
          setSystemPrinters(Array.isArray(data.printers) ? data.printers : []);
          setSystemPrinterMeta({
            osPlatform: data.osPlatform || 'linux',
            osPrinterCount: data.osPrinterCount || 0,
            agentPrinterCount: data.agentPrinterCount || 0,
            registeredPrinterCount: data.registeredPrinterCount || 0,
            readyCount: data.readyCount ?? (Array.isArray(data.printers) ? data.printers.length : 0),
            totalDetectedCount: data.totalDetectedCount ?? (Array.isArray(data.printers) ? data.printers.length : 0),
            filteredOutCount: data.filteredOutCount ?? 0,
            pcAgentOnline: Boolean(data.pcAgentOnline),
            agentSyncedAt: data.agentSyncedAt || null,
          });
          return;
        }
      } catch {
        // Offline / PC local runtime fallback
      } finally {
        setScanningPrinters(false);
      }

      const localPrinters = await detectLocalPcRuntimePrinters();
      if (localPrinters) {
        const list = includeOffline
          ? localPrinters
          : localPrinters.filter((p) => p.isReady !== false && p.connectionType !== 'virtual');
        setSystemPrinters(list);
        setSystemPrinterMeta({
          osPlatform: 'windows-local-pc',
          osPrinterCount: list.length,
          agentPrinterCount: localPrinters.length,
          readyCount: localPrinters.filter((p) => p.isReady !== false).length,
          totalDetectedCount: localPrinters.length,
          filteredOutCount: Math.max(0, localPrinters.length - list.length),
          pcAgentOnline: true,
          agentSyncedAt: new Date().toISOString(),
        });
      }
    },
    [showOfflinePrinters]
  );

  const handleSyncOfflineNow = useCallback(
    async (activeToken: string) => {
      if (!activeToken) return;
      setSyncingOffline(true);
      setOfflineSyncMsg('');
      try {
        const res = await flushOfflineOutbox(apiUrl, { Authorization: `Bearer ${activeToken}` });
        setOfflineOutboxCount(res.remainingCount);
        setIsOfflineMode(false);
        if (res.syncedCount > 0) {
          setOfflineSyncMsg(
            lang === 'hi'
              ? `${res.syncedCount} ऑफलाइन बदलाव सफलतापूर्वक ऑनलाइन सिंक हो गए!`
              : `Synced ${res.syncedCount} offline change(s) to the live server!`
          );
          onSettingsUpdated();
        }
        await fetchAdminData(activeToken, selectedShopId, true);
      } catch {
        setIsOfflineMode(true);
        setOfflineSyncMsg(
          lang === 'hi'
            ? 'अभी इंटरनेट उपलब्ध नहीं है — ऑनलाइन आते ही बदलाव अपने आप सिंक होंगे।'
            : 'Still offline — queued changes will auto-sync when internet returns.'
        );
      } finally {
        setSyncingOffline(false);
      }
    },
    [fetchAdminData, lang, onSettingsUpdated, selectedShopId]
  );

  useEffect(() => {
    void fetchAuthStatus(token);
  }, [fetchAuthStatus, token]);

  useEffect(() => {
    const onOnline = () => {
      setIsOfflineMode(false);
      if (token) {
        void handleSyncOfflineNow(token);
      }
    };
    const onOffline = () => setIsOfflineMode(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [token, handleSyncOfflineNow]);

  useEffect(() => {
    if (token && authStatus?.authenticated) {
      void fetchAdminData(token, selectedShopId);
    }
  }, [token, authStatus?.authenticated, liveEventCounter, selectedShopId, fetchAdminData]);

  useEffect(() => {
    if (token && authStatus?.authenticated && activeSubTab === 'customers') {
      void fetchCustomers(token, selectedShopId);
    }
  }, [token, authStatus?.authenticated, activeSubTab, selectedShopId, liveEventCounter, fetchCustomers]);

  useEffect(() => {
    if (token && authStatus?.authenticated && activeSubTab === 'commission') {
      void fetchCommissionOverview(token, false);
    }
  }, [token, authStatus?.authenticated, activeSubTab, liveEventCounter, fetchCommissionOverview]);

  // Generate UPI QR for Shop Owner / Admin Commission Payment
  useEffect(() => {
    const upiId = commissionOverview?.platformSettings?.adminCommissionUpiId?.trim() || '';
    if (!upiId || activeSubTab !== 'commission') {
      setCommAdminUpiQrDataUrl('');
      return;
    }
    const targetLedger =
      commissionOverview?.shops.find((l) => l.shopId === (payoutShopId || scopedShopId)) ||
      commissionOverview?.shops[0];
    const payeeName =
      commissionOverview?.platformSettings?.adminCommissionPayeeName?.trim() || 'PrintFlow Admin';
    const numericAmt = Number(payoutAmount) > 0 ? Number(payoutAmount) : targetLedger?.pendingDue || 0;
    const amtParam = numericAmt > 0 ? `&am=${numericAmt.toFixed(2)}` : '';
    const tn = targetLedger
      ? `Commission ${targetLedger.shopName.slice(0, 20)}`
      : 'PrintFlow Commission';
    const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
      payeeName
    )}${amtParam}&cu=INR&tn=${encodeURIComponent(tn)}`;
    let cancelled = false;
    void generateQrDataUrl(upiUri)
      .then((url) => {
        if (!cancelled) setCommAdminUpiQrDataUrl(url || '');
      })
      .catch(() => {
        if (!cancelled) setCommAdminUpiQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [commissionOverview, payoutShopId, payoutAmount, scopedShopId, activeSubTab]);

  // Live 3s poll while admin is signed in (keeps PC Agent status & queue fresh on both Node & Shared PHP)
  useEffect(() => {
    if (!token || !authStatus?.authenticated) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchAdminData(token, selectedShopId);
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [token, authStatus?.authenticated, selectedShopId, fetchAdminData]);

  // Auto-print queued paid jobs in this Counter Browser when Admin toggles Auto-Print ON
  useEffect(() => {
    if (!browserAutoPrintEnabled || !token || !authStatus?.authenticated) return;
    for (const job of jobs) {
      if (
        job.paymentStatus === 'paid' &&
        job.printStatus === 'queued' &&
        job.photoApprovalStatus !== 'pending_approval' &&
        job.photoApprovalStatus !== 'rejected' &&
        job.blankApprovalStatus !== 'pending_approval' &&
        job.blankApprovalStatus !== 'rejected' &&
        !autoPrintedJobsRef.current.has(job.id)
      ) {
        autoPrintedJobsRef.current.add(job.id);
        triggerBrowserPrint(job.id);
        void handleJobAction(job.id, 'mark_completed', {
          stage: 'printed_by_browser',
          message: 'Printed via Admin Counter Browser Auto-Print',
        });
        break;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, browserAutoPrintEnabled, token, authStatus?.authenticated]);

  useEffect(() => {
    if (token && authStatus?.authenticated && activeSubTab === 'settings' && editingShopId) {
      void fetchSystemPrinters(token, editingShopId, showOfflinePrinters);
    }
  }, [token, authStatus?.authenticated, activeSubTab, editingShopId, liveEventCounter, showOfflinePrinters, fetchSystemPrinters]);

  // Generate QR codes for shops when viewing Multi-Shop or Clients tab
  useEffect(() => {
    if ((activeSubTab !== 'shops' && activeSubTab !== 'clients') || shops.length === 0) return;
    void (async () => {
      const nextMap: Record<string, { counter: string; wa: string }> = {};
      for (const s of shops) {
        const counterUrl = `${window.location.origin}${getAppBasePath()}/?shop=${encodeURIComponent(s.slug)}&kiosk=1`;
        const waNum = s.settings.whatsapp.businessNumber.replace(/[^0-9]/g, '');
        const waUrl = `https://wa.me/${waNum}?text=${encodeURIComponent(
          `Hi, I want to print at ${s.settings.shopName}`
        )}`;
        try {
          const [cUrl, wUrl] = await Promise.all([
            generateQrDataUrl(counterUrl),
            generateQrDataUrl(waUrl),
          ]);
          nextMap[s.id] = { counter: cUrl || '', wa: wUrl || '' };
        } catch {
          nextMap[s.id] = { counter: '', wa: '' };
        }
      }
      setShopQrMap(nextMap);
    })();
  }, [activeSubTab, shops]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      const isFirstRun = !authStatus?.configured && !authStatus?.envControlled;
      const endpoint = isFirstRun ? '/api/auth/setup' : '/api/auth/login';
      const bodyPayload = isFirstRun
        ? { passcode: passcodeInput }
        : loginMode === 'shop_owner'
        ? { passcode: passcodeInput, shopId: loginShopId }
        : { passcode: passcodeInput };
      const res = await fetch(apiUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Authentication failed');
        return;
      }
      const nextRole: AdminRole = data.role === 'shop_owner' ? 'shop_owner' : 'super_admin';
      const nextShopScope: string | null =
        nextRole === 'shop_owner' ? data.shopId || loginShopId || null : null;

      setAuthRole(nextRole);
      setScopedShopId(nextShopScope);
      setToken(data.token);
      setPasscodeInput('');
      setCurrentPasscodeInput('');
      setPasscodeChangeError('');
      commFormSyncedRef.current = false;

      if (nextRole === 'shop_owner' && nextShopScope) {
        setSelectedShopId(nextShopScope);
        setEditingShopId(nextShopScope);
        setPortalShopId(nextShopScope);
        setPayoutShopId(nextShopScope);
        setActiveSubTab((prev) => (prev === 'shops' ? 'queue' : prev));
      } else {
        setSelectedShopId('all');
      }

      setAuthStatus((prev) => ({
        configured: true,
        envControlled: Boolean(prev?.envControlled),
        authenticated: true,
        role: nextRole,
        shopId: nextShopScope,
        shopName: data.shopName || null,
        shops: prev?.shops,
      }));
      cacheOfflineAdminRole({
        role: nextRole,
        shopId: nextShopScope,
        shopName: data.shopName || null,
      });
      void fetchOfflineSnapshot(
        apiUrl,
        { Authorization: `Bearer ${data.token}` },
        nextShopScope || 'all'
      ).catch(() => {});
      await fetchAdminData(data.token, nextShopScope || 'all', true);
    } catch {
      setAuthError('Unable to reach server.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleCreateShop(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setShopError('');
    setCreatingShop(true);
    try {
      const res = await fetch(apiUrl('/api/admin/shops'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          shopName: newShopName,
          shopAddress: newShopAddress,
          upiId: newShopUpiId,
          upiPayeeName: newShopPayee || newShopName,
          whatsappNumber: newShopWa,
          bwPerPage: Number(newShopBwRate) || 2,
          colorPerPage: Number(newShopColorRate) || 10,
          commissionPercent: Math.min(50, Math.max(0, Number(newShopCommissionPercent) || 0)),
          ownerPassword: newShopOwnerPassword.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setShopError(data.error || 'Could not create shop');
        return;
      }
      setNewShopName('');
      setNewShopAddress('');
      setNewShopUpiId('');
      setNewShopPayee('');
      setNewShopWa('+91');
      setNewShopOwnerPassword('');
      onSettingsUpdated();
      await fetchAdminData(token, selectedShopId);
      await fetchAuthStatus(token);
    } finally {
      setCreatingShop(false);
    }
  }

  async function handleUpdateShopOwnerPassword(shopId: string, remove = false) {
    if (!token) return;
    const draft = (shopOwnerPasswordDrafts[shopId] || '').trim();
    if (!remove && draft.length < 4) {
      setShopOwnerPasswordNotice({
        shopId,
        ok: false,
        text: lang === 'hi' ? 'कम से कम 4 अक्षर का पासवर्ड डालें।' : 'Password must be at least 4 characters.',
      });
      return;
    }
    setUpdatingOwnerPasswordShopId(shopId);
    setShopOwnerPasswordNotice(null);
    try {
      const res = await fetch(apiUrl(`/api/admin/shops/${shopId}/owner-password`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(remove ? { remove: true } : { newPassword: draft }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setShopOwnerPasswordNotice({
          shopId,
          ok: false,
          text: data.error || 'Failed to update shop owner password.',
        });
        return;
      }
      setShopOwnerPasswordDrafts((prev) => ({ ...prev, [shopId]: '' }));
      setShopOwnerPasswordNotice({
        shopId,
        ok: true,
        text: remove
          ? lang === 'hi'
            ? 'शॉप ओनर पासवर्ड हटाया गया।'
            : 'Shop owner password removed.'
          : lang === 'hi'
          ? 'शॉप ओनर पासवर्ड सेव हो गया।'
          : 'Shop owner password updated.',
      });
      await fetchAdminData(token, selectedShopId);
      await fetchAuthStatus(token);
    } catch {
      setShopOwnerPasswordNotice({
        shopId,
        ok: false,
        text: 'Network error while saving password.',
      });
    } finally {
      setUpdatingOwnerPasswordShopId(null);
    }
  }

  async function handleSaveCommissionSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setCommSettingsSaving(true);
    setCommMessage('');
    setCommError('');
    try {
      const res = await fetch(apiUrl('/api/admin/commission/settings'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(commUpiForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCommError(data.error || 'Could not update commission UPI settings.');
        return;
      }
      setCommMessage(
        lang === 'hi'
          ? 'एडमिन कमीशन UPI सेटिंग्स सेव हो गईं।'
          : 'Admin Commission UPI settings saved.'
      );
      await fetchCommissionOverview(token, true);
    } catch {
      setCommError('Network error while saving commission settings.');
    } finally {
      setCommSettingsSaving(false);
    }
  }

  async function handleSubmitCommissionPayout(
    e: React.FormEvent,
    directOverride?: { shopId: string; amount: number }
  ) {
    e.preventDefault();
    if (!token) return;
    const targetShop = directOverride?.shopId || payoutShopId || scopedShopId || shops[0]?.id || '';
    const amountNum = directOverride ? directOverride.amount : Number(payoutAmount);
    if (!targetShop || !Number.isFinite(amountNum) || amountNum <= 0) {
      setCommError(
        lang === 'hi' ? 'कृपया सही शॉप और ₹ राशि दर्ज करें।' : 'Enter a valid shop and payout amount.'
      );
      return;
    }
    setPayoutSubmitting(true);
    setCommMessage('');
    setCommError('');
    try {
      const res = await fetch(apiUrl('/api/admin/commission/payouts'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          shopId: targetShop,
          amount: amountNum,
          utrNumber: directOverride ? 'DIRECT_SETTLED' : payoutUtr.trim(),
          note: directOverride ? 'Marked directly settled by Main Admin' : payoutNote.trim(),
          markVerified: Boolean(directOverride && authRole === 'super_admin'),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCommError(data.error || 'Could not submit commission payout.');
        return;
      }
      if (data.overview) {
        setCommissionOverview(data.overview);
      } else {
        await fetchCommissionOverview(token, false);
      }
      setPayoutUtr('');
      setPayoutNote('');
      setPayoutAmount('');
      setCommMessage(
        directOverride
          ? lang === 'hi'
            ? 'कमीशन सेटलमेंट वेरिफ़ाई हो गया।'
            : 'Commission settled and verified.'
          : lang === 'hi'
          ? 'कमीशन पेमेंट UTR सबमिट हो गया (एडमिन वेरिफिकेशन बाकी)।'
          : 'Commission payment UTR submitted for Main Admin verification.'
      );
    } catch {
      setCommError('Network error while submitting payout.');
    } finally {
      setPayoutSubmitting(false);
    }
  }

  async function handleVerifyCommissionPayout(
    payoutId: string,
    action: 'verify' | 'reject',
    reason = ''
  ) {
    if (!token) return;
    setCommMessage('');
    setCommError('');
    try {
      const res = await fetch(apiUrl(`/api/admin/commission/payouts/${payoutId}/verify`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action, reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCommError(data.error || 'Could not update payout status.');
        return;
      }
      if (data.overview) {
        setCommissionOverview(data.overview);
      } else {
        await fetchCommissionOverview(token, false);
      }
      setCommMessage(
        action === 'verify'
          ? lang === 'hi'
            ? 'पेमेंट स्वीकृत (Verified) हो गया।'
            : 'Commission payout verified and applied to balance.'
          : lang === 'hi'
          ? 'पेमेंट अस्वीकृत (Rejected) किया गया।'
          : 'Commission payout marked rejected.'
      );
    } catch {
      setCommError('Network error while updating payout.');
    }
  }

  async function handleToggleShop(shopId: string) {
    if (!token) return;
    const res = await fetch(apiUrl(`/api/admin/shops/${shopId}/toggle`), {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      onSettingsUpdated();
      await fetchAdminData(token, selectedShopId);
    }
  }

  async function handleDeleteShop(shopId: string) {
    if (!token) return;
    const res = await fetch(apiUrl(`/api/admin/shops/${shopId}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      if (editingShopId === shopId) setEditingShopId('');
      if (selectedShopId === shopId) setSelectedShopId('all');
      onSettingsUpdated();
      await fetchAdminData(token, 'all');
      await fetchAuthStatus(token);
    }
  }

  async function handleRotateAgentKey(shopId: string) {
    if (!token) return;
    const res = await fetch(apiUrl(`/api/admin/shops/${shopId}/rotate-agent-key`), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      await fetchAdminData(token, selectedShopId);
    }
  }

  async function handleJobAction(
    jobId: string,
    action:
      | 'mark_paid'
      | 'print_now'
      | 'mark_completed'
      | 'set_status'
      | 'cancel'
      | 'reprint'
      | 'approve_photo'
      | 'reject_photo'
      | 'approve_blank'
      | 'reject_blank',
    extra?: { stage?: string; message?: string; status?: PrintJob['printStatus']; note?: string }
  ) {
    if (!token) return;
    setUpdatingJobId(jobId);
    try {
      const res = await fetch(apiUrl(`/api/admin/jobs/${jobId}/action`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action, ...(extra || {}) }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.job) {
          setJobs((prev) => prev.map((j) => (j.id === jobId ? data.job : j)));
        }
      }
      await fetchAdminData(token, selectedShopId);
    } catch {
      const targetJob = jobs.find((j) => j.id === jobId);
      const shopScope = targetJob?.shopId || editingShopId || shops[0]?.id || 'main-shop';
      queueOfflineMutation('job_action', shopScope, {
        jobId,
        action,
        ...(extra || {}),
      });
      setOfflineOutboxCount(getOfflineOutbox().length);
      hydrateFromOfflineSnapshot(false);
    } finally {
      setUpdatingJobId((prev) => (prev === jobId ? null : prev));
    }
  }

  async function handleDeleteJob(jobId: string) {
    if (!token) return;
    await fetch(apiUrl(`/api/admin/jobs/${jobId}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    await fetchAdminData(token, selectedShopId);
  }

  async function handleToggleShopPermission(
    shopId: string,
    key: keyof ShopAccessPermissions,
    value: boolean
  ) {
    if (!token || authRole !== 'super_admin') return;
    setSavingPermsShopId(shopId);
    try {
      const res = await fetch(apiUrl(`/api/admin/shops/${encodeURIComponent(shopId)}/permissions`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ permissions: { [key]: value } }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          shop?: ShopConfig;
          permissions?: ShopAccessPermissions;
        };
        setShops((prev) =>
          prev.map((s) =>
            s.id === shopId
              ? data.shop || {
                  ...s,
                  accessPermissions: {
                    ...(s.accessPermissions as ShopAccessPermissions),
                    ...(data.permissions || { [key]: value }),
                  },
                }
              : s
          )
        );
        onSettingsUpdated();
      }
    } finally {
      setSavingPermsShopId((prev) => (prev === shopId ? null : prev));
    }
  }

  async function handleToggleGlobalVoiceCall(enabled: boolean) {
    if (!token || authRole !== 'super_admin') return;
    const res = await fetch(apiUrl('/api/admin/chat/call-settings'), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ enabled }),
    });
    if (res.ok) {
      setVoiceCallEnabledGlobal(enabled);
      onSettingsUpdated();
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !settings || !editingShopId) return;
    setSavingSettings(true);
    setSaveNotice('');
    setSaveError('');
    try {
      const settingsPayload = {
        ...settings,
        shopId: editingShopId,
        ...(isSuperAdmin ? { mainWebsiteName: mainWebsiteName.trim() || 'PrintFlow' } : {}),
      };
      const res = await fetch(apiUrl('/api/admin/settings'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(settingsPayload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (typeof data.mainWebsiteName === 'string' && data.mainWebsiteName.trim()) {
          loadedMainWebsiteNameRef.current = data.mainWebsiteName.trim();
          setMainWebsiteName(data.mainWebsiteName.trim());
        }
        if (data.settings) {
          settingsLoadedShopIdRef.current = editingShopId;
          setSettings(data.settings, false);
        } else {
          settingsDirtyRef.current = false;
          setHasUnsavedSettings(false);
        }
        setSaveNotice(t.settingsSaved);
        onSettingsUpdated();
        await fetchAdminData(token, selectedShopId, true);
      } else {
        setSaveError(data.error || 'Could not save settings. Please try again.');
      }
    } catch {
      queueOfflineMutation('update_settings', editingShopId, { ...settings, shopId: editingShopId });
      setOfflineOutboxCount(getOfflineOutbox().length);
      setIsOfflineMode(true);
      settingsDirtyRef.current = false;
      setHasUnsavedSettings(false);
      setSaveNotice(
        lang === 'hi'
          ? 'ऑफलाइन सेव हो गया — इंटरनेट जुड़ते ही वेबसाइट पर अपने आप सिंक होगा।'
          : 'Saved offline locally — changes will sync to the live website when internet returns.'
      );
      hydrateFromOfflineSnapshot(false);
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleTestGateway(gateway: 'cashfree' | 'razorpay' | 'phonepe' | 'paytm') {
    if (!token || !settings || !editingShopId) return;
    setTestingGateway(true);
    setGatewayTestResult(null);
    try {
      const payload: Record<string, unknown> = {
        shopId: editingShopId,
        gateway,
        environment: settings.payment.gatewayEnvironment,
      };
      if (gateway === 'cashfree') {
        payload.appId = settings.payment.cashfree.appId;
        payload.secretKey = settings.payment.cashfree.secretKey;
      } else if (gateway === 'razorpay') {
        payload.keyId = settings.payment.razorpay.keyId;
        payload.keySecret = settings.payment.razorpay.keySecret;
      } else if (gateway === 'phonepe') {
        payload.merchantId = settings.payment.phonepe.merchantId;
        payload.saltKey = settings.payment.phonepe.saltKey;
      } else if (gateway === 'paytm') {
        payload.merchantId = settings.payment.paytm.merchantId;
        payload.merchantKey = settings.payment.paytm.merchantKey;
      }

      const res = await fetch(apiUrl('/api/admin/gateways/test'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (res.ok && data.ok) {
        setGatewayTestResult({ ok: true, text: data.message || 'Gateway verified!' });
      } else {
        setGatewayTestResult({ ok: false, text: data.error || 'Gateway verification failed.' });
      }
    } catch {
      setGatewayTestResult({ ok: false, text: 'Could not reach server to test gateway.' });
    } finally {
      setTestingGateway(false);
    }
  }

  async function handleChangePasscode() {
    setPasscodeChangeError('');
    if (!token || newPasscodeInput.trim().length < 4) {
      setPasscodeChangeError(
        lang === 'hi' ? 'नया पासवर्ड कम से कम 4 अक्षर का होना चाहिए।' : 'New password must be at least 4 characters.'
      );
      return;
    }
    const payload: Record<string, string> = { newPasscode: newPasscodeInput.trim() };
    if (authRole === 'shop_owner') {
      if (!currentPasscodeInput.trim()) {
        setPasscodeChangeError(
          lang === 'hi' ? 'कृपया पुराना पासवर्ड लिखें।' : 'Please enter your current shop password.'
        );
        return;
      }
      payload.currentPasscode = currentPasscodeInput.trim();
    }
    const res = await fetch(apiUrl('/api/auth/change-passcode'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setNewPasscodeInput('');
      setCurrentPasscodeInput('');
      setPasscodeChangeError('');
      setSaveNotice(
        authRole === 'shop_owner'
          ? lang === 'hi'
            ? 'शॉप ओनर पासवर्ड अपडेट हो गया।'
            : 'Shop owner password updated.'
          : lang === 'hi'
          ? 'एडमिन पासकोड अपडेट हो गया।'
          : 'Main Admin passcode updated.'
      );
    } else {
      setPasscodeChangeError(data.error || 'Could not update password.');
    }
  }

  async function downloadProtectedFile(endpoint: string, fallbackName: string) {
    if (!token) return;
    const res = await fetch(apiUrl(endpoint), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : fallbackName;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function encodeFileBase64(file: File): Promise<string> {
    const dataUrl = await readFileAsDataUrl(file);
    const commaIdx = dataUrl.indexOf(',');
    return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  }

  function triggerBrowserPrint(jobId: string) {
    const frame = printFrameRef.current;
    if (!frame) return;
    frame.src = apiUrl(`/api/jobs/${jobId}/file?forPrint=1&t=${Date.now()}`);
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } catch {
        window.print();
      }
    };
  }

  async function handlePortalFreePrint(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    const targetShopId = portalShopId || editingShopId || shops[0]?.id || '';

    if (portalBatchQueue.length > 0) {
      setPortalSubmitting(true);
      setPortalError('');
      setPortalResultJob(null);
      setPortalBatchResult(null);
      try {
        const form = new FormData();
        for (const item of portalBatchQueue) {
          form.append('files[]', item.file);
        }
        form.append('shopId', targetShopId);
        if (portalCustomerName.trim()) form.append('customerName', portalCustomerName.trim());
        if (portalNotes.trim()) form.append('notes', portalNotes.trim());
        form.append(
          'optionsJson',
          JSON.stringify(
            portalBatchQueue.map((item) => ({
              colorMode: item.colorMode,
              paperSize: item.paperSize,
              paperType: item.paperType || 'normal',
              sides: portalSides,
              copies: Math.max(1, item.copies || 1),
              orientation: portalOrientation,
              isPhotoSheet: Boolean(item.isPhotoSheet),
              photoCount: item.photoCount || 0,
              photoSheetSummary: item.photoSheetSummary || undefined,
            }))
          )
        );
        const res = await fetch(apiUrl('/api/admin/jobs/free-print-batch'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
        const data = (await res.json()) as {
          batch?: PrintBatch;
          jobs?: PrintJob[];
          error?: string;
        };
        if (!res.ok || !data.batch) {
          setPortalError(data.error || 'Could not dispatch free multi-file batch.');
          return;
        }
        setPortalBatchResult({ batch: data.batch, jobs: Array.isArray(data.jobs) ? data.jobs : [] });
        setPortalBatchQueue([]);
        setPortalPhotoMeta(null);
        setPortalNotes('');
        await fetchAdminData(token, selectedShopId);
      } catch {
        setPortalError(
          lang === 'hi'
            ? 'मल्टी-फाइल फ्री प्रिंट भेजने में त्रुटि आई।'
            : 'Network error while dispatching multi-file free print.'
        );
      } finally {
        setPortalSubmitting(false);
      }
      return;
    }

    if (!portalFile) {
      setPortalError(
        lang === 'hi'
          ? 'कृपया प्रिंट करने के लिए कोई फाइल चुनें।'
          : 'Please select a document or image file first.'
      );
      return;
    }

    const trimmedRange = portalPageRange.trim() || 'all';

    setPortalSubmitting(true);
    setPortalError('');
    setPortalResultJob(null);
    setPortalBatchResult(null);
    try {
      const form = new FormData();
      form.append('file', portalFile);
      form.append('shopId', targetShopId);
      form.append('colorMode', portalColorMode);
      form.append('paperSize', portalPaperSize);
      form.append('paperType', portalPaperType);
      form.append('sides', portalSides);
      form.append('copies', String(Math.max(1, portalCopies || 1)));
      form.append('pageRange', trimmedRange);
      form.append('orientation', portalOrientation);
      if (portalPhotoMeta?.isPhotoSheet) {
        form.append('isPhotoSheet', 'true');
        form.append('photoCount', String(Math.max(1, portalPhotoMeta.photoCount || 1)));
        if (portalPhotoMeta.photoSheetSummary) {
          form.append('photoSheetSummary', portalPhotoMeta.photoSheetSummary);
        }
      }
      if (portalCustomerName.trim()) form.append('customerName', portalCustomerName.trim());
      if (portalNotes.trim()) form.append('notes', portalNotes.trim());
      form.append('autoDispatch', trimmedRange !== 'all' && /\.pdf$/i.test(portalFile.name) ? 'false' : 'true');

      const res = await fetch(apiUrl('/api/admin/jobs/free-print'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      if (res.status === 503) {
        throw new Error('offline');
      }
      const data = await res.json();
      if (!res.ok || !data.job) {
        setPortalError(data.error || 'Could not create shop print job.');
        return;
      }

      let created: PrintJob = data.job;

      // Sync custom PDF page range subset cleanly for both Node & PHP shared hosting, then dispatch
      if (trimmedRange !== 'all' && /\.pdf$/i.test(portalFile.name) && (created.detectedPages || 1) > 1) {
        try {
          const rawBytes = new Uint8Array(await portalFile.arrayBuffer());
          const sliced = await slicePdfByPageRange(
            rawBytes,
            trimmedRange,
            created.detectedPages,
            portalFile.name
          );
          if (sliced.isSubset) {
            const subForm = new FormData();
            subForm.append('file', sliced.file);
            subForm.append('pageRange', trimmedRange);
            await fetch(apiUrl(`/api/jobs/${created.id}/print-subset`), {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` },
              body: subForm,
            });
          }
        } catch {
          // Server-side slicing fallback already ran where supported
        }
        const dispatchRes = await fetch(apiUrl(`/api/admin/jobs/${created.id}/action`), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action: 'print_now' }),
        });
        if (dispatchRes.ok) {
          const dispData = await dispatchRes.json();
          if (dispData.job) created = dispData.job;
        }
      }

      setPortalResultJob(created);
      setPortalFile(null);
      setPortalPreviewUrl('');
      setPortalDetectedPages(1);
      setPortalPageRange('all');
      setPortalPhotoMeta(null);
      setPortalNotes('');
      await fetchAdminData(token, selectedShopId);

      const targetShop = shops.find((s) => s.id === targetShopId);
      if (
        targetShop &&
        targetShop.settings.printers.bridgeMode === 'browser_auto' &&
        !targetShop.pcAgentOnline
      ) {
        triggerBrowserPrint(created.id);
      }
    } catch {
      // Complete Offline Direct Printing via Local PC Software Runtime (port 4310) + outbox sync
      const targetShop = shops.find((s) => s.id === targetShopId) || shops[0];
      const assignedPrinter =
        portalColorMode === 'color'
          ? portalPaperType === 'glossy' || portalPaperSize === 'Photo_4x6'
            ? targetShop?.settings.printers.photoPrinterName ||
              targetShop?.settings.printers.colorPrinterName ||
              ''
            : targetShop?.settings.printers.colorPrinterName || ''
          : targetShop?.settings.printers.bwPrinterName || '';
      const profile =
        portalColorMode !== 'color'
          ? 'standard_bw'
          : portalPaperType === 'glossy' || portalPaperSize === 'Photo_4x6'
          ? 'high_photo_glossy'
          : 'standard_color';
      try {
        const b64 = await encodeFileBase64(portalFile);
        const directRes = await sendOfflineDirectPrintToLocalPc({
          printerName: assignedPrinter,
          printerProfile: profile,
          copies: Math.max(1, portalCopies || 1),
          duplex: portalSides === 'double',
          paperSize: portalPaperSize,
          filename: portalFile.name,
          fileBase64: b64,
        });
        queueOfflineMutation('counter_print_job', targetShopId || targetShop?.id || 'main-shop', {
          code: `OFF-${Date.now().toString().slice(-4)}`,
          customerName: portalCustomerName.trim() || 'Offline Counter Print',
          originalFilename: portalFile.name,
          detectedPages: portalDetectedPages,
          printablePages: portalDetectedPages,
          colorMode: portalColorMode,
          paperSize: portalPaperSize,
          paperType: portalPaperType,
          sides: portalSides,
          copies: Math.max(1, portalCopies || 1),
          assignedPrinter: assignedPrinter || 'Local PC Printer',
          totalAmount: 0,
        });
        setOfflineOutboxCount(getOfflineOutbox().length);
        setIsOfflineMode(true);
        hydrateFromOfflineSnapshot(false);
        if (directRes.ok) {
          setPortalFile(null);
          setPortalPreviewUrl('');
          setPortalDetectedPages(1);
          setPortalError('');
          setOfflineSyncMsg(
            lang === 'hi'
              ? `ऑफलाइन प्रिंट भेजा गया: ${directRes.message} (ऑनलाइन होते ही क्लाउड पर सिंक होगा)`
              : `Printed offline: ${directRes.message} (will sync when online)`
          );
        } else {
          window.print();
        }
      } catch {
        setPortalError(
          lang === 'hi'
            ? 'फ्री प्रिंट पोर्टल से जॉब भेजने में त्रुटि आई।'
            : 'Network error while dispatching free print job.'
        );
      }
    } finally {
      setPortalSubmitting(false);
    }
  }

  function handlePortalMultiFilesAdd(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    if (incoming.length === 1 && !portalFile && portalBatchQueue.length === 0) {
      void handlePortalFileSelect(incoming[0]);
      return;
    }

    const toQueueItem = (
      f: File,
      forcedColor?: 'bw' | 'color',
      forcedPaper?: 'A4' | 'A3' | 'Letter' | 'Legal' | 'Photo_4x6',
      forcedCopies?: number,
      forcedPaperType?: PaperType,
      photoMeta?: { isPhotoSheet: boolean; photoCount: number; photoSheetSummary?: string } | null,
      knownPages?: number
    ) => {
      const isImg = /\.(jpe?g|png|webp|bmp|gif)$/i.test(f.name) || f.type.startsWith('image/');
      const chosenPaper = forcedPaper || portalPaperSize;
      const chosenType: PaperType =
        forcedPaperType || (chosenPaper === 'Photo_4x6' ? 'glossy' : portalPaperType);
      return {
        file: f,
        detectedPages: knownPages || 1,
        colorMode: forcedColor || (isImg ? ('color' as const) : portalColorMode),
        paperSize: chosenPaper,
        paperType: chosenType,
        copies: forcedCopies || Math.max(1, portalCopies || 1),
        isPhotoSheet: photoMeta?.isPhotoSheet,
        photoCount: photoMeta?.photoCount,
        photoSheetSummary: photoMeta?.photoSheetSummary,
      };
    };

    const nextItems: typeof portalBatchQueue = [...portalBatchQueue];
    if (portalFile) {
      nextItems.push(
        toQueueItem(
          portalFile,
          portalColorMode,
          portalPaperSize,
          portalCopies,
          portalPaperType,
          portalPhotoMeta,
          portalDetectedPages
        )
      );
      setPortalFile(null);
      setPortalPreviewUrl('');
      setPortalDetectedPages(1);
      setPortalPhotoMeta(null);
    }
    const newlyAddedFiles: File[] = [];
    for (const f of incoming) {
      nextItems.push(toQueueItem(f));
      newlyAddedFiles.push(f);
    }
    setPortalBatchQueue(nextItems);
    setPortalBatchResult(null);
    setPortalError('');

    // Inspect PDF page counts asynchronously so total batch page count is accurate
    for (const pdfCandidate of newlyAddedFiles) {
      if (!/\.pdf$/i.test(pdfCandidate.name)) continue;
      void (async () => {
        try {
          const info = await inspectPdfProtection(pdfCandidate);
          const count = Math.max(1, info.pageCount || 1);
          setPortalBatchQueue((prev) =>
            prev.map((it) => (it.file === pdfCandidate ? { ...it, detectedPages: count } : it))
          );
        } catch {
          // Keep default 1 page fallback
        }
      })();
    }
  }

  async function handlePortalFileSelect(
    chosen: File | null,
    skipPasswordCheck = false,
    preservePhotoMeta = false
  ) {
    setPortalError('');
    setPortalPdfUnlockErr('');
    if (!preservePhotoMeta) {
      setPortalPhotoMeta(null);
    }
    if (!chosen) {
      setPortalFile(null);
      setPortalPreviewUrl('');
      setPortalDetectedPages(1);
      setPortalLockedPdf(null);
      return;
    }

    if (!skipPasswordCheck && /\.pdf$/i.test(chosen.name)) {
      try {
        const info = await inspectPdfProtection(chosen);
        if (info.needsPassword) {
          setPortalLockedPdf(chosen);
          setPortalPdfPwd('');
          setShowPortalPdfPwd(false);
          setPortalPdfUnlockErr('');
          return;
        }
        setPortalDetectedPages(Math.max(1, info.pageCount || 1));
      } catch {
        setPortalDetectedPages(1);
      }
    } else if (/\.pdf$/i.test(chosen.name)) {
      try {
        const info = await inspectPdfProtection(chosen);
        setPortalDetectedPages(Math.max(1, info.pageCount || 1));
      } catch {
        setPortalDetectedPages(1);
      }
    } else {
      setPortalDetectedPages(1);
    }

    setPortalLockedPdf(null);
    setPortalFile(chosen);
    setPortalPageRange('all');
    const url = URL.createObjectURL(chosen);
    setPortalPreviewUrl(url);
  }

  async function handleUnlockPortalPdf(e: React.FormEvent) {
    e.preventDefault();
    if (!portalLockedPdf || !portalPdfPwd.trim()) {
      setPortalPdfUnlockErr(
        lang === 'hi' ? 'कृपया PDF पासवर्ड लिखें।' : 'Please enter the PDF password.'
      );
      return;
    }
    setPortalUnlocking(true);
    setPortalPdfUnlockErr('');
    try {
      const check = await inspectPdfProtection(portalLockedPdf, portalPdfPwd);
      if (check.incorrectPassword) {
        setPortalPdfUnlockErr(
          lang === 'hi' ? 'पासवर्ड गलत है। कृपया दोबारा जांचें।' : 'Incorrect PDF password. Please check and try again.'
        );
        return;
      }
      const unlocked = await unlockPdfToFile(portalLockedPdf, portalPdfPwd, (cur, total) => {
        setPortalUnlockProgress(`${cur}/${total}`);
      });
      await handlePortalFileSelect(unlocked, true);
      setPortalPdfPwd('');
      setPortalUnlockProgress('');
    } catch {
      setPortalPdfUnlockErr(
        lang === 'hi' ? 'PDF अनलॉक नहीं हो सकी।' : 'Could not unlock this PDF.'
      );
    } finally {
      setPortalUnlocking(false);
    }
  }

  async function openPortalDocumentStudio(mode: StudioToolMode) {
    setPortalError('');
    setPortalStudioMode(mode);
    if (portalFile && /\.(jpe?g|png|webp|bmp|gif)$/i.test(portalFile.name)) {
      try {
        const dataUrl = await readFileAsDataUrl(portalFile);
        setPortalStudioInitImg(dataUrl);
      } catch {
        setPortalStudioInitImg(undefined);
      }
    } else if (portalFile && /\.pdf$/i.test(portalFile.name) && mode !== 'unlock' && mode !== 'camera' && mode !== 'collage') {
      try {
        const pages = await renderPdfPagesAsImages(portalFile, undefined, 1);
        setPortalStudioInitImg(pages[0] || undefined);
      } catch {
        setPortalStudioInitImg(undefined);
      }
    } else {
      setPortalStudioInitImg(undefined);
    }
    setPortalStudioOpen(true);
  }

  async function handleDeliveryStatusChange(
    jobId: string,
    nextStatus: DeliveryStatus,
    markCodPaid = false
  ) {
    if (!token) return;
    setUpdatingDeliveryJobId(jobId);
    try {
      const res = await fetch(apiUrl(`/api/admin/jobs/${jobId}/delivery-status`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: nextStatus, markCodPaid }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.job) {
          setJobs((prev) => prev.map((j) => (j.id === jobId ? data.job : j)));
        }
      }
      await fetchAdminData(token, selectedShopId);
    } finally {
      setUpdatingDeliveryJobId((prev) => (prev === jobId ? null : prev));
    }
  }

  async function postRiderCoords(jobId: string, lat: number, lng: number, accuracy?: number) {
    if (!token) return;
    try {
      const res = await fetch(apiUrl(`/api/admin/jobs/${jobId}/delivery-location`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ lat, lng, accuracy }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.job) {
          setJobs((prev) => prev.map((j) => (j.id === jobId ? data.job : j)));
        }
        setRiderGpsNotice(
          lang === 'hi'
            ? `लाइव राइडर लोकेशन अपडेट हो गई (${lat.toFixed(4)}, ${lng.toFixed(4)})`
            : `Live rider location updated (${lat.toFixed(4)}, ${lng.toFixed(4)})`
        );
      }
    } catch {
      setRiderGpsNotice(
        lang === 'hi' ? 'राइडर GPS भेजने में नेटवर्क त्रुटि।' : 'Network error sending rider GPS.'
      );
    }
  }

  function stopRiderLiveTracking() {
    if (riderWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(riderWatchIdRef.current);
      riderWatchIdRef.current = null;
    }
    setActiveRiderJobId(null);
  }

  function toggleRiderLiveTracking(jobId: string) {
    if (activeRiderJobId === jobId) {
      stopRiderLiveTracking();
      setRiderGpsNotice(lang === 'hi' ? 'लाइव राइडर GPS बंद किया गया।' : 'Live rider GPS stopped.');
      return;
    }
    stopRiderLiveTracking();
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setRiderGpsNotice(
        lang === 'hi' ? 'इस डिवाइस में GPS उपलब्ध नहीं है।' : 'GPS geolocation is not supported on this browser.'
      );
      return;
    }
    setActiveRiderJobId(jobId);
    setRiderGpsNotice(lang === 'hi' ? 'लाइव राइडर GPS शुरू हो रहा है...' : 'Starting live rider GPS broadcast...');
    lastRiderPostAtRef.current = 0;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastRiderPostAtRef.current < 5000) return;
        lastRiderPostAtRef.current = now;
        void postRiderCoords(jobId, pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      (err) => {
        setRiderGpsNotice(err.message || (lang === 'hi' ? 'GPS लोकेशन नहीं मिली।' : 'Could not acquire rider GPS.'));
        stopRiderLiveTracking();
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 15000 }
    );
    riderWatchIdRef.current = watchId;
  }

  function pingRiderLocationNow(jobId: string) {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setRiderGpsNotice(lang === 'hi' ? 'GPS उपलब्ध नहीं है।' : 'GPS not available on this device.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void postRiderCoords(jobId, pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      (err) => {
        setRiderGpsNotice(err.message || (lang === 'hi' ? 'GPS लोकेशन पढ़ने में त्रुटि।' : 'Failed to read current GPS location.'));
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  }

  function copyText(text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedUrl(text);
    setTimeout(() => setCopiedUrl(''), 2000);
  }

  async function registerAdminPcPrinter(payload: {
    name: string;
    driver?: string;
    connectionType: PrinterConnectionType;
    source: 'admin_pc_usb' | 'admin_pc_network' | 'admin_pc_manual';
    portName?: string;
    ipAddress?: string;
    status?: string;
    assignRole?: '' | 'bw' | 'color' | 'photo';
  }) {
    if (!token || !editingShopId) return false;
    try {
      const res = await fetch(apiUrl('/api/admin/printers/register'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          shopId: editingShopId,
          ...payload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPickupNotice({ ok: false, text: data.error || 'Could not register printer.' });
        return false;
      }
      if (data.settings) {
        rawSetSettings((prev) =>
          prev
            ? {
                ...prev,
                printers: data.settings.printers,
              }
            : data.settings
        );
      }
      await fetchSystemPrinters(token, editingShopId);
      setPickupNotice({
        ok: true,
        text:
          lang === 'hi'
            ? `प्रिंटर "${payload.name}" (${(payload.connectionType || 'PC').toUpperCase()}) सफलतापूर्वक पिक-अप हो गया!`
            : `Picked up printer "${payload.name}" (${(payload.connectionType || 'PC').toUpperCase()}) into Admin PC list.`,
      });
      return true;
    } catch {
      setPickupNotice({ ok: false, text: 'Network error while saving picked printer.' });
      return false;
    }
  }

  async function handleWebUsbPickup() {
    setPickupNotice(null);
    const navUsb = (
      navigator as Navigator & {
        usb?: {
          requestDevice: (opts: { filters: Array<{ classCode?: number }> }) => Promise<{
            productName?: string;
            manufacturerName?: string;
            serialNumber?: string;
            vendorId: number;
            productId: number;
          }>;
        };
      }
    ).usb;

    if (!navUsb || typeof navUsb.requestDevice !== 'function') {
      setPickupNotice({
        ok: false,
        text:
          lang === 'hi'
            ? 'इस ब्राउज़र में WebUSB उपलब्ध नहीं है (Chrome/Edge HTTPS में चलता है)। नीचे "Windows 1-Click Pickup (.cmd)" से सभी USB/Wi-Fi/LAN प्रिंटर ऑटो-सिंक करें।'
            : 'WebUSB is unavailable in this browser/iframe. Use "Windows 1-Click Pickup (.cmd)" to automatically grab all USB, Wi-Fi & LAN printers from this PC.',
      });
      setPrinterPickupPanel('windows_pc');
      return;
    }

    try {
      let device;
      try {
        // Class 7 = USB Printing Devices
        device = await navUsb.requestDevice({ filters: [{ classCode: 7 }] });
      } catch (innerErr) {
        if ((innerErr as { name?: string })?.name === 'NotFoundError') {
          // Retry unrestricted so printers exposing vendor-specific class still show
          device = await navUsb.requestDevice({ filters: [] });
        } else {
          throw innerErr;
        }
      }
      const vidHex = device.vendorId.toString(16).padStart(4, '0').toUpperCase();
      const pidHex = device.productId.toString(16).padStart(4, '0').toUpperCase();
      const label =
        [device.manufacturerName, device.productName].filter(Boolean).join(' ').trim() ||
        `USB Printer (${vidHex}:${pidHex})`;
      await registerAdminPcPrinter({
        name: label,
        driver: `WebUSB (${vidHex}:${pidHex})`,
        connectionType: 'usb',
        source: 'admin_pc_usb',
        portName: `USB:${vidHex}:${pidHex}${device.serialNumber ? `#${device.serialNumber}` : ''}`,
        status: 'Connected (USB)',
      });
    } catch (err) {
      const msg = (err as { message?: string; name?: string })?.name === 'NotFoundError'
        ? lang === 'hi'
          ? 'कोई USB प्रिंटर चुना नहीं गया। यदि Windows पर प्रिंटर पहले से इंस्टॉल है तो "Windows 1-Click Pickup" चलाएं।'
          : 'No USB device selected. If your USB printer is already installed in Windows, use "Windows 1-Click Pickup" to import all installed printers automatically.'
        : (err as { message?: string })?.message || 'USB pickup cancelled or blocked.';
      setPickupNotice({ ok: false, text: msg });
    }
  }

  async function handleProbeAndAddNetworkPrinter() {
    const target = lanTargetInput.trim();
    const customName = lanPrinterNameInput.trim();
    if (!target && !customName) {
      setPickupNotice({
        ok: false,
        text: lang === 'hi' ? 'प्रिंटर IP/URL या नाम दर्ज करें।' : 'Enter Printer IP/URL or Name first.',
      });
      return;
    }
    setProbingLan(true);
    setPickupNotice(null);
    let resolvedEndpoint = target;
    let resolvedIp = '';
    let statusLabel = 'Configured (LAN/Wi-Fi)';

    if (target && !/^(usb|\\\\|bth)/i.test(target) && lanConnType !== 'usb' && lanConnType !== 'bluetooth') {
      try {
        const res = await fetch(apiUrl('/api/admin/printers/probe'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ target }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          resolvedIp = data.host || '';
          resolvedEndpoint = data.suggestedEndpoint || target;
          statusLabel = data.reachable
            ? `Online (${(data.openPorts || []).join('/')})`
            : 'Saved for Admin PC';
          if (settings && /^https?:/i.test(resolvedEndpoint)) {
            setSettings({
              ...settings,
              printers: { ...settings.printers, ippEndpoint: resolvedEndpoint },
            });
          }
        }
      } catch {
        // Non-fatal probe failure — allow local PC registration anyway
      }
    }

    const finalName =
      customName ||
      `${lanConnType === 'wifi' ? 'Wi-Fi' : lanConnType === 'lan' ? 'LAN' : lanConnType.toUpperCase()} Printer (${
        resolvedIp || target
      })`;

    const ok = await registerAdminPcPrinter({
      name: finalName,
      driver:
        lanConnType === 'wifi'
          ? 'Wi-Fi / AirPrint / IPP'
          : lanConnType === 'lan'
          ? 'LAN Network Printer'
          : lanConnType === 'usb'
          ? 'USB Direct Printer'
          : lanConnType === 'bluetooth'
          ? 'Bluetooth Thermal/Ink'
          : 'Shared Network Printer',
      connectionType: lanConnType,
      source: lanConnType === 'usb' ? 'admin_pc_usb' : 'admin_pc_network',
      portName: resolvedEndpoint || target,
      ipAddress: resolvedIp,
      status: statusLabel,
      assignRole: lanAssignRole,
    });

    if (ok) {
      setLanTargetInput('');
      setLanPrinterNameInput('');
      setLanAssignRole('');
    }
    setProbingLan(false);
  }

  async function handleScanLocalSubnet() {
    if (!token) return;
    setScanningLanSubnet(true);
    setPickupNotice(null);
    try {
      const res = await fetch(apiUrl('/api/admin/printers/scan-lan'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ shopId: editingShopId }),
      });
      const data = await res.json();
      setLanDiscoveredList(Array.isArray(data.printers) ? data.printers : []);
      setPickupNotice({
        ok: Boolean(data.localNetworkAvailable && (data.printers || []).length > 0),
        text: data.message || 'Subnet scan finished.',
      });
    } catch {
      setPickupNotice({ ok: false, text: 'Could not scan local subnet.' });
    } finally {
      setScanningLanSubnet(false);
    }
  }

  async function handleTestNetworkPrinter() {
    if (!token || !settings || !editingShopId) return;
    setTestingNetworkPrinter(true);
    setNetworkPrintResult(null);
    try {
      const res = await fetch(apiUrl('/api/admin/printers/test-print'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          shopId: editingShopId,
          endpoint: settings.printers.ippEndpoint,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (data.ok) {
        setNetworkPrintResult({ ok: true, text: data.message || 'Network test page sent!' });
      } else {
        setNetworkPrintResult({
          ok: false,
          text: data.error || data.message || 'Network printer unreachable.',
        });
      }
    } catch {
      setNetworkPrintResult({ ok: false, text: 'Failed to reach server for network printer test.' });
    } finally {
      setTestingNetworkPrinter(false);
    }
  }

  async function handleRemoveRegisteredPrinter(name: string) {
    if (!token || !editingShopId) return;
    try {
      const res = await fetch(
        apiUrl(
          `/api/admin/printers/register?shopId=${encodeURIComponent(editingShopId)}&name=${encodeURIComponent(name)}`
        ),
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (res.ok) {
        await fetchSystemPrinters(token, editingShopId);
      }
    } catch {
      // Ignore error
    }
  }

  function assignDetectedPrinterToRole(printerName: string, role: 'bw' | 'color' | 'photo') {
    if (!settings) return;
    const field =
      role === 'bw' ? 'bwPrinterName' : role === 'color' ? 'colorPrinterName' : 'photoPrinterName';
    setCustomPrinterMode((prev) => ({ ...prev, [role]: false }));
    setSettings({
      ...settings,
      printers: { ...settings.printers, [field]: printerName },
    });
    setPickupNotice({
      ok: true,
      text:
        lang === 'hi'
          ? `"${printerName}" को ${role.toUpperCase()} प्रिंटर सेट किया गया — अब Save Settings दबाएं।`
          : `Assigned "${printerName}" as ${role.toUpperCase()} printer — click Save Settings to apply.`,
    });
  }

  if (!authStatus) {
    return (
      <div className="py-16 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
      </div>
    );
  }

  if (!token || !authStatus.authenticated) {
    const isFirstRun = !authStatus.configured && !authStatus.envControlled;
    const authShops = authStatus.shops || [];
    const selectedLoginShop = authShops.find((s) => s.id === loginShopId) || authShops[0] || null;
    return (
      <div className="max-w-md mx-auto py-8">
        <form
          onSubmit={handleAuthSubmit}
          className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-5"
        >
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              {isFirstRun ? (
                <KeyRound className="w-5 h-5" />
              ) : loginMode === 'shop_owner' ? (
                <Store className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                {isFirstRun
                  ? t.adminSetupTitle
                  : loginMode === 'shop_owner'
                  ? lang === 'hi'
                    ? 'शॉप ओनर लॉगिन'
                    : 'Shop Owner Sign In'
                  : lang === 'hi'
                  ? 'मेन एडमिन लॉगिन'
                  : 'Main Admin Sign In'}
              </h1>
              <p className="text-xs text-slate-500">
                {isFirstRun
                  ? lang === 'hi'
                    ? 'पहली बार मेन एडमिन पैनल सुरक्षित करने के लिए एक पासकोड चुनें।'
                    : 'Claim your Main Admin Console by choosing a master passcode.'
                  : loginMode === 'shop_owner'
                  ? lang === 'hi'
                    ? 'अपनी शॉप चुनें और शॉप ओनर पासवर्ड से लॉगिन करें।'
                    : 'Select your shop branch and sign in with your Shop Owner password.'
                  : lang === 'hi'
                  ? 'सभी शॉप्स, कमीशन व पूरे सिस्टम कंट्रोल के लिए लॉगिन करें।'
                  : 'Full access to all branches, commissions, rates & platform settings.'}
              </p>
            </div>
          </div>

          {!isFirstRun && authShops.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100">
              <button
                type="button"
                onClick={() => {
                  setLoginMode('super_admin');
                  setAuthError('');
                }}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  loginMode === 'super_admin'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lang === 'hi' ? 'मेन एडमिन' : 'Main Admin'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginMode('shop_owner');
                  if (!loginShopId && authShops[0]) setLoginShopId(authShops[0].id);
                  setAuthError('');
                }}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  loginMode === 'shop_owner'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lang === 'hi' ? 'शॉप ओनर' : 'Shop Owner'}
              </button>
            </div>
          )}

          {authError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {authError}
            </div>
          )}

          {!isFirstRun && loginMode === 'shop_owner' && (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                {lang === 'hi' ? 'अपनी शॉप चुनें' : 'Select Your Shop'}
              </label>
              <select
                value={selectedLoginShop?.id || ''}
                onChange={(e) => {
                  setLoginShopId(e.target.value);
                  setAuthError('');
                }}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {authShops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.shopName} ({s.slug})
                  </option>
                ))}
              </select>
              {selectedLoginShop && !selectedLoginShop.ownerPasswordConfigured && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                  {lang === 'hi'
                    ? 'इस शॉप का ओनर पासवर्ड अभी सेट नहीं है। मेन एडमिन से Multi-Shop Manager में पासवर्ड सेट करवाएं।'
                    : 'Owner password is not configured yet for this shop. Ask Main Admin to set it in Multi-Shop Manager.'}
                </p>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              {loginMode === 'shop_owner' && !isFirstRun
                ? lang === 'hi'
                  ? 'शॉप ओनर पासवर्ड'
                  : 'Shop Owner Password'
                : t.adminPasscodeLabel}
            </label>
            <input
              type="password"
              required
              minLength={4}
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder={
                isFirstRun
                  ? 'Min 4 characters'
                  : loginMode === 'shop_owner'
                  ? 'Enter your shop password'
                  : 'Enter Main Admin passcode'
              }
              className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={
              authLoading ||
              (!isFirstRun &&
                loginMode === 'shop_owner' &&
                Boolean(selectedLoginShop && !selectedLoginShop.ownerPasswordConfigured))
            }
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            {authLoading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {isFirstRun
                ? t.adminSetupBtn
                : loginMode === 'shop_owner'
                ? lang === 'hi'
                  ? 'मेरी शॉप खोलें'
                  : 'Sign In to My Shop'
                : t.adminLoginBtn}
            </span>
          </button>

          {onExitAdminView && (
            <button
              type="button"
              onClick={onExitAdminView}
              className="w-full min-h-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
            >
              {lang === 'hi' ? '← कस्टमर व्यू पर वापस जाएं' : '← Back to Customer View'}
            </button>
          )}
        </form>
      </div>
    );
  }

  const isSuperAdmin = authRole === 'super_admin';

  const filteredJobs = filterAndSortJobs(jobs, {
    statusFilter: filterStatus,
    fileTypeFilter: filterFileType,
    sortBy,
    searchQuery,
  });

  const editingShop = shops.find((s) => s.id === editingShopId) || shops[0] || null;
  const ownerPerms = !isSuperAdmin ? shops[0]?.accessPermissions || editingShop?.accessPermissions || null : null;
  const subTabsList = (
    [
      'queue',
      'portal',
      ...(isSuperAdmin || ownerPerms?.digitalServices !== false ? (['services'] as const) : []),
      ...(isSuperAdmin || ownerPerms?.formAutomation === true ? (['automation'] as const) : []),
      ...(isSuperAdmin || ownerPerms?.analytics !== false ? (['stats'] as const) : []),
      'customers',
      'commission',
      ...(isSuperAdmin ? (['shops'] as const) : []),
      ...(isSuperAdmin || ownerPerms?.chatSystem !== false ? (['messages'] as const) : []),
      'settings',
      'clients',
      ...(isSuperAdmin || ownerPerms?.apiSettings === true ? (['integrations'] as const) : []),
    ] as const
  );

  return (
    <div className="space-y-6">
      <iframe ref={printFrameRef} title="admin-print-sheet" className="hidden" />

      {/* Top Admin Header & Sub-Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {isSuperAdmin
                ? lang === 'hi'
                  ? 'मेन एडमिन कंट्रोल पैनल'
                  : 'Main Admin Console'
                : shops[0]?.settings.shopName ||
                  authStatus.shopName ||
                  (lang === 'hi' ? 'शॉप ओनर पैनल' : 'Shop Owner Console')}
            </h1>
            <span
              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                isSuperAdmin
                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {isSuperAdmin
                ? lang === 'hi'
                  ? 'Main Admin · सभी शॉप्स'
                  : 'Main Admin · Full Control'
                : lang === 'hi'
                ? 'Shop Owner · केवल अपनी शॉप'
                : 'Shop Owner · Isolated Access'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {isSuperAdmin
              ? `${shops.length} ${lang === 'hi' ? 'शॉप / ब्रांच सक्रिय' : 'Active Branches'} · ${
                  lang === 'hi'
                    ? 'मल्टी-शॉप, कमीशन, ग्राहक व सभी सिस्टम कंट्रोल'
                    : 'All shops, commissions, customers & system controls'
                }`
              : `${shops[0]?.slug || scopedShopId || ''} · ${
                  lang === 'hi'
                    ? 'आपकी शॉप के ऑर्डर, ग्राहक, कमीशन हिसाब व प्रिंटर सेटिंग्स'
                    : 'Your shop queue, customers, commission ledger & printer settings'
                }`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
            {subTabsList.map((tabKey) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setActiveSubTab(tabKey)}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
                  activeSubTab === tabKey
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{t.adminTabs[tabKey]}</span>
                {tabKey === 'messages' && globalIncomingCall && (
                  <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                )}
              </button>
            ))}
          </div>

          {notifPerm === 'default' && (
            <button
              type="button"
              onClick={() => {
                ensureAudioUnlocked();
                playMessageTone('chime');
                if (typeof window !== 'undefined' && 'Notification' in window) {
                  void Notification.requestPermission()
                    .then((perm) => setNotifPerm(perm))
                    .catch(() => {});
                }
              }}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
              title={
                lang === 'hi'
                  ? 'कॉल आने पर आवाज़ व स्क्रीन नोटिफिकेशन चालू करें'
                  : 'Enable Call Ringtone & Desktop Alerts'
              }
            >
              <PhoneCall className="w-3.5 h-3.5 text-amber-700" />
              <span>{lang === 'hi' ? 'कॉल अलर्ट चालू करें' : 'Enable Call Alerts'}</span>
            </button>
          )}

          {onExitAdminView && (
            <button
              type="button"
              onClick={onExitAdminView}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Store className="w-3.5 h-3.5 text-blue-600" />
              <span>{lang === 'hi' ? 'कस्टमर व्यू' : 'Customer View'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setToken('');
              setAuthRole('super_admin');
              setScopedShopId(null);
              setJobs([]);
              setShops([]);
              setCustomers([]);
              setCommissionOverview(null);
              setStats(null);
              setSettings(null, false);
              settingsLoadedShopIdRef.current = '';
              commFormSyncedRef.current = false;
              setSelectedShopId('all');
              setEditingShopId('');
              setAuthStatus((prev) => (prev ? { ...prev, authenticated: false, role: undefined, shopId: null } : prev));
            }}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t.adminSignOut}</span>
          </button>
        </div>
      </div>

      {/* Online/Offline Runtime & Two-Way Sync Strip */}
      {(isOfflineMode || offlineOutboxCount > 0 || offlineSyncMsg) && (
        <div
          className={`rounded-xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
            isOfflineMode
              ? 'border-amber-300 bg-amber-50 text-amber-950'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {isOfflineMode ? (
              <CloudOff className="w-4 h-4 text-amber-700 shrink-0" />
            ) : (
              <Cloud className="w-4 h-4 text-emerald-700 shrink-0" />
            )}
            <span className="font-semibold">
              {isOfflineMode
                ? lang === 'hi'
                  ? 'ऑफलाइन मोड सक्रिय — स्थानीय प्रिंटर व सभी एडमिन कार्य उपलब्ध (ऑनलाइन होते ही ऑटो-सिंक)'
                  : 'Offline Mode Active — Local PC printing & settings cached for auto-sync'
                : offlineSyncMsg ||
                  (lang === 'hi'
                    ? `${offlineOutboxCount} ऑफलाइन बदलाव ऑनलाइन सिंक के लिए तैयार हैं`
                    : `${offlineOutboxCount} offline change(s) ready to sync`)}
            </span>
          </div>
          {offlineOutboxCount > 0 && (
            <button
              type="button"
              disabled={syncingOffline}
              onClick={() => void handleSyncOfflineNow(token)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              {syncingOffline ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>
                {lang === 'hi' ? `अभी सिंक करें (${offlineOutboxCount})` : `Sync Now (${offlineOutboxCount})`}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Auto-Print Yes / No Confirmation Modal */}
      {pendingAutoPrintConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                <Printer className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900">
                  {pendingAutoPrintConfirm.type === 'job'
                    ? lang === 'hi'
                      ? 'ऑटो-प्रिंट शुरू करें?'
                      : 'Confirm Auto-Print?'
                    : lang === 'hi'
                    ? 'ऑटो-प्रिंट मोड चालू करें?'
                    : 'Enable Auto-Print Mode?'}
                </h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  {pendingAutoPrintConfirm.type === 'job'
                    ? lang === 'hi'
                      ? 'क्या आप वाकई इस डॉक्यूमेंट को तुरंत प्रिंटर पर भेजना (प्रिंट करना) चाहते हैं?'
                      : 'Do you want to send this document to the assigned printer right now?'
                    : pendingAutoPrintConfirm.type === 'enable_browser_autoprint'
                    ? lang === 'hi'
                      ? 'चालू करने पर हर पेमेंट होते ही इस ब्राउज़र में प्रिंट डायलॉग अपने आप खुलेगा। जारी रखें?'
                      : 'Paid print jobs will automatically open the print dialog in this browser. Enable?'
                    : lang === 'hi'
                    ? 'चालू करने पर ग्राहक के पेमेंट करते ही डॉक्यूमेंट अपने आप प्रिंटर पर चला जाएगा। जारी रखें?'
                    : 'Jobs will automatically dispatch to the printer as soon as payment succeeds. Enable?'}
                </p>
              </div>
            </div>

            {pendingAutoPrintConfirm.type === 'job' && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{lang === 'hi' ? 'जॉब कोड:' : 'Job Code:'}</span>
                  <span className="font-mono font-bold text-slate-900">
                    {pendingAutoPrintConfirm.job.code}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{lang === 'hi' ? 'फाइल:' : 'File:'}</span>
                  <span className="font-semibold text-slate-900 truncate max-w-[230px]">
                    {pendingAutoPrintConfirm.job.originalFilename}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{lang === 'hi' ? 'प्रिंट विकल्प:' : 'Options:'}</span>
                  <span className="font-mono text-slate-800">
                    {pendingAutoPrintConfirm.job.options.colorMode === 'color' ? 'Color' : 'B&W'} ·{' '}
                    {pendingAutoPrintConfirm.job.printablePages}p × {pendingAutoPrintConfirm.job.options.copies}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{lang === 'hi' ? 'प्रिंटर:' : 'Printer:'}</span>
                  <span className="text-slate-800 truncate max-w-[230px]">
                    {pendingAutoPrintConfirm.job.assignedPrinter}
                  </span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPendingAutoPrintConfirm(null)}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {lang === 'hi' ? 'नहीं (No)' : 'No, Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const current = pendingAutoPrintConfirm;
                  setPendingAutoPrintConfirm(null);
                  if (current.type === 'job') {
                    void handleJobAction(current.job.id, 'print_now');
                  } else if (current.type === 'enable_browser_autoprint') {
                    setBrowserAutoPrintEnabled(true);
                    if (typeof window !== 'undefined') {
                      window.localStorage.setItem('printflow_admin_browser_autoprint', '1');
                    }
                  } else if (current.type === 'enable_auto_payment' && settings) {
                    setSettings({
                      ...settings,
                      payment: { ...settings.payment, autoPrintOnPayment: true },
                    });
                  }
                }}
                className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{lang === 'hi' ? 'हाँ, प्रिंट करें (Yes)' : 'Yes, Proceed'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab 1: Queue & Spooler */}
      {activeSubTab === 'queue' && (
        <div className="space-y-6">
          {stats && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'कुल आय (Paid)' : 'Verified Revenue'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  ₹{stats.totalRevenue.toFixed(2)}
                </p>
                {(stats.totalCommission ?? 0) > 0 && (
                  <p className="mt-1 text-[11px] font-mono tabular-nums text-blue-700">
                    {lang === 'hi' ? 'कमीशन' : 'Comm'}: ₹{(stats.totalCommission ?? 0).toFixed(2)} ·{' '}
                    {lang === 'hi' ? 'नेट' : 'Net'}: ₹{(stats.totalShopNet ?? 0).toFixed(2)}
                  </p>
                )}
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'कुल प्रिंट जॉब्स' : 'Total Jobs'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {stats.totalJobs}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'प्रिंट हुए पेज' : 'Pages Printed'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {stats.totalPagesPrinted}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'वाट्सअप ऑर्डर्स' : 'WhatsApp Orders'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  {stats.whatsappJobs}
                </p>
              </div>
            </div>
          )}

          {/* Live Counter PC Agent & Network Printer Status Strip */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {shops.map((s) => (
                <div
                  key={s.id}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${
                    s.pcAgentOnline
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      s.pcAgentOnline ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                    }`}
                  />
                  <Monitor className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-semibold">{s.settings.shopName}:</span>
                  <span>
                    {s.pcAgentOnline
                      ? `LIVE (${s.agentDeviceName || 'Counter PC'})`
                      : lang === 'hi'
                      ? 'PC ऑफलाइन'
                      : 'PC Offline'}
                  </span>
                  {s.settings.printers.ippEndpoint && (
                    <span className="font-mono text-[11px] text-blue-700 border-l border-current/20 pl-2">
                      {s.settings.printers.ippEndpoint}
                    </span>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() => setActiveSubTab('clients')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                <Laptop className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'Admin PC सॉफ्टवेयर' : 'Admin PC Software'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const next = !paySoundEnabled;
                  setPaySoundEnabled(next);
                  paySoundEnabledRef.current = next;
                  if (typeof window !== 'undefined') {
                    window.localStorage.setItem('printflow_admin_pay_sound', next ? '1' : '0');
                  }
                  if (next) playPaymentChime();
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  paySoundEnabled
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {paySoundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>
                  {paySoundEnabled
                    ? lang === 'hi'
                      ? 'पेमेंट अलर्ट: ON'
                      : 'Pay Alert: ON'
                    : lang === 'hi'
                    ? 'पेमेंट अलर्ट: Muted'
                    : 'Pay Alert: Muted'}
                </span>
              </button>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer select-none whitespace-nowrap shrink-0">
                <input
                  type="checkbox"
                  checked={browserAutoPrintEnabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    if (checked) {
                      setPendingAutoPrintConfirm({ type: 'enable_browser_autoprint' });
                    } else {
                      setBrowserAutoPrintEnabled(false);
                      if (typeof window !== 'undefined') {
                        window.localStorage.setItem('printflow_admin_browser_autoprint', '0');
                      }
                    }
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>
                  {lang === 'hi'
                    ? 'इस काउंटर ब्राउज़र में ऑटो-प्रिंट चालू करें'
                    : 'Auto-Print Paid Jobs in This Browser'}
                </span>
              </label>
            </div>
          </div>

          {paymentToast && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-emerald-950">
                      {lang === 'hi' ? 'शॉप पर नया पेमेंट प्राप्त हुआ!' : 'New Shop Payment Received!'}
                    </span>
                    <span className="text-sm font-bold font-mono tabular-nums text-emerald-800">
                      ₹{paymentToast.amount.toFixed(2)}
                    </span>
                    <span className="text-xs font-mono text-emerald-700">
                      {paymentToast.code}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-900 mt-0.5">
                    {paymentToast.customerName} · {paymentToast.originalFilename} ·{' '}
                    <span className="uppercase font-semibold">{paymentToast.method.replace('_', ' ')}</span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setMonitoredJobId(paymentToast.id)}
                  className="min-h-[34px] rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {lang === 'hi' ? 'प्रिंट स्टेटस देखें' : 'Track Print'}
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentToast(null)}
                  aria-label="Dismiss payment notification"
                  className="min-h-[34px] inline-flex items-center justify-center rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Live Print Status Monitor (2s /api/print-status/{jobId} poll) */}
          {(() => {
            const activeMonitorJob =
              (monitoredJobId ? jobs.find((j) => j.id === monitoredJobId) : null) ||
              jobs.find(
                (j) =>
                  j.paymentStatus === 'paid' &&
                  j.printStatus !== 'completed' &&
                  j.printStatus !== 'cancelled' &&
                  j.id !== dismissedAutoMonitorId
              ) ||
              null;
            if (!activeMonitorJob) return null;
            const monitorShop = shops.find((s) => s.id === activeMonitorJob.shopId);
            return (
              <div className="space-y-3">
                <PrintStatus
                  jobId={activeMonitorJob.id}
                  lang={lang}
                  initialJob={activeMonitorJob}
                  pcAgentOnlineFallback={Boolean(monitorShop?.pcAgentOnline)}
                  agentDeviceNameFallback={monitorShop?.agentDeviceName || null}
                  ippEndpointConfigured={Boolean(monitorShop?.settings.printers.ippEndpoint)}
                  ippEndpointPreview={monitorShop?.settings.printers.ippEndpoint || ''}
                  onStatusUpdate={(updatedJob) => {
                    setJobs((prev) => prev.map((j) => (j.id === updatedJob.id ? updatedJob : j)));
                  }}
                  onClose={() => {
                    setMonitoredJobId(null);
                    setDismissedAutoMonitorId(activeMonitorJob.id);
                  }}
                />
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-semibold text-slate-700">
                    {lang === 'hi'
                      ? `एडमिन / शॉप ओनर कंट्रोल (${activeMonitorJob.code}):`
                      : `Shop Owner / Admin Status Controls (${activeMonitorJob.code}):`}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={updatingJobId === activeMonitorJob.id || activeMonitorJob.printStatus === 'queued'}
                      onClick={() =>
                        void handleJobAction(activeMonitorJob.id, 'set_status', { status: 'queued' })
                      }
                      className="min-h-[34px] rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer disabled:opacity-45"
                    >
                      {lang === 'hi' ? 'कतार में भेजें (Queued)' : 'Set Queued'}
                    </button>
                    <button
                      type="button"
                      disabled={updatingJobId === activeMonitorJob.id || activeMonitorJob.printStatus === 'printing'}
                      onClick={() =>
                        void handleJobAction(activeMonitorJob.id, 'set_status', { status: 'printing' })
                      }
                      className="min-h-[34px] rounded-lg border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer disabled:opacity-45"
                    >
                      {lang === 'hi' ? 'प्रिंटिंग (Printing)' : 'Set Printing'}
                    </button>
                    <button
                      type="button"
                      disabled={updatingJobId === activeMonitorJob.id || activeMonitorJob.printStatus === 'completed'}
                      onClick={() =>
                        void handleJobAction(activeMonitorJob.id, 'set_status', { status: 'completed' })
                      }
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-45"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? 'प्रिंट पूरा करें (Complete)' : 'Mark Completed'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={updatingJobId === activeMonitorJob.id || activeMonitorJob.printStatus === 'error'}
                      onClick={() =>
                        void handleJobAction(activeMonitorJob.id, 'set_status', { status: 'error' })
                      }
                      className="min-h-[34px] rounded-lg border border-red-200 bg-red-50 px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer disabled:opacity-45"
                    >
                      {lang === 'hi' ? 'त्रुटि (Error)' : 'Mark Error'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {isSuperAdmin && shops.length > 1 && (
                  <select
                    value={selectedShopId}
                    onChange={(e) => setSelectedShopId(e.target.value)}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                  >
                    <option value="all">{lang === 'hi' ? 'सभी शॉप्स' : 'All Shops'}</option>
                    {shops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.settings.shopName}
                      </option>
                    ))}
                  </select>
                )}

                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
                  {([
                    { id: 'all', label: lang === 'hi' ? 'सभी' : 'All' },
                    { id: 'pending', label: lang === 'hi' ? 'पेंडिंग' : 'Pending' },
                    { id: 'printing', label: lang === 'hi' ? 'प्रिंटिंग' : 'Printing' },
                    { id: 'completed', label: lang === 'hi' ? 'पूर्ण' : 'Completed' },
                    { id: 'delivery', label: lang === 'hi' ? 'डिलीवरी' : 'Delivery' },
                    { id: 'whatsapp', label: 'WhatsApp' },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFilterStatus(f.id)}
                      className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        filterStatus === f.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
                  {([
                    { id: 'all', label: lang === 'hi' ? 'सभी फाइलें' : 'All Files' },
                    { id: 'pdf', label: 'PDF' },
                    { id: 'image', label: lang === 'hi' ? 'इमेज' : 'Image' },
                    { id: 'word', label: 'Word' },
                  ] as const).map((ft) => (
                    <button
                      key={ft.id}
                      type="button"
                      onClick={() => setFilterFileType(ft.id)}
                      className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        filterFileType === ft.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {ft.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as JobSortBy)}
                  aria-label={lang === 'hi' ? 'क्रमबद्ध करें' : 'Sort Print Jobs'}
                  className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                >
                  <option value="newest">{lang === 'hi' ? 'नवीनतम पहले' : 'Sort: Newest'}</option>
                  <option value="status">{lang === 'hi' ? 'स्थिति (Pending → Completed)' : 'Sort: Status'}</option>
                  <option value="fileType">{lang === 'hi' ? 'फाइल प्रकार (PDF → Image → Word)' : 'Sort: File Type'}</option>
                </select>
                <div className="relative flex-1 sm:w-56">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={lang === 'hi' ? 'कोड, शॉप, फाइल खोजें' : 'Search code, shop, file'}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void fetchAdminData(token, selectedShopId)}
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  aria-label="Refresh Queue"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            </div>

            {jobs.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">{t.emptyQueue}</div>
            ) : filteredJobs.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm text-slate-500">
                  {lang === 'hi'
                    ? 'चुने गए फ़िल्टर में कोई प्रिंट जॉब नहीं मिली।'
                    : 'No print jobs match your selected filters.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setFilterStatus('all');
                    setFilterFileType('all');
                    setSortBy('newest');
                    setSearchQuery('');
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  {lang === 'hi' ? 'फ़िल्टर रीसेट करें' : 'Reset Filters'}
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                      <th className="py-2.5 pr-3">Code / Shop</th>
                      <th className="py-2.5 pr-3">Customer / Source</th>
                      <th className="py-2.5 pr-3">Document &amp; Specs</th>
                      <th className="py-2.5 pr-3 text-right">Amount</th>
                      <th className="py-2.5 pr-3">Status</th>
                      <th className="py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredJobs.map((job) => {
                      const cat = getJobFileCategory(job);
                      const catLabel =
                        cat === 'pdf'
                          ? 'PDF'
                          : cat === 'image'
                          ? 'Image'
                          : cat === 'word'
                          ? 'Word'
                          : job.fileExtension.replace('.', '').toUpperCase() || 'File';
                      const isDelivery = job.fulfillmentMode === 'delivery';
                      const delStatus: DeliveryStatus = job.deliveryStatus || 'pending';
                      const jobShop = shops.find((s) => s.id === job.shopId);
                      const shopLoc = jobShop?.settings.delivery?.shopLocation || settings?.delivery?.shopLocation || null;
                      const isDeliveryExpanded = expandedDeliveryJobId === job.id && isDelivery;
                      const isRiderLive = activeRiderJobId === job.id;

                      return (
                      <React.Fragment key={job.id}>
                      <tr className="hover:bg-slate-50/80">
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <div className="font-mono font-bold tabular-nums text-slate-900">
                            {job.code} · PIN {job.pin}
                          </div>
                          <div className="text-[11px] text-blue-700 font-medium">
                            {job.shopName}
                            {job.batchCode ? ` · Batch ${job.batchCode}` : ''}
                          </div>
                          {isDelivery && (
                            <span className="mt-1 inline-flex items-center gap-1 rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800">
                              <Truck className="w-2.5 h-2.5" />
                              <span>HOME DELIVERY</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <div className="font-medium text-slate-900">{job.customerName}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {job.source} {job.customerPhone ? `· ${job.customerPhone}` : ''}
                          </div>
                          {isDelivery && job.deliveryAddress && (
                            <div
                              className="mt-0.5 text-[11px] text-indigo-700 max-w-[190px] truncate"
                              title={[job.deliveryAddress.addressLine1, job.deliveryAddress.addressLine2, job.deliveryAddress.city].filter(Boolean).join(', ')}
                            >
                              {job.deliveryAddress.pincode ? `${job.deliveryAddress.pincode} · ` : ''}
                              {job.deliveryAddress.addressLine1}
                            </div>
                          )}
                        </td>
                        <td className="py-3 pr-3 max-w-[235px]">
                          <div className="font-medium text-slate-900 truncate">{job.originalFilename}</div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {catLabel} · {job.options.colorMode === 'color' ? 'Color' : 'B&W'} · {job.options.paperSize} ·{' '}
                            {job.options.sides} · {job.printablePages}p × {job.options.copies}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                            <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-700">
                              {getPaperTypeLabel(job.options.paperType, lang)}
                            </span>
                            {job.options.isPhotoSheet && (job.options.photoCount || 0) > 0 && (
                              <span
                                className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-bold text-indigo-800"
                                title={job.options.photoSheetSummary || ''}
                              >
                                {job.options.photoCount} {lang === 'hi' ? 'फोटो' : 'photos'}
                              </span>
                            )}
                            {job.printerProfile && (
                              <span
                                className={`rounded border px-1.5 py-0.5 font-semibold ${
                                  job.printerProfile === 'high_photo_glossy'
                                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                                    : job.printerProfile === 'standard_color'
                                    ? 'border-blue-200 bg-blue-50 text-blue-800'
                                    : 'border-slate-200 bg-slate-100 text-slate-700'
                                }`}
                              >
                                {getPrinterProfileLabel(job.printerProfile, lang)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900">
                            {job.paymentMethod === 'admin_free'
                              ? '₹0.00 (Free)'
                              : `₹${job.pricingBreakdown.totalAmount.toFixed(2)}`}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {job.paymentStatus === 'paid'
                              ? job.paymentMethod === 'admin_free'
                                ? 'Shop Portal Print'
                                : job.paymentMethod === 'loyalty_points'
                                ? `Paid (${job.loyaltyPointsRedeemed || ''} pts)`
                                : job.paymentMethod === 'cod'
                                ? 'COD Collected'
                                : `Paid (${job.utrNumber || 'UPI'})`
                              : job.paymentMethod === 'cod'
                              ? 'COD Cash Due'
                              : 'Unpaid'}
                          </div>
                          {job.paymentStatus === 'paid' && (job.commissionAmount ?? 0) > 0 && (
                            <div className="text-[10px] text-blue-700">
                              Comm: ₹{(job.commissionAmount ?? 0).toFixed(2)} · Net: ₹
                              {(job.shopNetAmount ?? 0).toFixed(2)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 pr-3 max-w-[250px]">
                          <div className="inline-flex items-center gap-1.5">
                            {(job.printStatus === 'error' ||
                              job.dispatchStage === 'not_sent_pc_offline' ||
                              job.dispatchStage === 'dispatch_failed') && (
                              <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                            )}
                            <span
                              className={`font-semibold ${
                                job.printStatus === 'completed'
                                  ? 'text-emerald-700'
                                  : job.printStatus === 'printing'
                                  ? 'text-blue-700'
                                  : job.printStatus === 'error' ||
                                    job.printStatus === 'cancelled' ||
                                    job.dispatchStage === 'not_sent_pc_offline' ||
                                    job.dispatchStage === 'dispatch_failed'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {getStatusLabel(job.printStatus, lang)}
                            </span>
                          </div>
                          {job.photoApprovalStatus === 'pending_approval' && (
                            <div className="mt-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-900">
                              {lang === 'hi'
                                ? 'फोटो प्रिंट के लिए एडमिन अप्रूवल बाकी है'
                                : 'Needs Admin Approval before Photo Print'}
                            </div>
                          )}
                          {job.photoApprovalStatus === 'approved' && (
                            <div className="mt-0.5 text-[10px] font-semibold text-emerald-700">
                              ✓ {lang === 'hi' ? 'फोटो प्रिंट अप्रूव्ड' : 'Photo Print Approved'}
                            </div>
                          )}
                          {job.photoApprovalStatus === 'rejected' && (
                            <div className="mt-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-800">
                              {lang === 'hi' ? 'फोटो प्रिंट अस्वीकृत' : 'Photo Print Rejected'}
                              {job.photoApprovalNote ? `: ${job.photoApprovalNote}` : ''}
                            </div>
                          )}
                          {job.blankApprovalStatus === 'pending_approval' && (
                            <div
                              className="mt-1 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-900"
                              title={job.blankPageCheck?.summary || ''}
                            >
                              {lang === 'hi'
                                ? '⚠ AI अलर्ट: खाली/काला/सिंगल-कलर पेज — अप्रूवल के बाद प्रिंट होगा'
                                : '⚠ AI Alert: Blank/Black/Solid Page — Approve to Print'}
                              {job.blankPageCheck?.flaggedPages && job.blankPageCheck.flaggedPages.length > 0 && (
                                <span className="block font-normal text-rose-800">
                                  Pg: {job.blankPageCheck.flaggedPages.join(', ')}
                                  {job.blankPageCheck.dominantColorHex ? ` (${job.blankPageCheck.dominantColorHex})` : ''}
                                </span>
                              )}
                            </div>
                          )}
                          {job.blankApprovalStatus === 'approved' && job.blankPageCheck?.isBlankOrSolidColor && (
                            <div className="mt-0.5 text-[10px] font-semibold text-emerald-700">
                              ✓ {lang === 'hi' ? 'ब्लैंक/सॉलिड पेज अप्रूव्ड' : 'Blank/Solid Page Approved'}
                            </div>
                          )}
                          {job.blankApprovalStatus === 'rejected' && (
                            <div className="mt-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-800">
                              {lang === 'hi' ? 'ब्लैंक/सॉलिड पेज अस्वीकृत' : 'Blank/Solid Page Rejected'}
                              {job.blankApprovalNote ? `: ${job.blankApprovalNote}` : ''}
                            </div>
                          )}
                          {(job.dispatchStage || job.dispatchMessage || job.lastPrinterError) && (
                            <div
                              className={`mt-0.5 text-[11px] truncate ${
                                job.dispatchStage === 'not_sent_pc_offline' ||
                                job.dispatchStage === 'dispatch_failed' ||
                                job.printStatus === 'error'
                                  ? 'text-red-700 font-medium'
                                  : job.dispatchStage === 'sent_to_pc' || job.dispatchStage === 'printing_on_network'
                                  ? 'text-blue-700 font-medium'
                                  : 'text-slate-500'
                              }`}
                              title={job.dispatchMessage || job.lastPrinterError || ''}
                            >
                              {getDispatchStageLabel(job.dispatchStage, lang) || job.dispatchMessage}
                            </div>
                          )}
                          {job.lastPrinterError && (
                            <div className="text-[10px] font-mono text-red-600 truncate" title={job.lastPrinterError}>
                              {job.lastPrinterError}
                            </div>
                          )}
                          <div className="mt-1.5">
                            <select
                              aria-label={
                                lang === 'hi' ? 'प्रिंट स्टेटस बदलें' : 'Change print status'
                              }
                              disabled={updatingJobId === job.id}
                              value={job.printStatus}
                              onChange={(e) => {
                                const next = e.target.value as PrintJob['printStatus'];
                                if (next !== job.printStatus && next !== 'awaiting_payment') {
                                  void handleJobAction(job.id, 'set_status', { status: next });
                                }
                              }}
                              className="w-full max-w-[175px] rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800 focus:border-blue-600 focus:outline-none disabled:opacity-50 cursor-pointer"
                            >
                              {job.printStatus === 'awaiting_payment' && (
                                <option value="awaiting_payment" disabled>
                                  {lang === 'hi' ? 'पेमेंट बाकी (Awaiting Pay)' : 'Awaiting Payment'}
                                </option>
                              )}
                              <option value="queued">
                                {lang === 'hi' ? 'प्रिंट कतार (Queued)' : 'Queued'}
                              </option>
                              <option value="printing">
                                {lang === 'hi' ? 'प्रिंट हो रहा (Printing)' : 'Printing'}
                              </option>
                              <option value="completed">
                                {lang === 'hi' ? 'प्रिंट पूरा (Completed)' : 'Completed'}
                              </option>
                              <option value="error">
                                {lang === 'hi' ? 'त्रुटि (Error)' : 'Error'}
                              </option>
                              <option value="cancelled">
                                {lang === 'hi' ? 'रद्द (Cancelled)' : 'Cancelled'}
                              </option>
                            </select>
                          </div>
                          {isDelivery && (
                            <div className="mt-1.5 space-y-1">
                              <div className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded px-1.5 py-0.5">
                                <Package className="w-2.5 h-2.5" />
                                <span>{getDeliveryStatusLabel(delStatus, lang)}</span>
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {(['printed', 'packed', 'shipped', 'delivered'] as const).map((st) => (
                                  <button
                                    key={st}
                                    type="button"
                                    disabled={updatingDeliveryJobId === job.id || delStatus === st}
                                    onClick={() => void handleDeliveryStatusChange(job.id, st)}
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border cursor-pointer disabled:opacity-50 ${
                                      delStatus === st
                                        ? 'border-indigo-600 bg-indigo-600 text-white'
                                        : 'border-slate-200 bg-white text-slate-700 hover:bg-indigo-50'
                                    }`}
                                  >
                                    {st === 'printed'
                                      ? lang === 'hi' ? 'प्रिंटेड' : 'Printed'
                                      : st === 'packed'
                                      ? lang === 'hi' ? 'पैक्ड' : 'Packed'
                                      : st === 'shipped'
                                      ? lang === 'hi' ? 'शिप्ड' : 'Shipped'
                                      : lang === 'hi' ? 'डिलीवर्ड' : 'Delivered'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {job.photoApprovalStatus === 'pending_approval' && (
                              <>
                                <button
                                  type="button"
                                  disabled={updatingJobId === job.id}
                                  onClick={() => void handleJobAction(job.id, 'approve_photo')}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-600 bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>{lang === 'hi' ? 'अप्रूव व प्रिंट' : 'Approve & Print'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={updatingJobId === job.id}
                                  onClick={() =>
                                    void handleJobAction(job.id, 'reject_photo', {
                                      note:
                                        lang === 'hi'
                                          ? 'एडमिन द्वारा फोटो प्रिंट अस्वीकृत'
                                          : 'Rejected by Shop Admin',
                                    })
                                  }
                                  className="rounded border border-red-200 bg-red-50 px-2 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer disabled:opacity-50"
                                >
                                  {lang === 'hi' ? 'अस्वीकार' : 'Reject'}
                                </button>
                              </>
                            )}
                            {job.blankApprovalStatus === 'pending_approval' && (
                              <>
                                <button
                                  type="button"
                                  disabled={updatingJobId === job.id}
                                  onClick={() => void handleJobAction(job.id, 'approve_blank')}
                                  className="inline-flex items-center gap-1 rounded border border-rose-600 bg-rose-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>{lang === 'hi' ? 'ब्लैंक अप्रूव व प्रिंट' : 'Approve Blank Print'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={updatingJobId === job.id}
                                  onClick={() =>
                                    void handleJobAction(job.id, 'reject_blank', {
                                      note:
                                        lang === 'hi'
                                          ? 'खाली/काला पेज एडमिन द्वारा अस्वीकृत'
                                          : 'Blank/solid page rejected by Admin',
                                    })
                                  }
                                  className="rounded border border-red-200 bg-red-50 px-2 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer disabled:opacity-50"
                                >
                                  {lang === 'hi' ? 'अस्वीकार' : 'Reject'}
                                </button>
                              </>
                            )}
                            {job.deviceId && (isSuperAdmin || ownerPerms?.chatSystem !== false) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setChatJumpTarget({
                                    channel: 'shop_customer',
                                    shopId: job.shopId,
                                    deviceId: job.deviceId,
                                  });
                                  setActiveSubTab('messages');
                                }}
                                className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-1.5 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                                title={lang === 'hi' ? 'इस ग्राहक डिवाइस पर मैसेज / कॉल करें' : 'Message / Call Customer Device'}
                              >
                                <MessageSquare className="w-3 h-3" />
                                <span>{lang === 'hi' ? 'मैसेज' : 'Chat'}</span>
                              </button>
                            )}
                            {isDelivery && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedDeliveryJobId((prev) => (prev === job.id ? null : job.id))
                                }
                                className={`inline-flex items-center gap-1 rounded border px-2 py-1.5 text-[11px] font-semibold cursor-pointer ${
                                  isDeliveryExpanded || isRiderLive
                                    ? 'border-indigo-600 bg-indigo-600 text-white'
                                    : 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                                }`}
                                title={lang === 'hi' ? 'डिलीवरी मैप व राइडर GPS' : 'Delivery Map & Live Rider GPS'}
                              >
                                <MapPin className="w-3 h-3" />
                                <span>{isRiderLive ? 'GPS LIVE' : 'Map'}</span>
                              </button>
                            )}
                            {job.paymentStatus !== 'paid' && job.printStatus !== 'cancelled' && (
                              <button
                                type="button"
                                disabled={updatingJobId === job.id}
                                onClick={() => void handleJobAction(job.id, 'mark_paid')}
                                className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
                              >
                                {job.paymentMethod === 'cod' ? 'Collect COD' : 'Mark Paid'}
                              </button>
                            )}
                            {(job.printStatus === 'queued' ||
                              job.printStatus === 'printing' ||
                              job.printStatus === 'error') &&
                              job.photoApprovalStatus !== 'pending_approval' &&
                              job.blankApprovalStatus !== 'pending_approval' && (
                              <button
                                type="button"
                                disabled={updatingJobId === job.id}
                                onClick={() =>
                                  void handleJobAction(job.id, 'set_status', {
                                    status: 'completed',
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-emerald-600 bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                                title={
                                  lang === 'hi'
                                    ? 'प्रिंट पूरा (Completed) मार्क करें'
                                    : 'Mark Print Completed'
                                }
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{lang === 'hi' ? 'पूरा करें' : 'Complete'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={
                                updatingJobId === job.id ||
                                job.photoApprovalStatus === 'pending_approval' ||
                                job.photoApprovalStatus === 'rejected' ||
                                job.blankApprovalStatus === 'pending_approval' ||
                                job.blankApprovalStatus === 'rejected'
                              }
                              onClick={() => setPendingAutoPrintConfirm({ type: 'job', job })}
                              className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer disabled:opacity-50"
                            >
                              Auto-Print
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDismissedAutoMonitorId(null);
                                setMonitoredJobId((prev) => (prev === job.id ? null : job.id));
                              }}
                              className={`rounded border p-1.5 cursor-pointer ${
                                monitoredJobId === job.id
                                  ? 'border-blue-400 bg-blue-100 text-blue-800'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                              }`}
                              title={lang === 'hi' ? 'लाइव स्टेटस मॉनिटर (2s)' : 'Live Print Status (2s)'}
                            >
                              <Activity className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => triggerBrowserPrint(job.id)}
                              className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 cursor-pointer"
                              title="Browser Print"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            <a
                              href={apiUrl(`/api/jobs/${job.id}/file?forPrint=1&download=1`)}
                              className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                              title="Download"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                            {job.printStatus !== 'cancelled' && job.printStatus !== 'completed' && (
                              <button
                                type="button"
                                onClick={() => void handleJobAction(job.id, 'cancel')}
                                className="rounded border border-slate-200 bg-white p-1.5 text-amber-700 hover:bg-amber-50 cursor-pointer"
                                title="Cancel"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteJob(job.id)}
                              className="rounded border border-slate-200 bg-white p-1.5 text-red-700 hover:bg-red-50 cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isDeliveryExpanded && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={6} className="p-4">
                            <div className="rounded-xl border border-indigo-200 bg-white p-4 space-y-3">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="space-y-1 text-xs">
                                  <p className="font-bold text-slate-900 flex items-center gap-1.5">
                                    <Truck className="w-4 h-4 text-indigo-600" />
                                    <span>
                                      {lang === 'hi' ? 'होम डिलीवरी पता व लाइव राइडर ट्रैकिंग' : 'Home Delivery Address & Live Rider Tracking'}
                                    </span>
                                  </p>
                                  {job.deliveryAddress ? (
                                    <p className="text-slate-700">
                                      <strong>{job.deliveryAddress.fullName || job.customerName}</strong> ({job.deliveryAddress.phone || job.customerPhone}) — {[job.deliveryAddress.addressLine1, job.deliveryAddress.addressLine2].filter(Boolean).join(', ')}
                                      {job.deliveryAddress.landmark ? `, Near ${job.deliveryAddress.landmark}` : ''}
                                      {job.deliveryAddress.city ? `, ${job.deliveryAddress.city}` : ''}
                                      {job.deliveryAddress.pincode ? ` - ${job.deliveryAddress.pincode}` : ''}
                                    </p>
                                  ) : (
                                    <p className="text-slate-500">Address not available</p>
                                  )}
                                  {typeof job.deliveryAddress?.lat === 'number' &&
                                    Number.isFinite(job.deliveryAddress.lat) &&
                                    typeof job.deliveryAddress?.lng === 'number' &&
                                    Number.isFinite(job.deliveryAddress.lng) && (
                                    <p className="font-mono text-[11px] text-indigo-700">
                                      Customer GPS: {job.deliveryAddress.lat.toFixed(5)}, {job.deliveryAddress.lng.toFixed(5)}
                                    </p>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  {job.paymentMethod === 'cod' && job.paymentStatus !== 'paid' && (
                                    <button
                                      type="button"
                                      disabled={updatingDeliveryJobId === job.id}
                                      onClick={() => void handleDeliveryStatusChange(job.id, 'delivered', true)}
                                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                                    >
                                      {lang === 'hi' ? 'COD कैश मिला व डिलीवर' : 'Collect COD & Mark Delivered'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => pingRiderLocationNow(job.id)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                                  >
                                    <Navigation className="w-3.5 h-3.5 text-blue-600" />
                                    <span>{lang === 'hi' ? 'अभी GPS पिंग करें' : 'Ping GPS Now'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleRiderLiveTracking(job.id)}
                                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                                      isRiderLive
                                        ? 'bg-red-600 text-white hover:bg-red-700'
                                        : 'bg-indigo-600 text-white hover:bg-indigo-700'
                                    }`}
                                  >
                                    <Navigation className="w-3.5 h-3.5" />
                                    <span>
                                      {isRiderLive
                                        ? lang === 'hi' ? 'लाइव राइडर GPS रोकें' : 'Stop Live Rider GPS'
                                        : lang === 'hi' ? 'लाइव राइडर GPS शुरू करें' : 'Start Live Rider GPS'}
                                    </span>
                                  </button>
                                </div>
                              </div>
                              {riderGpsNotice && (
                                <p className="text-[11px] font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-1.5">
                                  {riderGpsNotice}
                                </p>
                              )}
                              <DeliveryLiveMap
                                mode="tracker"
                                lang={lang}
                                shopLocation={shopLoc}
                                customerLocation={
                                  typeof job.deliveryAddress?.lat === 'number' &&
                                  Number.isFinite(job.deliveryAddress.lat) &&
                                  typeof job.deliveryAddress?.lng === 'number' &&
                                  Number.isFinite(job.deliveryAddress.lng)
                                    ? {
                                        lat: job.deliveryAddress.lat,
                                        lng: job.deliveryAddress.lng,
                                        address: [job.deliveryAddress.addressLine1, job.deliveryAddress.city].filter(Boolean).join(', '),
                                      }
                                    : null
                                }
                                riderLocation={job.liveRiderLocation || null}
                                heightClass="h-[240px]"
                                showSearch={false}
                              />
                            </div>
                          </td>
                        </tr>
                      )}
                      </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 1b: Admin / Shop Owner Free Print Portal (Zero Payment) */}
      {activeSubTab === 'portal' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handlePortalFreePrint}
            className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Printer className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {lang === 'hi'
                      ? 'शॉप ओनर / एडमिन फ्री प्रिंट पोर्टल'
                      : 'Shop Owner / Admin Free Print Portal'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {lang === 'hi'
                      ? 'बिना किसी पेमेंट के काउंटर या शॉप से सीधे कोई भी PDF, फोटो या डॉक्यूमेंट प्रिंट करें।'
                      : 'Print any PDF, photo, or office document directly for your shop at ₹0.00 without payment.'}
                  </p>
                </div>
              </div>
              <span className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-bold font-mono text-emerald-800">
                ₹0.00 FREE PRINT
              </span>
            </div>

            {portalError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                {portalError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'hi' ? 'किस शॉप / प्रिंटर से प्रिंट करें' : 'Target Shop / Printer'}
                </label>
                {isSuperAdmin && shops.length > 1 ? (
                  <select
                    value={portalShopId || editingShopId || shops[0]?.id || ''}
                    onChange={(e) => setPortalShopId(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
                  >
                    {shops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.settings.shopName} ({s.pcAgentOnline ? 'PC LIVE' : 'Browser/Net'})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-slate-50 px-3 flex items-center text-sm font-semibold text-slate-900">
                    {shops[0]?.settings.shopName || 'Shop'} (
                    {shops[0]?.pcAgentOnline ? 'PC LIVE' : 'Browser/Net'})
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'hi' ? 'ग्राहक / संदर्भ नाम (वैकल्पिक)' : 'Customer / Reference Name'}
                </label>
                <input
                  type="text"
                  value={portalCustomerName}
                  onChange={(e) => setPortalCustomerName(e.target.value)}
                  placeholder={lang === 'hi' ? 'जैसे: Shop Counter Print' : 'e.g. Counter / Walk-in'}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900"
                />
              </div>
            </div>

            {/* Smart Document, Photo Collage & Camera Editing Toolbar */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900">
                  {lang === 'hi'
                    ? 'स्मार्ट फोटो व डॉक्यूमेंट स्टूडियो (फोटो खींचें / कोलाज / एडिट / पासपोर्ट / ID कार्ड)'
                    : 'Smart Photo & Document Studio (Camera / Collage / Edit / Passport / ID Card)'}
                </p>
                {portalDetectedPages > 1 && portalFile && (
                  <span className="rounded bg-blue-100 px-2 py-0.5 text-[11px] font-bold font-mono text-blue-800">
                    {portalDetectedPages} {lang === 'hi' ? 'पेज' : 'pages'}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {([
                  { mode: 'camera' as const, icon: Camera, label: lang === 'hi' ? 'कैमरा फोटो' : 'Camera Photo' },
                  { mode: 'collage' as const, icon: LayoutGrid, label: lang === 'hi' ? 'फोटो कोलाज' : 'Photo Collage' },
                  { mode: 'crop' as const, icon: Crop, label: lang === 'hi' ? 'क्रॉप व एडिट' : 'Crop & Edit' },
                  { mode: 'passport' as const, icon: UserSquare2, label: lang === 'hi' ? 'पासपोर्ट + अन्य फोटो' : 'Passport + Image (1 Page)' },
                  { mode: 'a4grid' as const, icon: Grid2x2, label: lang === 'hi' ? 'A4 फोटो ग्रिड' : 'Images / A4' },
                  { mode: 'idcard' as const, icon: IdCard, label: lang === 'hi' ? 'ID कार्ड 1-पेज' : 'ID Card 1-Page' },
                  { mode: 'unlock' as const, icon: FileKey2, label: lang === 'hi' ? 'PDF अनलॉक' : 'Unlock PDF' },
                ]).map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.mode}
                      type="button"
                      onClick={() => void openPortalDocumentStudio(tool.mode)}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:border-blue-400 hover:bg-blue-50 cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5 text-blue-600" />
                      <span>{tool.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {portalLockedPdf && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <p className="font-bold text-amber-950">
                      {lang === 'hi'
                        ? 'यह PDF पासवर्ड से सुरक्षित है — प्रिंट करने के लिए अनलॉक करें:'
                        : 'This PDF is password-protected — unlock to print:'}{' '}
                      <span className="font-mono">{portalLockedPdf.name}</span>
                    </p>
                    {portalPdfUnlockErr && (
                      <p className="mt-1 font-semibold text-red-700">{portalPdfUnlockErr}</p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[190px]">
                    <input
                      type={showPortalPdfPwd ? 'text' : 'password'}
                      value={portalPdfPwd}
                      onChange={(e) => setPortalPdfPwd(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleUnlockPortalPdf(e);
                        }
                      }}
                      placeholder={lang === 'hi' ? 'PDF पासवर्ड लिखें' : 'Enter PDF password'}
                      className="w-full min-h-[38px] rounded-lg border border-amber-300 bg-white px-3 pr-9 text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPortalPdfPwd((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 cursor-pointer"
                    >
                      {showPortalPdfPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={portalUnlocking}
                    onClick={(e) => void handleUnlockPortalPdf(e)}
                    className="min-h-[38px] rounded-lg bg-amber-700 px-3.5 text-xs font-semibold text-white hover:bg-amber-800 cursor-pointer disabled:opacity-50"
                  >
                    {portalUnlocking
                      ? portalUnlockProgress
                        ? `${portalUnlockProgress}...`
                        : 'Unlocking...'
                      : lang === 'hi'
                      ? 'अनलॉक करें'
                      : 'Unlock PDF'}
                  </button>
                </div>
              </div>
            )}

            <div>
              <input
                ref={portalFileInputRef}
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.txt,.csv"
                onChange={(e) => {
                  handlePortalMultiFilesAdd(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => portalFileInputRef.current?.click()}
                className="w-full rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 hover:bg-blue-50/40 hover:border-blue-400 p-5 text-center transition-colors cursor-pointer"
              >
                <Upload className="w-7 h-7 text-blue-600 mx-auto mb-2" />
                {portalBatchQueue.length > 0 ? (
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-slate-900">
                      {portalBatchQueue.length}{' '}
                      {lang === 'hi'
                        ? `फाइलें मल्टी-प्रिंट बैच में तैयार · कुल ${portalBatchQueue.reduce(
                            (s, it) => s + (it.detectedPages || 1) * Math.max(1, it.copies || 1),
                            0
                          )} पेज`
                        : `files queued · ${portalBatchQueue.reduce(
                            (s, it) => s + (it.detectedPages || 1) * Math.max(1, it.copies || 1),
                            0
                          )} total pages`}
                    </p>
                    <p className="text-xs text-slate-500">
                      {lang === 'hi'
                        ? 'और फाइलें जोड़ने के लिए क्लिक करें · फोटो, कलर व ब्लैक-एंड-व्हाइट अलग-अलग प्रिंटर पर ऑटो-रूट होंगी'
                        : 'Click to add more · Photo, Color & B&W files auto-route to their configured printers'}
                    </p>
                  </div>
                ) : portalFile ? (
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-slate-900 inline-flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-blue-600" />
                      <span>{portalFile.name}</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {(portalFile.size / 1024).toFixed(1)} KB · {portalDetectedPages}{' '}
                      {lang === 'hi' ? 'पेज' : 'page(s)'} ·{' '}
                      {lang === 'hi' ? 'और फाइलें जोड़ने के लिए क्लिक करें' : 'Click to replace or add more files'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-800">
                      {lang === 'hi'
                        ? '1 या कई फाइलें चुनें (Multi-File + Photo Printer Routing)'
                        : 'Choose 1 or Multiple Documents & Photos to Print'}
                    </p>
                    <p className="text-xs text-slate-500">
                      PDF, Word, Excel, PowerPoint, JPG, PNG supported — Photo / Color / B&amp;W auto-routed
                    </p>
                  </div>
                )}
              </button>
            </div>

            {portalBatchQueue.length > 0 && (() => {
              const batchRawPages = portalBatchQueue.reduce(
                (sum, it) => sum + Math.max(1, it.detectedPages || 1),
                0
              );
              const batchPrintPages = portalBatchQueue.reduce(
                (sum, it) => sum + Math.max(1, it.detectedPages || 1) * Math.max(1, it.copies || 1),
                0
              );
              const buildBatchPreviewItems = (): PreviewFileTarget[] =>
                portalBatchQueue.map((it, idx) => ({
                  id: `portal-batch-${idx}`,
                  filename: it.file.name,
                  file: it.file,
                  mimeType: it.file.type,
                  detectedPages: it.detectedPages || 1,
                  pageRange: 'all',
                  colorMode: it.colorMode,
                  paperSize: it.paperSize,
                  copies: it.copies,
                }));
              return (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold text-slate-900">
                      {lang === 'hi' ? 'मल्टी-फाइल कतार व प्रिंटर रूट:' : 'Batch Queue & Printer Routing:'}
                    </span>
                    <span className="ml-2 inline-flex items-center rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-900">
                      {lang === 'hi'
                        ? `कुल ${batchRawPages} मूल पेज · ${batchPrintPages} प्रिंट पेज`
                        : `${batchRawPages} PDF/doc pages · ${batchPrintPages} total print pages`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setPortalPreviewModal({
                          items: buildBatchPreviewItems(),
                          initialIndex: 0,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? 'प्रिंट प्रीव्यू' : 'Print Preview'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPortalBatchQueue([])}
                      className="text-red-600 font-semibold hover:underline cursor-pointer"
                    >
                      {lang === 'hi' ? 'सभी हटाएं' : 'Clear All'}
                    </button>
                  </div>
                </div>
                <div className="divide-y divide-slate-200 bg-white rounded-lg border border-slate-200">
                  {portalBatchQueue.map((item, idx) => {
                    const pShop = shops.find((s) => s.id === (portalShopId || editingShopId || shops[0]?.id));
                    const isImgFile = /\.(jpe?g|png|webp|bmp|gif)$/i.test(item.file.name) || item.file.type.startsWith('image/');
                    const isPhotoItem = item.isPhotoSheet || item.paperSize === 'Photo_4x6' || item.paperType === 'glossy' || (isImgFile && item.colorMode === 'color');
                    const routedPrinter =
                      isPhotoItem
                        ? pShop?.settings.printers.photoPrinterName ||
                          pShop?.settings.printers.colorPrinterName ||
                          'Photo Printer'
                        : item.colorMode === 'color'
                        ? pShop?.settings.printers.colorPrinterName || 'Color Printer'
                        : pShop?.settings.printers.bwPrinterName || 'B&W Printer';

                    return (
                      <div key={`${item.file.name}-${idx}`} className="p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-slate-900 truncate max-w-[210px]">
                            {item.file.name}{' '}
                            <span className="font-mono text-[11px] font-bold text-slate-600">
                              ({item.detectedPages || 1}p)
                            </span>
                          </p>
                          <p className="text-[11px] font-mono text-blue-700">
                            {routedPrinter} ·{' '}
                            {item.colorMode === 'bw'
                              ? 'Standard B&W'
                              : isPhotoItem
                              ? 'High Photo / Glossy'
                              : 'Standard Color'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setPortalPreviewModal({
                                items: buildBatchPreviewItems(),
                                initialIndex: idx,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-blue-50 hover:border-blue-300 cursor-pointer"
                            title={lang === 'hi' ? 'प्रिंट प्रीव्यू' : 'Print Preview'}
                          >
                            <Eye className="w-3 h-3 text-blue-600" />
                            <span>{lang === 'hi' ? 'प्रीव्यू' : 'Preview'}</span>
                          </button>
                          <select
                            value={item.colorMode}
                            onChange={(e) => {
                              const v = e.target.value as 'bw' | 'color';
                              setPortalBatchQueue((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, colorMode: v } : it))
                              );
                            }}
                            className="rounded border border-slate-300 px-1.5 py-1 bg-white"
                          >
                            <option value="bw">B&amp;W</option>
                            <option value="color">Color</option>
                          </select>
                          <select
                            value={item.paperSize}
                            onChange={(e) => {
                              const v = e.target.value as 'A4' | 'A3' | 'Letter' | 'Legal' | 'Photo_4x6';
                              setPortalBatchQueue((prev) =>
                                prev.map((it, i) =>
                                  i === idx
                                    ? {
                                        ...it,
                                        paperSize: v,
                                        paperType: v === 'Photo_4x6' ? 'glossy' : it.paperType,
                                      }
                                    : it
                                )
                              );
                            }}
                            className="rounded border border-slate-300 px-1.5 py-1 bg-white"
                          >
                            <option value="A4">A4</option>
                            <option value="A3">A3</option>
                            <option value="Photo_4x6">Photo 4×6</option>
                          </select>
                          <select
                            value={item.paperType || 'normal'}
                            onChange={(e) => {
                              const v = e.target.value as PaperType;
                              setPortalBatchQueue((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, paperType: v } : it))
                              );
                            }}
                            className="rounded border border-slate-300 px-1.5 py-1 bg-white"
                          >
                            <option value="normal">Normal</option>
                            <option value="gsm_80">80 GSM</option>
                            <option value="gsm_100">100 GSM</option>
                            <option value="glossy">Glossy</option>
                          </select>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={item.copies}
                            onChange={(e) => {
                              const c = Math.max(1, Number(e.target.value) || 1);
                              setPortalBatchQueue((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, copies: c } : it))
                              );
                            }}
                            className="w-12 rounded border border-slate-300 px-1.5 py-1 font-mono"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setPortalBatchQueue((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1 text-red-500 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              );
            })()}

            {portalFile && portalPreviewUrl && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800">
                    {lang === 'hi'
                      ? `प्रिंट प्रीव्यू (${portalDetectedPages} पेज)`
                      : `Document / Photo Preview (${portalDetectedPages}p)`}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setPortalPreviewModal({
                          items: [
                            {
                              id: 'portal-single',
                              filename: portalFile.name,
                              file: portalFile,
                              mimeType: portalFile.type,
                              detectedPages: portalDetectedPages,
                              pageRange: portalPageRange || 'all',
                              colorMode: portalColorMode,
                              paperSize: portalPaperSize,
                              copies: portalCopies,
                            },
                          ],
                          initialIndex: 0,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? 'फुल प्रिंट प्रीव्यू' : 'Full Print Preview'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePortalFileSelect(null)}
                      className="text-red-600 hover:underline font-semibold cursor-pointer"
                    >
                      {lang === 'hi' ? 'हटाएं' : 'Remove'}
                    </button>
                  </div>
                </div>
                {/\.(jpe?g|png|webp|bmp|gif)$/i.test(portalFile.name) ? (
                  <img
                    src={portalPreviewUrl}
                    alt={portalFile.name}
                    className={`max-h-56 mx-auto rounded-lg border border-slate-200 object-contain bg-white ${
                      portalColorMode === 'bw' ? 'grayscale contrast-110' : ''
                    }`}
                  />
                ) : /\.pdf$/i.test(portalFile.name) ? (
                  <iframe
                    src={portalPreviewUrl}
                    title={portalFile.name}
                    className="w-full h-56 rounded-lg border border-slate-200 bg-white"
                  />
                ) : (
                  <p className="text-xs text-slate-600 font-mono">
                    {portalFile.name} ({(portalFile.size / 1024).toFixed(1)} KB)
                  </p>
                )}
              </div>
            )}

            {portalPhotoMeta?.isPhotoSheet && (
              <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-900 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {lang === 'hi'
                    ? `फोटो शीट तैयार: ${portalPhotoMeta.photoCount} फोटो`
                    : `Photo Sheet Ready: ${portalPhotoMeta.photoCount} photos`}
                  {portalPhotoMeta.photoSheetSummary ? ` (${portalPhotoMeta.photoSheetSummary})` : ''}
                </span>
                <span className="font-mono text-[11px] font-bold text-indigo-700">
                  {portalColorMode === 'bw'
                    ? 'Standard B&W'
                    : portalPaperType === 'glossy' || portalPaperSize === 'Photo_4x6' || portalPhotoMeta.isPhotoSheet
                    ? 'High Photo / Glossy'
                    : 'Standard Color (Normal)'}
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t.colorMode}
                </label>
                <select
                  value={portalColorMode}
                  onChange={(e) => setPortalColorMode(e.target.value as 'bw' | 'color')}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
                >
                  <option value="bw">{t.bwLabel}</option>
                  <option value="color">{t.colorLabel}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t.paperSize}
                </label>
                <select
                  value={portalPaperSize}
                  onChange={(e) => {
                    const nextSize = e.target.value as 'A4' | 'A3' | 'Letter' | 'Legal' | 'Photo_4x6';
                    setPortalPaperSize(nextSize);
                    if (nextSize === 'Photo_4x6') setPortalPaperType('glossy');
                  }}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
                >
                  <option value="A4">A4</option>
                  <option value="A3">A3</option>
                  <option value="Letter">Letter</option>
                  <option value="Legal">Legal</option>
                  <option value="Photo_4x6">Photo 4×6</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {lang === 'hi' ? 'पेपर क्वालिटी' : 'Paper Quality'}
                </label>
                <select
                  value={portalPaperType}
                  onChange={(e) => setPortalPaperType(e.target.value as PaperType)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
                >
                  <option value="normal">{lang === 'hi' ? 'Normal (सामान्य)' : 'Normal Paper'}</option>
                  <option value="gsm_80">80 GSM</option>
                  <option value="gsm_100">100 GSM</option>
                  <option value="glossy">{lang === 'hi' ? 'Glossy (फोटो पेपर)' : 'Glossy Photo Paper'}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t.sides}
                </label>
                <select
                  value={portalSides}
                  onChange={(e) => setPortalSides(e.target.value as 'single' | 'double')}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
                >
                  <option value="single">{t.singleSide}</option>
                  <option value="double">{t.doubleSide}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t.copies}
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={portalCopies}
                  onChange={(e) => setPortalCopies(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t.pageRange}
                </label>
                <input
                  type="text"
                  value={portalPageRange}
                  onChange={(e) => setPortalPageRange(e.target.value)}
                  placeholder="all or 1-3,5"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs font-mono text-slate-900"
                />
                {portalDetectedPages > 1 && (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {(['all', '1', `1-${Math.min(5, portalDetectedPages)}`] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setPortalPageRange(preset)}
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-mono cursor-pointer ${
                          portalPageRange.trim().toLowerCase() === preset
                            ? 'border-blue-600 bg-blue-50 text-blue-800 font-bold'
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                    <span className="text-[10px] font-semibold text-blue-700 ml-auto tabular-nums">
                      {parsePageRangeNumbers(portalPageRange, portalDetectedPages).length}/{portalDetectedPages}p
                    </span>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t.orientation}
                </label>
                <select
                  value={portalOrientation}
                  onChange={(e) =>
                    setPortalOrientation(e.target.value as 'auto' | 'portrait' | 'landscape')
                  }
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
                >
                  <option value="auto">{t.orientAuto}</option>
                  <option value="portrait">{t.orientPortrait}</option>
                  <option value="landscape">{t.orientLandscape}</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {lang === 'hi' ? 'नोट (वैकल्पिक)' : 'Internal Note (Optional)'}
              </label>
              <input
                type="text"
                value={portalNotes}
                onChange={(e) => setPortalNotes(e.target.value)}
                placeholder={lang === 'hi' ? 'जैसे: ऑफिस कॉपी / काउंटर प्रिंट' : 'e.g. Office copy / Urgent'}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs text-slate-900"
              />
            </div>

            <button
              type="submit"
              disabled={portalSubmitting || (!portalFile && portalBatchQueue.length === 0)}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              {portalSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Printer className="w-4 h-4" />
              )}
              <span>
                {portalBatchQueue.length > 0
                  ? lang === 'hi'
                    ? `${portalBatchQueue.length} फाइलों का फ्री बैच प्रिंट भेजें (₹0.00)`
                    : `Dispatch Free Batch Print (${portalBatchQueue.length} files · ₹0.00)`
                  : lang === 'hi'
                  ? 'फ्री प्रिंट भेजें (बिना पेमेंट)'
                  : 'Dispatch Free Shop Print (No Payment)'}
              </span>
            </button>
          </form>

          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'hi' ? 'तुरंत प्रिंट स्टेटस' : 'Direct Print Dispatch Status'}
            </h3>
            {portalBatchResult ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900">
                  {lang === 'hi'
                    ? `बैच ${portalBatchResult.batch.batchCode} (${portalBatchResult.jobs.length} फाइलें) डिस्पैच हो गया!`
                    : `Batch ${portalBatchResult.batch.batchCode} (${portalBatchResult.jobs.length} files) dispatched!`}
                </div>
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {portalBatchResult.jobs.map((bj) => (
                    <div key={bj.id} className="p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 truncate max-w-[190px]">
                          {bj.originalFilename}
                        </span>
                        <span className="font-mono text-slate-700">{bj.code}</span>
                      </div>
                      <p className="text-[11px] font-mono text-blue-700">
                        {bj.assignedPrinter} · {getStatusLabel(bj.printStatus, lang)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : portalResultJob ? (
              <div className="space-y-4">
                {(() => {
                  const resShop = shops.find((s) => s.id === portalResultJob.shopId);
                  return (
                    <PrintStatus
                      jobId={portalResultJob.id}
                      lang={lang}
                      initialJob={portalResultJob}
                      pcAgentOnlineFallback={Boolean(resShop?.pcAgentOnline)}
                      agentDeviceNameFallback={resShop?.agentDeviceName || null}
                      ippEndpointConfigured={Boolean(resShop?.settings.printers.ippEndpoint)}
                      ippEndpointPreview={resShop?.settings.printers.ippEndpoint || ''}
                      onStatusUpdate={(updatedJob) => {
                        setPortalResultJob(updatedJob);
                        setJobs((prev) => prev.map((j) => (j.id === updatedJob.id ? updatedJob : j)));
                      }}
                    />
                  );
                })()}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => triggerBrowserPrint(portalResultJob.id)}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{lang === 'hi' ? 'ब्राउज़र से प्रिंट करें' : 'Browser Print'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingAutoPrintConfirm({ type: 'job', job: portalResultJob })}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>{lang === 'hi' ? 'ऑटो-प्रिंट भेजें' : 'Re-Dispatch'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-xs text-slate-600 space-y-2">
                <p className="font-semibold text-slate-800">
                  {lang === 'hi'
                    ? 'यह पोर्टल केवल शॉप ओनर / एडमिन के लिए है:'
                    : 'Shop Owner / Admin Counter Portal:'}
                </p>
                <ul className="list-disc pl-4 space-y-1 text-slate-600">
                  <li>
                    {lang === 'hi'
                      ? 'कोई पेमेंट या ग्राहक मोबाइल नंबर जरूरी नहीं (₹0.00)।'
                      : 'No customer payment or mobile number required (₹0.00).'}
                  </li>
                  <li>
                    {lang === 'hi'
                      ? 'फोटो, कलर PDF व B&W दस्तावेज़ एक साथ डालें — अलग प्रिंटर पर ऑटो-प्रिंट होंगे।'
                      : 'Upload photos, color PDFs & B&W docs together — each routes to its own printer.'}
                  </li>
                  <li>
                    {lang === 'hi'
                      ? 'कस्टम पेज रेंज (जैसे 1-2, 5) भी केवल वही पेज प्रिंट करेगा।'
                      : 'Custom PDF page ranges slice and print only your selected pages.'}
                  </li>
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 1c: Digital Services, Custom Form Builder, Service Requests & Flash Marquee */}
      {activeSubTab === 'services' && (isSuperAdmin || ownerPerms?.digitalServices !== false) && (
        <AdminServicesAndNotices
          lang={lang}
          token={token}
          isSuperAdmin={isSuperAdmin}
          shops={shops}
          selectedShopId={selectedShopId}
          liveEventCounter={liveEventCounter}
          onPublicDataChanged={onSettingsUpdated}
          onOpenFormAutomation={
            isSuperAdmin || ownerPerms?.formAutomation === true
              ? (req) => {
                  setAutomationLaunchRequest(req);
                  setActiveSubTab('automation');
                }
              : undefined
          }
        />
      )}

      {/* Tab 2: Analytics & Stats (Recharts) */}
      {activeSubTab === 'stats' && (isSuperAdmin || ownerPerms?.analytics !== false) && (
        <Suspense
          fallback={
            <div className="py-16 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            </div>
          }
        >
          <AdminStatsView
            lang={lang}
            token={token}
            shops={shops}
            liveEventCounter={liveEventCounter}
          />
        </Suspense>
      )}

      {/* Tab 2b: Shop-Scoped Customers */}
      {activeSubTab === 'customers' && (() => {
        const q = customerSearch.trim().toLowerCase();
        const filteredCustomers = customers.filter(
          (c) =>
            !q ||
            c.name.toLowerCase().includes(q) ||
            c.phone.toLowerCase().includes(q) ||
            (c.shopName || '').toLowerCase().includes(q)
        );
        const registeredCount = customers.filter((c) => c.registered).length;
        const totalCustomerSpend = customers.reduce((sum, c) => sum + c.totalSpent, 0);
        const totalCustomerPoints = customers.reduce((sum, c) => sum + c.loyaltyPoints, 0);

        return (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'इस शॉप के कुल ग्राहक' : 'Total Shop Customers'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {customers.length}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'रजिस्टर्ड अकाउंट' : 'Registered Accounts'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-blue-700">
                  {registeredCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'कुल ग्राहक पॉइंट्स' : 'Active Loyalty Points'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700">
                  {totalCustomerPoints} pts
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'कुल ग्राहक आय' : 'Total Customer Spend'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  ₹{totalCustomerSpend.toFixed(2)}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Users className="w-5 h-5 text-blue-600" />
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      {lang === 'hi' ? 'शॉप के ग्राहक सूची' : 'Shop Customers Directory'}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {isSuperAdmin
                        ? lang === 'hi'
                          ? 'हर ग्राहक केवल उसी शॉप में दिखता है जहाँ वह रजिस्टर हुआ या प्रिंट ऑर्डर दिया।'
                          : 'Customers are scoped strictly to the shop branch where they registered or placed orders.'
                        : lang === 'hi'
                        ? 'केवल आपकी शॉप के ग्राहक (अन्य शॉप के ग्राहक यहाँ नहीं दिखेंगे)।'
                        : 'Strictly scoped to your shop branch — other shops cannot see your customers.'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isSuperAdmin && shops.length > 1 && (
                    <select
                      value={selectedShopId}
                      onChange={(e) => setSelectedShopId(e.target.value)}
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                    >
                      <option value="all">{lang === 'hi' ? 'सभी शॉप्स' : 'All Shops'}</option>
                      {shops.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.settings.shopName}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder={lang === 'hi' ? 'नाम या मोबाइल खोजें' : 'Search name or mobile'}
                      className="min-h-[40px] rounded-lg border border-slate-300 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchCustomers(token, selectedShopId)}
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                    aria-label="Refresh Customers"
                  >
                    <RefreshCw className={`w-4 h-4 ${customersLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {customersError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {customersError}
                </div>
              )}

              {customersLoading && customers.length === 0 ? (
                <div className="py-12 flex items-center justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                </div>
              ) : filteredCustomers.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  {lang === 'hi'
                    ? 'इस शॉप में अभी कोई ग्राहक दर्ज नहीं है।'
                    : 'No customers recorded for this shop yet.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                        <th className="py-2.5 pr-3">{lang === 'hi' ? 'ग्राहक' : 'Customer'}</th>
                        <th className="py-2.5 pr-3">{lang === 'hi' ? 'मोबाइल नंबर' : 'Mobile'}</th>
                        {isSuperAdmin && (
                          <th className="py-2.5 pr-3">{lang === 'hi' ? 'मुख्य शॉप' : 'Home Shop'}</th>
                        )}
                        <th className="py-2.5 pr-3 text-right">{lang === 'hi' ? 'ऑर्डर्स' : 'Orders'}</th>
                        <th className="py-2.5 pr-3 text-right">{lang === 'hi' ? 'पॉइंट्स' : 'Points'}</th>
                        <th className="py-2.5 pr-3 text-right">{lang === 'hi' ? 'कुल खर्च' : 'Total Spend'}</th>
                        <th className="py-2.5 text-right">{lang === 'hi' ? 'अंतिम गतिविधि' : 'Last Activity'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredCustomers.map((c) => (
                        <tr key={`${c.shopId}-${c.phone}`} className="hover:bg-slate-50/80">
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-slate-900">{c.name}</div>
                            <span
                              className={`inline-block mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                c.registered
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {c.registered
                                ? lang === 'hi'
                                  ? 'रजिस्टर्ड'
                                  : 'Registered'
                                : lang === 'hi'
                                ? 'वॉक-इन'
                                : 'Walk-in'}
                            </span>
                          </td>
                          <td className="py-3 pr-3 font-mono text-slate-800">{c.phone}</td>
                          {isSuperAdmin && (
                            <td className="py-3 pr-3 text-blue-700 font-medium">
                              {c.shopName || '-'}
                            </td>
                          )}
                          <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-800">
                            {c.paidJobs} / {c.totalJobs}
                          </td>
                          <td className="py-3 pr-3 text-right font-mono tabular-nums">
                            <span className="font-semibold text-amber-700">{c.loyaltyPoints} pts</span>
                            <span className="block text-[10px] text-slate-500">
                              (₹{(c.loyaltyPoints / 10).toFixed(2)})
                            </span>
                          </td>
                          <td className="py-3 pr-3 text-right font-mono font-semibold tabular-nums text-emerald-700">
                            ₹{c.totalSpent.toFixed(2)}
                          </td>
                          <td className="py-3 text-right text-slate-500 whitespace-nowrap">
                            {c.lastJobAt ? new Date(c.lastJobAt).toLocaleString() : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Tab 2c: Commission Settlement & Admin UPI Ledger */}
      {activeSubTab === 'commission' && (
        <div className="space-y-6">
          {/* KPI Summary Strip */}
          {commissionOverview && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'कुल बिक्री (Gross)' : 'Gross Sales'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  ₹{commissionOverview.totals.grossRevenue.toFixed(2)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'कुल कमीशन बना' : 'Commission Earned'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-blue-700">
                  ₹{commissionOverview.totals.commissionEarned.toFixed(2)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'एडमिन को जमा (Settled)' : 'Settled to Admin'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  ₹{commissionOverview.totals.commissionSettled.toFixed(2)}
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <p className="text-xs text-amber-800 font-medium">
                  {lang === 'hi' ? 'बकाया कमीशन (Due)' : 'Pending Commission Due'}
                </p>
                <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-950">
                  ₹{commissionOverview.totals.pendingDue.toFixed(2)}
                </p>
              </div>
            </div>
          )}

          {/* Clear Explanation of How Admin Receives Commission */}
          <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-5 space-y-2.5 text-xs text-slate-700">
            <div className="flex items-center gap-2 font-bold text-sm text-blue-950">
              <IndianRupee className="w-4 h-4 text-blue-600 shrink-0" />
              <span>
                {lang === 'hi'
                  ? 'एडमिन को कमीशन कैसे मिलता है? (दो तरीके)'
                  : 'How Platform Commission Settlement Works (2 Modes)'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 leading-relaxed">
              <div className="rounded-xl border border-blue-200 bg-white p-3.5">
                <p className="font-semibold text-slate-900">
                  1. {lang === 'hi' ? 'डायरेक्ट शॉप UPI / गेटवे मोड (डिफ़ॉल्ट)' : 'Direct Shop UPI / Gateway Mode (Default)'}
                </p>
                <p className="mt-1 text-slate-600">
                  {lang === 'hi'
                    ? 'ग्राहक का पेमेंट सीधे शॉप ओनर के UPI/बैंक में जाता है। सिस्टम हर पेड ऑर्डर का कमीशन % यहाँ जोड़ता है। शॉप ओनर नीचे दिए मेन एडमिन के UPI QR पर बकाया कमीशन भेजकर UTR दर्ज करते हैं और मेन एडमिन उसे Verify करते हैं।'
                    : 'Customer payments go directly to each shop’s UPI/bank. Each shop’s commission % is tracked automatically here; Shop Owners pay their pending due to Main Admin’s UPI QR below and submit the UTR for approval.'}
                </p>
              </div>
              <div className="rounded-xl border border-blue-200 bg-white p-3.5">
                <p className="font-semibold text-slate-900">
                  2. {lang === 'hi' ? 'सेंट्रल मेन एडमिन गेटवे मोड (वैकल्पिक)' : 'Central Main Admin Gateway Mode (Optional)'}
                </p>
                <p className="mt-1 text-slate-600">
                  {lang === 'hi'
                    ? 'यदि आप सभी शॉप्स में अपनी सेंट्रल Razorpay/Cashfree API Key लगाते हैं, तो सारा पेमेंट पहले आपके खाते में आएगा और आप "Shop Net" राशि शॉप ओनर को भेजकर "Mark Direct Settled" दबा सकते हैं।'
                    : 'If you configure your central Razorpay/Cashfree keys across shops, all payments land in your account first—you retain your commission and settle Shop Net to each shop, then mark settled here.'}
                </p>
              </div>
            </div>
          </div>

          {commMessage && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{commMessage}</span>
            </div>
          )}

          {commError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800 flex items-center gap-2">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>{commError}</span>
            </div>
          )}

          {commissionLoading && !commissionOverview ? (
            <div className="py-12 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            </div>
          ) : commissionOverview ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Main Admin: Platform Commission UPI Settings | Shop Owner: Pay Admin Commission Card */}
                {isSuperAdmin ? (
                  <form
                    onSubmit={handleSaveCommissionSettings}
                    className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-4"
                  >
                    <div className="flex items-center gap-2">
                      <Wallet className="w-5 h-5 text-blue-600" />
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          {lang === 'hi'
                            ? 'मेन एडमिन कमीशन UPI सेटिंग'
                            : 'Platform Commission UPI Settings'}
                        </h2>
                        <p className="text-xs text-slate-500">
                          {lang === 'hi'
                            ? 'सभी शॉप ओनर इसी UPI पर कमीशन ट्रांसफर करेंगे।'
                            : 'Shop Owners scan and pay their due commission to this UPI ID.'}
                        </p>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'एडमिन कमीशन UPI ID *' : 'Admin Commission UPI ID *'}
                      </label>
                      <input
                        type="text"
                        required
                        value={commUpiForm.adminCommissionUpiId}
                        onChange={(e) =>
                          setCommUpiForm({ ...commUpiForm, adminCommissionUpiId: e.target.value })
                        }
                        placeholder="admin@upi"
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'भुगतान प्राप्तकर्ता का नाम' : 'Admin Payee Name'}
                      </label>
                      <input
                        type="text"
                        value={commUpiForm.adminCommissionPayeeName}
                        onChange={(e) =>
                          setCommUpiForm({
                            ...commUpiForm,
                            adminCommissionPayeeName: e.target.value,
                          })
                        }
                        placeholder="PrintFlow Platform Admin"
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'शॉप ओनर के लिए निर्देश / नोट' : 'Settlement Instructions / Note'}
                      </label>
                      <textarea
                        rows={2}
                        value={commUpiForm.commissionNote}
                        onChange={(e) =>
                          setCommUpiForm({ ...commUpiForm, commissionNote: e.target.value })
                        }
                        placeholder={
                          lang === 'hi'
                            ? 'जैसे: हर रविवार शाम तक बकाया कमीशन जमा कर दें।'
                            : 'e.g. Settle weekly commission every Sunday before 8 PM.'
                        }
                        className="w-full rounded-lg border border-slate-300 p-3 text-xs"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={commSettingsSaving}
                      className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                    >
                      {commSettingsSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      <span>
                        {lang === 'hi' ? 'कमीशन UPI सेव करें' : 'Save Commission UPI Settings'}
                      </span>
                    </button>
                  </form>
                ) : (
                  <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                    <div className="flex items-center gap-2">
                      <QrCode className="w-5 h-5 text-blue-600" />
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          {lang === 'hi'
                            ? 'मेन एडमिन को कमीशन भेजें'
                            : 'Pay Commission to Main Admin'}
                        </h2>
                        <p className="text-xs text-slate-500">
                          {lang === 'hi'
                            ? 'UPI से पेमेंट करके नीचे UTR नंबर दर्ज करें।'
                            : 'Scan Admin UPI QR to pay due commission, then submit UTR below.'}
                        </p>
                      </div>
                    </div>

                    {commissionOverview.platformSettings.adminCommissionUpiId ? (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row items-center gap-4">
                        {commAdminUpiQrDataUrl ? (
                          <img
                            src={commAdminUpiQrDataUrl}
                            alt="Admin Commission UPI QR"
                            className="w-32 h-32 rounded-xl border border-slate-200 bg-white p-1.5 shrink-0"
                          />
                        ) : (
                          <div className="w-32 h-32 rounded-xl border border-slate-200 bg-white flex items-center justify-center shrink-0">
                            <QrCode className="w-8 h-8 text-slate-300" />
                          </div>
                        )}
                        <div className="space-y-1.5 text-xs min-w-0">
                          <p className="font-semibold text-slate-900">
                            {commissionOverview.platformSettings.adminCommissionPayeeName}
                          </p>
                          <p className="font-mono text-blue-700 font-bold break-all">
                            {commissionOverview.platformSettings.adminCommissionUpiId}
                          </p>
                          {commissionOverview.platformSettings.commissionNote && (
                            <p className="text-slate-600">
                              {commissionOverview.platformSettings.commissionNote}
                            </p>
                          )}
                          <a
                            href={`upi://pay?pa=${encodeURIComponent(
                              commissionOverview.platformSettings.adminCommissionUpiId
                            )}&pn=${encodeURIComponent(
                              commissionOverview.platformSettings.adminCommissionPayeeName ||
                                'PrintFlow Admin'
                            )}${
                              (Number(payoutAmount) > 0
                                ? Number(payoutAmount)
                                : commissionOverview.totals.pendingDue) > 0
                                ? `&am=${(Number(payoutAmount) > 0
                                    ? Number(payoutAmount)
                                    : commissionOverview.totals.pendingDue
                                  ).toFixed(2)}`
                                : ''
                            }&cu=INR&tn=PrintFlowCommission`}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 mt-1"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>{lang === 'hi' ? 'UPI ऐप से पे करें' : 'Pay via UPI App'}</span>
                          </a>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                        {lang === 'hi'
                          ? 'मेन एडमिन ने अभी अपना कमीशन UPI ID सेट नहीं किया है। पेमेंट के लिए मेन एडमिन से संपर्क करें।'
                          : 'Main Admin has not configured a Commission UPI ID yet. Contact Main Admin before remitting.'}
                      </div>
                    )}

                    <form onSubmit={(e) => void handleSubmitCommissionPayout(e)} className="space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          {lang === 'hi' ? 'राशि (₹) *' : 'Amount Paid (₹) *'}
                        </label>
                        <input
                          type="number"
                          required
                          min="1"
                          step="0.01"
                          value={payoutAmount}
                          onChange={(e) => setPayoutAmount(e.target.value)}
                          placeholder={
                            commissionOverview.totals.pendingDue > 0
                              ? commissionOverview.totals.pendingDue.toFixed(2)
                              : '100'
                          }
                          className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          {lang === 'hi' ? 'UPI रेफरेंस / UTR नंबर *' : 'UPI Reference / UTR Number *'}
                        </label>
                        <input
                          type="text"
                          required
                          minLength={4}
                          value={payoutUtr}
                          onChange={(e) => setPayoutUtr(e.target.value)}
                          placeholder="e.g. 412345678901"
                          className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          {lang === 'hi' ? 'नोट (वैकल्पिक)' : 'Note (Optional)'}
                        </label>
                        <input
                          type="text"
                          value={payoutNote}
                          onChange={(e) => setPayoutNote(e.target.value)}
                          placeholder={lang === 'hi' ? 'साप्ताहिक कमीशन भुगतान' : 'Weekly commission payment'}
                          className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={payoutSubmitting}
                        className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                      >
                        {payoutSubmitting ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4" />
                        )}
                        <span>
                          {lang === 'hi' ? 'कमीशन पेमेंट सबमिट करें' : 'Submit Commission UTR'}
                        </span>
                      </button>
                    </form>
                  </div>
                )}

                {/* Right Column: Per-Shop Commission Ledger */}
                <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        {lang === 'hi' ? 'शॉप-वार कमीशन खाता (Ledger)' : 'Shop Commission Ledger'}
                      </h2>
                      <p className="text-xs text-slate-500">
                        {lang === 'hi'
                          ? 'हर शॉप की कुल कमाई, कमीशन दर और बकाया हिसाब।'
                          : 'Verified revenue, commission % rate, settled amounts, and current balance due.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void fetchCommissionOverview(token, false)}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                      aria-label="Refresh Commission Ledger"
                    >
                      <RefreshCw className={`w-4 h-4 ${commissionLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                          <th className="py-2.5 pr-3">{lang === 'hi' ? 'शॉप' : 'Shop'}</th>
                          <th className="py-2.5 pr-3 text-right">{lang === 'hi' ? 'दर %' : 'Rate'}</th>
                          <th className="py-2.5 pr-3 text-right">{lang === 'hi' ? 'बिक्री' : 'Gross'}</th>
                          <th className="py-2.5 pr-3 text-right">{lang === 'hi' ? 'कमीशन' : 'Earned'}</th>
                          <th className="py-2.5 pr-3 text-right">{lang === 'hi' ? 'जमा' : 'Settled'}</th>
                          <th className="py-2.5 pr-3 text-right">{lang === 'hi' ? 'बकाया' : 'Due'}</th>
                          {isSuperAdmin && <th className="py-2.5 text-right">{lang === 'hi' ? 'एक्शन' : 'Action'}</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {commissionOverview.shops.map((l) => (
                          <tr key={l.shopId} className="hover:bg-slate-50/80">
                            <td className="py-3 pr-3">
                              <div className="font-semibold text-slate-900">{l.shopName}</div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {l.shopSlug} · Net ₹{l.shopNetAmount.toFixed(2)}
                              </div>
                            </td>
                            <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-700">
                              {l.commissionPercent}%
                            </td>
                            <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-900">
                              ₹{l.grossRevenue.toFixed(2)}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono tabular-nums text-blue-700 font-semibold">
                              ₹{l.commissionEarned.toFixed(2)}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono tabular-nums text-emerald-700">
                              ₹{l.commissionSettled.toFixed(2)}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono font-bold tabular-nums text-amber-900">
                              ₹{l.pendingDue.toFixed(2)}
                            </td>
                            {isSuperAdmin && (
                              <td className="py-3 text-right whitespace-nowrap">
                                {l.pendingDue > 0 ? (
                                  <button
                                    type="button"
                                    disabled={payoutSubmitting}
                                    onClick={(e) =>
                                      void handleSubmitCommissionPayout(e, {
                                        shopId: l.shopId,
                                        amount: l.pendingDue,
                                      })
                                    }
                                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
                                  >
                                    {lang === 'hi' ? 'पूरा सेटल करें' : 'Mark Settled'}
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-emerald-700 font-semibold">
                                    {lang === 'hi' ? 'क्लियर' : 'Cleared'}
                                  </span>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Commission Payout History & Main Admin Verification Table */}
              <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                <h2 className="text-base font-semibold text-slate-900">
                  {isSuperAdmin
                    ? lang === 'hi'
                      ? 'शॉप कमीशन भुगतान व वेरिफिकेशन सूची'
                      : 'Commission Settlement Requests & Verification'
                    : lang === 'hi'
                    ? 'मेरे कमीशन भुगतान का इतिहास'
                    : 'My Commission Settlement History'}
                </h2>

                {commissionOverview.payouts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    {lang === 'hi'
                      ? 'अभी तक कोई कमीशन भुगतान दर्ज नहीं हुआ है।'
                      : 'No commission payouts recorded yet.'}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                          <th className="py-2.5 pr-3">{lang === 'hi' ? 'शॉप' : 'Shop'}</th>
                          <th className="py-2.5 pr-3">{lang === 'hi' ? 'UTR / संदर्भ' : 'UTR / Reference'}</th>
                          <th className="py-2.5 pr-3 text-right">{lang === 'hi' ? 'राशि' : 'Amount'}</th>
                          <th className="py-2.5 pr-3">{lang === 'hi' ? 'स्थिति' : 'Status'}</th>
                          <th className="py-2.5 pr-3">{lang === 'hi' ? 'दिनांक' : 'Date'}</th>
                          {isSuperAdmin && <th className="py-2.5 text-right">{lang === 'hi' ? 'वेरिफिकेशन' : 'Verify'}</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {commissionOverview.payouts.map((p) => (
                          <tr key={p.id} className="hover:bg-slate-50/80">
                            <td className="py-3 pr-3 font-semibold text-slate-900">{p.shopName}</td>
                            <td className="py-3 pr-3">
                              <span className="font-mono text-slate-800">{p.utrNumber || '-'}</span>
                              {p.note && (
                                <span className="block text-[11px] text-slate-500">{p.note}</span>
                              )}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono font-bold tabular-nums text-slate-900">
                              ₹{p.amount.toFixed(2)}
                            </td>
                            <td className="py-3 pr-3">
                              {p.status === 'verified' ? (
                                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>{lang === 'hi' ? 'स्वीकृत (Verified)' : 'Verified'}</span>
                                </span>
                              ) : p.status === 'rejected' ? (
                                <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                                  <XCircle className="w-3 h-3" />
                                  <span>{lang === 'hi' ? 'अस्वीकृत (Rejected)' : 'Rejected'}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                  <Clock className="w-3 h-3" />
                                  <span>{lang === 'hi' ? 'पेंडिंग जांच' : 'Pending Verification'}</span>
                                </span>
                              )}
                            </td>
                            <td className="py-3 pr-3 text-slate-500 whitespace-nowrap">
                              {new Date(p.createdAt).toLocaleString()}
                            </td>
                            {isSuperAdmin && (
                              <td className="py-3 text-right whitespace-nowrap">
                                {p.status === 'pending_verification' ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => void handleVerifyCommissionPayout(p.id, 'verify')}
                                      className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                                    >
                                      {lang === 'hi' ? 'स्वीकार करें' : 'Approve'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleVerifyCommissionPayout(
                                          p.id,
                                          'reject',
                                          'UTR could not be verified'
                                        )
                                      }
                                      className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                                    >
                                      {lang === 'hi' ? 'अस्वीकार' : 'Reject'}
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-400">
                                    {p.verifiedAt ? new Date(p.verifiedAt).toLocaleDateString() : '-'}
                                  </span>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Tab 3: Main-Admin-Only Multi-Shop Manager */}
      {activeSubTab === 'shops' && isSuperAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Add New Shop Form (Main Admin Only) */}
          <form
            onSubmit={handleCreateShop}
            className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Store className="w-5 h-5 text-blue-600" />
              <h2 className="text-base font-semibold text-slate-900">
                {lang === 'hi' ? 'नई शॉप / ब्रांच जोड़ें (Main Admin Only)' : 'Add New Shop / Branch (Main Admin Only)'}
              </h2>
            </div>
            <p className="text-xs text-slate-500">
              {lang === 'hi'
                ? 'हर शॉप का अपना अलग UPI पेमेंट QR, शॉप ओनर लॉगिन पासवर्ड, WhatsApp नंबर व कमीशन % होगा।'
                : 'Each branch gets its own UPI payment ID, Shop Owner login password, WhatsApp number, and commission rate.'}
            </p>

            {shopError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {shopError}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {lang === 'hi' ? 'शॉप का नाम *' : 'Shop Name *'}
                </label>
                <input
                  type="text"
                  required
                  value={newShopName}
                  onChange={(e) => setNewShopName(e.target.value)}
                  placeholder="e.g. PrintFlow College Gate Branch"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {lang === 'hi' ? 'शॉप का पता' : 'Counter Address'}
                </label>
                <input
                  type="text"
                  value={newShopAddress}
                  onChange={(e) => setNewShopAddress(e.target.value)}
                  placeholder="Shop 22, University Road"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Merchant UPI ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={newShopUpiId}
                    onChange={(e) => setNewShopUpiId(e.target.value)}
                    placeholder="branch2@upi"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    UPI Payee Name
                  </label>
                  <input
                    type="text"
                    value={newShopPayee}
                    onChange={(e) => setNewShopPayee(e.target.value)}
                    placeholder="Owner / Shop Name"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  WhatsApp Business Number *
                </label>
                <input
                  type="tel"
                  required
                  value={newShopWa}
                  onChange={(e) => setNewShopWa(e.target.value)}
                  placeholder="+9198XXXXXXXX"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">B&W (₹)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={newShopBwRate}
                    onChange={(e) => setNewShopBwRate(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Color (₹)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    value={newShopColorRate}
                    onChange={(e) => setNewShopColorRate(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? 'कमीशन %' : 'Comm %'}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="50"
                    value={newShopCommissionPercent}
                    onChange={(e) => setNewShopCommissionPercent(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {lang === 'hi'
                    ? 'शॉप ओनर लॉगिन पासवर्ड (वैकल्पिक, min 4 अक्षर)'
                    : 'Shop Owner Login Password (Optional, min 4 chars)'}
                </label>
                <input
                  type="password"
                  value={newShopOwnerPassword}
                  onChange={(e) => setNewShopOwnerPassword(e.target.value)}
                  placeholder={lang === 'hi' ? 'शॉप ओनर के लिए पासवर्ड सेट करें' : 'Set initial password for shop owner'}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creatingShop}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              {creatingShop ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              <span>{lang === 'hi' ? 'नई शॉप जोड़ें' : 'Create Shop Branch'}</span>
            </button>
          </form>

          {/* Right: Existing Shops with Individual QRs, Owner Passwords, UPI & WhatsApp Info */}
          <div className="lg:col-span-7 space-y-4">
            {shops.map((shop) => {
              const counterUrl =
                typeof window !== 'undefined'
                  ? `${window.location.origin}${getAppBasePath()}/?shop=${encodeURIComponent(shop.slug)}&kiosk=1`
                  : '';
              const qrSet = shopQrMap[shop.id];
              const pwDraft = shopOwnerPasswordDrafts[shop.id] || '';
              const pwNotice =
                shopOwnerPasswordNotice?.shopId === shop.id ? shopOwnerPasswordNotice : null;
              return (
                <div
                  key={shop.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono">{shop.slug}</span>
                        <span aria-hidden="true">·</span>
                        <span className={shop.active ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                          {shop.active ? 'Active' : 'Paused'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            shop.ownerPasswordConfigured
                              ? 'text-blue-700 font-semibold'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {shop.ownerPasswordConfigured
                            ? lang === 'hi'
                              ? 'Owner Password Set'
                              : 'Owner Password Set'
                            : lang === 'hi'
                            ? 'Owner Password Not Set'
                            : 'No Owner Password'}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900 mt-0.5">
                        {shop.settings.shopName}
                      </h3>
                      <p className="text-xs text-slate-500">{shop.settings.shopAddress}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingShopId(shop.id);
                          settingsLoadedShopIdRef.current = shop.id;
                          setSettings(shop.settings, false);
                          setSaveNotice('');
                          setSaveError('');
                          setActiveSubTab('settings');
                        }}
                        className="min-h-[36px] rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        {lang === 'hi' ? 'सेटिंग्स बदलें' : 'Edit Settings'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleShop(shop.id)}
                        className="min-h-[36px] rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {shop.active ? 'Pause' : 'Activate'}
                      </button>
                      {shops.length > 1 && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteShop(shop.id)}
                          className="min-h-[36px] rounded-lg border border-red-200 bg-red-50 px-2.5 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                          title="Delete Shop"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
                    <div className="sm:col-span-2 space-y-2 text-xs">
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">UPI Payment ID</span>
                        <span className="font-mono font-semibold text-slate-900">
                          {shop.settings.payment.upiId}
                        </span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">WhatsApp Number</span>
                        <span className="font-mono font-semibold text-emerald-700">
                          {shop.settings.whatsapp.businessNumber}
                        </span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">Rates (B&W / Color)</span>
                        <span className="font-mono tabular-nums text-slate-900">
                          ₹{shop.settings.pricing.bwPerPage} / ₹{shop.settings.pricing.colorPerPage}
                        </span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">
                          {lang === 'hi' ? 'एडमिन कमीशन / UPI QR' : 'Admin Commission / UPI QR'}
                        </span>
                        <span className="font-mono tabular-nums text-slate-900">
                          {shop.settings.payment.commissionPercent ?? 0}% ·{' '}
                          {shop.settings.payment.upiQrEnabled !== false ? 'QR ON' : 'QR OFF'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-slate-500 truncate font-mono text-[11px]">
                          {counterUrl}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(counterUrl)}
                          className="inline-flex items-center gap-1 text-blue-700 font-semibold shrink-0 cursor-pointer"
                        >
                          {copiedUrl === counterUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>Copy URL</span>
                        </button>
                      </div>
                    </div>

                    {/* Shop Counter QR + WhatsApp QR thumbnails */}
                    <div className="flex items-center justify-center gap-3">
                      <div className="text-center">
                        {qrSet?.counter ? (
                          <img
                            src={qrSet.counter}
                            alt={`${shop.settings.shopName} Counter QR`}
                            className="w-20 h-20 rounded-lg border border-slate-200 p-1 bg-white"
                          />
                        ) : (
                          <div className="w-20 h-20 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center">
                            <QrCode className="w-5 h-5 text-slate-400" />
                          </div>
                        )}
                        <span className="block text-[10px] text-slate-500 mt-1">Counter QR</span>
                      </div>
                      <div className="text-center">
                        {qrSet?.wa ? (
                          <img
                            src={qrSet.wa}
                            alt={`${shop.settings.shopName} WhatsApp QR`}
                            className="w-20 h-20 rounded-lg border border-slate-200 p-1 bg-white"
                          />
                        ) : (
                          <div className="w-20 h-20 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center">
                            <QrCode className="w-5 h-5 text-slate-400" />
                          </div>
                        )}
                        <span className="block text-[10px] text-slate-500 mt-1">WhatsApp QR</span>
                      </div>
                    </div>
                  </div>

                  {/* Per-Shop Owner Password Management (Main Admin Only) */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-blue-600" />
                        <span>
                          {lang === 'hi'
                            ? 'शॉप ओनर लॉगिन पासवर्ड सेट / रीसेट करें'
                            : 'Shop Owner Login Password'}
                        </span>
                      </span>
                      {shop.ownerPasswordConfigured && (
                        <button
                          type="button"
                          disabled={updatingOwnerPasswordShopId === shop.id}
                          onClick={() => void handleUpdateShopOwnerPassword(shop.id, true)}
                          className="text-[11px] font-semibold text-red-700 hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {lang === 'hi' ? 'पासवर्ड हटाएं' : 'Remove Password'}
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        value={pwDraft}
                        onChange={(e) =>
                          setShopOwnerPasswordDrafts((prev) => ({
                            ...prev,
                            [shop.id]: e.target.value,
                          }))
                        }
                        placeholder={
                          shop.ownerPasswordConfigured
                            ? lang === 'hi'
                              ? 'नया पासवर्ड (रीसेट करने के लिए)'
                              : 'New password (to reset)'
                            : lang === 'hi'
                            ? 'नया पासवर्ड (min 4 अक्षर)'
                            : 'Set password (min 4 chars)'
                        }
                        className="flex-1 min-w-[160px] min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                      />
                      <button
                        type="button"
                        disabled={updatingOwnerPasswordShopId === shop.id}
                        onClick={() => void handleUpdateShopOwnerPassword(shop.id, false)}
                        className="min-h-[38px] rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                      >
                        {updatingOwnerPasswordShopId === shop.id
                          ? '...'
                          : shop.ownerPasswordConfigured
                          ? lang === 'hi'
                            ? 'पासवर्ड बदलें'
                            : 'Reset Password'
                          : lang === 'hi'
                          ? 'पासवर्ड सेट करें'
                          : 'Set Password'}
                      </button>
                    </div>
                    {pwNotice && (
                      <p
                        className={`text-[11px] font-medium ${
                          pwNotice.ok ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {pwNotice.text}
                      </p>
                    )}
                  </div>

                  {/* Per-Shop Feature Access Control (Main Admin RBAC) */}
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-indigo-950 inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                        <span>
                          {lang === 'hi'
                            ? 'शॉप फीचर एक्सेस कंट्रोल (क्या-क्या अनुमति देनी है)'
                            : 'Shop Feature Access Control (Admin Permissions)'}
                        </span>
                      </span>
                      {savingPermsShopId === shop.id && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {([
                        { key: 'apiSettings', hi: 'API सेटिंग्स', en: 'API Settings' },
                        { key: 'formAutomation', hi: 'फॉर्म ऑटोमेशन', en: 'Form Automation' },
                        { key: 'resumeBuilder', hi: 'रिज्यूमे बिल्डर', en: 'Resume Builder' },
                        { key: 'digitalServices', hi: 'डिजिटल सेवाएं', en: 'Services' },
                        { key: 'whatsapp', hi: 'वाट्सअप प्रिंट', en: 'WhatsApp' },
                        { key: 'analytics', hi: 'रिपोर्ट/आंकड़े', en: 'Analytics' },
                        { key: 'websiteTheme', hi: 'थीम व कलर', en: 'Website Theme' },
                        { key: 'printerSettings', hi: 'प्रिंटर सेटिंग', en: 'Printer Setup' },
                        { key: 'chatSystem', hi: 'मैसेज व फाइल चैट', en: 'Chat & Files' },
                        { key: 'voiceCall', hi: 'वॉइस कॉल', en: 'Voice Call' },
                      ] as Array<{ key: keyof ShopAccessPermissions; hi: string; en: string }>).map(
                        ({ key, hi, en }) => {
                          const defaultVal = key !== 'apiSettings' && key !== 'formAutomation';
                          const checked =
                            shop.accessPermissions && typeof shop.accessPermissions[key] === 'boolean'
                              ? shop.accessPermissions[key]
                              : defaultVal;
                          return (
                            <label
                              key={key}
                              className="flex items-center gap-1.5 rounded-lg border border-indigo-200/80 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={savingPermsShopId === shop.id}
                                onChange={(e) =>
                                  void handleToggleShopPermission(shop.id, key, e.target.checked)
                                }
                                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                              />
                              <span className="truncate">{lang === 'hi' ? hi : en}</span>
                            </label>
                          );
                        }
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 3: Per-Shop Business Settings */}
      {activeSubTab === 'settings' && settings && editingShop && (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Store className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-semibold text-slate-700">
                {lang === 'hi' ? 'सेटिंग्स चुनें (किस शॉप के लिए):' : 'Editing Settings For Shop:'}
              </span>
            </div>
            {isSuperAdmin && shops.length > 1 ? (
              <select
                value={editingShop.id}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setEditingShopId(nextId);
                  settingsLoadedShopIdRef.current = nextId;
                  const found = shops.find((s) => s.id === nextId);
                  if (found) setSettings(found.settings, false);
                  setSaveNotice('');
                  setSaveError('');
                }}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
              >
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.settings.shopName} ({s.slug})
                  </option>
                ))}
              </select>
            ) : (
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-900">
                {editingShop.settings.shopName} ({editingShop.slug})
              </span>
            )}
          </div>

          {hasUnsavedSettings && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950 flex flex-wrap items-center justify-between gap-2">
              <span>
                {lang === 'hi'
                  ? 'सेटिंग्स में बदलाव किए गए हैं — सेव करने के लिए नीचे "Save Settings" दबाएं।'
                  : 'You have unsaved changes — click "Save Settings" below when ready.'}
              </span>
              <button
                type="button"
                onClick={() => {
                  const found = shops.find((s) => s.id === editingShop.id);
                  setMainWebsiteName(loadedMainWebsiteNameRef.current);
                  if (found) {
                    settingsLoadedShopIdRef.current = found.id;
                    setSettings(found.settings, false);
                  }
                  setSaveError('');
                }}
                className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
              >
                {lang === 'hi' ? 'बदलाव रीसेट करें' : 'Discard Changes'}
              </button>
            </div>
          )}

          {saveNotice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{saveNotice}</span>
            </div>
          )}

          {saveError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800 flex items-center gap-2">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Shop Profile */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                {lang === 'hi' ? '1. शॉप प्रोफाइल' : '1. Shop Profile'}
              </h2>
              <div className="space-y-3">
                {isSuperAdmin && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-1.5">
                    <label className="block text-xs font-bold text-indigo-950">
                      {lang === 'hi'
                        ? 'मेन वेबसाइट का नाम (PrintFlow की जगह दिखेगा)'
                        : 'Main Website Brand Name (Replaces "PrintFlow")'}
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={mainWebsiteName}
                      onChange={(e) => {
                        setMainWebsiteName(e.target.value);
                        settingsDirtyRef.current = true;
                        setHasUnsavedSettings(true);
                        setSaveNotice('');
                        setSaveError('');
                      }}
                      placeholder="PrintFlow"
                      className="w-full min-h-[42px] rounded-lg border border-indigo-300 bg-white px-3 text-sm font-semibold text-slate-900"
                    />
                    <p className="text-[11px] text-indigo-800">
                      {lang === 'hi'
                        ? 'यह नाम मुख्य वेबसाइट के टॉप हेडर लोगो और ब्राउज़र टैब टाइटल में दिखेगा।'
                        : 'Shown in the main website top header logo and browser tab title.'}
                    </p>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Shop Name</label>
                  <input
                    type="text"
                    value={settings.shopName}
                    onChange={(e) => setSettings({ ...settings, shopName: e.target.value })}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Tagline</label>
                  <input
                    type="text"
                    value={settings.shopTagline}
                    onChange={(e) => setSettings({ ...settings, shopTagline: e.target.value })}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Counter Address</label>
                    <input
                      type="text"
                      value={settings.shopAddress}
                      onChange={(e) => setSettings({ ...settings, shopAddress: e.target.value })}
                      className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">GSTIN (Optional)</label>
                    <input
                      type="text"
                      value={settings.gstNumber}
                      onChange={(e) => setSettings({ ...settings, gstNumber: e.target.value })}
                      className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Pricing Matrix */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                {lang === 'hi' ? '2. प्रिंटिंग रेट सेटिंग्स (₹)' : '2. Pricing Matrix (INR)'}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">B&W / page (₹)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={settings.pricing.bwPerPage}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, bwPerPage: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Color / page (₹)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    value={settings.pricing.colorPerPage}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, colorPerPage: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Duplex Discount %</label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    value={settings.pricing.duplexDiscountPercent}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, duplexDiscountPercent: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">A3 Multiplier (×)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    value={settings.pricing.a3Multiplier}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, a3Multiplier: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Photo 4×6 (₹)</label>
                  <input
                    type="number"
                    min="1"
                    value={settings.pricing.photo4x6Rate}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, photo4x6Rate: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Min Order (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={settings.pricing.minOrderAmount}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, minOrderAmount: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? '1 फोटो की कीमत (₹)' : '1 Photo Price (₹)'}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={settings.pricing.photoPerUnitRate ?? 5}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, photoPerUnitRate: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? '80 GSM अतिरिक्त / शीट (₹)' : '80 GSM Extra / Sheet (₹)'}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={settings.pricing.paper80GsmExtra ?? 1}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, paper80GsmExtra: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? '100 GSM अतिरिक्त / शीट (₹)' : '100 GSM Extra / Sheet (₹)'}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={settings.pricing.paper100GsmExtra ?? 3}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, paper100GsmExtra: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? 'Glossy पेपर अतिरिक्त / शीट (₹)' : 'Glossy Paper Extra / Sheet (₹)'}
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={settings.pricing.paperGlossyExtra ?? 15}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        pricing: { ...settings.pricing, paperGlossyExtra: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                {lang === 'hi'
                  ? 'मल्टी-फोटो शीट में कुल फोटो गिनती × 1 फोटो कीमत + पेपर क्वालिटी चार्ज जोड़ा जाता है।'
                  : 'Multi-photo sheets are billed as Total Photos × 1 Photo Price plus chosen Paper Quality upgrade.'}
              </p>
            </div>

            {/* Payment Gateways & UPI */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-blue-600" />
                  <span>
                    {lang === 'hi' ? '3. पेमेंट गेटवे व UPI सेटिंग्स' : '3. Payment Gateways & UPI'}
                  </span>
                </h2>
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 uppercase tracking-wide">
                  {settings.payment.gatewayEnvironment === 'production' ? 'Live / Production' : 'Sandbox / Test'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? 'प्रमुख पेमेंट मोड' : 'Primary Checkout Method'}
                  </label>
                  <select
                    value={settings.payment.activeGateway}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payment: {
                          ...settings.payment,
                          activeGateway: e.target.value as PaymentGatewayProvider,
                        },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm bg-white font-medium"
                  >
                    <option value="upi_qr">Direct UPI QR (Zero Fee)</option>
                    <option value="cashfree">Cashfree Payment Gateway</option>
                    <option value="razorpay">Razorpay Payment Gateway</option>
                    <option value="phonepe">PhonePe Business PG</option>
                    <option value="paytm">Paytm Payment Gateway</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? 'गेटवे एनवायरनमेंट' : 'Gateway Environment'}
                  </label>
                  <select
                    value={settings.payment.gatewayEnvironment}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payment: {
                          ...settings.payment,
                          gatewayEnvironment: e.target.value as GatewayEnvironment,
                        },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm bg-white font-medium"
                  >
                    <option value="sandbox">Sandbox / Test Mode</option>
                    <option value="production">Production / Live Mode</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Merchant UPI ID</label>
                  <input
                    type="text"
                    value={settings.payment.upiId}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payment: { ...settings.payment, upiId: e.target.value },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">UPI Payee Name</label>
                  <input
                    type="text"
                    value={settings.payment.upiPayeeName}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payment: { ...settings.payment, upiPayeeName: e.target.value },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? 'एडमिन कमीशन (%)' : 'Admin Commission (%)'}{' '}
                    {!isSuperAdmin && (
                      <span className="text-[10px] text-blue-700 font-semibold">(Main Admin Only)</span>
                    )}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    readOnly={!isSuperAdmin}
                    disabled={!isSuperAdmin}
                    value={settings.payment.commissionPercent ?? 0}
                    onChange={(e) => {
                      if (!isSuperAdmin) return;
                      setSettings({
                        ...settings,
                        payment: {
                          ...settings.payment,
                          commissionPercent: Math.min(50, Math.max(0, Number(e.target.value) || 0)),
                        },
                      });
                    }}
                    className={`w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums ${
                      !isSuperAdmin ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : ''
                    }`}
                  />
                  <p className="mt-1 text-[10px] text-slate-500">
                    ₹100 → Admin ₹{(settings.payment.commissionPercent ?? 0).toFixed(2)} · Shop ₹
                    {(100 - (settings.payment.commissionPercent ?? 0)).toFixed(2)}
                  </p>
                </div>
              </div>

              {/* Multi-Gateway Credential Tabs */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    {lang === 'hi' ? 'ऑनलाइन गेटवे API सेटिंग्स' : 'Online Gateway Integrations'}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'cashfree', label: 'Cashfree', enabled: settings.payment.cashfree.enabled },
                        { id: 'razorpay', label: 'Razorpay', enabled: settings.payment.razorpay.enabled },
                        { id: 'phonepe', label: 'PhonePe', enabled: settings.payment.phonepe.enabled },
                        { id: 'paytm', label: 'Paytm', enabled: settings.payment.paytm.enabled },
                      ] as const
                    ).map((gw) => (
                      <button
                        key={gw.id}
                        type="button"
                        onClick={() => {
                          setActiveGatewayTab(gw.id);
                          setGatewayTestResult(null);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          activeGatewayTab === gw.id
                            ? 'bg-slate-900 text-white'
                            : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            gw.enabled ? 'bg-emerald-500' : 'bg-slate-300'
                          }`}
                        />
                        <span>{gw.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {activeGatewayTab === 'cashfree' && (
                  <div className="space-y-3 pt-1">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.payment.cashfree.enabled}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            payment: {
                              ...settings.payment,
                              cashfree: { ...settings.payment.cashfree, enabled: e.target.checked },
                            },
                          })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>Enable Cashfree Payment Gateway (PG v3 Orders & Links)</span>
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Cashfree App ID (x-client-id)
                        </label>
                        <input
                          type="text"
                          value={settings.payment.cashfree.appId}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                cashfree: { ...settings.payment.cashfree, appId: e.target.value },
                              },
                            })
                          }
                          placeholder="TEST... or CF..."
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Cashfree Secret Key (x-client-secret)
                        </label>
                        <input
                          type="password"
                          value={settings.payment.cashfree.secretKey}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                cashfree: { ...settings.payment.cashfree, secretKey: e.target.value },
                              },
                            })
                          }
                          placeholder="cfsk_ma_test_..."
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {activeGatewayTab === 'razorpay' && (
                  <div className="space-y-3 pt-1">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.payment.razorpay.enabled}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            payment: {
                              ...settings.payment,
                              razorpay: { ...settings.payment.razorpay, enabled: e.target.checked },
                            },
                          })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>Enable Razorpay Checkout</span>
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Razorpay Key ID
                        </label>
                        <input
                          type="text"
                          value={settings.payment.razorpay.keyId}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                razorpay: { ...settings.payment.razorpay, keyId: e.target.value },
                              },
                            })
                          }
                          placeholder="rzp_test_... or rzp_live_..."
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Razorpay Key Secret
                        </label>
                        <input
                          type="password"
                          value={settings.payment.razorpay.keySecret}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                razorpay: { ...settings.payment.razorpay, keySecret: e.target.value },
                              },
                            })
                          }
                          placeholder="Enter Key Secret"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {activeGatewayTab === 'phonepe' && (
                  <div className="space-y-3 pt-1">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.payment.phonepe.enabled}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            payment: {
                              ...settings.payment,
                              phonepe: { ...settings.payment.phonepe, enabled: e.target.checked },
                            },
                          })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>Enable PhonePe Business Gateway</span>
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Merchant ID
                        </label>
                        <input
                          type="text"
                          value={settings.payment.phonepe.merchantId}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                phonepe: { ...settings.payment.phonepe, merchantId: e.target.value },
                              },
                            })
                          }
                          placeholder="PGTESTPAYUAT"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Salt Key
                        </label>
                        <input
                          type="password"
                          value={settings.payment.phonepe.saltKey}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                phonepe: { ...settings.payment.phonepe, saltKey: e.target.value },
                              },
                            })
                          }
                          placeholder="Salt key UUID"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Salt Index
                        </label>
                        <input
                          type="text"
                          value={settings.payment.phonepe.saltIndex}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                phonepe: { ...settings.payment.phonepe, saltIndex: e.target.value },
                              },
                            })
                          }
                          placeholder="1"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {activeGatewayTab === 'paytm' && (
                  <div className="space-y-3 pt-1">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.payment.paytm.enabled}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            payment: {
                              ...settings.payment,
                              paytm: { ...settings.payment.paytm, enabled: e.target.checked },
                            },
                          })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>Enable Paytm Payment Gateway</span>
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Merchant ID (MID)
                        </label>
                        <input
                          type="text"
                          value={settings.payment.paytm.merchantId}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                paytm: { ...settings.payment.paytm, merchantId: e.target.value },
                              },
                            })
                          }
                          placeholder="Merchant MID"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Merchant Key
                        </label>
                        <input
                          type="password"
                          value={settings.payment.paytm.merchantKey}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                paytm: { ...settings.payment.paytm, merchantKey: e.target.value },
                              },
                            })
                          }
                          placeholder="Merchant Key"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Website Name
                        </label>
                        <input
                          type="text"
                          value={settings.payment.paytm.websiteName}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              payment: {
                                ...settings.payment,
                                paytm: { ...settings.payment.paytm, websiteName: e.target.value },
                              },
                            })
                          }
                          placeholder="WEBSTAGING / DEFAULT"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    disabled={testingGateway}
                    onClick={() => void handleTestGateway(activeGatewayTab)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                  >
                    {testingGateway ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                    )}
                    <span>Test {activeGatewayTab.toUpperCase()} Credentials</span>
                  </button>
                  <span className="text-[11px] text-slate-500">
                    Secrets stay encrypted/masked on server & never exposed publicly.
                  </span>
                </div>

                {gatewayTestResult && (
                  <div
                    className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center gap-2 ${
                      gatewayTestResult.ok
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-red-50 text-red-800 border border-red-200'
                    }`}
                  >
                    {gatewayTestResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{gatewayTestResult.text}</span>
                  </div>
                )}
              </div>

              <div className="space-y-2.5 pt-1">
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.payment.upiQrEnabled !== false}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payment: { ...settings.payment, upiQrEnabled: e.target.checked },
                      })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    {lang === 'hi'
                      ? 'ग्राहकों के लिए डायरेक्ट UPI QR कोड पेमेंट सक्षम करें (Enable UPI QR)'
                      : 'Enable Direct UPI QR payment option for customers'}
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.payment.autoPrintOnPayment}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setPendingAutoPrintConfirm({ type: 'enable_auto_payment' });
                      } else {
                        setSettings({
                          ...settings,
                          payment: { ...settings.payment, autoPrintOnPayment: false },
                        });
                      }
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    {lang === 'hi'
                      ? 'पेमेंट होते ही ऑटो-प्रिंट शुरू करें'
                      : 'Auto-print immediately after payment'}
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.payment.requirePhotoAdminApproval !== false}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payment: {
                          ...settings.payment,
                          requirePhotoAdminApproval: e.target.checked,
                        },
                      })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    {lang === 'hi'
                      ? 'ग्राहक फोटो प्रिंट से पहले एडमिन अप्रूवल आवश्यक रखें (Approve के बाद ही प्रिंट होगा)'
                      : 'Require Shop Admin approval before customer Photo Prints are dispatched to printer'}
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.payment.requireBlankPageAdminApproval !== false}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payment: {
                          ...settings.payment,
                          requireBlankPageAdminApproval: e.target.checked,
                        },
                      })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    {lang === 'hi'
                      ? 'AI द्वारा खाली/काला/सिंगल-कलर पेज पकड़े जाने पर एडमिन अप्रूवल के बाद ही प्रिंट करें'
                      : 'Hold AI-flagged Blank / Full-Black / Solid-Color pages for Shop Admin approval before printing'}
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.payment.requireCustomerPhone)}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payment: {
                          ...settings.payment,
                          requireCustomerPhone: e.target.checked,
                        },
                      })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    {lang === 'hi'
                      ? 'शॉप प्रिंट अपलोड से पहले ग्राहक मोबाइल नंबर अनिवार्य (Required) रखें (बंद रहने पर नंबर जरूरी नहीं रहेगा)'
                      : 'Require 10-digit customer mobile number before print upload (leave unchecked to make mobile number optional)'}
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.payment.sandboxInstantPayEnabled}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payment: { ...settings.payment, sandboxInstantPayEnabled: e.target.checked },
                      })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    {lang === 'hi'
                      ? 'टेस्टिंग सैंडबॉक्स पेमेंट बटन सक्षम करें'
                      : 'Enable Sandbox Instant Pay button'}
                  </span>
                </label>
              </div>
            </div>

            {/* Printer Hardware & Admin PC Printer Pickup (USB / Wi-Fi / LAN) */}
            {(isSuperAdmin || editingShop.accessPermissions?.printerSettings !== false) && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Printer className="w-4 h-4 text-blue-600" />
                    <span>
                      {lang === 'hi'
                        ? '4. एडमिन PC प्रिंटर पिक-अप (USB / Wi-Fi / LAN)'
                        : '4. Admin PC Printer Pickup (USB / Wi-Fi / LAN)'}
                    </span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {lang === 'hi'
                      ? 'अपने शॉप एडमिन PC से USB, Wi-Fi, LAN या नेटवर्क प्रिंटर सीधे स्कैन कर चुनें।'
                      : 'Pick up USB, Wi-Fi, LAN, or shared printers directly from your shop Admin PC.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showOfflinePrinters}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setShowOfflinePrinters(checked);
                        if (token && editingShopId) {
                          void fetchSystemPrinters(token, editingShopId, checked);
                        }
                      }}
                      className="rounded border-slate-300"
                    />
                    <span>{lang === 'hi' ? 'ऑफ़लाइन / वर्चुअल भी दिखाएं' : 'Show Offline / Virtual'}</span>
                  </label>
                  <button
                    type="button"
                    disabled={scanningPrinters}
                    onClick={() =>
                      token && editingShopId && void fetchSystemPrinters(token, editingShopId, showOfflinePrinters)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer disabled:opacity-50"
                  >
                    {scanningPrinters ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>{lang === 'hi' ? 'प्रिंटर रीफ्रेश करें' : 'Refresh Printers'}</span>
                  </button>
                </div>
              </div>

              {/* Admin PC Pickup Action Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => void handleWebUsbPickup()}
                  className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer"
                >
                  <Usb className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>{lang === 'hi' ? 'USB प्रिंटर स्कैन (PC)' : 'USB Printer (This PC)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPrinterPickupPanel((prev) => (prev === 'network' ? 'none' : 'network'))
                  }
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    printerPickupPanel === 'network'
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-blue-200 bg-blue-50/70 text-blue-800 hover:bg-blue-100'
                  }`}
                >
                  <Wifi className="w-4 h-4 shrink-0" />
                  <span>{lang === 'hi' ? 'Wi-Fi / LAN प्रिंटर जोड़ें' : 'Wi-Fi / LAN IP Pickup'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPrinterPickupPanel((prev) => (prev === 'windows_pc' ? 'none' : 'windows_pc'))
                  }
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    printerPickupPanel === 'windows_pc'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200'
                  }`}
                >
                  <Laptop className="w-4 h-4 shrink-0" />
                  <span>{lang === 'hi' ? 'Windows PC 1-क्लिक पिक-अप' : 'Windows PC 1-Click Pickup'}</span>
                </button>
              </div>

              {pickupNotice && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${
                    pickupNotice.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <span>{pickupNotice.text}</span>
                  <button
                    type="button"
                    onClick={() => setPickupNotice(null)}
                    className="text-[11px] font-semibold opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Wi-Fi / LAN / Manual IP Pickup Drawer */}
              {printerPickupPanel === 'network' && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-blue-950 flex items-center gap-1.5">
                      <Network className="w-4 h-4 text-blue-600" />
                      {lang === 'hi'
                        ? 'Wi-Fi / LAN IP या शेयर किए गए प्रिंटर को जोड़ें व टेस्ट करें'
                        : 'Probe & Pick Up Wi-Fi / LAN / Shared Printer'}
                    </span>
                    <button
                      type="button"
                      disabled={scanningLanSubnet}
                      onClick={() => void handleScanLocalSubnet()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer disabled:opacity-50"
                    >
                      {scanningLanSubnet ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Search className="w-3 h-3" />
                      )}
                      <span>{lang === 'hi' ? 'ऑटो LAN/Wi-Fi स्कैन' : 'Auto Scan LAN/Wi-Fi'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Connection Type
                      </label>
                      <select
                        value={lanConnType}
                        onChange={(e) => setLanConnType(e.target.value as PrinterConnectionType)}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      >
                        <option value="wifi">Wi-Fi / Wireless (IPP/WSD)</option>
                        <option value="lan">LAN / Ethernet (IP / TCP 9100)</option>
                        <option value="usb">USB Port (USB001 / Local)</option>
                        <option value="shared">Windows Shared (\\PC\Printer)</option>
                        <option value="bluetooth">Bluetooth Thermal/Printer</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        IP / URL / Port
                      </label>
                      <input
                        type="text"
                        value={lanTargetInput}
                        onChange={(e) => setLanTargetInput(e.target.value)}
                        placeholder={
                          lanConnType === 'usb'
                            ? 'USB001'
                            : lanConnType === 'shared'
                            ? '\\\\COUNTER-PC\\Canon-G3010'
                            : '192.168.1.50'
                        }
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Printer Name (OS / Friendly)
                      </label>
                      <input
                        type="text"
                        value={lanPrinterNameInput}
                        onChange={(e) => setLanPrinterNameInput(e.target.value)}
                        placeholder="Epson L8050 Wi-Fi / HP M404dn"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Auto-Assign Role
                      </label>
                      <select
                        value={lanAssignRole}
                        onChange={(e) =>
                          setLanAssignRole(e.target.value as '' | 'bw' | 'color' | 'photo')
                        }
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      >
                        <option value="">Add to List Only</option>
                        <option value="bw">Set as B&amp;W Printer</option>
                        <option value="color">Set as Color Printer</option>
                        <option value="photo">Set as Photo Printer</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      {lang === 'hi'
                        ? 'टिप: क्लाउड होस्टिंग में Admin PC का IP बाहर से पिंग नहीं होता—फिर भी प्रिंटर सेव होकर आपके PC एजेंट से प्रिंट करेगा।'
                        : 'Tip: If hosted on cPanel/Cloud, local router IPs (192.168.x.x) still save cleanly for your Admin PC agent.'}
                    </span>
                    <button
                      type="button"
                      disabled={probingLan}
                      onClick={() => void handleProbeAndAddNetworkPrinter()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                    >
                      {probingLan ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      <span>{lang === 'hi' ? 'प्रिंटर पिक-अप व सेव करें' : 'Probe & Pick Up Printer'}</span>
                    </button>
                  </div>

                  {lanDiscoveredList.length > 0 && (
                    <div className="pt-2 border-t border-blue-200 space-y-1.5">
                      <p className="text-[11px] font-semibold text-blue-900">
                        Subnet Scan Found {lanDiscoveredList.length} Printer(s):
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {lanDiscoveredList.map((dp) => (
                          <button
                            key={`${dp.ipAddress}-${dp.name}`}
                            type="button"
                            onClick={() =>
                              void registerAdminPcPrinter({
                                name: dp.name,
                                driver: dp.driver,
                                connectionType: dp.connectionType || 'lan',
                                source: 'admin_pc_network',
                                portName: dp.portName,
                                ipAddress: dp.ipAddress,
                                status: dp.status,
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-100 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span className="font-mono">{dp.ipAddress || dp.name}</span>
                            <span className="text-slate-400">({dp.driver})</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Windows Admin PC 1-Click Pickup Drawer */}
              {printerPickupPanel === 'windows_pc' && (() => {
                const originUrl = `${window.location.origin}${getAppBasePath()}`;
                const shopKey = shops.find((s) => s.id === editingShopId)?.agentKey || '';
                const oneLinePs = `powershell -NoProfile -ExecutionPolicy Bypass -Command "$pm=@{};Get-PrinterPort -EA SilentlyContinue|%{$pm[$_.Name]=$_.PrinterHostAddress};$l=@(Get-Printer|%{ $pn=[string]$_.PortName;$ip=if($pn -and $pm[$pn]){$pm[$pn]}else{''};$ct=if($pn -match '^USB|^DOT4'){'usb'}elseif($pn -match '^WSD|wifi|ipp'){'wifi'}elseif($ip -or $pn -match '^IP_|TCP'){'lan'}elseif($pn -match '^\\\\\\\\'){'shared'}else{'unknown'};@{name=$_.Name;driver=$_.DriverName;status=[string]$_.PrinterStatus;isDefault=[bool]$_.Default;connectionType=$ct;portName=$pn;ipAddress=$ip}});Invoke-RestMethod -Uri '${originUrl}/api/agent/printers' -Headers @{'X-Agent-Key'='${shopKey}'} -Method Post -ContentType 'application/json' -Body (@{printers=$l}|ConvertTo-Json -Depth 4)"`;
                return (
                  <div className="rounded-xl border border-slate-300 bg-slate-900 text-slate-100 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-white">
                          {lang === 'hi'
                            ? 'Windows Admin PC से सभी USB / Wi-Fi / LAN प्रिंटर 1 क्लिक में उठाएं'
                            : 'Instant Pickup from Windows Admin PC (USB + Wi-Fi + LAN + Shared)'}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {lang === 'hi'
                            ? 'फ़ाइल डाउनलोड करके अपने काउंटर PC पर Double-Click करें — सारे प्रिंटर तुरंत यहाँ दिख जाएंगे।'
                            : 'Download and double-click on your shop Windows PC — all installed printers sync live here in 2 seconds.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void downloadProtectedFile(
                            `/api/admin/clients/windows?shopId=${encodeURIComponent(editingShopId)}&mode=pickup-cmd`,
                            `PrintFlow-${editingShopId}-Pickup-Printers.cmd`
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 cursor-pointer shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{lang === 'hi' ? '1-Click Pickup (.cmd) डाउनलोड' : 'Download 1-Click Pickup (.cmd)'}</span>
                      </button>
                    </div>

                    <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Or paste in Windows PowerShell / Win+R:</span>
                        <button
                          type="button"
                          onClick={() => copyText(oneLinePs)}
                          className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
                        >
                          {copiedUrl === oneLinePs ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedUrl === oneLinePs ? 'Copied' : 'Copy Command'}</span>
                        </button>
                      </div>
                      <p className="text-[10px] font-mono text-slate-300 break-all line-clamp-2">
                        {oneLinePs}
                      </p>
                    </div>
                  </div>
                );
              })()}

              {/* System & Admin PC Picked-Up Printers List */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-700">
                      {systemPrinters.length > 0
                        ? `${systemPrinters.length} Active Ready Printer(s)`
                        : lang === 'hi'
                        ? 'कोई सक्रिय रेडी प्रिंटर अभी कनेक्टेड नहीं है'
                        : 'No active ready printer currently connected'}
                    </span>
                    {!showOfflinePrinters && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                        {lang === 'hi' ? 'केवल लाइव कनेक्टेड रेडी प्रिंटर' : 'Live Connected Ready Only'}
                      </span>
                    )}
                    {Boolean(systemPrinterMeta?.filteredOutCount && systemPrinterMeta.filteredOutCount > 0) && (
                      <span className="text-[11px] text-amber-700 font-medium">
                        ({systemPrinterMeta?.filteredOutCount}{' '}
                        {lang === 'hi' ? 'ऑफ़लाइन/वर्चुअल छिपाए गए' : 'offline/virtual hidden'})
                      </span>
                    )}
                  </div>
                  {systemPrinterMeta && (
                    <span className="text-[11px] font-mono text-slate-500">
                      OS ({systemPrinterMeta.osPlatform}): {systemPrinterMeta.osPrinterCount} · PC Agent:{' '}
                      {systemPrinterMeta.pcAgentOnline ? 'Online' : 'Offline'} ({systemPrinterMeta.agentPrinterCount})
                    </span>
                  )}
                </div>

                {systemPrinters.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {systemPrinters.map((p) => {
                      const conn = p.connectionType || 'unknown';
                      const isRemovable =
                        p.source === 'admin_pc_usb' ||
                        p.source === 'admin_pc_network' ||
                        p.source === 'admin_pc_manual';
                      const connLabel =
                        conn === 'usb'
                          ? 'USB'
                          : conn === 'wifi'
                          ? 'Wi-Fi'
                          : conn === 'lan'
                          ? 'LAN'
                          : conn === 'bluetooth'
                          ? 'BT'
                          : conn === 'shared'
                          ? 'Shared'
                          : conn === 'virtual'
                          ? 'Virtual'
                          : p.source === 'windows_agent'
                          ? 'Agent'
                          : 'OS';
                      const connColor =
                        conn === 'usb'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : conn === 'wifi'
                          ? 'bg-sky-50 text-sky-700 border-sky-200'
                          : conn === 'lan'
                          ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                          : conn === 'bluetooth'
                          ? 'bg-violet-50 text-violet-700 border-violet-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200';
                      const isBw = settings.printers.bwPrinterName === p.name;
                      const isColor = settings.printers.colorPrinterName === p.name;
                      const isPhoto = settings.printers.photoPrinterName === p.name;

                      return (
                        <div
                          key={`${p.source}-${p.name}`}
                          className="rounded-xl border border-slate-200 bg-white p-2.5 flex flex-col gap-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    /disable|offline|error/i.test(p.status) ? 'bg-amber-500' : 'bg-emerald-500'
                                  }`}
                                />
                                <span className="font-mono text-xs font-semibold text-slate-900 truncate">
                                  {p.name}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${connColor}`}
                                >
                                  {conn === 'usb' && <Usb className="w-2.5 h-2.5" />}
                                  {conn === 'wifi' && <Wifi className="w-2.5 h-2.5" />}
                                  {conn === 'lan' && <Cable className="w-2.5 h-2.5" />}
                                  {conn === 'bluetooth' && <Bluetooth className="w-2.5 h-2.5" />}
                                  <span>{connLabel}</span>
                                </span>
                                {p.isDefault && (
                                  <span className="text-[10px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                                    Default
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-500 font-mono truncate mt-0.5">
                                {p.ipAddress || p.portName || p.driver} · {p.status}
                              </p>
                            </div>
                            {isRemovable && (
                              <button
                                type="button"
                                onClick={() => void handleRemoveRegisteredPrinter(p.name)}
                                className="text-slate-400 hover:text-red-600 p-1 cursor-pointer shrink-0"
                                title="Remove printer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => assignDetectedPrinterToRole(p.name, 'bw')}
                              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold border cursor-pointer transition-colors ${
                                isBw
                                  ? 'border-slate-900 bg-slate-900 text-white'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {isBw ? '✓ B&W' : 'Use B&W'}
                            </button>
                            <button
                              type="button"
                              onClick={() => assignDetectedPrinterToRole(p.name, 'color')}
                              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold border cursor-pointer transition-colors ${
                                isColor
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-blue-50'
                              }`}
                            >
                              {isColor ? '✓ Color' : 'Use Color'}
                            </button>
                            <button
                              type="button"
                              onClick={() => assignDetectedPrinterToRole(p.name, 'photo')}
                              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold border cursor-pointer transition-colors ${
                                isPhoto
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50'
                              }`}
                            >
                              {isPhoto ? '✓ Photo' : 'Use Photo'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    {lang === 'hi'
                      ? 'ऊपर दिए गए USB प्रिंटर, Wi-Fi / LAN IP पिक-अप या Windows PC 1-क्लिक पिक-अप बटन से अपने शॉप PC के सभी प्रिंटर जोड़ें।'
                      : 'Click "USB Printer (This PC)", "Wi-Fi / LAN IP Pickup", or "Windows PC 1-Click Pickup" above to import printers directly from your Admin PC.'}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    {
                      key: 'bw' as const,
                      label: 'B&W Printer',
                      field: 'bwPrinterName' as const,
                      value: settings.printers.bwPrinterName,
                    },
                    {
                      key: 'color' as const,
                      label: 'Color Printer',
                      field: 'colorPrinterName' as const,
                      value: settings.printers.colorPrinterName,
                    },
                    {
                      key: 'photo' as const,
                      label: 'Photo Printer',
                      field: 'photoPrinterName' as const,
                      value: settings.printers.photoPrinterName,
                    },
                  ] as const
                ).map((item) => {
                  const inSystemList = systemPrinters.some((p) => p.name === item.value);
                  const isCustom = customPrinterMode[item.key];
                  return (
                    <div key={item.key} className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-600">{item.label}</label>
                      <select
                        value={isCustom ? '__custom__' : item.value}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === '__custom__') {
                            setCustomPrinterMode((prev) => ({ ...prev, [item.key]: true }));
                          } else {
                            setCustomPrinterMode((prev) => ({ ...prev, [item.key]: false }));
                            setSettings({
                              ...settings,
                              printers: { ...settings.printers, [item.field]: val },
                            });
                          }
                        }}
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm bg-white"
                      >
                        <option value="">
                          {lang === 'hi'
                            ? '-- प्रिंटर चुनें (सिस्टम डिफ़ॉल्ट) --'
                            : '-- Select Printer (System Default) --'}
                        </option>
                        {systemPrinters.length > 0 && (
                          <optgroup label="Detected System Installed Printers">
                            {systemPrinters.map((p) => (
                              <option key={`${item.key}-${p.name}`} value={p.name}>
                                {p.name} — {p.status}
                                {p.isDefault ? ' (Default)' : ''}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {!inSystemList && item.value && (
                          <optgroup label="Current Configured Printer">
                            <option value={item.value}>{item.value}</option>
                          </optgroup>
                        )}
                        <option value="__custom__">+ Custom / Manual Printer Name...</option>
                      </select>
                      {isCustom && (
                        <input
                          type="text"
                          value={item.value}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              printers: { ...settings.printers, [item.field]: e.target.value },
                            })
                          }
                          placeholder="Enter exact OS printer name"
                          className="w-full min-h-[38px] rounded-lg border border-blue-300 bg-blue-50/40 px-3 text-xs font-mono"
                        />
                      )}
                    </div>
                  );
                })}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">Paper Tray Sheets</label>
                  <input
                    type="number"
                    min="0"
                    value={settings.printers.paperTrayRemaining}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        printers: { ...settings.printers, paperTrayRemaining: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Spooler Bridge Mode</label>
                  <select
                    value={settings.printers.bridgeMode}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        printers: {
                          ...settings.printers,
                          bridgeMode: e.target.value as BusinessSettings['printers']['bridgeMode'],
                        },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm bg-white"
                  >
                    <option value="browser_auto">Browser / Kiosk Auto-Print</option>
                    <option value="local_agent">Windows / Android Print Agent (Queued)</option>
                    <option value="ipp_network">Network Printer (Direct IPP / RAW TCP 9100)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Network Printer Endpoint (IPP / Wi-Fi / LAN TCP 9100)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={settings.printers.ippEndpoint}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          printers: { ...settings.printers, ippEndpoint: e.target.value },
                        })
                      }
                      placeholder="192.168.1.50 or http://192.168.1.50:631/ipp/print or socket://192.168.1.50:9100"
                      className="flex-1 min-h-[42px] rounded-lg border border-slate-300 px-3 text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={testingNetworkPrinter}
                      onClick={() => void handleTestNetworkPrinter()}
                      className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {testingNetworkPrinter ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>{lang === 'hi' ? 'टेस्ट नेटवर्क प्रिंट' : 'Test Network Print'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {networkPrintResult && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                    networkPrintResult.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  {networkPrintResult.text}
                </div>
              )}

              {editingShop && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                    editingShop.pcAgentOnline
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Monitor className="w-4 h-4" />
                    <span>
                      {editingShop.pcAgentOnline
                        ? `Shop PC Agent ONLINE: ${editingShop.agentDeviceName || 'Counter PC'}`
                        : 'Shop PC Agent is currently OFFLINE (Install/Start Windows Agent to auto-print on USB & private LAN printers)'}
                    </span>
                  </span>
                  {editingShop.agentLastSeenAt && (
                    <span className="font-mono text-[11px]">
                      Last heartbeat: {new Date(editingShop.agentLastSeenAt).toLocaleTimeString()}
                    </span>
                  )}
                </div>
              )}
            </div>
            )}

            {/* WhatsApp Bot Config */}
            {(isSuperAdmin || editingShop.accessPermissions?.whatsapp !== false) && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                {lang === 'hi' ? '5. इस शॉप का वाट्सअप नंबर व बॉट' : '5. Shop WhatsApp Number & Bot'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    WhatsApp Business Number
                  </label>
                  <input
                    type="text"
                    value={settings.whatsapp.businessNumber}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        whatsapp: { ...settings.whatsapp, businessNumber: e.target.value },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Default Color Mode
                  </label>
                  <select
                    value={settings.whatsapp.defaultColorMode}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        whatsapp: {
                          ...settings.whatsapp,
                          defaultColorMode: e.target.value === 'color' ? 'color' : 'bw',
                        },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm bg-white"
                  >
                    <option value="bw">Black & White</option>
                    <option value="color">Full Color</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Auto-Reply Welcome Message
                </label>
                <textarea
                  rows={2}
                  value={settings.whatsapp.welcomeMessage}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      whatsapp: { ...settings.whatsapp, welcomeMessage: e.target.value },
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 p-3 text-sm"
                />
              </div>

              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.whatsapp.enabled}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        whatsapp: { ...settings.whatsapp, enabled: e.target.checked },
                      })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>Enable WhatsApp Print</span>
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.whatsapp.autoReplyOnUpload}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        whatsapp: { ...settings.whatsapp, autoReplyOnUpload: e.target.checked },
                      })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>Auto-Reply Payment Link</span>
                </label>
              </div>
            </div>
            )}

            {/* Supported Formats & Admin Passcode */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                {lang === 'hi' ? '6. फाइल फॉर्मेट और सुरक्षा' : '6. File Formats & Security'}
              </h2>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-2">
                  Allowed Extensions
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_EXTENSIONS.map((ext) => {
                    const active = settings.formats.allowedExtensions.includes(ext);
                    return (
                      <button
                        key={ext}
                        type="button"
                        onClick={() => {
                          const next = active
                            ? settings.formats.allowedExtensions.filter((x) => x !== ext)
                            : [...settings.formats.allowedExtensions, ext];
                          if (next.length > 0) {
                            setSettings({
                              ...settings,
                              formats: { ...settings.formats, allowedExtensions: next },
                            });
                          }
                        }}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-mono font-medium cursor-pointer transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-slate-50 text-slate-500'
                        }`}
                      >
                        {ext}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Max Size (MB)</label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={settings.formats.maxFileSizeMb}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        formats: { ...settings.formats, maxFileSizeMb: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Auto-Delete (Hrs)</label>
                  <input
                    type="number"
                    min="1"
                    value={settings.formats.autoDeleteHours}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        formats: { ...settings.formats, autoDeleteHours: Number(e.target.value) },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              {(isSuperAdmin ? !authStatus.envControlled : true) && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <label className="block text-xs font-medium text-slate-600">
                    {isSuperAdmin
                      ? lang === 'hi'
                        ? 'मेन एडमिन पासकोड बदलें'
                        : 'Update Main Admin Passcode'
                      : lang === 'hi'
                      ? 'मेरा शॉप ओनर पासवर्ड बदलें'
                      : 'Update My Shop Owner Password'}
                  </label>
                  {passcodeChangeError && (
                    <p className="text-[11px] font-medium text-red-700">{passcodeChangeError}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {!isSuperAdmin && (
                      <input
                        type="password"
                        value={currentPasscodeInput}
                        onChange={(e) => setCurrentPasscodeInput(e.target.value)}
                        placeholder={lang === 'hi' ? 'पुराना पासवर्ड' : 'Current password'}
                        className="flex-1 min-w-[130px] min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
                      />
                    )}
                    <input
                      type="password"
                      value={newPasscodeInput}
                      onChange={(e) => setNewPasscodeInput(e.target.value)}
                      placeholder={lang === 'hi' ? 'नया पासवर्ड (min 4)' : 'New passcode (min 4 chars)'}
                      className="flex-1 min-w-[140px] min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void handleChangePasscode()}
                      className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      Update
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 7. Loyalty Points & Earn Rate */}
            <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Award className="w-5 h-5 text-amber-600" />
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {lang === 'hi' ? '7. लॉयल्टी पॉइंट्स व अर्न रेट सेटिंग्स' : '7. Loyalty Points & Earn Rate'}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {lang === 'hi'
                        ? 'ग्राहकों को प्रत्येक पूर्ण प्रिंट जॉब पर कितने लॉयल्टी पॉइंट्स मिलें, यहाँ सेट करें।'
                        : 'Configure how customers earn loyalty points for each completed print job at this shop.'}
                    </p>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.loyalty.enabled}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        loyalty: { ...settings.loyalty, enabled: e.target.checked },
                      })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    {lang === 'hi' ? 'लॉयल्टी पॉइंट्स चालू करें' : 'Enable Loyalty Points'}
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? 'अर्न करने का आधार (Earn Basis)' : 'Earn Basis'}
                  </label>
                  <select
                    value={settings.loyalty.earnMode}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        loyalty: {
                          ...settings.loyalty,
                          earnMode: e.target.value as BusinessSettings['loyalty']['earnMode'],
                        },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="per_rupee">
                      {lang === 'hi' ? 'प्रति ₹1 खर्च पर पॉइंट्स' : 'Points per ₹1 spent'}
                    </option>
                    <option value="per_page">
                      {lang === 'hi' ? 'प्रति प्रिंट पेज पर पॉइंट्स' : 'Points per printed page'}
                    </option>
                    <option value="per_job">
                      {lang === 'hi' ? 'प्रति प्रिंट जॉब निश्चित पॉइंट्स' : 'Fixed points per printed job'}
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {lang === 'hi' ? 'अर्न रेट (Points Rate)' : 'Earn Rate (Points)'}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="1000"
                    value={settings.loyalty.earnRate}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        loyalty: {
                          ...settings.loyalty,
                          earnRate: Math.max(0, Number(e.target.value) || 0),
                        },
                      })
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums text-slate-900"
                  />
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900">
                  <span className="block text-[11px] text-amber-700 font-medium">
                    {lang === 'hi' ? 'उदाहरण प्रीव्यू (10 पेज, ₹50 ऑर्डर)' : 'Live Preview (10 pages, ₹50 order)'}
                  </span>
                  <span className="font-mono font-bold tabular-nums text-sm">
                    {!settings.loyalty.enabled || settings.loyalty.earnRate <= 0
                      ? '0 pts'
                      : settings.loyalty.earnMode === 'per_page'
                      ? `+${Math.max(1, Math.floor(10 * settings.loyalty.earnRate))} pts`
                      : settings.loyalty.earnMode === 'per_job'
                      ? `+${Math.max(1, Math.floor(settings.loyalty.earnRate))} pts`
                      : `+${Math.max(1, Math.floor(50 * settings.loyalty.earnRate))} pts`}
                  </span>
                </div>
              </div>
            </div>

            {/* 8. Google AdSense Integration (Main Admin & Shop Owners) */}
            {(() => {
              const adCfg = settings.adsense || {
                enabled: false,
                publisherId: '',
                topBannerSlotId: '',
                bottomBannerSlotId: '',
                postInlineSlotId: '',
                formSidebarSlotId: '',
                adFormat: 'auto' as const,
                manualAdsEnabled: false,
                manualAds: [],
              };
              const cleanPub = adCfg.publisherId.trim();
              const isValidPub = /^ca-pub-\d{10,20}$/i.test(cleanPub);
              const updateAdCfg = (patch: Partial<typeof adCfg>) =>
                setSettings({
                  ...settings,
                  adsense: { ...adCfg, ...patch },
                });

              return (
                <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Megaphone className="w-5 h-5 text-blue-600" />
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          {lang === 'hi'
                            ? '8. Google AdSense व विज्ञापन स्लॉट (Customer Portal)'
                            : '8. Google AdSense & Portal Ad Slots'}
                        </h2>
                        <p className="text-xs text-slate-500">
                          {lang === 'hi'
                            ? 'कस्टमर पोर्टल (Print, Posts व Forms) पर AdSense चालू करें; कस्टम बैनर विज्ञापन हेतु "Posts, Forms & Ads" टैब खोलें।'
                            : 'Configure AdSense Publisher ID & slots; use "Posts, Forms & Ads → AdSense & Ads" for manual custom banners/cards.'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={adCfg.enabled}
                          onChange={(e) => updateAdCfg({ enabled: e.target.checked })}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                        <span>
                          {lang === 'hi' ? 'AdSense चालू करें' : 'Enable AdSense'}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setActiveSubTab('services')}
                        className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {lang === 'hi' ? 'मैनुअल विज्ञापन खोलें →' : 'Manage Manual Ads →'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Publisher ID (ca-pub-...)
                      </label>
                      <input
                        type="text"
                        value={adCfg.publisherId}
                        onChange={(e) => updateAdCfg({ publisherId: e.target.value.trim() })}
                        placeholder="ca-pub-1234567890123456"
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'Top Banner Slot ID' : 'Top Banner Slot ID'}
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={adCfg.topBannerSlotId}
                        onChange={(e) =>
                          updateAdCfg({ topBannerSlotId: e.target.value.replace(/\D/g, '') })
                        }
                        placeholder="1234567890"
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'Bottom Banner Slot ID' : 'Bottom Banner Slot ID'}
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={adCfg.bottomBannerSlotId}
                        onChange={(e) =>
                          updateAdCfg({ bottomBannerSlotId: e.target.value.replace(/\D/g, '') })
                        }
                        placeholder="0987654321"
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'Post Feed Inline Slot ID' : 'Post Feed Inline Slot ID'}
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={adCfg.postInlineSlotId || ''}
                        onChange={(e) =>
                          updateAdCfg({ postInlineSlotId: e.target.value.replace(/\D/g, '') })
                        }
                        placeholder="1122334455"
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'Form Sidebar Slot ID' : 'Form Sidebar Slot ID'}
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={adCfg.formSidebarSlotId || ''}
                        onChange={(e) =>
                          updateAdCfg({ formSidebarSlotId: e.target.value.replace(/\D/g, '') })
                        }
                        placeholder="5544332211"
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono tabular-nums text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'Ad Format' : 'Ad Format'}
                      </label>
                      <select
                        value={adCfg.adFormat || 'auto'}
                        onChange={(e) =>
                          updateAdCfg({
                            adFormat: e.target.value as 'auto' | 'horizontal' | 'rectangle',
                          })
                        }
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                      >
                        <option value="auto">Auto (Responsive)</option>
                        <option value="horizontal">Horizontal Banner</option>
                        <option value="rectangle">Rectangle</option>
                      </select>
                    </div>
                  </div>

                  {isValidPub && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>/ads.txt:</strong>{' '}
                        <span className="font-mono">
                          google.com, {cleanPub.replace(/^ca-/i, '')}, DIRECT, f08c47fec0942fa0
                        </span>
                      </span>
                      <span className="text-[11px] text-emerald-700 font-semibold">
                        {lang === 'hi' ? 'ads.txt स्वतः सक्रिय' : 'Served automatically at /ads.txt'}
                      </span>
                    </div>
                  )}
                </div>
              );
            })()}
            {/* 9. Home Delivery, COD & Shop Map Location (Main Admin & Shop Owners) */}
            {(() => {
              const delCfg = settings.delivery || {
                enabled: false,
                minPages: 100,
                deliveryCharge: 30,
                cashOnDeliveryEnabled: true,
              };
              const updateDelCfg = (patch: Partial<typeof delCfg>) =>
                setSettings({
                  ...settings,
                  delivery: { ...delCfg, ...patch },
                });

              const detectShopGps = () => {
                if (typeof navigator === 'undefined' || !navigator.geolocation) return;
                setLocatingShopGps(true);
                navigator.geolocation.getCurrentPosition(
                  async (pos) => {
                    try {
                      const lat = pos.coords.latitude;
                      const lng = pos.coords.longitude;
                      let address = settings.shopAddress || '';
                      try {
                        const res = await fetch(apiUrl(`/api/maps/geocode?lat=${lat}&lng=${lng}`));
                        const data = await res.json();
                        if (res.ok && data?.top?.formattedAddress) {
                          address = data.top.formattedAddress;
                        }
                      } catch {
                        // keep fallback shopAddress
                      }
                      updateDelCfg({
                        shopLocation: {
                          lat,
                          lng,
                          address,
                          updatedAt: new Date().toISOString(),
                        },
                      });
                    } finally {
                      setLocatingShopGps(false);
                    }
                  },
                  () => {
                    setLocatingShopGps(false);
                  },
                  { enableHighAccuracy: true, timeout: 12000 }
                );
              };

              return (
                <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Truck className="w-5 h-5 text-indigo-600" />
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          {lang === 'hi'
                            ? '9. होम डिलीवरी (100+ पेज), COD व शॉप GPS लोकेशन'
                            : '9. Home Delivery (100+ Pages), Cash on Delivery & Shop GPS'}
                        </h2>
                        <p className="text-xs text-slate-500">
                          {lang === 'hi'
                            ? 'न्यूनतम पेज सीमा, डिलीवरी चार्ज, Cash on Delivery और लाइव ट्रैकिंग के लिए अपनी शॉप की लोकेशन सेट करें।'
                            : 'Enable customer home delivery above minimum pages, set delivery fee, toggle COD, and pin shop origin on the live map.'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={delCfg.enabled}
                          onChange={(e) => updateDelCfg({ enabled: e.target.checked })}
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                        />
                        <span>
                          {lang === 'hi' ? 'होम डिलीवरी सक्रिय करें' : 'Enable Home Delivery'}
                        </span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={delCfg.cashOnDeliveryEnabled}
                          onChange={(e) => updateDelCfg({ cashOnDeliveryEnabled: e.target.checked })}
                          className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                        />
                        <span>
                          {lang === 'hi' ? 'Cash on Delivery (COD) चालू करें' : 'Allow Cash on Delivery'}
                        </span>
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'न्यूनतम पेज (डिलीवरी हेतु)' : 'Minimum Pages for Delivery'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        value={delCfg.minPages}
                        onChange={(e) =>
                          updateDelCfg({ minPages: Math.max(1, Number(e.target.value) || 100) })
                        }
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'डिलीवरी चार्ज (₹)' : 'Delivery Charge (₹)'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        value={delCfg.deliveryCharge}
                        onChange={(e) =>
                          updateDelCfg({ deliveryCharge: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono text-slate-900"
                      />
                    </div>

                    <div className="flex flex-col justify-end">
                      <button
                        type="button"
                        disabled={locatingShopGps}
                        onClick={detectShopGps}
                        className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer disabled:opacity-50"
                      >
                        {locatingShopGps ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Navigation className="w-4 h-4" />
                        )}
                        <span>
                          {lang === 'hi' ? 'वर्तमान शॉप GPS लोकेशन लें' : 'Use Current Shop GPS'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {(() => {
                    const validShopLoc =
                      delCfg.shopLocation &&
                      typeof delCfg.shopLocation.lat === 'number' &&
                      Number.isFinite(delCfg.shopLocation.lat) &&
                      typeof delCfg.shopLocation.lng === 'number' &&
                      Number.isFinite(delCfg.shopLocation.lng)
                        ? delCfg.shopLocation
                        : null;
                    return (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-700">
                            {lang === 'hi'
                              ? 'शॉप का मूल पिन (मैप पर क्लिक करके या खोजकर सेट करें)'
                              : 'Shop Origin Pin (Click map or search address to set)'}
                          </span>
                          {validShopLoc && (
                            <span className="font-mono text-[11px] text-indigo-700">
                              {validShopLoc.lat.toFixed(5)}, {validShopLoc.lng.toFixed(5)}
                              {validShopLoc.address ? ` · ${validShopLoc.address}` : ''}
                            </span>
                          )}
                        </div>
                        <DeliveryLiveMap
                          mode="picker"
                          lang={lang}
                          shopLocation={validShopLoc}
                          pickerLocation={validShopLoc}
                          onPickLocation={(loc) => {
                        updateDelCfg({
                          shopLocation: {
                            lat: loc.lat,
                            lng: loc.lng,
                            address: loc.formattedAddress || settings.shopAddress || '',
                            updatedAt: new Date().toISOString(),
                          },
                        });
                      }}
                      heightClass="h-[230px]"
                    />
                      </div>
                    );
                  })()}
                </div>
              );
            })()}

            {/* 9b. Website Templates & Custom Color Theme (Shop Owner / Main Admin) */}
            {(isSuperAdmin || editingShop.accessPermissions?.websiteTheme !== false) && (() => {
              const themeCfg: ShopWebsiteTheme = settings.websiteTheme || {
                templateId: 'modern_glass',
                headerStyle: 'light',
                primaryColor: '#2563eb',
                accentColor: '#4f46e5',
                surfaceColor: '#f8fafc',
                bannerText: '',
              };
              const updateTheme = (patch: Partial<ShopWebsiteTheme>) =>
                setSettings({
                  ...settings,
                  websiteTheme: { ...themeCfg, ...patch },
                });
              const TEMPLATE_CARDS: Array<{
                id: WebsiteTemplateId;
                titleHi: string;
                titleEn: string;
                primary: string;
                accent: string;
                surface: string;
                header: WebsiteHeaderStyle;
              }> = [
                { id: 'modern_glass', titleHi: 'मॉडर्न ग्लास', titleEn: 'Modern Glass', primary: '#2563eb', accent: '#4f46e5', surface: '#f8fafc', header: 'light' },
                { id: 'classic_ledger', titleHi: 'क्लासिक लेजर', titleEn: 'Classic Ledger', primary: '#1e293b', accent: '#0f172a', surface: '#ffffff', header: 'dark' },
                { id: 'vibrant_kiosk', titleHi: 'वाइब्रेंट कियोस्क', titleEn: 'Vibrant Kiosk', primary: '#7c3aed', accent: '#ec4899', surface: '#faf5ff', header: 'brand' },
                { id: 'minimal_mono', titleHi: 'मिनिमल मोनो', titleEn: 'Minimal Mono', primary: '#0f172a', accent: '#475569', surface: '#f8fafc', header: 'light' },
                { id: 'emerald_print', titleHi: 'एमराल्ड प्रिंट', titleEn: 'Emerald Print', primary: '#059669', accent: '#0d9488', surface: '#ecfdf5', header: 'brand' },
              ];
              return (
                <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Palette className="w-5 h-5 text-indigo-600" />
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          {lang === 'hi'
                            ? 'वेबसाइट टेम्पलेट व कस्टम कलर थीम'
                            : 'Website Template & Custom Color Theme'}
                        </h2>
                        <p className="text-xs text-slate-500">
                          {lang === 'hi'
                            ? 'अपनी शॉप के लिए अलग-अलग टेम्पलेट स्टाइल, हेडर, बैनर व कलर चुनें।'
                            : 'Customize customer portal layout template, header appearance, colors, and announcement banner.'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {TEMPLATE_CARDS.map((tpl) => {
                      const active = themeCfg.templateId === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() =>
                            updateTheme({
                              templateId: tpl.id,
                              primaryColor: tpl.primary,
                              accentColor: tpl.accent,
                              surfaceColor: tpl.surface,
                              headerStyle: tpl.header,
                            })
                          }
                          className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
                            active
                              ? 'border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/40'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 mb-2">
                            <span
                              className="w-4 h-4 rounded-full border border-slate-200"
                              style={{ backgroundColor: tpl.primary }}
                            />
                            <span
                              className="w-4 h-4 rounded-full border border-slate-200"
                              style={{ backgroundColor: tpl.accent }}
                            />
                            <span
                              className="w-4 h-4 rounded-full border border-slate-200"
                              style={{ backgroundColor: tpl.surface }}
                            />
                          </div>
                          <div className="text-xs font-bold text-slate-900">
                            {lang === 'hi' ? tpl.titleHi : tpl.titleEn}
                          </div>
                          <div className="text-[10px] text-slate-500 uppercase mt-0.5">
                            {tpl.header} header
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'हेडर स्टाइल' : 'Header Style'}
                      </label>
                      <select
                        value={themeCfg.headerStyle || 'light'}
                        onChange={(e) =>
                          updateTheme({ headerStyle: e.target.value as WebsiteHeaderStyle })
                        }
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium"
                      >
                        <option value="light">{lang === 'hi' ? 'लाइट (Light)' : 'Light'}</option>
                        <option value="dark">{lang === 'hi' ? 'डार्क (Dark)' : 'Dark'}</option>
                        <option value="brand">{lang === 'hi' ? 'ब्रांड कलर (Brand)' : 'Brand Color'}</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'प्राइमरी कलर' : 'Primary Color'}
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={themeCfg.primaryColor || '#2563eb'}
                          onChange={(e) => updateTheme({ primaryColor: e.target.value })}
                          className="h-10 w-12 rounded border border-slate-300 cursor-pointer p-0.5 bg-white"
                        />
                        <input
                          type="text"
                          value={themeCfg.primaryColor || '#2563eb'}
                          onChange={(e) => updateTheme({ primaryColor: e.target.value })}
                          className="flex-1 min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'एक्सेंट कलर' : 'Accent Color'}
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={themeCfg.accentColor || '#4f46e5'}
                          onChange={(e) => updateTheme({ accentColor: e.target.value })}
                          className="h-10 w-12 rounded border border-slate-300 cursor-pointer p-0.5 bg-white"
                        />
                        <input
                          type="text"
                          value={themeCfg.accentColor || '#4f46e5'}
                          onChange={(e) => updateTheme({ accentColor: e.target.value })}
                          className="flex-1 min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'बैकग्राउंड कलर' : 'Surface Color'}
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={themeCfg.surfaceColor || '#f8fafc'}
                          onChange={(e) => updateTheme({ surfaceColor: e.target.value })}
                          className="h-10 w-12 rounded border border-slate-300 cursor-pointer p-0.5 bg-white"
                        />
                        <input
                          type="text"
                          value={themeCfg.surfaceColor || '#f8fafc'}
                          onChange={(e) => updateTheme({ surfaceColor: e.target.value })}
                          className="flex-1 min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {lang === 'hi' ? 'टॉप बैनर टेक्स्ट' : 'Top Banner Text'}
                      </label>
                      <input
                        type="text"
                        value={themeCfg.bannerText || ''}
                        onChange={(e) => updateTheme({ bannerText: e.target.value })}
                        placeholder={lang === 'hi' ? 'जैसे: तुरंत प्रिंट ₹2/पेज से शुरू' : 'e.g. Fast Print from ₹2/page'}
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs"
                      />
                    </div>
                  </div>

                  {isSuperAdmin && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-indigo-950">
                          {lang === 'hi' ? 'मुख्य वेबसाइट ब्रांड नाम (PrintFlow बदलें)' : 'Main Website Brand Name'}
                        </div>
                        <p className="text-[11px] text-indigo-800">
                          {lang === 'hi'
                            ? 'पूरे पोर्टल के टॉप नेविगेशन बार और टैब टाइटल का नाम बदलें।'
                            : 'Rename the top header brand text and browser page title across the whole website.'}
                        </p>
                      </div>
                      <input
                        type="text"
                        maxLength={80}
                        value={mainWebsiteName}
                        onChange={(e) => {
                          setMainWebsiteName(e.target.value);
                          settingsDirtyRef.current = true;
                          setHasUnsavedSettings(true);
                          setSaveNotice('');
                          setSaveError('');
                        }}
                        placeholder="PrintFlow"
                        className="sm:w-64 min-h-[40px] rounded-lg border border-indigo-300 bg-white px-3 text-xs font-semibold text-slate-900"
                      />
                    </div>
                  )}

                  {/* After Effects Motion Graphics Showcase Controls */}
                  <div className="pt-4 border-t border-slate-200 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-5 h-5 text-indigo-600" />
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">
                            {lang === 'hi'
                              ? 'After Effects मोशन ग्राफिक्स टेम्पलेट्स (ग्राहक आकर्षण शोकेस)'
                              : 'After Effects Motion Graphics Templates (Customer Showcase)'}
                          </h3>
                          <p className="text-xs text-slate-500">
                            {lang === 'hi'
                              ? 'ग्राहकों को आकर्षित करने के लिए 3D प्रिज्म, ऑरोरा वेव्स, लेजर ब्लूप्रिंट या स्पॉटलाइट रील एनिमेशन चुनें।'
                              : 'Choose animated 3D prism, aurora waves, laser blueprint, or spotlight service reels for the storefront.'}
                          </p>
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={themeCfg.motionEnabled !== false}
                          onChange={(e) =>
                            updateTheme({ motionEnabled: e.target.checked })
                          }
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                        />
                        <span>
                          {lang === 'hi'
                            ? 'मोशन ग्राफिक्स चालू रखें'
                            : 'Enable Motion Showcase'}
                        </span>
                      </label>
                    </div>

                    {/* Visual Motion Template Picker */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {MOTION_TEMPLATE_CATALOG.map((mt) => {
                        const activeMotionId =
                          themeCfg.motionTemplateId || 'ae_kinetic_prism';
                        const isSelected = activeMotionId === mt.id;
                        return (
                          <button
                            key={mt.id}
                            type="button"
                            onClick={() =>
                              updateTheme({
                                motionTemplateId: mt.id as MotionGraphicsTemplateId,
                                motionEnabled: mt.id !== 'none',
                              })
                            }
                            className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
                              isSelected
                                ? 'border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/40'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${mt.backdropClass}`}
                              >
                                <span
                                  className="w-2 h-2 rounded-xs"
                                  style={{ backgroundColor: mt.accentSwatch }}
                                />
                                <span>{mt.id === 'none' ? 'OFF' : 'AE MOTION'}</span>
                              </span>
                              {isSelected && (
                                <span className="text-[11px] font-bold text-indigo-600">
                                  {lang === 'hi' ? 'चयनित' : 'Active'}
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-bold text-slate-900">
                              {lang === 'hi' ? mt.titleHi : mt.titleEn}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                              {lang === 'hi' ? mt.descHi : mt.descEn}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Intensity, Particle Overlay, Cards & Custom Motion Copy */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          {lang === 'hi' ? 'एनिमेशन स्पीड / तीव्रता' : 'Motion Intensity'}
                        </label>
                        <select
                          value={themeCfg.motionIntensity || 'balanced'}
                          onChange={(e) =>
                            updateTheme({
                              motionIntensity: e.target.value as MotionIntensityLevel,
                            })
                          }
                          className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium"
                        >
                          <option value="subtle">
                            {lang === 'hi' ? 'सॉफ्ट व धीमा (Subtle)' : 'Subtle (Calm)'}
                          </option>
                          <option value="balanced">
                            {lang === 'hi' ? 'संतुलित (Balanced)' : 'Balanced (Standard)'}
                          </option>
                          <option value="dynamic">
                            {lang === 'hi' ? 'डायनामिक व तेज़ (Dynamic)' : 'Dynamic (High Energy)'}
                          </option>
                        </select>
                      </div>

                      <div className="flex flex-col justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
                        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={themeCfg.motionParticles !== false}
                            onChange={(e) =>
                              updateTheme({ motionParticles: e.target.checked })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                          <span>
                            {lang === 'hi'
                              ? 'फ्लोटिंग पार्टिकल्स ऑन करें'
                              : 'Floating Vector Particles'}
                          </span>
                        </label>
                        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={themeCfg.motionShowInteractiveCards !== false}
                            onChange={(e) =>
                              updateTheme({
                                motionShowInteractiveCards: e.target.checked,
                              })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                          <span>
                            {lang === 'hi'
                              ? 'इंटरैक्टिव सर्विस कार्ड दिखाएं'
                              : 'Interactive Service Cards'}
                          </span>
                        </label>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          {lang === 'hi'
                            ? 'कस्टम मोशन हेडलाइन (वैकल्पिक)'
                            : 'Custom Showcase Headline'}
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={themeCfg.motionShowcaseHeadline || ''}
                          onChange={(e) =>
                            updateTheme({ motionShowcaseHeadline: e.target.value })
                          }
                          placeholder={
                            lang === 'hi'
                              ? 'खाली छोड़ें तो शॉप नाम दिखेगा'
                              : 'Leave blank to use shop headline'
                          }
                          className="w-full min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          {lang === 'hi'
                            ? 'कस्टम सब-टेक्स्ट / ऑफर (वैकल्पिक)'
                            : 'Custom Showcase Subtext'}
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          value={themeCfg.motionShowcaseSubtext || ''}
                          onChange={(e) =>
                            updateTheme({ motionShowcaseSubtext: e.target.value })
                          }
                          placeholder={
                            lang === 'hi'
                              ? 'जैसे: 30 सेकंड में कलर प्रिंट व आधार लेमिनेशन'
                              : 'e.g. Instant PDF, glossy photo & form print'
                          }
                          className="w-full min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-xs"
                        />
                      </div>
                    </div>

                    {/* Live Interactive Preview inside Admin Panel */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                        <span>
                          {lang === 'hi'
                            ? 'लाइव मोशन प्रीव्यू (ग्राहक स्क्रीन जैसा)'
                            : 'Live Motion Graphics Preview'}
                        </span>
                        <span>
                          {lang === 'hi'
                            ? 'सेटिंग सेव करना न भूलें'
                            : 'Save settings to publish'}
                        </span>
                      </div>
                      <MotionGraphicsShowcase
                        lang={lang}
                        shopName={settings.shopName || editingShop.settings.shopName}
                        shopAddress={settings.shopAddress}
                        shopTagline={settings.shopTagline}
                        theme={themeCfg}
                        compactPreview={true}
                        resumeEnabled={editingShop.accessPermissions?.resumeBuilder !== false}
                        servicesEnabled={editingShop.accessPermissions?.digitalServices !== false}
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {isSuperAdmin && (
              <div className="lg:col-span-2 rounded-2xl border border-blue-200 bg-blue-50/50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-slate-900">
                    {lang === 'hi'
                      ? '10. मेन एडमिन ऑल-इन-वन इंटीग्रेशन हब (Stripe, PayPal, Auth0/Okta/SSO, Twilio/SMTP, HubSpot/Zoho/Salesforce, Maps, GA4/Crashlytics, Zapier/Make/n8n, GST व बैकअप)'
                      : '10. Main Admin Platform Integrations Hub (Payment Gateways, OAuth/SSO, Messaging/SMTP, CRM, Maps, Analytics/Crash Logs, Zapier/Make/n8n & GST/Backup)'}
                  </h2>
                  <p className="text-xs text-slate-600">
                    {lang === 'hi'
                      ? 'भविष्य में बिना कोड अपडेट किए सभी थर्ड-पार्टी API, वेबहुक और क्लाउड बैकअप एक ही जगह से प्रबंधित करें।'
                      : 'Configure all future-proof third-party APIs, automated CRM/webhook workflows, fraud guardrails, and JSON backups in one place.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('integrations')}
                  className="min-h-[42px] shrink-0 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'इंटीग्रेशन हब खोलें' : 'Open Integrations Hub'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            {saveNotice && (
              <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{saveNotice}</span>
              </span>
            )}
            {saveError && (
              <span className="text-xs font-semibold text-red-700 inline-flex items-center gap-1.5">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>{saveError}</span>
              </span>
            )}
            {hasUnsavedSettings && !saveNotice && !saveError && (
              <span className="text-xs font-medium text-amber-800">
                {lang === 'hi' ? 'बदलाव सेव करना बाकी है' : 'Unsaved changes ready to save'}
              </span>
            )}
            <button
              type="submit"
              disabled={savingSettings}
              className="min-h-[48px] inline-flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{t.saveSettings}</span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 4: Windows Installation Client & Android Client App */}
      {activeSubTab === 'clients' && editingShop && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Store className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-semibold text-slate-700">
                {lang === 'hi' ? 'क्लाइंट ऐप जेनरेट करें (शॉप चुनें):' : 'Configure Client Installers For Shop:'}
              </span>
            </div>
            {isSuperAdmin && shops.length > 1 ? (
              <select
                value={editingShop.id}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setEditingShopId(nextId);
                  if (!settingsDirtyRef.current) {
                    const found = shops.find((s) => s.id === nextId);
                    if (found) {
                      settingsLoadedShopIdRef.current = nextId;
                      setSettings(found.settings, false);
                    }
                  }
                }}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
              >
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.settings.shopName} ({s.slug})
                  </option>
                ))}
              </select>
            ) : (
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-900">
                {editingShop.settings.shopName} ({editingShop.slug})
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Admin PC Software (Windows 10/11 Desktop GUI + Tray + Auto-Print Spooler) */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <Monitor className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {lang === 'hi'
                        ? 'Admin PC सॉफ्टवेयर (Windows 10/11 डेस्कटॉप ऐप)'
                        : 'Admin PC Software (Windows 10/11 Desktop App)'}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {editingShop.settings.shopName} · GUI Window + System Tray + Silent USB/Network Spooler
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold shrink-0 ${
                    editingShop.pcAgentOnline
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      editingShop.pcAgentOnline ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    {editingShop.pcAgentOnline
                      ? `LIVE (${editingShop.agentDeviceName || 'PC'})`
                      : 'OFFLINE'}
                  </span>
                </span>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                {lang === 'hi'
                  ? 'यह विंडोज़ डेस्कटॉप सॉफ्टवेयर इस शॉप के लिए पहले से सेट है। डाउनलोड करके बस Double-Click करें — लाइव प्रिंट कतार विंडो, सिस्टम ट्रे आइकन, ऑटो-प्रिंट इंजन और डेस्कटॉप शॉर्टकट अपने आप इंस्टॉल हो जाएंगे।'
                  : 'Complete Windows Desktop Software pre-configured for this shop. Double-click the 1-click .cmd installer to launch a live GUI window, system tray icon, auto-startup, and silent USB/Wi-Fi/LAN auto-printing.'}
              </p>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 text-xs">
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    {lang === 'hi'
                      ? 'लाइव वेबसाइट / सर्वर URL (जिस पर .exe जुड़ेगा)'
                      : 'Target Website / Server URL (embedded inside .exe)'}
                  </label>
                  <input
                    type="url"
                    value={targetWebsiteUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTargetWebsiteUrl(val);
                      try {
                        window.localStorage.setItem('pf_target_website_url', val);
                      } catch {
                        // Ignore storage errors
                      }
                    }}
                    placeholder="https://autoprint.upgradenetwork.in"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                  {isPreviewDomain && !targetWebsiteUrl.trim() && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
                      {lang === 'hi'
                        ? 'आप अभी Google AI Studio प्रीव्यू पर हैं। .exe डाउनलोड करने से पहले ऊपर अपनी लाइव वेबसाइट (जैसे https://autoprint.upgradenetwork.in) लिखें—वरना .exe AI Studio को ही खोलेगा।'
                        : 'You are currently on AI Studio preview. Enter your live domain (e.g. https://autoprint.upgradenetwork.in) above before downloading the .exe, otherwise it will point to AI Studio.'}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-slate-500">Admin URL</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-blue-700 truncate max-w-[200px]">
                      {`${effectiveClientServerUrl}/admin?shop=${encodeURIComponent(editingShop.slug)}`}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          `${effectiveClientServerUrl}/admin?shop=${encodeURIComponent(editingShop.slug)}`
                        )
                      }
                      className="text-blue-700 font-semibold cursor-pointer"
                    >
                      {copiedUrl ===
                      `${effectiveClientServerUrl}/admin?shop=${encodeURIComponent(editingShop.slug)}`
                        ? 'Copied'
                        : 'Copy'}
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Shop ID</span>
                  <span className="font-mono font-semibold text-slate-900">{editingShop.id}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Agent Key</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-800 truncate max-w-[160px]">
                      {editingShop.agentKey}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(editingShop.agentKey)}
                      className="text-blue-700 font-semibold cursor-pointer"
                    >
                      {copiedUrl === editingShop.agentKey ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRotateAgentKey(editingShop.id)}
                      className="text-slate-600 hover:text-slate-900 cursor-pointer"
                      title="Rotate Agent Key"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <ol className="text-xs text-slate-600 space-y-1.5 list-decimal list-inside">
                <li>
                  {lang === 'hi'
                    ? 'नीचे से "Admin PC Software (.exe)" डाउनलोड करें।'
                    : 'Download the "Admin PC Software (.exe)" Windows executable below.'}
                </li>
                <li>
                  {lang === 'hi'
                    ? 'अपने काउंटर Windows PC पर `.exe` फ़ाइल पर Double-Click करें (यदि SmartScreen पूछे तो More Info → Run Anyway दबाएं)।'
                    : 'Double-click the .exe file on your Windows Counter PC (if SmartScreen prompts, click More Info → Run Anyway).'}
                </li>
                <li>
                  {lang === 'hi'
                    ? 'यह .exe सॉफ्टवेयर पूरा ऑनलाइन + ऑफलाइन एडमिन पैनल (पोर्ट 4310), लाइव USB/Wi-Fi/LAN रेडी प्रिंटर, टू-वे सिंक व मेन एडमिन के लिए फॉर्म ऑटोमेशन चलाता है।'
                    : 'This .exe installs a complete Online + Offline Admin Portal (localhost:4310) with ready-only printer sync, two-way cloud sync, and Main Admin Form Automation.'}
                </li>
              </ol>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() =>
                    void downloadProtectedFile(
                      `/api/admin/clients/windows?shopId=${encodeURIComponent(editingShop.id)}&mode=exe&serverUrl=${encodeURIComponent(effectiveClientServerUrl)}`,
                      `PrintFlow-${editingShop.slug}-Admin-PC-Software.exe`
                    )
                  }
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? `Admin PC Software (.exe) डाउनलोड करें — ${editingShop.slug}`
                      : `Download Admin PC Software (.exe) — ${editingShop.slug}`}
                  </span>
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void downloadProtectedFile(
                        `/api/admin/clients/windows?shopId=${encodeURIComponent(editingShop.id)}&mode=pc-software&serverUrl=${encodeURIComponent(effectiveClientServerUrl)}`,
                        `PrintFlow-${editingShop.slug}-Admin-PC-Software.cmd`
                      )
                    }
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'Installer (.cmd)' : '1-Click (.cmd)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadProtectedFile(
                        `/api/admin/clients/windows?shopId=${encodeURIComponent(editingShop.id)}&mode=pc-software-ps1&serverUrl=${encodeURIComponent(effectiveClientServerUrl)}`,
                        `PrintFlow-${editingShop.slug}-Admin-PC-Software.ps1`
                      )
                    }
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'GUI (.ps1)' : 'GUI (.ps1)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadProtectedFile(
                        `/api/admin/clients/windows?shopId=${encodeURIComponent(editingShop.id)}&serverUrl=${encodeURIComponent(effectiveClientServerUrl)}`,
                        `PrintFlow-${editingShop.slug}-Windows-Setup.ps1`
                      )
                    }
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'CLI Agent (.ps1)' : 'Agent (.ps1)'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    void downloadProtectedFile(
                      `/api/admin/clients/windows?shopId=${encodeURIComponent(editingShop.id)}&mode=pickup-cmd&serverUrl=${encodeURIComponent(effectiveClientServerUrl)}`,
                      `PrintFlow-${editingShop.slug}-Pickup-Printers.cmd`
                    )
                  }
                  className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer"
                >
                  <Laptop className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? `केवल प्रिंटर पिक-अप (.cmd) — USB / Wi-Fi / LAN`
                      : `Quick Printer Pickup Only (.cmd) — USB / Wi-Fi / LAN`}
                  </span>
                </button>
              </div>
            </div>

            {/* Android Client App (Instant WebAPK + Native Kotlin Source) */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {lang === 'hi'
                      ? 'Android क्लाइंट ऐप व APK प्रोजेक्ट'
                      : 'Android Client App & APK Source'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    UPI App Launch + File Upload + Android PrintManager
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                {shopQrMap[editingShop.id]?.counter ? (
                  <img
                    src={shopQrMap[editingShop.id].counter}
                    alt="Android App Install QR"
                    className="w-28 h-28 rounded-lg border border-slate-200 p-1 bg-white shrink-0"
                  />
                ) : (
                  <div className="w-28 h-28 rounded-lg border border-slate-200 bg-white shrink-0" />
                )}
                <div className="space-y-1.5 text-center sm:text-left">
                  <p className="text-xs font-semibold text-slate-900">
                    {lang === 'hi'
                      ? 'तुरंत Android App इंस्टॉल (QR स्कैन करें)'
                      : 'Instant Android App Install (Scan QR)'}
                  </p>
                  <p className="text-xs text-slate-600">
                    {lang === 'hi'
                      ? 'Android Chrome में यह QR खोलकर "Install Mobile App" दबाते ही बिना Play Store के ऐप फोन में इंस्टॉल हो जाता है।'
                      : 'Scan on any Android phone and tap "Install Mobile App" to install this branch as a standalone Android app.'}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-700">
                  {lang === 'hi'
                    ? 'Android Studio APK बिल्ड फ़ाइलें डाउनलोड करें:'
                    : 'Download Pre-Configured Android Studio Kotlin Files (for APK build):'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void downloadProtectedFile(
                        `/api/admin/clients/android?shopId=${encodeURIComponent(editingShop.id)}&file=activity`,
                        `MainActivity-${editingShop.slug}.kt`
                      )
                    }
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>MainActivity.kt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadProtectedFile(
                        `/api/admin/clients/android?shopId=${encodeURIComponent(editingShop.id)}&file=manifest`,
                        'AndroidManifest.xml'
                      )
                    }
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Manifest.xml</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadProtectedFile(
                        `/api/admin/clients/android?shopId=${encodeURIComponent(editingShop.id)}&file=gradle`,
                        'build.gradle.kts'
                      )
                    }
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>build.gradle.kts</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 4b: Live Chat, File Sharing & Toggleable Voice Calling */}
      {activeSubTab === 'messages' && (isSuperAdmin || ownerPerms?.chatSystem !== false) && (
        <div className="space-y-4">
          {isSuperAdmin && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-indigo-950">
                <PhoneCall className="w-4 h-4 text-indigo-600" />
                <span className="font-semibold">
                  {lang === 'hi'
                    ? 'ग्लोबल वॉइस कॉल फंक्शन (Main Admin द्वारा चालू / बंद करें)'
                    : 'Global Voice Calling Function (Main Admin Master Switch)'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleToggleGlobalVoiceCall(!voiceCallEnabledGlobal)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors ${
                  voiceCallEnabledGlobal
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-slate-700 text-white hover:bg-slate-800'
                }`}
              >
                {voiceCallEnabledGlobal
                  ? lang === 'hi'
                    ? 'Voice Call: सक्रिय (बंद करें)'
                    : 'Voice Call: ACTIVE (Deactivate)'
                  : lang === 'hi'
                  ? 'Voice Call: निष्क्रिय (चालू करें)'
                  : 'Voice Call: INACTIVE (Activate)'}
              </button>
            </div>
          )}
          <AdminMessagesWorkspace
            lang={lang}
            role={authRole}
            authToken={token}
            shopId={
              authRole === 'shop_owner'
                ? scopedShopId || shops[0]?.id || 'main-shop'
                : selectedShopId !== 'all'
                ? selectedShopId
                : editingShop?.id || shops[0]?.id || 'main-shop'
            }
            voiceCallEnabledGlobal={voiceCallEnabledGlobal}
            shopVoiceCallAllowed={
              isSuperAdmin || ownerPerms?.voiceCall !== false
            }
            onToggleGlobalVoiceCall={isSuperAdmin ? handleToggleGlobalVoiceCall : undefined}
            initialTarget={chatJumpTarget}
            liveChatMessage={liveChatMessage}
            liveCallSignal={liveCallSignal}
            externalSignalManaged={true}
            incomingCallSignals={adminPolledCallSignals}
            bufferedIceByCallId={globalIceBufferRef.current}
            onIncomingCallResolved={(cid) =>
              setGlobalIncomingCall((prev) => (prev && prev.callId === cid ? null : prev))
            }
            autoAcceptOfferSignal={pendingAutoAcceptCall}
            onAutoAcceptConsumed={() => setPendingAutoAcceptCall(null)}
          />
        </div>
      )}

      {/* Tab 4c: Guided Online Form Automation Assistant */}
      {activeSubTab === 'automation' && (isSuperAdmin || ownerPerms?.formAutomation === true) && (
        <AdminFormAutomation
          lang={lang}
          apiUrl={apiUrl}
          authHeaders={{ Authorization: `Bearer ${token}` }}
          onError={(msg) => setSaveError(msg)}
          onSuccess={(msg) => setSaveNotice(msg)}
          initialServiceRequest={automationLaunchRequest}
          onConsumeInitialRequest={() => setAutomationLaunchRequest(null)}
          onServicesUpdated={onSettingsUpdated}
        />
      )}

      {/* Tab 5: WhatsApp Cloud API, Webhooks, Main Admin Integrations Hub & PHP Hosting Installer */}
      {activeSubTab === 'integrations' &&
        (isSuperAdmin || ownerPerms?.apiSettings === true) &&
        integrations && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {isSuperAdmin && (
            <AdminIntegrationsHub
              token={token}
              lang={lang}
              onPublicUpdated={onSettingsUpdated}
            />
          )}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-blue-600" />
              <h2 className="text-base font-semibold text-slate-900">
                Meta WhatsApp Business Cloud API
              </h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {lang === 'hi'
                ? 'रियल वाट्सअप मैसेज रिसीव करने के लिए Meta Developer Console में नीचे दिया Webhook URL और Verify Token डालें। सिस्टम रिसीव होने वाले नंबर के आधार पर सही शॉप अपने आप चुन लेता है।'
                : 'Paste this Webhook URL into Meta WhatsApp Developer Console. Incoming messages automatically route to the matching shop branch.'}
            </p>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-600">WhatsApp Webhook Callback URL</label>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={integrations.webhookUrl}
                  className="flex-1 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-mono text-slate-800"
                />
                <button
                  type="button"
                  onClick={() => copyText(integrations.webhookUrl)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  {copiedUrl === integrations.webhookUrl ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy</span>
                </button>
              </div>
            </div>

            <div className="pt-2 divide-y divide-slate-100 text-xs">
              <div className="py-2.5 flex items-center justify-between">
                <span className="font-mono text-slate-700">WHATSAPP_VERIFY_TOKEN</span>
                <span className={integrations.whatsappVerifySet ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
                  {integrations.whatsappVerifySet ? 'Configured' : 'Not set in Secrets'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="font-mono text-slate-700">WHATSAPP_ACCESS_TOKEN</span>
                <span className={integrations.whatsappTokenSet ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
                  {integrations.whatsappTokenSet ? 'Configured' : 'Not set in Secrets'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="font-mono text-slate-700">WHATSAPP_PHONE_NUMBER_ID</span>
                <span className={integrations.whatsappPhoneIdSet ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
                  {integrations.whatsappPhoneIdSet ? 'Configured' : 'Not set in Secrets'}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              UPI / Payment Gateway Auto-Print Webhook
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              {lang === 'hi'
                ? 'Razorpay, Cashfree या PhonePe Business के पेमेंट सफल होते ही ऑटोमैटिक प्रिंट शुरू करने के लिए इस Webhook का उपयोग करें।'
                : 'Connect Razorpay, Cashfree, or your UPI gateway webhook to mark jobs Paid and trigger auto-printing instantaneously.'}
            </p>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-600">Payment Webhook Endpoint</label>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={integrations.paymentWebhookUrl}
                  className="flex-1 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-mono text-slate-800"
                />
                <button
                  type="button"
                  onClick={() => copyText(integrations.paymentWebhookUrl)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  {copiedUrl === integrations.paymentWebhookUrl ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy</span>
                </button>
              </div>
            </div>

            <div className="pt-2 divide-y divide-slate-100 text-xs">
              <div className="py-2.5 flex items-center justify-between">
                <span className="font-mono text-slate-700">PAYMENT_WEBHOOK_SECRET</span>
                <span className={integrations.paymentSecretSet ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
                  {integrations.paymentSecretSet ? 'Configured' : 'Not set in Secrets'}
                </span>
              </div>
              {isSuperAdmin && (
                <div className="py-2.5 flex items-center justify-between">
                  <span className="font-mono text-slate-700">ADMIN_PASSCODE (Env Override)</span>
                  <span className={integrations.adminEnvOverride ? 'text-emerald-700 font-semibold' : 'text-slate-500 font-medium'}>
                    {integrations.adminEnvOverride ? 'Active from Env' : 'Managed via Admin Claim'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* cPanel Shared PHP & GitHub Zero-Rebuild Package Card (Main Admin Only) */}
          {isSuperAdmin && (
          <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1.5 max-w-2xl">
                <h2 className="text-base font-semibold text-slate-900">
                  {lang === 'hi'
                    ? 'cPanel होस्टिंग पैकेज (Auto-Ready PHP + dist/ — बिना install.php)'
                    : 'cPanel Hosting Package (Auto-Ready PHP API + dist/ — Zero install.php)'}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'hi'
                    ? 'साधारण Shared PHP public_html और GitHub Zero-Rebuild डिप्लॉयमेंट के लिए तैयार ZIP पैकेज (SQLite/JSON ऑटो-सेटअप के साथ)।'
                    : 'Download ready-to-deploy ZIP bundles for Shared PHP public_html hosting (pre-built dist/ + auto-ready api/index.php SQLite backend) or full GitHub/Node.js repo.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void downloadProtectedFile(
                      '/api/admin/cpanel-package?mode=php-public',
                      'PrintFlow-cPanel-public_html.zip'
                    )
                  }
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-800 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? 'Shared PHP public_html ZIP'
                      : 'Shared PHP public_html ZIP'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadProtectedFile(
                      '/api/admin/cpanel-package?mode=npm-full',
                      'PrintFlow-cPanel-Full.zip'
                    )
                  }
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? 'Full Git + Node.js ZIP'
                      : 'Full Git + Node.js ZIP'}
                  </span>
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs text-slate-600">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-slate-900">
                  {lang === 'hi'
                    ? 'cPanel अपलोड और अपडेट चेकलिस्ट (पुराना UI दिखे तो ध्यान दें)'
                    : 'cPanel Update Checklist (if old UI still appears after upload)'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      try {
                        if ('serviceWorker' in navigator) {
                          const regs = await navigator.serviceWorker.getRegistrations();
                          await Promise.all(regs.map((r) => r.unregister()));
                        }
                        if ('caches' in window) {
                          const keys = await caches.keys();
                          await Promise.all(keys.map((k) => caches.delete(k)));
                        }
                      } catch {
                        // Ignore cache errors
                      }
                      window.location.reload();
                    })();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'कैश साफ़ करें व Reload करें' : 'Clear SW Cache & Reload'}</span>
                </button>
              </div>
              <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                <li>
                  {lang === 'hi'
                    ? 'हमेशा ऊपर से ताज़ा "Shared PHP public_html ZIP" डाउनलोड करें और cPanel File Manager में "Show Hidden Files" ऑन करके Extract करें ताकि नया .htaccess और index.html ओवरराइट हो सके।'
                    : 'Download the fresh "Shared PHP public_html ZIP" above (from this workspace) and extract it in cPanel File Manager with "Show Hidden Files" enabled so .htaccess and index.html overwrite.'}
                </li>
                <li>
                  {lang === 'hi'
                    ? 'यदि आपके public_html में पहले से पुराना "dist/" फोल्डर पड़ा है, तो public_html ZIP डालने के बाद पुराने "dist/" को हटा दें (अपना "data/" फोल्डर न हटाएं)।'
                    : 'If an old "dist/" folder exists inside public_html from a previous Git deploy, remove that stale "dist/" folder after extracting the public_html ZIP (keep "data/" intact).'}
                </li>
                <li>
                  {lang === 'hi'
                    ? 'VS Code → GitHub से Pull कर रहे हैं तो पुश करने से पहले हमेशा "npm run build" चलाएं। नया ZIP निकालने से पहले "MySQL Database & Backup" टैब में अपना MySQL कनेक्ट रखें ताकि फॉर्म व डेटा कभी रीसेट न हो।'
                    : 'If deploying via VS Code → GitHub Pull, always run "npm run build" before pushing. Keep MySQL connected in the "MySQL Database & Backup" tab above so ZIP updates or rebuilds never reset your saved forms and submissions.'}
                </li>
              </ol>
            </div>

            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-2.5 text-xs text-slate-700">
              <p className="font-semibold text-blue-950">
                {lang === 'hi'
                  ? 'GitHub Push → cPanel Git Pull (बिना बार-बार ZIP Extract किए ऑटो-अपडेट)'
                  : 'GitHub Push → cPanel git pull Setup (Zero Repeated ZIP Extract)'}
              </p>
              <p className="text-slate-600 leading-relaxed">
                {lang === 'hi'
                  ? 'ऊपर से "Full Git + Node.js ZIP" को एक बार GitHub में डालें (या AI Studio से GitHub में पुश करें)। फिर cPanel Terminal में एक बार अपने डोमेन फ़ोल्डर को GitHub से जोड़ दें:'
                  : 'Push the full repo (with pre-built dist/, api/index.php, .htaccess, .cpanel.yml) to GitHub, then link your cPanel domain folder once in cPanel Terminal:'}
              </p>
              <pre className="rounded-lg border border-blue-200 bg-slate-950 text-slate-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
{`# 1. One-time link inside your cPanel domain folder (preserves data/):
git init
git remote add origin https://github.com/YOUR_USER/YOUR_REPO.git
git fetch origin main
git reset --hard origin/main

# 2. Every time after GitHub push (or in cPanel Git Version Control -> Pull):
bash scripts/cpanel-safe-pull.sh main`}
              </pre>
            </div>
          </div>
          )}
        </div>
      )}
      {portalStudioOpen && (
        <DocumentStudio
          lang={lang}
          initialMode={portalStudioMode}
          initialImageUrl={portalStudioInitImg}
          initialFilename={portalFile?.name}
          pricing={
            (shops.find((s) => s.id === (portalShopId || editingShopId || shops[0]?.id)) || shops[0])
              ?.settings.pricing || settings?.pricing
          }
          onClose={() => setPortalStudioOpen(false)}
          onExportReady={async (exportedFile, recOpts) => {
            setPortalStudioOpen(false);
            if (recOpts?.colorMode) setPortalColorMode(recOpts.colorMode);
            if (recOpts?.paperSize) setPortalPaperSize(recOpts.paperSize);
            if (recOpts?.paperType) setPortalPaperType(recOpts.paperType);
            setPortalPhotoMeta(
              recOpts?.isPhotoSheet
                ? {
                    isPhotoSheet: true,
                    photoCount: Math.max(1, recOpts.photoCount || 1),
                    photoSheetSummary: recOpts.photoSheetSummary,
                  }
                : null
            );
            await handlePortalFileSelect(exportedFile, true, true);
          }}
        />
      )}
      {portalPreviewModal && (
        <PrintPreviewModal
          lang={lang}
          items={portalPreviewModal.items}
          initialIndex={portalPreviewModal.initialIndex}
          title={lang === 'hi' ? 'शॉप प्रिंट प्रीव्यू (Print Preview)' : 'Shop Print Preview'}
          onClose={() => setPortalPreviewModal(null)}
        />
      )}
      {globalIncomingCall && (
        <div className="fixed bottom-5 right-5 z-[70] w-[360px] max-w-[92vw] rounded-2xl border-2 border-emerald-400 bg-slate-900 text-white p-4 shadow-2xl space-y-3 ring-4 ring-emerald-500/25">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-full bg-emerald-500/25 border border-emerald-400 flex items-center justify-center shrink-0">
              <PhoneCall className="w-5 h-5 text-emerald-300 animate-bounce" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                  {lang === 'hi' ? 'इनकमिंग ग्राहक कॉल' : 'Incoming Customer Call'}
                </p>
                {globalIncomingCall.isRegisteredCustomer && (
                  <span className="rounded bg-emerald-500/25 border border-emerald-400/50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200">
                    {lang === 'hi' ? '★ रजिस्टर्ड ग्राहक' : '★ Registered'}
                  </span>
                )}
              </div>
              <p className="text-base font-bold text-white truncate mt-0.5">
                {globalIncomingCall.fromName || 'Customer'}
              </p>
              {globalIncomingCall.fromPhone && (
                <p className="text-xs font-mono font-semibold text-amber-300 tracking-wide">
                  📞 {globalIncomingCall.fromPhone}
                </p>
              )}
              <p className="text-[11px] text-slate-300 truncate mt-0.5">
                {globalIncomingCall.channel === 'shop_customer'
                  ? (() => {
                      const callShop = shops.find((s) => s.id === globalIncomingCall.shopId);
                      const shopLabel = callShop?.settings.shopName || globalIncomingCall.shopId;
                      return lang === 'hi'
                        ? `शॉप: ${shopLabel} · कॉल आ रही है...`
                        : `Shop: ${shopLabel} · Ringing...`;
                    })()
                  : lang === 'hi'
                  ? 'शॉप / एडमिन कॉल आ रही है...'
                  : 'Shop / Admin call ringing...'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                ensureAudioUnlocked();
                const ev = globalIncomingCall;
                setGlobalIncomingCall(null);
                setPendingAutoAcceptCall(ev);
                setChatJumpTarget({
                  channel: ev.channel,
                  shopId: ev.shopId,
                  deviceId: ev.deviceId,
                });
                setActiveSubTab('messages');
              }}
              className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white py-2.5 px-3 text-xs font-bold cursor-pointer shadow-sm"
            >
              {lang === 'hi' ? 'Pickup (कॉल उठाएँ)' : 'Pickup Call'}
            </button>
            <button
              type="button"
              onClick={() => {
                const ev = globalIncomingCall;
                setGlobalIncomingCall(null);
                if (token) {
                  void fetch(apiUrl('/api/chat/call/signal'), {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify({
                      callId: ev.callId,
                      channel: ev.channel,
                      shopId: ev.shopId,
                      deviceId: ev.deviceId,
                      toRole: ev.fromRole,
                      type: 'reject',
                    }),
                  }).catch(() => {});
                }
              }}
              className="flex-1 rounded-xl bg-rose-600 hover:bg-rose-500 text-white py-2.5 px-3 text-xs font-bold cursor-pointer shadow-sm"
            >
              {lang === 'hi' ? 'Cancel (काटें)' : 'Cancel Call'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
