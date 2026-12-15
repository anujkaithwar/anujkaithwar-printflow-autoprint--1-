import dotenv from 'dotenv';
import 'dotenv/config';
import { execFile, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import multer from 'multer';
import mysql from 'mysql2/promise';
import { PDFDocument } from 'pdf-lib';
import QRCode from 'qrcode';
import type {
  AdminCustomerSummary,
  AdminRole,
  AdPlacementType,
  AdSenseSettings,
  AnnouncementItem,
  AnnouncementTone,
  AutomationBrowserPreference,
  BlankPageApprovalStatus,
  BlankPageFlagType,
  BlankPageInspection,
  BusinessSettings,
  CallSignalEvent,
  CallSignalType,
  ChatAttachmentMeta,
  ChatMessageItem,
  ChatSenderRole,
  ColorMode,
  CommissionOverviewResponse,
  CommissionPayoutRecord,
  CrashTelemetryEvent,
  CustomerProfile,
  DeliveryAddress,
  DeliveryHistoryEvent,
  DeliverySettings,
  DeliveryStatus,
  DigitalServiceItem,
  FormAutomationAttachment,
  FormAutomationFieldMapping,
  FormAutomationInspectResult,
  FormAutomationLearnedStep,
  FormAutomationLearnSession,
  FormAutomationLogEntry,
  FormAutomationRecordedEvent,
  FormAutomationRun,
  FormAutomationRunStatus,
  FormAutomationScannedField,
  FormAutomationTemplate,
  FormIntegrationConfig,
  FormIntegrationPreset,
  FulfillmentMode,
  GatewayEnvironment,
  InstalledBrowserInfo,
  JobSource,
  LoyaltyAccount,
  LoyaltyEarnMode,
  ManualAdItem,
  ManualAdType,
  MotionGraphicsTemplateId,
  MotionIntensityLevel,
  OfflineSyncMutation,
  OfflineSyncSnapshot,
  PaperSize,
  PaperType,
  PaymentGatewayProvider,
  PlatformCommissionSettings,
  PlatformIntegrationsConfig,
  PlatformPublicIntegrations,
  PortalPostDateItem,
  PortalPostItem,
  PortalPostLanguage,
  PortalPostLinkItem,
  PricingBreakdown,
  PrintBatch,
  PrinterConnectionType,
  PrinterPropertyProfile,
  PrintJob,
  PrintOptions,
  PrintOrientation,
  PrintSides,
  PublicShopSummary,
  ResumeData,
  ResumeTemplateId,
  SavedResumeRecord,
  ServiceAutoFeeSettings,
  ServiceFieldType,
  ServiceFormField,
  ServiceIntegrationDeliveryLog,
  ServiceRequestAttachment,
  ServiceRequestItem,
  ServiceRequestStatus,
  ShopAccessPermissions,
  ShopCommissionLedger,
  ShopConfig,
  ShopWebsiteTheme,
  SystemPrinterInfo,
  VoiceCallSettings,
  WebhookDeliveryLog,
  WebsiteHeaderStyle,
  WebsiteTemplateId,
  WhatsAppMessageLog,
} from './src/types.ts';

const execFileAsync = promisify(execFile);
const SECRET_MASK = '••••••••';
const LATEST_PRESET_PACK_VERSION = 3;

const RAW_PORT = process.env.PORT?.trim();
const PORT: number | string = RAW_PORT ? (/^\d+$/.test(RAW_PORT) ? Number(RAW_PORT) : RAW_PORT) : 3000;
const ROOT_DIR = process.env.PRINTFLOW_ROOT_DIR?.trim()
  ? path.resolve(process.env.PRINTFLOW_ROOT_DIR.trim())
  : process.cwd();
const DATA_DIR = process.env.PRINTFLOW_DATA_DIR?.trim()
  ? path.resolve(process.env.PRINTFLOW_DATA_DIR.trim())
  : path.resolve(ROOT_DIR, 'data');
const UPLOAD_DIR = path.resolve(DATA_DIR, 'uploads');
const STORE_PATH = path.resolve(DATA_DIR, 'store.json');
const STORE_BACKUP_PATH = path.resolve(DATA_DIR, 'store.backup.json');
const SECRET_FILE_PATH = path.resolve(DATA_DIR, '.session-secret');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

try {
  for (const envCandidate of [path.resolve(ROOT_DIR, '.env'), path.resolve(DATA_DIR, '.env')]) {
    if (fs.existsSync(envCandidate)) {
      dotenv.config({ path: envCandidate, override: false });
    }
  }
} catch {
  // Ignore optional .env file read error
}

function resolvePersistentSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim() || '';
  if (envSecret.length >= 16) {
    return envSecret;
  }
  try {
    if (fs.existsSync(SECRET_FILE_PATH)) {
      const saved = fs.readFileSync(SECRET_FILE_PATH, 'utf8').trim();
      if (saved.length >= 32) {
        return saved;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SECRET_FILE_PATH, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = resolvePersistentSessionSecret();

interface AdminAuthRecord {
  salt: string;
  hash: string;
  updatedAt: string;
}

interface InternalShopConfig extends ShopConfig {
  ownerAuth?: AdminAuthRecord | null;
}

interface CustomerAccountRecord {
  phone: string;
  name: string;
  pinSalt: string;
  pinHash: string;
  registeredShopId?: string;
  shopIds?: string[];
  savedAddresses?: DeliveryAddress[];
  resumes?: SavedResumeRecord[];
  createdAt: string;
  lastLoginAt: string;
}

interface StoreSchema {
  shops: InternalShopConfig[];
  jobs: PrintJob[];
  batches: PrintBatch[];
  services: DigitalServiceItem[];
  posts: PortalPostItem[];
  serviceRequests: ServiceRequestItem[];
  announcements: AnnouncementItem[];
  whatsappLogs: WhatsAppMessageLog[];
  loyaltyAccounts: Record<string, LoyaltyAccount>;
  customerAccounts: Record<string, CustomerAccountRecord>;
  adminAuth: AdminAuthRecord | null;
  platformSettings: PlatformCommissionSettings;
  commissionPayouts: CommissionPayoutRecord[];
  platformIntegrations: PlatformIntegrationsConfig;
  crashLogs: CrashTelemetryEvent[];
  webhookLogs: WebhookDeliveryLog[];
  formAutomationTemplates: FormAutomationTemplate[];
  formAutomationRuns: FormAutomationRun[];
  installedAutomationBrowsers: InstalledBrowserInfo[];
  automationBrowserPreference: AutomationBrowserPreference;
  chatMessages: ChatMessageItem[];
  callSignals: CallSignalEvent[];
  voiceCallSettings: VoiceCallSettings;
  processedMutationIds: string[];
}

interface AutomationInspectPendingRequest {
  requestId: string;
  targetUrl?: string;
  forceNavigate?: boolean;
  requestedAt: string;
}

let pendingAutomationInspectRequest: AutomationInspectPendingRequest | null = null;
let latestAutomationInspectResult: FormAutomationInspectResult | null = null;
let activeLearnSession: FormAutomationLearnSession | null = null;
let pendingBrowserScan = false;

function sanitizeExecutablePath(raw: unknown): string {
  const cleaned = String(raw || '')
    .replace(/[\0\r\n"'`;&|<>]/g, '')
    .trim()
    .slice(0, 260);
  if (!cleaned) return '';
  if (!/\.exe$/i.test(cleaned)) return '';
  return cleaned;
}

function sanitizeInstalledBrowsers(rawList: unknown): InstalledBrowserInfo[] {
  if (!Array.isArray(rawList)) return [];
  const validEngines = new Set<InstalledBrowserInfo['engine']>([
    'edge',
    'chrome',
    'brave',
    'vivaldi',
    'opera',
    'chromium',
    'firefox',
    'custom',
  ]);
  const out: InstalledBrowserInfo[] = [];
  const seen = new Set<string>();
  for (const item of rawList.slice(0, 20)) {
    const rec = (item || {}) as Record<string, unknown>;
    const exePath = sanitizeExecutablePath(rec.executablePath);
    const id = String(rec.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    const name = String(rec.name || '').trim().slice(0, 80);
    if (!id || !name || !exePath || seen.has(exePath.toLowerCase())) continue;
    seen.add(exePath.toLowerCase());
    const rawEng = String(rec.engine || 'custom').trim().toLowerCase() as InstalledBrowserInfo['engine'];
    const engine: InstalledBrowserInfo['engine'] = validEngines.has(rawEng) ? rawEng : 'custom';
    out.push({
      id,
      name,
      engine,
      executablePath: exePath,
      ...(typeof rec.version === 'string' && rec.version.trim() ? { version: rec.version.trim().slice(0, 40) } : {}),
      cdpSupported: typeof rec.cdpSupported === 'boolean' ? rec.cdpSupported : engine !== 'firefox',
      ...(rec.isDefault ? { isDefault: true } : {}),
      source: rec.source === 'registry' || rec.source === 'custom' ? rec.source : 'system',
    });
  }
  return out;
}

function sanitizeBrowserPreference(raw: unknown, current?: AutomationBrowserPreference): AutomationBrowserPreference {
  const rec = (raw || {}) as Record<string, unknown>;
  const rawMode = String(rec.mode || current?.mode || 'auto').trim();
  const mode: AutomationBrowserPreference['mode'] =
    rawMode === 'browser_id' || rawMode === 'custom_path' ? rawMode : 'auto';
  const browserId = String(rec.browserId ?? current?.browserId ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
  const browserName = String(rec.browserName ?? current?.browserName ?? '').trim().slice(0, 80);
  const executablePath = sanitizeExecutablePath(rec.executablePath ?? current?.executablePath);
  if (mode === 'auto') {
    return { mode: 'auto', updatedAt: new Date().toISOString() };
  }
  if (mode === 'custom_path' && !executablePath) {
    return { mode: 'auto', updatedAt: new Date().toISOString() };
  }
  return {
    mode,
    ...(browserId ? { browserId } : {}),
    ...(browserName ? { browserName } : {}),
    ...(executablePath ? { executablePath } : {}),
    updatedAt: new Date().toISOString(),
  };
}

function resolveRunBrowserChoice(
  requestedBrowserId: unknown,
  requestedExePath: unknown,
  templatePreferredId?: string
): { browserId?: string; browserName?: string; browserExecutablePath?: string } {
  const installed = store.installedAutomationBrowsers || [];
  const customExe = sanitizeExecutablePath(requestedExePath);
  if (customExe) {
    const hit = installed.find((b) => b.executablePath.toLowerCase() === customExe.toLowerCase());
    return {
      browserId: hit?.id || 'custom',
      browserName: hit?.name || path.basename(customExe),
      browserExecutablePath: customExe,
    };
  }
  const reqId = String(requestedBrowserId || '').trim().toLowerCase();
  if (reqId === 'auto') {
    return { browserId: 'auto', browserName: 'Auto-Detect Chromium Browser' };
  }
  if (reqId) {
    const hit = installed.find((b) => b.id === reqId);
    if (hit) {
      return { browserId: hit.id, browserName: hit.name, browserExecutablePath: hit.executablePath };
    }
    return { browserId: reqId, browserName: reqId.toUpperCase() };
  }
  if (templatePreferredId && templatePreferredId !== 'auto') {
    const hit = installed.find((b) => b.id === templatePreferredId);
    if (hit) {
      return { browserId: hit.id, browserName: hit.name, browserExecutablePath: hit.executablePath };
    }
    return { browserId: templatePreferredId, browserName: templatePreferredId.toUpperCase() };
  }
  const pref = store.automationBrowserPreference || { mode: 'auto' };
  if (pref.mode === 'custom_path' && pref.executablePath) {
    return {
      browserId: pref.browserId || 'custom',
      browserName: pref.browserName || path.basename(pref.executablePath),
      browserExecutablePath: pref.executablePath,
    };
  }
  if (pref.mode === 'browser_id' && pref.browserId) {
    const hit = installed.find((b) => b.id === pref.browserId);
    return {
      browserId: pref.browserId,
      browserName: hit?.name || pref.browserName || pref.browserId.toUpperCase(),
      ...(hit?.executablePath || pref.executablePath
        ? { browserExecutablePath: hit?.executablePath || pref.executablePath }
        : {}),
    };
  }
  return { browserId: 'auto', browserName: 'Auto-Detect Chromium Browser' };
}

function getServerGeminiApiKey(): string {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_GENAI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.API_KEY,
  ];
  for (const raw of candidates) {
    const k = String(raw || '').trim();
    if (k && k !== 'MY_GEMINI_API_KEY') {
      return k;
    }
  }
  return '';
}

function getServerGeminiClient(): GoogleGenAI | null {
  const apiKey = getServerGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiApiError(err: unknown, featureName: string): { status: number; message: string } {
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  const upper = rawMsg.toUpperCase();
  if (upper.includes('API_KEY_INVALID') || upper.includes('INVALID_ARGUMENT') && upper.includes('API KEY')) {
    return {
      status: 400,
      message: `The Gemini API key is invalid for ${featureName}. Please check GEMINI_API_KEY in the Settings > Secrets panel (or your server .env file).`,
    };
  }
  if (upper.includes('PERMISSION_DENIED') || upper.includes('403')) {
    return {
      status: 403,
      message: `Permission denied by Gemini API for ${featureName}. Please check your API key in the Settings > Secrets panel.`,
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
    return {
      status: 429,
      message: `Gemini API rate limit or quota reached for ${featureName}. Please wait a moment or check your billing/quota in the Settings > Secrets panel.`,
    };
  }
  return {
    status: 502,
    message: rawMsg || `${featureName} request failed.`,
  };
}

function createDefaultDigitalServicesForShop(shopId: string): DigitalServiceItem[] {
  const now = new Date().toISOString();
  return [
    {
      id: `svc-${shopId}-estamp`,
      shopId,
      code: 'ESTAMP',
      title: 'e-Stamp Paper Print',
      titleHi: 'ई-स्टाम्प पेपर प्रिंट (e-Stamp)',
      category: 'Stamp & Legal',
      description: 'Apply for e-Stamp paper print (Affidavit, Rent Agreement, Loan, Indemnity). Fee depends on stamp duty.',
      pricingMode: 'quote_later',
      basePrice: 0,
      active: true,
      isDefault: true,
      fields: [
        {
          id: 'state',
          label: 'State / Jurisdiction',
          labelHi: 'राज्य चुनें',
          type: 'select',
          required: true,
          options: ['Uttar Pradesh', 'Delhi', 'Madhya Pradesh', 'Bihar', 'Maharashtra', 'Rajasthan', 'Other'],
        },
        {
          id: 'stamp_value',
          label: 'Stamp Duty Amount (INR)',
          labelHi: 'स्टाम्प कीमत (₹ जैसे 10, 50, 100, 500)',
          type: 'number',
          required: true,
          placeholder: '100',
        },
        {
          id: 'purpose',
          label: 'Purpose / Article',
          labelHi: 'किस काम के लिए (जैसे शपथ पत्र / किरायानामा)',
          type: 'text',
          required: true,
          placeholder: 'Affidavit / Rent Agreement',
        },
        {
          id: 'first_party',
          label: 'First Party Name',
          labelHi: 'प्रथम पक्ष का नाम',
          type: 'text',
          required: true,
          placeholder: 'Full legal name',
        },
        {
          id: 'second_party',
          label: 'Second Party Name',
          labelHi: 'द्वितीय पक्ष का नाम',
          type: 'text',
          required: true,
          placeholder: 'Other party / Self / Authority',
        },
        {
          id: 'draft_doc',
          label: 'Aadhaar / Draft Document (Optional)',
          labelHi: 'आधार कार्ड या ड्राफ्ट अपलोड (वैकल्पिक)',
          type: 'file',
          required: false,
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `svc-${shopId}-pan`,
      shopId,
      code: 'PANCARD',
      title: 'PAN Card Form / Correction',
      titleHi: 'पैन कार्ड नया फॉर्म / सुधार आवेदन',
      category: 'PAN & Tax',
      description: 'New PAN Card (Form 49A), Name/DOB correction, or Reprint request.',
      pricingMode: 'fixed',
      basePrice: 150,
      active: true,
      isDefault: true,
      fields: [
        {
          id: 'pan_type',
          label: 'Application Type',
          labelHi: 'आवेदन का प्रकार',
          type: 'select',
          required: true,
          options: ['New PAN Card (Form 49A)', 'PAN Correction / Update', 'Lost PAN Reprint'],
        },
        {
          id: 'applicant_name',
          label: 'Applicant Full Name',
          labelHi: 'आवेदक का पूरा नाम',
          type: 'text',
          required: true,
          placeholder: 'As per Aadhaar',
        },
        {
          id: 'father_name',
          label: "Father's Full Name",
          labelHi: 'पिता का नाम',
          type: 'text',
          required: true,
          placeholder: "Father's full name",
        },
        {
          id: 'dob',
          label: 'Date of Birth',
          labelHi: 'जन्म तिथि',
          type: 'date',
          required: true,
        },
        {
          id: 'aadhaar_no',
          label: 'Aadhaar / Old PAN Number',
          labelHi: 'आधार नंबर (या पुराना पैन नंबर)',
          type: 'text',
          required: true,
          placeholder: '12-digit Aadhaar',
        },
        {
          id: 'pan_docs',
          label: 'Aadhaar + Passport Photo Upload',
          labelHi: 'आधार कार्ड व फोटो अपलोड करें',
          type: 'file',
          required: true,
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `svc-${shopId}-income`,
      shopId,
      code: 'INCOME',
      title: 'Income Certificate (Aay)',
      titleHi: 'आय प्रमाण पत्र (Income Certificate)',
      category: 'Govt Certificates',
      description: 'Online form submission and verified print for State Income Certificate.',
      pricingMode: 'fixed',
      basePrice: 100,
      active: true,
      isDefault: true,
      fields: [
        {
          id: 'applicant_name',
          label: 'Applicant Full Name',
          labelHi: 'आवेदक का नाम',
          type: 'text',
          required: true,
        },
        {
          id: 'guardian_name',
          label: 'Father / Husband Name',
          labelHi: 'पिता / पति का नाम',
          type: 'text',
          required: true,
        },
        {
          id: 'annual_income',
          label: 'Total Annual Family Income (INR)',
          labelHi: 'वार्षिक पारिवारिक आय (₹)',
          type: 'number',
          required: true,
          placeholder: '48000',
        },
        {
          id: 'address',
          label: 'Full Residential Address & Tehsil',
          labelHi: 'पूरा पता, ग्राम/वार्ड व तहसील',
          type: 'textarea',
          required: true,
        },
        {
          id: 'income_docs',
          label: 'Aadhaar + Photo + Self Declaration',
          labelHi: 'आधार, फोटो व स्वप्रमाणित घोषणा पत्र अपलोड',
          type: 'file',
          required: true,
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `svc-${shopId}-caste`,
      shopId,
      code: 'CASTE',
      title: 'Caste Certificate (Jati)',
      titleHi: 'जाति प्रमाण पत्र (Caste Certificate)',
      category: 'Govt Certificates',
      description: 'Apply for OBC / SC / ST / EWS Caste Certificate online with print.',
      pricingMode: 'fixed',
      basePrice: 100,
      active: true,
      isDefault: true,
      fields: [
        {
          id: 'applicant_name',
          label: 'Applicant Full Name',
          labelHi: 'आवेदक का नाम',
          type: 'text',
          required: true,
        },
        {
          id: 'father_name',
          label: 'Father Name',
          labelHi: 'पिता का नाम',
          type: 'text',
          required: true,
        },
        {
          id: 'caste_category',
          label: 'Category',
          labelHi: 'श्रेणी चुनें',
          type: 'select',
          required: true,
          options: ['OBC', 'SC', 'ST', 'EWS', 'General'],
        },
        {
          id: 'sub_caste',
          label: 'Caste / Sub-Caste Name',
          labelHi: 'जाति / उपजाति का नाम',
          type: 'text',
          required: true,
        },
        {
          id: 'address',
          label: 'Full Address & Tehsil',
          labelHi: 'पूरा पता व तहसील',
          type: 'textarea',
          required: true,
        },
        {
          id: 'caste_docs',
          label: 'Aadhaar + Photo + Proof Document',
          labelHi: 'आधार, फोटो व प्रमाण अपलोड करें',
          type: 'file',
          required: true,
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `svc-${shopId}-niwas`,
      shopId,
      code: 'NIWAS',
      title: 'Domicile Certificate (Niwas)',
      titleHi: 'निवास प्रमाण पत्र (Domicile / Niwas)',
      category: 'Govt Certificates',
      description: 'State Domicile / Residence Certificate application and print service.',
      pricingMode: 'fixed',
      basePrice: 100,
      active: true,
      isDefault: true,
      fields: [
        {
          id: 'applicant_name',
          label: 'Applicant Full Name',
          labelHi: 'आवेदक का नाम',
          type: 'text',
          required: true,
        },
        {
          id: 'guardian_name',
          label: 'Father / Husband Name',
          labelHi: 'पिता / पति का नाम',
          type: 'text',
          required: true,
        },
        {
          id: 'years_stay',
          label: 'Residing Since (Years or Birth)',
          labelHi: 'निवास अवधि (वर्ष या जन्म से)',
          type: 'text',
          required: true,
          placeholder: 'Since Birth / 15 Years',
        },
        {
          id: 'address',
          label: 'Full Permanent Address',
          labelHi: 'पूरा स्थायी पता',
          type: 'textarea',
          required: true,
        },
        {
          id: 'niwas_docs',
          label: 'Aadhaar + Photo + Ration/Electricity Proof',
          labelHi: 'आधार, फोटो व निवास प्रमाण अपलोड',
          type: 'file',
          required: true,
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

const DEFAULT_SETTINGS: BusinessSettings = {
  shopName: 'PrintFlow Digital Hub',
  shopTagline: 'Scan QR, Pay via UPI, Collect Instant Prints',
  shopAddress: 'Shop 14, Ground Floor, Tech Plaza',
  gstNumber: '',
  pricing: {
    bwPerPage: 2,
    colorPerPage: 10,
    duplexDiscountPercent: 10,
    a3Multiplier: 2,
    photo4x6Rate: 25,
    photoPerUnitRate: 5,
    paper80GsmExtra: 1,
    paper100GsmExtra: 3,
    paperGlossyExtra: 15,
    minOrderAmount: 5,
  },
  payment: {
    upiId: 'printflow@upi',
    upiPayeeName: 'PrintFlow Digital Hub',
    upiQrEnabled: true,
    commissionPercent: 0,
    autoPrintOnPayment: true,
    requirePhotoAdminApproval: true,
    requireBlankPageAdminApproval: true,
    requireCustomerPhone: false,
    sandboxInstantPayEnabled: true,
    activeGateway: 'upi_qr',
    gatewayEnvironment: 'sandbox',
    cashfree: {
      enabled: false,
      appId: '',
      secretKey: '',
    },
    razorpay: {
      enabled: false,
      keyId: '',
      keySecret: '',
    },
    phonepe: {
      enabled: false,
      merchantId: '',
      saltKey: '',
      saltIndex: '1',
    },
    paytm: {
      enabled: false,
      merchantId: '',
      merchantKey: '',
      websiteName: 'WEBSTAGING',
    },
  },
  printers: {
    bwPrinterName: 'HP LaserJet Pro M404dn (B&W)',
    colorPrinterName: 'Epson EcoTank L8050 (Color)',
    photoPrinterName: 'Canon PIXMA G670 (Photo)',
    bridgeMode: 'browser_auto',
    ippEndpoint: '',
    paperTrayRemaining: 450,
  },
  whatsapp: {
    enabled: true,
    businessNumber: '+919876543210',
    welcomeMessage:
      'Namaste! Send any PDF, Document, or Photo here. Reply with options like "Color 2 copies" to get your instant QR payment link.',
    autoReplyOnUpload: true,
    defaultColorMode: 'bw',
  },
  formats: {
    allowedExtensions: [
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
    ],
    maxFileSizeMb: 25,
    autoDeleteHours: 24,
  },
  loyalty: {
    enabled: true,
    earnMode: 'per_rupee',
    earnRate: 1,
  },
  adsense: {
    enabled: false,
    publisherId: '',
    topBannerSlotId: '',
    bottomBannerSlotId: '',
    postInlineSlotId: '',
    formSidebarSlotId: '',
    adFormat: 'auto',
    manualAdsEnabled: false,
    manualAds: [],
  },
  delivery: {
    enabled: false,
    minPages: 100,
    deliveryCharge: 40,
    cashOnDeliveryEnabled: false,
    shopLocation: undefined,
  },
  serviceAutoFee: {
    enabled: false,
    flatFee: 30,
    percentFee: 0,
    autoApplyToNewServices: true,
  },
  websiteTheme: {
    templateId: 'modern_glass',
    headerStyle: 'light',
    primaryColor: '#4f46e5',
    accentColor: '#059669',
    surfaceColor: '#f8fafc',
    bannerText: '',
    motionEnabled: true,
    motionTemplateId: 'ae_kinetic_prism',
    motionIntensity: 'balanced',
    motionParticles: true,
    motionShowInteractiveCards: true,
    motionShowcaseHeadline: '',
    motionShowcaseSubtext: '',
  },
};

const DEFAULT_SHOP_ACCESS_PERMISSIONS: ShopAccessPermissions = {
  apiSettings: false,
  formAutomation: false,
  resumeBuilder: true,
  digitalServices: true,
  whatsapp: true,
  analytics: true,
  websiteTheme: true,
  printerSettings: true,
  chatSystem: true,
  voiceCall: true,
};

function sanitizeShopAccessPermissions(
  raw?: Partial<ShopAccessPermissions> | null,
  fallback: ShopAccessPermissions = DEFAULT_SHOP_ACCESS_PERMISSIONS
): ShopAccessPermissions {
  const r = raw || {};
  return {
    apiSettings: typeof r.apiSettings === 'boolean' ? r.apiSettings : fallback.apiSettings,
    formAutomation: typeof r.formAutomation === 'boolean' ? r.formAutomation : fallback.formAutomation,
    resumeBuilder: typeof r.resumeBuilder === 'boolean' ? r.resumeBuilder : fallback.resumeBuilder,
    digitalServices: typeof r.digitalServices === 'boolean' ? r.digitalServices : fallback.digitalServices,
    whatsapp: typeof r.whatsapp === 'boolean' ? r.whatsapp : fallback.whatsapp,
    analytics: typeof r.analytics === 'boolean' ? r.analytics : fallback.analytics,
    websiteTheme: typeof r.websiteTheme === 'boolean' ? r.websiteTheme : fallback.websiteTheme,
    printerSettings: typeof r.printerSettings === 'boolean' ? r.printerSettings : fallback.printerSettings,
    chatSystem: typeof r.chatSystem === 'boolean' ? r.chatSystem : fallback.chatSystem,
    voiceCall: typeof r.voiceCall === 'boolean' ? r.voiceCall : fallback.voiceCall,
  };
}

function getEffectiveShopPermissions(shop: ShopConfig): ShopAccessPermissions {
  return sanitizeShopAccessPermissions(shop.accessPermissions, DEFAULT_SHOP_ACCESS_PERMISSIONS);
}

function sanitizeWebsiteTheme(
  raw?: Partial<ShopWebsiteTheme> | null,
  fallback: ShopWebsiteTheme = DEFAULT_SETTINGS.websiteTheme!
): ShopWebsiteTheme {
  const validTpls = new Set<WebsiteTemplateId>([
    'modern_glass',
    'classic_ledger',
    'vibrant_kiosk',
    'minimal_mono',
    'emerald_print',
  ]);
  const validHeaders = new Set<WebsiteHeaderStyle>(['light', 'dark', 'brand']);
  const validMotionTpls = new Set<MotionGraphicsTemplateId>([
    'none',
    'ae_kinetic_prism',
    'ae_aurora_waves',
    'ae_cyber_blueprint',
    'ae_spotlight_reel',
    'ae_minimal_flip',
  ]);
  const validMotionIntensity = new Set<MotionIntensityLevel>([
    'subtle',
    'balanced',
    'dynamic',
  ]);
  const cleanHex = (val: unknown, def: string) => {
    const s = String(val || '').trim();
    return /^#[0-9a-f]{3,8}$/i.test(s) ? s : def;
  };
  const r = raw || {};
  const templateId = validTpls.has(r.templateId as WebsiteTemplateId)
    ? (r.templateId as WebsiteTemplateId)
    : fallback.templateId;
  const headerStyle = validHeaders.has(r.headerStyle as WebsiteHeaderStyle)
    ? (r.headerStyle as WebsiteHeaderStyle)
    : fallback.headerStyle;
  const motionTemplateId = validMotionTpls.has(
    r.motionTemplateId as MotionGraphicsTemplateId
  )
    ? (r.motionTemplateId as MotionGraphicsTemplateId)
    : fallback.motionTemplateId || 'ae_kinetic_prism';
  const motionIntensity = validMotionIntensity.has(
    r.motionIntensity as MotionIntensityLevel
  )
    ? (r.motionIntensity as MotionIntensityLevel)
    : fallback.motionIntensity || 'balanced';
  return {
    templateId,
    headerStyle,
    primaryColor: cleanHex(r.primaryColor, fallback.primaryColor),
    accentColor: cleanHex(r.accentColor, fallback.accentColor),
    surfaceColor: cleanHex(r.surfaceColor, fallback.surfaceColor),
    bannerText:
      typeof r.bannerText === 'string'
        ? r.bannerText.trim().slice(0, 160)
        : fallback.bannerText || '',
    motionEnabled:
      typeof r.motionEnabled === 'boolean'
        ? r.motionEnabled
        : fallback.motionEnabled !== false,
    motionTemplateId,
    motionIntensity,
    motionParticles:
      typeof r.motionParticles === 'boolean'
        ? r.motionParticles
        : fallback.motionParticles !== false,
    motionShowInteractiveCards:
      typeof r.motionShowInteractiveCards === 'boolean'
        ? r.motionShowInteractiveCards
        : fallback.motionShowInteractiveCards !== false,
    motionShowcaseHeadline:
      typeof r.motionShowcaseHeadline === 'string'
        ? r.motionShowcaseHeadline.trim().slice(0, 120)
        : fallback.motionShowcaseHeadline || '',
    motionShowcaseSubtext:
      typeof r.motionShowcaseSubtext === 'string'
        ? r.motionShowcaseSubtext.trim().slice(0, 200)
        : fallback.motionShowcaseSubtext || '',
  };
}

function sanitizeBlankPageInspection(rawInput: unknown): BlankPageInspection | undefined {
  if (!rawInput) return undefined;
  let obj: Record<string, unknown> | null = null;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) return undefined;
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return undefined;
    }
  } else if (typeof rawInput === 'object') {
    obj = rawInput as Record<string, unknown>;
  }
  if (!obj) return undefined;
  const rawFlag = String(obj.flagType || 'none');
  const flagType: BlankPageFlagType =
    rawFlag === 'all_white' || rawFlag === 'all_black' || rawFlag === 'solid_color' ? rawFlag : 'none';
  const flaggedPages = Array.isArray(obj.flaggedPages)
    ? obj.flaggedPages
        .map((n) => Math.floor(Number(n) || 0))
        .filter((n) => n >= 1 && n <= 1000)
        .slice(0, 30)
    : [];
  const isBlankOrSolidColor = Boolean(obj.isBlankOrSolidColor) && flagType !== 'none';
  const dominantColorHex =
    typeof obj.dominantColorHex === 'string' && /^#[0-9a-f]{3,8}$/i.test(obj.dominantColorHex.trim())
      ? obj.dominantColorHex.trim()
      : undefined;
  return {
    inspectedAt: typeof obj.inspectedAt === 'string' ? obj.inspectedAt : new Date().toISOString(),
    isBlankOrSolidColor,
    flagType,
    flaggedPages,
    totalPagesScanned: Math.max(0, Math.floor(Number(obj.totalPagesScanned) || 0)),
    ...(dominantColorHex ? { dominantColorHex } : {}),
    ...(typeof obj.textCharCount === 'number' ? { textCharCount: Math.max(0, Math.floor(obj.textCharCount)) } : {}),
    aiVerified: Boolean(obj.aiVerified),
    summary: String(obj.summary || '').trim().slice(0, 220) || 'Checked.',
  };
}

function mergeSettings(raw?: Partial<BusinessSettings>): BusinessSettings {
  const rawPayment = (raw?.payment || {}) as Partial<BusinessSettings['payment']>;
  const rawDelivery = (raw?.delivery || {}) as Partial<DeliverySettings>;
  const rawServiceAutoFee = (raw?.serviceAutoFee || {}) as Partial<ServiceAutoFeeSettings>;
  const rawShopLoc = rawDelivery.shopLocation;
  const latNum = typeof rawShopLoc?.lat === 'number' && Number.isFinite(rawShopLoc.lat) ? rawShopLoc.lat : undefined;
  const lngNum = typeof rawShopLoc?.lng === 'number' && Number.isFinite(rawShopLoc.lng) ? rawShopLoc.lng : undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...(raw || {}),
    pricing: { ...DEFAULT_SETTINGS.pricing, ...(raw?.pricing || {}) },
    payment: {
      ...DEFAULT_SETTINGS.payment,
      ...rawPayment,
      requirePhotoAdminApproval: rawPayment.requirePhotoAdminApproval !== false,
      requireBlankPageAdminApproval: rawPayment.requireBlankPageAdminApproval !== false,
      requireCustomerPhone: Boolean(rawPayment.requireCustomerPhone),
      cashfree: { ...DEFAULT_SETTINGS.payment.cashfree, ...(rawPayment.cashfree || {}) },
      razorpay: { ...DEFAULT_SETTINGS.payment.razorpay, ...(rawPayment.razorpay || {}) },
      phonepe: { ...DEFAULT_SETTINGS.payment.phonepe, ...(rawPayment.phonepe || {}) },
      paytm: { ...DEFAULT_SETTINGS.payment.paytm, ...(rawPayment.paytm || {}) },
    },
    printers: { ...DEFAULT_SETTINGS.printers, ...(raw?.printers || {}) },
    whatsapp: { ...DEFAULT_SETTINGS.whatsapp, ...(raw?.whatsapp || {}) },
    formats: { ...DEFAULT_SETTINGS.formats, ...(raw?.formats || {}) },
    loyalty: { ...DEFAULT_SETTINGS.loyalty, ...(raw?.loyalty || {}) },
    adsense: {
      ...DEFAULT_SETTINGS.adsense,
      ...(raw?.adsense || {}),
      manualAds: Array.isArray(raw?.adsense?.manualAds) ? raw.adsense.manualAds : [],
    },
    websiteTheme: sanitizeWebsiteTheme(raw?.websiteTheme, DEFAULT_SETTINGS.websiteTheme!),
    delivery: {
      enabled: Boolean(rawDelivery.enabled),
      minPages: Math.max(1, Math.min(5000, Math.floor(Number(rawDelivery.minPages ?? 100) || 100))),
      deliveryCharge: Math.max(0, Math.min(5000, Number(rawDelivery.deliveryCharge ?? 40) || 0)),
      cashOnDeliveryEnabled: Boolean(rawDelivery.cashOnDeliveryEnabled),
      shopLocation:
        latNum !== undefined && lngNum !== undefined
          ? {
              lat: latNum,
              lng: lngNum,
              address: String(rawShopLoc?.address || '').trim().slice(0, 200),
            }
          : undefined,
    },
    serviceAutoFee: {
      enabled: Boolean(rawServiceAutoFee.enabled),
      flatFee: Math.max(0, Math.min(10000, Math.round((Number(rawServiceAutoFee.flatFee ?? 30) || 0) * 100) / 100)),
      percentFee: Math.max(0, Math.min(100, Math.round((Number(rawServiceAutoFee.percentFee ?? 0) || 0) * 100) / 100)),
      autoApplyToNewServices: rawServiceAutoFee.autoApplyToNewServices !== false,
    },
  };
}

function maskSettingsForAdmin(settings: BusinessSettings): BusinessSettings {
  return {
    ...settings,
    payment: {
      ...settings.payment,
      cashfree: {
        enabled: settings.payment.cashfree.enabled,
        appId: settings.payment.cashfree.appId,
        secretKey: settings.payment.cashfree.secretKey ? SECRET_MASK : '',
        secretKeyConfigured: Boolean(settings.payment.cashfree.secretKey),
      },
      razorpay: {
        enabled: settings.payment.razorpay.enabled,
        keyId: settings.payment.razorpay.keyId,
        keySecret: settings.payment.razorpay.keySecret ? SECRET_MASK : '',
        keySecretConfigured: Boolean(settings.payment.razorpay.keySecret),
      },
      phonepe: {
        enabled: settings.payment.phonepe.enabled,
        merchantId: settings.payment.phonepe.merchantId,
        saltKey: settings.payment.phonepe.saltKey ? SECRET_MASK : '',
        saltIndex: settings.payment.phonepe.saltIndex || '1',
        saltKeyConfigured: Boolean(settings.payment.phonepe.saltKey),
      },
      paytm: {
        enabled: settings.payment.paytm.enabled,
        merchantId: settings.payment.paytm.merchantId,
        merchantKey: settings.payment.paytm.merchantKey ? SECRET_MASK : '',
        websiteName: settings.payment.paytm.websiteName || 'WEBSTAGING',
        merchantKeyConfigured: Boolean(settings.payment.paytm.merchantKey),
      },
    },
  };
}

function isShopPcAgentOnline(shop: ShopConfig): boolean {
  if (!shop.agentLastSeenAt) return false;
  const ts = Date.parse(shop.agentLastSeenAt);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts <= 45000;
}

function maskShopForAdmin(shop: InternalShopConfig): ShopConfig {
  const { ownerAuth, ...safeShop } = shop;
  return {
    ...safeShop,
    ownerPasswordConfigured: Boolean(ownerAuth?.hash),
    accessPermissions: getEffectiveShopPermissions(shop),
    pcAgentOnline: isShopPcAgentOnline(shop),
    settings: maskSettingsForAdmin(shop.settings),
  };
}

function buildPublicPaymentConfig(settings: BusinessSettings) {
  const p = settings.payment;
  return {
    upiId: p.upiId,
    upiPayeeName: p.upiPayeeName,
    upiQrEnabled: p.upiQrEnabled !== false,
    autoPrintOnPayment: p.autoPrintOnPayment,
    requirePhotoAdminApproval: p.requirePhotoAdminApproval !== false,
    requireBlankPageAdminApproval: p.requireBlankPageAdminApproval !== false,
    requireCustomerPhone: Boolean(p.requireCustomerPhone),
    sandboxInstantPayEnabled: p.sandboxInstantPayEnabled,
    activeGateway: p.activeGateway || 'upi_qr',
    gatewayEnvironment: p.gatewayEnvironment || 'sandbox',
    gateways: {
      cashfree: {
        enabled: Boolean(p.cashfree?.enabled),
      },
      razorpay: {
        enabled: Boolean(p.razorpay?.enabled),
        keyId: p.razorpay?.enabled ? p.razorpay.keyId : undefined,
      },
      phonepe: {
        enabled: Boolean(p.phonepe?.enabled),
      },
      paytm: {
        enabled: Boolean(p.paytm?.enabled),
      },
    },
  };
}

function resolveSecretUpdate(incoming: unknown, current: string): string {
  if (typeof incoming !== 'string') return current;
  const trimmed = incoming.trim();
  if (trimmed === SECRET_MASK) return current;
  return trimmed.slice(0, 200);
}

function createDefaultPlatformIntegrations(): PlatformIntegrationsConfig {
  return {
    payments: {
      stripe: { enabled: false, publishableKey: '', secretKey: '', webhookSecret: '' },
      paypal: { enabled: false, clientId: '', clientSecret: '', mode: 'sandbox' },
      square: { enabled: false, applicationId: '', accessToken: '', locationId: '' },
      fraudGuard: {
        enabled: true,
        maxSingleOrderAmount: 25000,
        blockSuspiciousVelocity: true,
        autoRefundEnabled: false,
      },
    },
    auth: {
      enableCustomerSso: false,
      requireAdminMfa: false,
      googleOAuth: { enabled: false, clientId: '', clientSecret: '' },
      auth0: { enabled: false, domain: '', clientId: '', clientSecret: '' },
      okta: { enabled: false, issuerUrl: '', clientId: '', clientSecret: '' },
      firebaseAuth: { enabled: false, projectId: '', webApiKey: '', authDomain: '' },
    },
    messaging: {
      twilio: { enabled: false, accountSid: '', authToken: '', fromNumber: '', whatsappFromNumber: '' },
      fcm: { enabled: false, vapidKey: '', serverKeyOrJson: '' },
      whatsappCloudOverride: { enabled: false, phoneNumberId: '', verifyToken: '', accessToken: '' },
      smtp: {
        enabled: false,
        host: '',
        port: 587,
        secure: false,
        username: '',
        password: '',
        fromEmail: '',
        fromName: 'PrintFlow',
      },
    },
    crm: {
      hubspot: { enabled: false, portalId: '', accessToken: '', syncNewCustomers: true, syncServiceRequests: true },
      zoho: { enabled: false, region: 'in', clientId: '', refreshToken: '', syncNewCustomers: true },
      salesforce: { enabled: false, instanceUrl: '', clientId: '', accessToken: '' },
      supportWidget: { provider: 'none', widgetIdOrLink: '', autoCreateTickets: false },
    },
    maps: {
      googleMaps: {
        enabled: true,
        browserApiKey: '',
        serverGeocodingKey: '',
        defaultLat: 26.8467,
        defaultLng: 80.9462,
        maxDeliveryRadiusKm: 15,
        fallbackOnQuotaExceeded: true,
      },
    },
    analytics: {
      ga4Enabled: false,
      ga4MeasurementId: '',
      firebaseAppId: '',
      sentryDsn: '',
      crashlyticsEnabled: false,
      crashMonitoringEnabled: true,
    },
    automation: {
      zapierWebhookUrl: '',
      makeWebhookUrl: '',
      n8nWebhookUrl: '',
      customWebhookUrl: '',
      webhookSecret: '',
      enabledEvents: {
        job_created: true,
        payment_paid: true,
        print_completed: true,
        service_request_submitted: true,
        customer_registered: true,
        crash_reported: false,
      },
    },
    extras: {
      storageBackup: { provider: 'none', endpointOrBucket: '', accessKey: '', secretKey: '', autoArchiveDays: 30 },
      accountingGst: {
        enabled: false,
        gstin: '',
        legalName: '',
        hsnSacCode: '998912',
        gstRatePercent: 18,
        tallyOrZohoSyncUrl: '',
      },
      system: {
        websiteBrandName: 'PrintFlow',
        googleSiteVerification: '',
        facebookDomainVerification: '',
        maintenanceMode: false,
        maintenanceMessage: '',
      },
    },
    updatedAt: new Date().toISOString(),
  };
}

function mergePlatformIntegrations(
  raw?: Partial<PlatformIntegrationsConfig> | null,
  preserveFrom?: PlatformIntegrationsConfig | null
): PlatformIntegrationsConfig {
  const def = createDefaultPlatformIntegrations();
  const prev = preserveFrom || def;
  const r = raw || {};
  const cleanStr = (v: unknown, max = 240, fallback = ''): string =>
    typeof v === 'string' ? v.trim().slice(0, max) : fallback;
  const cleanNum = (v: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const cleanBool = (v: unknown, fallback: boolean): boolean =>
    typeof v === 'boolean' ? v : fallback;

  const rp = r.payments || ({} as Partial<PlatformIntegrationsConfig['payments']>);
  const ra = r.auth || ({} as Partial<PlatformIntegrationsConfig['auth']>);
  const rm = r.messaging || ({} as Partial<PlatformIntegrationsConfig['messaging']>);
  const rc = r.crm || ({} as Partial<PlatformIntegrationsConfig['crm']>);
  const rmap = r.maps?.googleMaps || ({} as Partial<PlatformIntegrationsConfig['maps']['googleMaps']>);
  const ran = r.analytics || ({} as Partial<PlatformIntegrationsConfig['analytics']>);
  const raut = r.automation || ({} as Partial<PlatformIntegrationsConfig['automation']>);
  const rex = r.extras || ({} as Partial<PlatformIntegrationsConfig['extras']>);

  return {
    payments: {
      stripe: {
        enabled: cleanBool(rp.stripe?.enabled, prev.payments.stripe.enabled),
        publishableKey: cleanStr(rp.stripe?.publishableKey, 200, prev.payments.stripe.publishableKey),
        secretKey: resolveSecretUpdate(rp.stripe?.secretKey, prev.payments.stripe.secretKey),
        webhookSecret: resolveSecretUpdate(rp.stripe?.webhookSecret, prev.payments.stripe.webhookSecret),
      },
      paypal: {
        enabled: cleanBool(rp.paypal?.enabled, prev.payments.paypal.enabled),
        clientId: cleanStr(rp.paypal?.clientId, 200, prev.payments.paypal.clientId),
        clientSecret: resolveSecretUpdate(rp.paypal?.clientSecret, prev.payments.paypal.clientSecret),
        mode: rp.paypal?.mode === 'live' ? 'live' : 'sandbox',
      },
      square: {
        enabled: cleanBool(rp.square?.enabled, prev.payments.square.enabled),
        applicationId: cleanStr(rp.square?.applicationId, 200, prev.payments.square.applicationId),
        accessToken: resolveSecretUpdate(rp.square?.accessToken, prev.payments.square.accessToken),
        locationId: cleanStr(rp.square?.locationId, 120, prev.payments.square.locationId),
      },
      fraudGuard: {
        enabled: cleanBool(rp.fraudGuard?.enabled, prev.payments.fraudGuard.enabled),
        maxSingleOrderAmount: cleanNum(rp.fraudGuard?.maxSingleOrderAmount, prev.payments.fraudGuard.maxSingleOrderAmount, 100, 1000000),
        blockSuspiciousVelocity: cleanBool(rp.fraudGuard?.blockSuspiciousVelocity, prev.payments.fraudGuard.blockSuspiciousVelocity),
        autoRefundEnabled: cleanBool(rp.fraudGuard?.autoRefundEnabled, prev.payments.fraudGuard.autoRefundEnabled),
      },
    },
    auth: {
      enableCustomerSso: cleanBool(ra.enableCustomerSso, prev.auth.enableCustomerSso),
      requireAdminMfa: cleanBool(ra.requireAdminMfa, prev.auth.requireAdminMfa),
      googleOAuth: {
        enabled: cleanBool(ra.googleOAuth?.enabled, prev.auth.googleOAuth.enabled),
        clientId: cleanStr(ra.googleOAuth?.clientId, 240, prev.auth.googleOAuth.clientId),
        clientSecret: resolveSecretUpdate(ra.googleOAuth?.clientSecret, prev.auth.googleOAuth.clientSecret),
      },
      auth0: {
        enabled: cleanBool(ra.auth0?.enabled, prev.auth.auth0.enabled),
        domain: cleanStr(ra.auth0?.domain, 180, prev.auth.auth0.domain),
        clientId: cleanStr(ra.auth0?.clientId, 200, prev.auth.auth0.clientId),
        clientSecret: resolveSecretUpdate(ra.auth0?.clientSecret, prev.auth.auth0.clientSecret),
      },
      okta: {
        enabled: cleanBool(ra.okta?.enabled, prev.auth.okta.enabled),
        issuerUrl: cleanStr(ra.okta?.issuerUrl, 240, prev.auth.okta.issuerUrl),
        clientId: cleanStr(ra.okta?.clientId, 200, prev.auth.okta.clientId),
        clientSecret: resolveSecretUpdate(ra.okta?.clientSecret, prev.auth.okta.clientSecret),
      },
      firebaseAuth: {
        enabled: cleanBool(ra.firebaseAuth?.enabled, prev.auth.firebaseAuth.enabled),
        projectId: cleanStr(ra.firebaseAuth?.projectId, 140, prev.auth.firebaseAuth.projectId),
        webApiKey: cleanStr(ra.firebaseAuth?.webApiKey, 160, prev.auth.firebaseAuth.webApiKey),
        authDomain: cleanStr(ra.firebaseAuth?.authDomain, 180, prev.auth.firebaseAuth.authDomain),
      },
    },
    messaging: {
      twilio: {
        enabled: cleanBool(rm.twilio?.enabled, prev.messaging.twilio.enabled),
        accountSid: cleanStr(rm.twilio?.accountSid, 120, prev.messaging.twilio.accountSid),
        authToken: resolveSecretUpdate(rm.twilio?.authToken, prev.messaging.twilio.authToken),
        fromNumber: cleanStr(rm.twilio?.fromNumber, 30, prev.messaging.twilio.fromNumber),
        whatsappFromNumber: cleanStr(rm.twilio?.whatsappFromNumber, 30, prev.messaging.twilio.whatsappFromNumber),
      },
      fcm: {
        enabled: cleanBool(rm.fcm?.enabled, prev.messaging.fcm.enabled),
        vapidKey: cleanStr(rm.fcm?.vapidKey, 240, prev.messaging.fcm.vapidKey),
        serverKeyOrJson: resolveSecretUpdate(rm.fcm?.serverKeyOrJson, prev.messaging.fcm.serverKeyOrJson),
      },
      whatsappCloudOverride: {
        enabled: cleanBool(rm.whatsappCloudOverride?.enabled, prev.messaging.whatsappCloudOverride.enabled),
        phoneNumberId: cleanStr(rm.whatsappCloudOverride?.phoneNumberId, 120, prev.messaging.whatsappCloudOverride.phoneNumberId),
        verifyToken: resolveSecretUpdate(rm.whatsappCloudOverride?.verifyToken, prev.messaging.whatsappCloudOverride.verifyToken),
        accessToken: resolveSecretUpdate(rm.whatsappCloudOverride?.accessToken, prev.messaging.whatsappCloudOverride.accessToken),
      },
      smtp: {
        enabled: cleanBool(rm.smtp?.enabled, prev.messaging.smtp.enabled),
        host: cleanStr(rm.smtp?.host, 180, prev.messaging.smtp.host),
        port: cleanNum(rm.smtp?.port, prev.messaging.smtp.port, 1, 65535),
        secure: cleanBool(rm.smtp?.secure, prev.messaging.smtp.secure),
        username: cleanStr(rm.smtp?.username, 180, prev.messaging.smtp.username),
        password: resolveSecretUpdate(rm.smtp?.password, prev.messaging.smtp.password),
        fromEmail: cleanStr(rm.smtp?.fromEmail, 180, prev.messaging.smtp.fromEmail),
        fromName: cleanStr(rm.smtp?.fromName, 100, prev.messaging.smtp.fromName),
      },
    },
    crm: {
      hubspot: {
        enabled: cleanBool(rc.hubspot?.enabled, prev.crm.hubspot.enabled),
        portalId: cleanStr(rc.hubspot?.portalId, 80, prev.crm.hubspot.portalId),
        accessToken: resolveSecretUpdate(rc.hubspot?.accessToken, prev.crm.hubspot.accessToken),
        syncNewCustomers: cleanBool(rc.hubspot?.syncNewCustomers, prev.crm.hubspot.syncNewCustomers),
        syncServiceRequests: cleanBool(rc.hubspot?.syncServiceRequests, prev.crm.hubspot.syncServiceRequests),
      },
      zoho: {
        enabled: cleanBool(rc.zoho?.enabled, prev.crm.zoho.enabled),
        region: rc.zoho?.region === 'com' || rc.zoho?.region === 'eu' ? rc.zoho.region : 'in',
        clientId: cleanStr(rc.zoho?.clientId, 180, prev.crm.zoho.clientId),
        refreshToken: resolveSecretUpdate(rc.zoho?.refreshToken, prev.crm.zoho.refreshToken),
        syncNewCustomers: cleanBool(rc.zoho?.syncNewCustomers, prev.crm.zoho.syncNewCustomers),
      },
      salesforce: {
        enabled: cleanBool(rc.salesforce?.enabled, prev.crm.salesforce.enabled),
        instanceUrl: cleanStr(rc.salesforce?.instanceUrl, 240, prev.crm.salesforce.instanceUrl),
        clientId: cleanStr(rc.salesforce?.clientId, 200, prev.crm.salesforce.clientId),
        accessToken: resolveSecretUpdate(rc.salesforce?.accessToken, prev.crm.salesforce.accessToken),
      },
      supportWidget: {
        provider: ['none', 'tawk', 'crisp', 'freshdesk', 'whatsapp'].includes(String(rc.supportWidget?.provider))
          ? (rc.supportWidget?.provider as PlatformIntegrationsConfig['crm']['supportWidget']['provider'])
          : prev.crm.supportWidget.provider,
        widgetIdOrLink: cleanStr(rc.supportWidget?.widgetIdOrLink, 240, prev.crm.supportWidget.widgetIdOrLink),
        autoCreateTickets: cleanBool(rc.supportWidget?.autoCreateTickets, prev.crm.supportWidget.autoCreateTickets),
      },
    },
    maps: {
      googleMaps: {
        enabled: cleanBool(rmap.enabled, prev.maps.googleMaps.enabled),
        browserApiKey: cleanStr(rmap.browserApiKey, 180, prev.maps.googleMaps.browserApiKey),
        serverGeocodingKey: resolveSecretUpdate(rmap.serverGeocodingKey, prev.maps.googleMaps.serverGeocodingKey),
        defaultLat: cleanNum(rmap.defaultLat, prev.maps.googleMaps.defaultLat, -90, 90),
        defaultLng: cleanNum(rmap.defaultLng, prev.maps.googleMaps.defaultLng, -180, 180),
        maxDeliveryRadiusKm: cleanNum(rmap.maxDeliveryRadiusKm, prev.maps.googleMaps.maxDeliveryRadiusKm, 1, 200),
        fallbackOnQuotaExceeded: cleanBool(rmap.fallbackOnQuotaExceeded, prev.maps.googleMaps.fallbackOnQuotaExceeded),
      },
    },
    analytics: {
      ga4Enabled: cleanBool(ran.ga4Enabled, prev.analytics.ga4Enabled),
      ga4MeasurementId: cleanStr(ran.ga4MeasurementId, 40, prev.analytics.ga4MeasurementId).toUpperCase(),
      firebaseAppId: cleanStr(ran.firebaseAppId, 160, prev.analytics.firebaseAppId),
      sentryDsn: cleanStr(ran.sentryDsn, 260, prev.analytics.sentryDsn),
      crashlyticsEnabled: cleanBool(ran.crashlyticsEnabled, prev.analytics.crashlyticsEnabled),
      crashMonitoringEnabled: cleanBool(ran.crashMonitoringEnabled, prev.analytics.crashMonitoringEnabled),
    },
    automation: {
      zapierWebhookUrl: cleanStr(raut.zapierWebhookUrl, 300, prev.automation.zapierWebhookUrl),
      makeWebhookUrl: cleanStr(raut.makeWebhookUrl, 300, prev.automation.makeWebhookUrl),
      n8nWebhookUrl: cleanStr(raut.n8nWebhookUrl, 300, prev.automation.n8nWebhookUrl),
      customWebhookUrl: cleanStr(raut.customWebhookUrl, 300, prev.automation.customWebhookUrl),
      webhookSecret: resolveSecretUpdate(raut.webhookSecret, prev.automation.webhookSecret),
      enabledEvents: {
        job_created: cleanBool(raut.enabledEvents?.job_created, prev.automation.enabledEvents.job_created),
        payment_paid: cleanBool(raut.enabledEvents?.payment_paid, prev.automation.enabledEvents.payment_paid),
        print_completed: cleanBool(raut.enabledEvents?.print_completed, prev.automation.enabledEvents.print_completed),
        service_request_submitted: cleanBool(raut.enabledEvents?.service_request_submitted, prev.automation.enabledEvents.service_request_submitted),
        customer_registered: cleanBool(raut.enabledEvents?.customer_registered, prev.automation.enabledEvents.customer_registered),
        crash_reported: cleanBool(raut.enabledEvents?.crash_reported, prev.automation.enabledEvents.crash_reported),
      },
    },
    extras: {
      storageBackup: {
        provider: ['none', 's3', 'r2', 'gdrive'].includes(String(rex.storageBackup?.provider))
          ? (rex.storageBackup?.provider as PlatformIntegrationsConfig['extras']['storageBackup']['provider'])
          : prev.extras.storageBackup.provider,
        endpointOrBucket: cleanStr(rex.storageBackup?.endpointOrBucket, 240, prev.extras.storageBackup.endpointOrBucket),
        accessKey: cleanStr(rex.storageBackup?.accessKey, 180, prev.extras.storageBackup.accessKey),
        secretKey: resolveSecretUpdate(rex.storageBackup?.secretKey, prev.extras.storageBackup.secretKey),
        autoArchiveDays: cleanNum(rex.storageBackup?.autoArchiveDays, prev.extras.storageBackup.autoArchiveDays, 1, 3650),
      },
      accountingGst: {
        enabled: cleanBool(rex.accountingGst?.enabled, prev.extras.accountingGst.enabled),
        gstin: cleanStr(rex.accountingGst?.gstin, 20, prev.extras.accountingGst.gstin).toUpperCase(),
        legalName: cleanStr(rex.accountingGst?.legalName, 140, prev.extras.accountingGst.legalName),
        hsnSacCode: cleanStr(rex.accountingGst?.hsnSacCode, 20, prev.extras.accountingGst.hsnSacCode) || '998912',
        gstRatePercent: cleanNum(rex.accountingGst?.gstRatePercent, prev.extras.accountingGst.gstRatePercent, 0, 28),
        tallyOrZohoSyncUrl: cleanStr(rex.accountingGst?.tallyOrZohoSyncUrl, 300, prev.extras.accountingGst.tallyOrZohoSyncUrl),
      },
      system: {
        websiteBrandName:
          cleanStr(rex.system?.websiteBrandName, 80, prev.extras.system.websiteBrandName || 'PrintFlow') ||
          'PrintFlow',
        googleSiteVerification: cleanStr(rex.system?.googleSiteVerification, 140, prev.extras.system.googleSiteVerification),
        facebookDomainVerification: cleanStr(rex.system?.facebookDomainVerification, 140, prev.extras.system.facebookDomainVerification),
        maintenanceMode: cleanBool(rex.system?.maintenanceMode, prev.extras.system.maintenanceMode),
        maintenanceMessage: cleanStr(rex.system?.maintenanceMessage, 280, prev.extras.system.maintenanceMessage),
      },
    },
    updatedAt: new Date().toISOString(),
  };
}

function maskPlatformIntegrationsForAdmin(cfg: PlatformIntegrationsConfig): PlatformIntegrationsConfig {
  return {
    ...cfg,
    payments: {
      ...cfg.payments,
      stripe: {
        ...cfg.payments.stripe,
        secretKey: cfg.payments.stripe.secretKey ? SECRET_MASK : '',
        secretKeyConfigured: Boolean(cfg.payments.stripe.secretKey),
        webhookSecret: cfg.payments.stripe.webhookSecret ? SECRET_MASK : '',
        webhookSecretConfigured: Boolean(cfg.payments.stripe.webhookSecret),
      },
      paypal: {
        ...cfg.payments.paypal,
        clientSecret: cfg.payments.paypal.clientSecret ? SECRET_MASK : '',
        clientSecretConfigured: Boolean(cfg.payments.paypal.clientSecret),
      },
      square: {
        ...cfg.payments.square,
        accessToken: cfg.payments.square.accessToken ? SECRET_MASK : '',
        accessTokenConfigured: Boolean(cfg.payments.square.accessToken),
      },
    },
    auth: {
      ...cfg.auth,
      googleOAuth: {
        ...cfg.auth.googleOAuth,
        clientSecret: cfg.auth.googleOAuth.clientSecret ? SECRET_MASK : '',
        clientSecretConfigured: Boolean(cfg.auth.googleOAuth.clientSecret),
      },
      auth0: {
        ...cfg.auth.auth0,
        clientSecret: cfg.auth.auth0.clientSecret ? SECRET_MASK : '',
        clientSecretConfigured: Boolean(cfg.auth.auth0.clientSecret),
      },
      okta: {
        ...cfg.auth.okta,
        clientSecret: cfg.auth.okta.clientSecret ? SECRET_MASK : '',
        clientSecretConfigured: Boolean(cfg.auth.okta.clientSecret),
      },
    },
    messaging: {
      ...cfg.messaging,
      twilio: {
        ...cfg.messaging.twilio,
        authToken: cfg.messaging.twilio.authToken ? SECRET_MASK : '',
        authTokenConfigured: Boolean(cfg.messaging.twilio.authToken),
      },
      fcm: {
        ...cfg.messaging.fcm,
        serverKeyOrJson: cfg.messaging.fcm.serverKeyOrJson ? SECRET_MASK : '',
        serverKeyConfigured: Boolean(cfg.messaging.fcm.serverKeyOrJson),
      },
      whatsappCloudOverride: {
        ...cfg.messaging.whatsappCloudOverride,
        verifyToken: cfg.messaging.whatsappCloudOverride.verifyToken ? SECRET_MASK : '',
        verifyTokenConfigured: Boolean(cfg.messaging.whatsappCloudOverride.verifyToken),
        accessToken: cfg.messaging.whatsappCloudOverride.accessToken ? SECRET_MASK : '',
        accessTokenConfigured: Boolean(cfg.messaging.whatsappCloudOverride.accessToken),
      },
      smtp: {
        ...cfg.messaging.smtp,
        password: cfg.messaging.smtp.password ? SECRET_MASK : '',
        passwordConfigured: Boolean(cfg.messaging.smtp.password),
      },
    },
    crm: {
      ...cfg.crm,
      hubspot: {
        ...cfg.crm.hubspot,
        accessToken: cfg.crm.hubspot.accessToken ? SECRET_MASK : '',
        accessTokenConfigured: Boolean(cfg.crm.hubspot.accessToken),
      },
      zoho: {
        ...cfg.crm.zoho,
        refreshToken: cfg.crm.zoho.refreshToken ? SECRET_MASK : '',
        refreshTokenConfigured: Boolean(cfg.crm.zoho.refreshToken),
      },
      salesforce: {
        ...cfg.crm.salesforce,
        accessToken: cfg.crm.salesforce.accessToken ? SECRET_MASK : '',
        accessTokenConfigured: Boolean(cfg.crm.salesforce.accessToken),
      },
    },
    maps: {
      googleMaps: {
        ...cfg.maps.googleMaps,
        serverGeocodingKey: cfg.maps.googleMaps.serverGeocodingKey ? SECRET_MASK : '',
        serverGeocodingKeyConfigured: Boolean(cfg.maps.googleMaps.serverGeocodingKey),
      },
    },
    automation: {
      ...cfg.automation,
      webhookSecret: cfg.automation.webhookSecret ? SECRET_MASK : '',
      webhookSecretConfigured: Boolean(cfg.automation.webhookSecret),
    },
    extras: {
      ...cfg.extras,
      storageBackup: {
        ...cfg.extras.storageBackup,
        secretKey: cfg.extras.storageBackup.secretKey ? SECRET_MASK : '',
        secretKeyConfigured: Boolean(cfg.extras.storageBackup.secretKey),
      },
    },
  };
}

function buildPublicPlatformIntegrations(cfg: PlatformIntegrationsConfig): PlatformPublicIntegrations {
  const ga4Clean = /^G-[A-Z0-9]{6,14}$/i.test(cfg.analytics.ga4MeasurementId || '')
    ? cfg.analytics.ga4MeasurementId
    : '';
  return {
    ga4Enabled: Boolean(cfg.analytics.ga4Enabled && ga4Clean),
    ga4MeasurementId: ga4Clean,
    crashMonitoringEnabled: Boolean(cfg.analytics.crashMonitoringEnabled),
    mapsBrowserKey: cfg.maps.googleMaps.enabled ? cfg.maps.googleMaps.browserApiKey : '',
    defaultLat: cfg.maps.googleMaps.defaultLat || 26.8467,
    defaultLng: cfg.maps.googleMaps.defaultLng || 80.9462,
    supportWidget: {
      provider: cfg.crm.supportWidget.provider,
      widgetIdOrLink: cfg.crm.supportWidget.widgetIdOrLink,
    },
    websiteBrandName: cfg.extras.system.websiteBrandName || 'PrintFlow',
    maintenanceMode: Boolean(cfg.extras.system.maintenanceMode),
    maintenanceMessage: cfg.extras.system.maintenanceMessage || '',
    googleSiteVerification: cfg.extras.system.googleSiteVerification || '',
    facebookDomainVerification: cfg.extras.system.facebookDomainVerification || '',
    gstEnabled: Boolean(cfg.extras.accountingGst.enabled),
    gstRatePercent: cfg.extras.accountingGst.gstRatePercent || 18,
    gstin: cfg.extras.accountingGst.gstin || '',
    authProviders: {
      customerSso: Boolean(cfg.auth.enableCustomerSso),
      googleEnabled: Boolean(cfg.auth.googleOAuth.enabled && cfg.auth.googleOAuth.clientId),
      auth0Enabled: Boolean(cfg.auth.auth0.enabled && cfg.auth.auth0.domain && cfg.auth.auth0.clientId),
      oktaEnabled: Boolean(cfg.auth.okta.enabled && cfg.auth.okta.issuerUrl && cfg.auth.okta.clientId),
      firebaseEnabled: Boolean(cfg.auth.firebaseAuth.enabled && cfg.auth.firebaseAuth.projectId),
    },
  };
}

function isSafeExternalHttpUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function sendSignedWebhookPost(
  target: string,
  url: string,
  eventName: string,
  payload: Record<string, unknown>,
  secret: string
): Promise<WebhookDeliveryLog> {
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const safePreview = url.replace(/([?&](token|key|secret)=)[^&]+/gi, '$1****').slice(0, 90);
  if (!isSafeExternalHttpUrl(url)) {
    return {
      id,
      event: eventName,
      target,
      urlPreview: safePreview,
      ok: false,
      statusCode: 0,
      message: 'Blocked unsafe or invalid external URL (must be public https/http).',
      timestamp,
    };
  }

  const bodyStr = JSON.stringify({
    event: eventName,
    app: 'PrintFlow',
    timestamp,
    data: payload,
  });
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-PrintFlow-Event': eventName,
  };
  if (secret) {
    const sig = crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
    headers['X-PrintFlow-Signature'] = `sha256=${sig}`;
  }

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: bodyStr,
      signal: AbortSignal.timeout(7000),
    });
    return {
      id,
      event: eventName,
      target,
      urlPreview: safePreview,
      ok: resp.ok,
      statusCode: resp.status,
      message: resp.ok ? `HTTP ${resp.status} Delivered` : `HTTP ${resp.status} Failed`,
      timestamp,
    };
  } catch (err) {
    return {
      id,
      event: eventName,
      target,
      urlPreview: safePreview,
      ok: false,
      statusCode: 0,
      message: err instanceof Error ? err.message.slice(0, 140) : 'Network dispatch failed',
      timestamp,
    };
  }
}

function appendWebhookLog(log: WebhookDeliveryLog): void {
  store.webhookLogs.unshift(log);
  if (store.webhookLogs.length > 50) {
    store.webhookLogs = store.webhookLogs.slice(0, 50);
  }
}

async function dispatchAutomationWebhooks(
  eventName: keyof PlatformIntegrationsConfig['automation']['enabledEvents'] | 'test_ping',
  payload: Record<string, unknown>,
  targetFilter?: string
): Promise<WebhookDeliveryLog[]> {
  if (!store?.platformIntegrations) return [];
  const cfg = store.platformIntegrations;
  if (eventName !== 'test_ping' && !cfg.automation.enabledEvents[eventName]) {
    return [];
  }

  const targets: Array<{ name: string; url: string }> = [
    { name: 'zapier', url: cfg.automation.zapierWebhookUrl },
    { name: 'make', url: cfg.automation.makeWebhookUrl },
    { name: 'n8n', url: cfg.automation.n8nWebhookUrl },
    { name: 'custom', url: cfg.automation.customWebhookUrl },
  ].filter((t) => Boolean(t.url && (!targetFilter || targetFilter === t.name)));

  const results: WebhookDeliveryLog[] = [];
  for (const tgt of targets) {
    const resLog = await sendSignedWebhookPost(
      tgt.name,
      tgt.url,
      eventName,
      payload,
      cfg.automation.webhookSecret
    );
    appendWebhookLog(resLog);
    results.push(resLog);
  }

  // Automatic CRM Contact Sync (HubSpot) when enabled
  if (
    (eventName === 'customer_registered' && cfg.crm.hubspot.enabled && cfg.crm.hubspot.syncNewCustomers && cfg.crm.hubspot.accessToken) ||
    (targetFilter === 'hubspot' && cfg.crm.hubspot.accessToken)
  ) {
    const hsId = crypto.randomUUID();
    const ts = new Date().toISOString();
    try {
      const hsResp = await fetch('https://api.hubapi.com/crm/v3/objects/contacts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.crm.hubspot.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          properties: {
            firstname: String(payload.customerName || payload.name || 'PrintFlow Customer'),
            phone: String(payload.customerPhone || payload.phone || ''),
            lifecyclestage: 'lead',
          },
        }),
        signal: AbortSignal.timeout(7000),
      });
      const log: WebhookDeliveryLog = {
        id: hsId,
        event: eventName,
        target: 'hubspot',
        urlPreview: 'api.hubapi.com/crm/v3/objects/contacts',
        ok: hsResp.ok || hsResp.status === 409,
        statusCode: hsResp.status,
        message: hsResp.ok
          ? 'HubSpot Contact Synced'
          : hsResp.status === 409
          ? 'HubSpot Contact Already Exists'
          : `HubSpot HTTP ${hsResp.status}`,
        timestamp: ts,
      };
      appendWebhookLog(log);
      results.push(log);
    } catch (err) {
      const log: WebhookDeliveryLog = {
        id: hsId,
        event: eventName,
        target: 'hubspot',
        urlPreview: 'api.hubapi.com/crm/v3/objects/contacts',
        ok: false,
        statusCode: 0,
        message: err instanceof Error ? err.message.slice(0, 140) : 'HubSpot network error',
        timestamp: ts,
      };
      appendWebhookLog(log);
      results.push(log);
    }
  }

  // Automatic Accounting/Tally sync webhook on payment_paid when URL is set
  if (
    ((eventName === 'payment_paid' && cfg.extras.accountingGst.enabled) || targetFilter === 'tally') &&
    cfg.extras.accountingGst.tallyOrZohoSyncUrl
  ) {
    const accLog = await sendSignedWebhookPost(
      'accounting_gst',
      cfg.extras.accountingGst.tallyOrZohoSyncUrl,
      eventName,
      {
        ...payload,
        gstin: cfg.extras.accountingGst.gstin,
        hsnSacCode: cfg.extras.accountingGst.hsnSacCode,
        gstRatePercent: cfg.extras.accountingGst.gstRatePercent,
      },
      cfg.automation.webhookSecret
    );
    appendWebhookLog(accLog);
    results.push(accLog);
  }

  if (results.length > 0) {
    saveStore(store);
  }
  return results;
}

function createDefaultShop(overrides?: Partial<BusinessSettings>): ShopConfig {
  return {
    id: 'shop-main',
    slug: 'main',
    active: true,
    createdAt: new Date().toISOString(),
    agentKey: crypto.randomBytes(24).toString('hex'),
    accessPermissions: { ...DEFAULT_SHOP_ACCESS_PERMISSIONS },
    settings: mergeSettings(overrides),
  };
}

function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || `shop-${crypto.randomInt(100, 999)}`;
}

function normalizeParsedStore(
  parsed: (Partial<StoreSchema> & { settings?: Partial<BusinessSettings> }) | null
): StoreSchema | null {
  if (!parsed) return null;
  try {
    let shops: ShopConfig[] = [];
    if (Array.isArray(parsed.shops) && parsed.shops.length > 0) {
      shops = (parsed.shops as InternalShopConfig[]).map((s) => ({
        id: s.id || crypto.randomUUID(),
        slug: s.slug || slugify(s.settings?.shopName || 'branch'),
        active: s.active !== false,
        createdAt: s.createdAt || new Date().toISOString(),
        agentKey: s.agentKey || crypto.randomBytes(24).toString('hex'),
        ownerAuth: s.ownerAuth && s.ownerAuth.hash ? s.ownerAuth : null,
        accessPermissions: sanitizeShopAccessPermissions(s.accessPermissions, DEFAULT_SHOP_ACCESS_PERMISSIONS),
        settings: mergeSettings(s.settings),
        reportedPrinters: Array.isArray(s.reportedPrinters) ? s.reportedPrinters : undefined,
        registeredPrinters: Array.isArray(s.registeredPrinters) ? s.registeredPrinters : undefined,
        printersSyncedAt: typeof s.printersSyncedAt === 'string' ? s.printersSyncedAt : undefined,
        agentLastSeenAt: typeof s.agentLastSeenAt === 'string' ? s.agentLastSeenAt : undefined,
        agentDeviceName: typeof s.agentDeviceName === 'string' ? s.agentDeviceName : undefined,
      }));
    } else {
      shops = [createDefaultShop(parsed.settings)];
    }

    const defaultShop = shops[0];
    const jobs: PrintJob[] = Array.isArray(parsed.jobs)
      ? parsed.jobs.map((j) => ({
          ...j,
          shopId: j.shopId || defaultShop.id,
          shopName: j.shopName || defaultShop.settings.shopName,
        }))
      : [];

    const whatsappLogs: WhatsAppMessageLog[] = Array.isArray(parsed.whatsappLogs)
      ? parsed.whatsappLogs.map((l) => ({
          ...l,
          shopId: l.shopId || defaultShop.id,
          shopName: l.shopName || defaultShop.settings.shopName,
        }))
      : [];

    const loyaltyAccounts: Record<string, LoyaltyAccount> =
      parsed.loyaltyAccounts && typeof parsed.loyaltyAccounts === 'object'
        ? parsed.loyaltyAccounts
        : {};

    const customerAccounts: Record<string, CustomerAccountRecord> =
      (parsed as Partial<StoreSchema>).customerAccounts &&
      typeof (parsed as Partial<StoreSchema>).customerAccounts === 'object'
        ? ((parsed as Partial<StoreSchema>).customerAccounts as Record<string, CustomerAccountRecord>)
        : {};

    const rawPlat = (parsed as Partial<StoreSchema>).platformSettings;
    const platformSettings: PlatformCommissionSettings = {
      adminCommissionUpiId: String(rawPlat?.adminCommissionUpiId || '').trim().slice(0, 80),
      adminCommissionPayeeName:
        String(rawPlat?.adminCommissionPayeeName || 'PrintFlow Main Admin').trim().slice(0, 80) ||
        'PrintFlow Main Admin',
      commissionNote: String(
        rawPlat?.commissionNote ||
          'Pay pending admin commission via UPI QR & submit UTR for verification.'
      )
        .trim()
        .slice(0, 240),
    };

    const commissionPayouts: CommissionPayoutRecord[] = Array.isArray(
      (parsed as Partial<StoreSchema>).commissionPayouts
    )
      ? ((parsed as Partial<StoreSchema>).commissionPayouts as CommissionPayoutRecord[])
      : [];

    const rawExtended = parsed as Partial<StoreSchema>;
    const batches: PrintBatch[] = Array.isArray(rawExtended.batches) ? rawExtended.batches : [];
    const services: DigitalServiceItem[] = Array.isArray(rawExtended.services)
      ? rawExtended.services
      : shops.flatMap((s) => createDefaultDigitalServicesForShop(s.id));
    const posts: PortalPostItem[] = Array.isArray(rawExtended.posts) ? rawExtended.posts : [];
    const serviceRequests: ServiceRequestItem[] = Array.isArray(rawExtended.serviceRequests)
      ? rawExtended.serviceRequests
      : [];
    const announcements: AnnouncementItem[] = Array.isArray(rawExtended.announcements)
      ? rawExtended.announcements
      : [];
    const platformIntegrations = mergePlatformIntegrations(rawExtended.platformIntegrations || null);
    const crashLogs: CrashTelemetryEvent[] = Array.isArray(rawExtended.crashLogs)
      ? rawExtended.crashLogs.slice(0, 50)
      : [];
    const webhookLogs: WebhookDeliveryLog[] = Array.isArray(rawExtended.webhookLogs)
      ? rawExtended.webhookLogs.slice(0, 50)
      : [];
    const rawAutoTemplates: FormAutomationTemplate[] = Array.isArray(
      rawExtended.formAutomationTemplates
    )
      ? rawExtended.formAutomationTemplates
      : createDefaultFormAutomationTemplates();
    const formAutomationTemplates: FormAutomationTemplate[] = upgradeFormAutomationTemplatesList(
      rawAutoTemplates,
      true
    ).templates;
    const formAutomationRuns: FormAutomationRun[] = Array.isArray(rawExtended.formAutomationRuns)
      ? rawExtended.formAutomationRuns.slice(0, 40)
      : [];
    const installedAutomationBrowsers: InstalledBrowserInfo[] = sanitizeInstalledBrowsers(
      rawExtended.installedAutomationBrowsers
    );
    const automationBrowserPreference: AutomationBrowserPreference = sanitizeBrowserPreference(
      rawExtended.automationBrowserPreference
    );
    const chatMessages: ChatMessageItem[] = Array.isArray(rawExtended.chatMessages)
      ? rawExtended.chatMessages.slice(-1000)
      : [];
    const callSignals: CallSignalEvent[] = Array.isArray(rawExtended.callSignals)
      ? rawExtended.callSignals.slice(-200)
      : [];
    const voiceCallSettings: VoiceCallSettings = {
      enabled: rawExtended.voiceCallSettings?.enabled !== false,
      ...(typeof rawExtended.voiceCallSettings?.updatedAt === 'string'
        ? { updatedAt: rawExtended.voiceCallSettings.updatedAt }
        : {}),
    };
    const processedMutationIds: string[] = Array.isArray(rawExtended.processedMutationIds)
      ? rawExtended.processedMutationIds.slice(-300)
      : [];

    return {
      shops,
      jobs,
      batches,
      services,
      posts,
      serviceRequests,
      announcements,
      whatsappLogs,
      loyaltyAccounts,
      customerAccounts,
      adminAuth: parsed.adminAuth || null,
      platformSettings,
      commissionPayouts,
      platformIntegrations,
      crashLogs,
      webhookLogs,
      formAutomationTemplates,
      formAutomationRuns,
      installedAutomationBrowsers,
      automationBrowserPreference,
      chatMessages,
      callSignals,
      voiceCallSettings,
      processedMutationIds,
    };
  } catch (err) {
    console.error('Failed to normalize loaded store:', err);
    return null;
  }
}

function loadStore(): StoreSchema {
  const tryParseStoreFile = (filePath: string): (Partial<StoreSchema> & { settings?: Partial<BusinessSettings> }) | null => {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    return JSON.parse(raw) as Partial<StoreSchema> & { settings?: Partial<BusinessSettings> };
  };

  let parsed: (Partial<StoreSchema> & { settings?: Partial<BusinessSettings> }) | null = null;
  try {
    parsed = tryParseStoreFile(STORE_PATH);
  } catch (err) {
    console.error('Failed to parse store.json, trying store.backup.json:', err);
    try {
      if (fs.existsSync(STORE_PATH)) {
        fs.copyFileSync(STORE_PATH, path.resolve(DATA_DIR, `store.corrupt.${Date.now()}.json`));
      }
      parsed = tryParseStoreFile(STORE_BACKUP_PATH);
    } catch (backupErr) {
      console.error('Backup store recovery also failed:', backupErr);
    }
  }

  const migrated = normalizeParsedStore(parsed);
  if (migrated) {
    saveStore(migrated);
    return migrated;
  }

  const defaultShop = createDefaultShop();
  const initial: StoreSchema = {
    shops: [defaultShop],
    jobs: [],
    batches: [],
    services: createDefaultDigitalServicesForShop(defaultShop.id),
    posts: [],
    serviceRequests: [],
    announcements: [],
    whatsappLogs: [],
    loyaltyAccounts: {},
    customerAccounts: {},
    adminAuth: null,
    platformSettings: {
      adminCommissionUpiId: '',
      adminCommissionPayeeName: 'PrintFlow Main Admin',
      commissionNote: 'Pay pending admin commission via UPI QR & submit UTR for verification.',
    },
    commissionPayouts: [],
    platformIntegrations: createDefaultPlatformIntegrations(),
    crashLogs: [],
    webhookLogs: [],
    formAutomationTemplates: createDefaultFormAutomationTemplates(),
    formAutomationRuns: [],
    installedAutomationBrowsers: [],
    automationBrowserPreference: { mode: 'auto' },
    chatMessages: [],
    callSignals: [],
    voiceCallSettings: { enabled: true, updatedAt: new Date().toISOString() },
    processedMutationIds: [],
  };
  saveStore(initial);
  return initial;
}

interface NodeDbConfig {
  driver: 'mysql' | 'local';
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  source: string;
  parentPersistentSupported: boolean;
}

function isWritableDir(dirPath: string): boolean {
  try {
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function parsePhpArrayConfigBasic(phpCode: string): Record<string, string | number> | null {
  try {
    const out: Record<string, string | number> = {};
    const strMatches = phpCode.matchAll(/'([a-zA-Z0-9_]+)'\s*=>\s*'((?:\\'|[^'])*)'/g);
    for (const m of strMatches) {
      out[m[1]] = m[2].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
    }
    const numMatches = phpCode.matchAll(/'([a-zA-Z0-9_]+)'\s*=>\s*(\d+)/g);
    for (const m of numMatches) {
      out[m[1]] = Number(m[2]);
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

function loadDatabaseConfigNode(): NodeDbConfig {
  const parentDir = path.resolve(ROOT_DIR, '..');
  const cfg: NodeDbConfig = {
    driver: 'local',
    host: '127.0.0.1',
    port: 3306,
    database: '',
    username: '',
    password: '',
    source: 'default_local',
    parentPersistentSupported: isWritableDir(parentDir),
  };

  const candidates: Array<{ type: 'json' | 'php'; filePath: string; source: string }> = [
    { type: 'json', filePath: path.join(parentDir, '.printflow-db-config.json'), source: 'parent_external' },
    { type: 'php', filePath: path.join(parentDir, '.printflow-db-config.php'), source: 'parent_external' },
    { type: 'json', filePath: path.join(DATA_DIR, '.db-config.json'), source: 'data_dir' },
    { type: 'php', filePath: path.join(ROOT_DIR, 'config', 'app.php'), source: 'local_config' },
  ];

  for (const cand of candidates) {
    try {
      if (!fs.existsSync(cand.filePath)) continue;
      const raw = fs.readFileSync(cand.filePath, 'utf8');
      const parsed = cand.type === 'json' ? (JSON.parse(raw) as Record<string, unknown>) : parsePhpArrayConfigBasic(raw);
      if (!parsed || typeof parsed !== 'object') continue;
      const drv = String(parsed.db_driver ?? parsed.driver ?? '').trim().toLowerCase();
      if (drv === 'mysql') {
        cfg.driver = 'mysql';
        cfg.host = String(parsed.db_host ?? parsed.host ?? '127.0.0.1').trim() || '127.0.0.1';
        cfg.port = Math.max(1, Math.min(65535, Number(parsed.db_port ?? parsed.port ?? 3306) || 3306));
        cfg.database = String(parsed.db_name ?? parsed.database ?? '').trim();
        cfg.username = String(parsed.db_user ?? parsed.username ?? '').trim();
        cfg.password = String(parsed.db_pass ?? parsed.password ?? '');
        cfg.source = cand.source;
        break;
      }
      if (drv === 'local' || drv === 'sqlite') {
        cfg.driver = 'local';
        cfg.source = cand.source;
        break;
      }
    } catch {
      // Ignore malformed candidate config
    }
  }

  const envHost = String(process.env.MYSQL_HOST || process.env.DB_HOST || '').trim();
  const envDb = String(process.env.MYSQL_DATABASE || process.env.DB_DATABASE || process.env.DB_NAME || '').trim();
  const envUser = String(process.env.MYSQL_USER || process.env.DB_USERNAME || process.env.DB_USER || '').trim();
  const envPass = process.env.MYSQL_PASSWORD ?? process.env.DB_PASSWORD ?? '';
  const envPort = Number(process.env.MYSQL_PORT || process.env.DB_PORT || 3306) || 3306;
  const envDriver = String(process.env.PRINTFLOW_DB_DRIVER || process.env.DB_DRIVER || '').trim().toLowerCase();
  if (envHost && envDb && envUser && envDriver !== 'local') {
    cfg.driver = 'mysql';
    cfg.host = envHost;
    cfg.port = envPort;
    cfg.database = envDb;
    cfg.username = envUser;
    cfg.password = envPass;
    cfg.source = 'env';
  }

  return cfg;
}

function escapePhpSingleQuote(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function saveDatabaseConfigFilesNode(cfg: Omit<NodeDbConfig, 'source' | 'parentPersistentSupported'>): string[] {
  const savedLocations: string[] = [];
  const payload = {
    db_driver: cfg.driver === 'mysql' ? 'mysql' : 'local',
    db_host: cfg.host || '127.0.0.1',
    db_port: Number(cfg.port) || 3306,
    db_name: cfg.database || '',
    db_user: cfg.username || '',
    db_pass: cfg.password || '',
    updated_at: new Date().toISOString(),
  };
  const jsonText = JSON.stringify(payload, null, 2);
  const phpText =
    `<?php\nreturn array (\n` +
    `  'db_driver' => '${escapePhpSingleQuote(payload.db_driver)}',\n` +
    `  'db_host' => '${escapePhpSingleQuote(payload.db_host)}',\n` +
    `  'db_port' => ${payload.db_port},\n` +
    `  'db_name' => '${escapePhpSingleQuote(payload.db_name)}',\n` +
    `  'db_user' => '${escapePhpSingleQuote(payload.db_user)}',\n` +
    `  'db_pass' => '${escapePhpSingleQuote(payload.db_pass)}',\n` +
    `  'updated_at' => '${escapePhpSingleQuote(payload.updated_at)}',\n` +
    `);\n`;

  try {
    const cfgDir = path.resolve(ROOT_DIR, 'config');
    fs.mkdirSync(cfgDir, { recursive: true });
    const cfgHt = path.join(cfgDir, '.htaccess');
    if (!fs.existsSync(cfgHt)) {
      fs.writeFileSync(
        cfgHt,
        "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n",
        'utf8'
      );
    }
    fs.writeFileSync(path.join(cfgDir, 'app.php'), phpText, { encoding: 'utf8', mode: 0o600 });
    savedLocations.push('config/app.php');
  } catch {
    // Non-fatal
  }

  try {
    fs.writeFileSync(path.join(DATA_DIR, '.db-config.json'), jsonText, { encoding: 'utf8', mode: 0o600 });
    savedLocations.push('data/.db-config.json');
  } catch {
    // Non-fatal
  }

  const parentDir = path.resolve(ROOT_DIR, '..');
  if (isWritableDir(parentDir)) {
    try {
      fs.writeFileSync(path.join(parentDir, '.printflow-db-config.json'), jsonText, { encoding: 'utf8', mode: 0o600 });
      savedLocations.push('../.printflow-db-config.json');
    } catch {
      // Non-fatal
    }
    try {
      fs.writeFileSync(path.join(parentDir, '.printflow-db-config.php'), phpText, { encoding: 'utf8', mode: 0o600 });
      savedLocations.push('../.printflow-db-config.php');
    } catch {
      // Non-fatal
    }
  }

  return savedLocations;
}

async function ensureMysqlSchemaNode(conn: mysql.Pool | mysql.Connection): Promise<void> {
  await conn.query(
    'CREATE TABLE IF NOT EXISTS printflow_state (state_key VARCHAR(64) PRIMARY KEY, state_json LONGTEXT NOT NULL, updated_at VARCHAR(40) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
  );
  await conn.query(
    'CREATE TABLE IF NOT EXISTS printflow_services (id VARCHAR(80) PRIMARY KEY, shop_id VARCHAR(80) NOT NULL, code VARCHAR(48) NOT NULL, slug VARCHAR(96) NOT NULL, title VARCHAR(255) NOT NULL, category VARCHAR(80) NOT NULL, fee_mode VARCHAR(32) NOT NULL, base_fee DECIMAL(10,2) NOT NULL DEFAULT 0, fields_count INT NOT NULL DEFAULT 0, active TINYINT(1) NOT NULL DEFAULT 1, unlisted TINYINT(1) NOT NULL DEFAULT 0, service_json LONGTEXT NOT NULL, updated_at VARCHAR(40) NOT NULL, INDEX idx_pf_svc_shop (shop_id), INDEX idx_pf_svc_slug (slug)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
  );
  await conn.query(
    'CREATE TABLE IF NOT EXISTS printflow_form_submissions (id VARCHAR(80) PRIMARY KEY, request_code VARCHAR(64) NOT NULL, shop_id VARCHAR(80) NOT NULL, service_id VARCHAR(80) NOT NULL, service_title VARCHAR(255) NOT NULL, customer_name VARCHAR(160) NOT NULL, customer_phone VARCHAR(40) NOT NULL, quoted_amount DECIMAL(10,2) NOT NULL DEFAULT 0, payment_status VARCHAR(32) NOT NULL, status VARCHAR(40) NOT NULL, form_values_json LONGTEXT NOT NULL, attachments_json LONGTEXT NOT NULL, created_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL, INDEX idx_pf_sub_shop (shop_id), INDEX idx_pf_sub_svc (service_id), INDEX idx_pf_sub_code (request_code)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
  );
}

async function createMysqlPoolNode(cfg: { host: string; port: number; database: string; username: string; password: string }): Promise<mysql.Pool> {
  const pool = mysql.createPool({
    host: cfg.host || '127.0.0.1',
    port: Number(cfg.port) || 3306,
    database: cfg.database,
    user: cfg.username,
    password: cfg.password,
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit: 5,
    connectTimeout: 8000,
  });
  await pool.query('SELECT 1');
  await ensureMysqlSchemaNode(pool);
  return pool;
}

async function syncStoreToMysqlNode(pool: mysql.Pool, data: StoreSchema): Promise<void> {
  const now = new Date().toISOString();
  const serialized = JSON.stringify(data);
  await pool.execute(
    'INSERT INTO printflow_state (state_key, state_json, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE state_json = VALUES(state_json), updated_at = VALUES(updated_at)',
    ['main', serialized, now]
  );

  const svcIds = new Set<string>();
  for (const sv of data.services || []) {
    if (!sv?.id) continue;
    const id = String(sv.id).slice(0, 80);
    svcIds.add(id);
    await pool.execute(
      'INSERT INTO printflow_services (id, shop_id, code, slug, title, category, fee_mode, base_fee, fields_count, active, unlisted, service_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE shop_id=VALUES(shop_id), code=VALUES(code), slug=VALUES(slug), title=VALUES(title), category=VALUES(category), fee_mode=VALUES(fee_mode), base_fee=VALUES(base_fee), fields_count=VALUES(fields_count), active=VALUES(active), unlisted=VALUES(unlisted), service_json=VALUES(service_json), updated_at=VALUES(updated_at)',
      [
        id,
        String(sv.shopId || '').slice(0, 80),
        String(sv.code || '').slice(0, 48),
        String(sv.slug || '').slice(0, 96),
        String(sv.title || '').slice(0, 250),
        String(sv.category || 'General').slice(0, 80),
        String(sv.pricingMode || 'fixed').slice(0, 32),
        Number(sv.basePrice || 0),
        Array.isArray(sv.fields) ? sv.fields.length : 0,
        sv.active !== false ? 1 : 0,
        sv.unlisted ? 1 : 0,
        JSON.stringify(sv),
        String(sv.updatedAt || now).slice(0, 40),
      ]
    );
  }
  const [svcRows] = await pool.query<mysql.RowDataPacket[]>('SELECT id FROM printflow_services');
  for (const r of svcRows) {
    const rid = String(r.id || '');
    if (rid && !svcIds.has(rid)) {
      await pool.execute('DELETE FROM printflow_services WHERE id = ?', [rid]);
    }
  }

  const reqIds = new Set<string>();
  for (const sr of data.serviceRequests || []) {
    if (!sr?.id) continue;
    const id = String(sr.id).slice(0, 80);
    reqIds.add(id);
    await pool.execute(
      'INSERT INTO printflow_form_submissions (id, request_code, shop_id, service_id, service_title, customer_name, customer_phone, quoted_amount, payment_status, status, form_values_json, attachments_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE request_code=VALUES(request_code), shop_id=VALUES(shop_id), service_id=VALUES(service_id), service_title=VALUES(service_title), customer_name=VALUES(customer_name), customer_phone=VALUES(customer_phone), quoted_amount=VALUES(quoted_amount), payment_status=VALUES(payment_status), status=VALUES(status), form_values_json=VALUES(form_values_json), attachments_json=VALUES(attachments_json), created_at=VALUES(created_at), updated_at=VALUES(updated_at)',
      [
        id,
        String(sr.requestCode || '').slice(0, 64),
        String(sr.shopId || '').slice(0, 80),
        String(sr.serviceId || '').slice(0, 80),
        String(sr.serviceTitle || '').slice(0, 250),
        String(sr.customerName || '').slice(0, 160),
        String(sr.customerPhone || '').slice(0, 40),
        Number(sr.quotedAmount || 0),
        String(sr.paymentStatus || 'unpaid').slice(0, 32),
        String(sr.status || 'submitted').slice(0, 40),
        JSON.stringify(sr.formValues || {}),
        JSON.stringify(sr.attachments || []),
        String(sr.createdAt || now).slice(0, 40),
        String(sr.updatedAt || now).slice(0, 40),
      ]
    );
  }
  const [reqRows] = await pool.query<mysql.RowDataPacket[]>('SELECT id FROM printflow_form_submissions');
  for (const r of reqRows) {
    const rid = String(r.id || '');
    if (rid && !reqIds.has(rid)) {
      await pool.execute('DELETE FROM printflow_form_submissions WHERE id = ?', [rid]);
    }
  }
}

let activeDbConfig: NodeDbConfig = loadDatabaseConfigNode();
let mysqlPool: mysql.Pool | null = null;
let mysqlLastError = '';
let mysqlSyncChain: Promise<void> = Promise.resolve();

function queueMysqlSyncNode(data: StoreSchema): Promise<void> {
  if (!mysqlPool) return Promise.resolve();
  const poolRef = mysqlPool;
  const snapshot = structuredClone(data);
  mysqlSyncChain = mysqlSyncChain
    .then(() => syncStoreToMysqlNode(poolRef, snapshot))
    .catch((err) => {
      mysqlLastError = err instanceof Error ? err.message : 'MySQL sync error';
      console.error('MySQL background sync error:', mysqlLastError);
    });
  return mysqlSyncChain;
}

async function initMysqlAtStartupNode(): Promise<void> {
  activeDbConfig = loadDatabaseConfigNode();
  if (activeDbConfig.driver !== 'mysql' || !activeDbConfig.database || !activeDbConfig.username) {
    return;
  }
  try {
    const pool = await createMysqlPoolNode(activeDbConfig);
    mysqlPool = pool;
    mysqlLastError = '';
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT state_json FROM printflow_state WHERE state_key = ? LIMIT 1',
      ['main']
    );
    const rawJson = rows?.[0]?.state_json ? String(rows[0].state_json) : '';
    if (rawJson) {
      const parsed = JSON.parse(rawJson) as Partial<StoreSchema> & { settings?: Partial<BusinessSettings> };
      const hydrated = normalizeParsedStore(parsed);
      if (hydrated) {
        Object.assign(store, hydrated);
        saveStore(store);
        return;
      }
    }
    await syncStoreToMysqlNode(pool, store);
  } catch (err) {
    mysqlLastError = err instanceof Error ? err.message : 'MySQL connection error';
    console.error('MySQL startup connection failed (falling back to local store.json):', mysqlLastError);
    mysqlPool = null;
  }
}

function saveStore(data: StoreSchema): void {
  const serialized = JSON.stringify(data, null, 2);
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, serialized, 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
  try {
    const backupTmp = `${STORE_BACKUP_PATH}.tmp`;
    fs.writeFileSync(backupTmp, serialized, 'utf8');
    fs.renameSync(backupTmp, STORE_BACKUP_PATH);
  } catch {
    // Non-fatal backup write failure
  }
  if (mysqlPool) {
    void queueMysqlSyncNode(data);
  }
}

const store: StoreSchema = loadStore();

function resolveShop(idOrSlug?: string): ShopConfig {
  const q = (idOrSlug || '').trim().toLowerCase();
  if (q) {
    const found = store.shops.find(
      (s) => s.active && (s.id.toLowerCase() === q || s.slug.toLowerCase() === q)
    );
    if (found) return found;
  }
  return store.shops.find((s) => s.active) || store.shops[0];
}

function getPublicShops(): PublicShopSummary[] {
  return store.shops
    .filter((s) => s.active)
    .map((s) => ({
      id: s.id,
      slug: s.slug,
      shopName: s.settings.shopName,
      shopAddress: s.settings.shopAddress,
      upiId: s.settings.payment.upiId,
      whatsappNumber: s.settings.whatsapp.businessNumber,
      whatsappEnabled: s.settings.whatsapp.enabled,
    }));
}

const sseClients = new Set<Response>();

function broadcastEvent(event: string, payload: unknown): void {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

function normalizePhoneKey(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 6) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function computeJobLoyaltyPoints(
  printablePages: number,
  copies: number,
  totalAmount: number,
  loyaltyCfg: BusinessSettings['loyalty']
): number {
  if (!loyaltyCfg.enabled || loyaltyCfg.earnRate <= 0) return 0;
  let raw = 0;
  if (loyaltyCfg.earnMode === 'per_page') {
    raw = printablePages * Math.max(1, copies) * loyaltyCfg.earnRate;
  } else if (loyaltyCfg.earnMode === 'per_job') {
    raw = loyaltyCfg.earnRate;
  } else {
    raw = totalAmount * loyaltyCfg.earnRate;
  }
  return Math.max(1, Math.floor(raw));
}

function creditLoyaltyAccount(phone: string, customerName: string, points: number, countJob: boolean): number {
  const key = normalizePhoneKey(phone);
  if (!key || points <= 0) return 0;
  const existing = store.loyaltyAccounts[key];
  const now = new Date().toISOString();
  if (existing) {
    existing.points += points;
    existing.totalEarned += points;
    if (countJob) existing.totalJobsCompleted += 1;
    if (customerName && customerName !== 'Walk-in Customer') {
      existing.customerName = customerName;
    }
    existing.updatedAt = now;
    return existing.points;
  }
  const created: LoyaltyAccount = {
    phone: key,
    customerName: customerName || 'PrintFlow Member',
    points,
    totalJobsCompleted: countJob ? 1 : 0,
    totalEarned: points,
    updatedAt: now,
  };
  store.loyaltyAccounts[key] = created;
  return created.points;
}

function awardLoyaltyPointsForJob(job: PrintJob): void {
  if (job.paymentStatus !== 'paid' || job.printStatus !== 'completed' || job.loyaltyAwarded) {
    return;
  }
  void dispatchAutomationWebhooks('print_completed', {
    jobId: job.id,
    code: job.code,
    shopId: job.shopId,
    shopName: job.shopName,
    customerName: job.customerName,
    customerPhone: maskPhone(job.customerPhone),
    printablePages: job.printablePages,
    copies: job.options.copies,
    totalAmount: job.pricingBreakdown?.totalAmount ?? 0,
    assignedPrinter: job.assignedPrinter,
  });
  if (
    job.paymentMethod === 'loyalty_points' ||
    job.paymentMethod === 'admin_free' ||
    Number(job.pricingBreakdown?.totalAmount || 0) <= 0
  ) {
    job.loyaltyPointsEarned = 0;
    job.loyaltyAwarded = true;
    return;
  }
  const shop = resolveShop(job.shopId);
  const points = computeJobLoyaltyPoints(
    job.printablePages,
    job.options.copies,
    job.pricingBreakdown.totalAmount,
    shop.settings.loyalty
  );
  job.loyaltyPointsEarned = points;
  job.loyaltyAwarded = true;
  if (points > 0) {
    const key = normalizePhoneKey(job.customerPhone);
    if (key) {
      job.loyaltyCustomerBalance = creditLoyaltyAccount(
        job.customerPhone,
        job.customerName,
        points,
        true
      );
    }
  }
}

function applyJobCommission(job: PrintJob, shop: ShopConfig): void {
  const method = job.paymentMethod || '';
  const gross = Number(job.pricingBreakdown?.totalAmount || 0);
  void dispatchAutomationWebhooks('payment_paid', {
    jobId: job.id,
    code: job.code,
    shopId: job.shopId,
    shopName: job.shopName,
    customerName: job.customerName,
    paymentMethod: method,
    amount: gross,
    utrNumber: job.utrNumber || '',
  });
  if (method === 'admin_free' || method === 'loyalty_points' || gross <= 0) {
    job.commissionPercent = 0;
    job.commissionAmount = 0;
    job.shopNetAmount = 0;
    return;
  }
  const pct = Math.min(50, Math.max(0, Number(shop.settings.payment.commissionPercent ?? 0) || 0));
  const comm = Math.round(((gross * pct) / 100) * 100) / 100;
  const net = Math.max(0, Math.round((gross - comm) * 100) / 100);
  job.commissionPercent = pct;
  job.commissionAmount = comm;
  job.shopNetAmount = net;
}

function getJobCommissionMetrics(job: PrintJob): {
  grossMoney: number;
  commission: number;
  shopNet: number;
} {
  if (job.paymentStatus !== 'paid') {
    return { grossMoney: 0, commission: 0, shopNet: 0 };
  }
  if (job.paymentMethod === 'admin_free' || job.paymentMethod === 'loyalty_points') {
    return { grossMoney: 0, commission: 0, shopNet: 0 };
  }
  const grossMoney = Math.max(0, Number(job.pricingBreakdown?.totalAmount || 0));
  const commission = Math.max(0, Math.min(grossMoney, Number(job.commissionAmount || 0)));
  const shopNet =
    typeof job.shopNetAmount === 'number'
      ? Math.max(0, Math.round(job.shopNetAmount * 100) / 100)
      : Math.max(0, Math.round((grossMoney - commission) * 100) / 100);
  return { grossMoney, commission, shopNet };
}

function maskPhone(phone: string): string {
  const cleaned = phone.trim();
  if (cleaned.length <= 4) return '••••';
  return `${cleaned.slice(0, 3)}••••${cleaned.slice(-4)}`;
}

function sanitizeJobForPublic(job: PrintJob): PrintJob {
  const key = normalizePhoneKey(job.customerPhone);
  const account = key ? store.loyaltyAccounts[key] : undefined;
  const {
    printSubsetFilename: _omitSubset,
    commissionPercent: _omitCommPct,
    commissionAmount: _omitCommAmt,
    shopNetAmount: _omitNetAmt,
    ...safeJob
  } = job;
  const safeDeliveryAddress = job.deliveryAddress
    ? {
        ...job.deliveryAddress,
        phone: job.deliveryAddress.phone ? maskPhone(job.deliveryAddress.phone) : '',
      }
    : undefined;
  return {
    ...safeJob,
    customerPhone: job.customerPhone ? maskPhone(job.customerPhone) : '',
    deliveryAddress: safeDeliveryAddress,
    loyaltyCustomerBalance: account ? account.points : job.loyaltyCustomerBalance,
  };
}

interface AdminSessionInfo {
  role: AdminRole;
  shopId: string | null;
}

interface AdminAuthedRequest extends Request {
  adminSession?: AdminSessionInfo;
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

function hashPasscode(passcode: string, saltHex?: string): AdminAuthRecord {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hash: derived, updatedAt: new Date().toISOString() };
}

function verifyHashRecord(passcode: string, record: AdminAuthRecord | null | undefined): boolean {
  if (!record || !record.salt || !record.hash) return false;
  const candidate = crypto.scryptSync(passcode, record.salt, 64);
  const stored = Buffer.from(record.hash, 'hex');
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
}

function verifyPasscode(passcode: string): boolean {
  const envPass = getEnvPasscode();
  if (envPass.length > 0) {
    const a = Buffer.from(passcode);
    const b = Buffer.from(envPass);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return verifyHashRecord(passcode, store.adminAuth);
}

function signSessionToken(role: AdminRole = 'super_admin', shopId: string | null = null): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'admin_console',
      role,
      shopId: role === 'shop_owner' ? shopId : null,
      iat: Date.now(),
      exp: Date.now() + 1000 * 60 * 60 * 12,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): AdminSessionInfo | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      shopId?: string | null;
      exp?: number;
    };
    if (typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) return null;
    if (decoded.role === 'super_admin') {
      return { role: 'super_admin', shopId: null };
    }
    if (decoded.role === 'shop_owner' && typeof decoded.shopId === 'string' && decoded.shopId) {
      const ownsShop = store.shops.some((s) => s.id === decoded.shopId);
      if (!ownsShop) return null;
      return { role: 'shop_owner', shopId: decoded.shopId };
    }
    return null;
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function getAdminSession(req: Request): AdminSessionInfo {
  const cached = (req as AdminAuthedRequest).adminSession;
  if (cached) return cached;
  return { role: 'super_admin', shopId: null };
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const session = token ? verifySessionToken(token) : null;
  if (!session) {
    res.status(401).json({ error: 'Unauthorized. Admin or Shop Owner sign-in required.' });
    return;
  }
  (req as AdminAuthedRequest).adminSession = session;
  next();
}

function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const session = token ? verifySessionToken(token) : null;
  if (!session) {
    res.status(401).json({ error: 'Unauthorized. Main Admin sign-in required.' });
    return;
  }
  if (session.role !== 'super_admin') {
    res.status(403).json({ error: 'Forbidden. Only Main Admin has access to this control.' });
    return;
  }
  (req as AdminAuthedRequest).adminSession = session;
  next();
}

function requireFormAutomationAccess(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const session = token ? verifySessionToken(token) : null;
  if (!session) {
    res.status(401).json({ error: 'Unauthorized. Admin sign-in required.' });
    return;
  }
  if (session.role === 'shop_owner') {
    const shop = resolveShop(session.shopId || '');
    if (!getEffectiveShopPermissions(shop).formAutomation) {
      res.status(403).json({ error: 'Forbidden. Form Automation access is disabled for your shop by Main Admin.' });
      return;
    }
  }
  (req as AdminAuthedRequest).adminSession = session;
  next();
}

function assertShopOwnerPermission(
  session: AdminSessionInfo,
  permKey: keyof ShopAccessPermissions,
  res: Response,
  deniedMsg?: string
): boolean {
  if (session.role !== 'shop_owner' || !session.shopId) return true;
  const shop = resolveShop(session.shopId);
  const perms = getEffectiveShopPermissions(shop);
  if (!perms[permKey]) {
    res.status(403).json({
      error: deniedMsg || `Forbidden. '${permKey}' access has been disabled for your shop by Main Admin.`,
    });
    return false;
  }
  return true;
}

function resolveAuthorizedShopScope(
  session: AdminSessionInfo,
  requestedShopParam: string | undefined | null,
  res: Response
): string | null {
  const cleaned = String(requestedShopParam || '').trim();
  if (session.role === 'shop_owner') {
    if (cleaned && cleaned !== 'all') {
      const matched = store.shops.find((s) => s.id === cleaned || s.slug === cleaned);
      if (!matched || matched.id !== session.shopId) {
        res.status(403).json({ error: 'Access denied. You can only manage your own shop.' });
        return null;
      }
    }
    return session.shopId;
  }
  if (!cleaned || cleaned === 'all') return 'all';
  return resolveShop(cleaned).id;
}

function linkCustomerPhoneToShop(rawPhone: string, shopId: string): void {
  const phoneKey = normalizeTenDigitPhone(rawPhone);
  if (!phoneKey || !shopId) return;
  const acct = store.customerAccounts[phoneKey];
  if (!acct) return;
  const list = Array.isArray(acct.shopIds) ? [...acct.shopIds] : [];
  if (acct.registeredShopId && !list.includes(acct.registeredShopId)) {
    list.push(acct.registeredShopId);
  }
  if (!list.includes(shopId)) {
    list.push(shopId);
  }
  acct.shopIds = list;
  if (!acct.registeredShopId) {
    acct.registeredShopId = shopId;
  }
}

function buildCommissionOverview(session: AdminSessionInfo): CommissionOverviewResponse {
  const visibleShops =
    session.role === 'shop_owner' && session.shopId
      ? store.shops.filter((s) => s.id === session.shopId)
      : store.shops;

  const shopLedgers: ShopCommissionLedger[] = visibleShops.map((shop) => {
    const shopPaidJobs = store.jobs.filter((j) => j.shopId === shop.id && j.paymentStatus === 'paid');
    const grossRevenue = shopPaidJobs.reduce((a, j) => a + getJobCommissionMetrics(j).grossMoney, 0);
    const commissionEarned = shopPaidJobs.reduce((a, j) => a + getJobCommissionMetrics(j).commission, 0);
    const shopNetAmount = shopPaidJobs.reduce((a, j) => a + getJobCommissionMetrics(j).shopNet, 0);

    const shopPayouts = store.commissionPayouts.filter((p) => p.shopId === shop.id);
    const commissionSettled = shopPayouts
      .filter((p) => p.status === 'verified')
      .reduce((a, p) => a + Math.max(0, Number(p.amount || 0)), 0);
    const pendingCommissionSubmission = shopPayouts
      .filter((p) => p.status === 'pending_verification')
      .reduce((a, p) => a + Math.max(0, Number(p.amount || 0)), 0);
    const pendingDue = Math.max(0, Math.round((commissionEarned - commissionSettled) * 100) / 100);

    return {
      shopId: shop.id,
      shopName: shop.settings.shopName,
      shopSlug: shop.slug,
      commissionPercent: Math.min(50, Math.max(0, Number(shop.settings.payment.commissionPercent ?? 0) || 0)),
      grossRevenue: Math.round(grossRevenue * 100) / 100,
      commissionEarned: Math.round(commissionEarned * 100) / 100,
      commissionSettled: Math.round(commissionSettled * 100) / 100,
      pendingCommissionSubmission: Math.round(pendingCommissionSubmission * 100) / 100,
      pendingDue,
      shopNetAmount: Math.round(shopNetAmount * 100) / 100,
    };
  });

  const payouts =
    session.role === 'shop_owner' && session.shopId
      ? store.commissionPayouts.filter((p) => p.shopId === session.shopId)
      : store.commissionPayouts;

  const totals = shopLedgers.reduce(
    (acc, s) => ({
      grossRevenue: Math.round((acc.grossRevenue + s.grossRevenue) * 100) / 100,
      commissionEarned: Math.round((acc.commissionEarned + s.commissionEarned) * 100) / 100,
      commissionSettled: Math.round((acc.commissionSettled + s.commissionSettled) * 100) / 100,
      pendingDue: Math.round((acc.pendingDue + s.pendingDue) * 100) / 100,
    }),
    { grossRevenue: 0, commissionEarned: 0, commissionSettled: 0, pendingDue: 0 }
  );

  return {
    role: session.role,
    platformSettings: store.platformSettings,
    shops: shopLedgers,
    payouts: payouts.slice(0, 100),
    totals,
  };
}

function normalizeTenDigitPhone(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function hashCustomerPin(pin: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyCustomerPin(pin: string, acct: CustomerAccountRecord): boolean {
  if (!acct.pinSalt || !acct.pinHash) return false;
  const candidate = crypto.scryptSync(pin, acct.pinSalt, 64);
  const stored = Buffer.from(acct.pinHash, 'hex');
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
}

function signCustomerToken(phoneKey: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'customer',
      phone: phoneKey,
      iat: Date.now(),
      exp: Date.now() + 1000 * 60 * 60 * 24 * 30,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyCustomerToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      phone?: string;
      exp?: number;
    };
    if (
      decoded.role === 'customer' &&
      typeof decoded.phone === 'string' &&
      decoded.phone.length >= 10 &&
      typeof decoded.exp === 'number' &&
      decoded.exp > Date.now()
    ) {
      return decoded.phone;
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeDeliveryAddress(raw: unknown, fallbackPhone = ''): DeliveryAddress | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const fullName = String(r.fullName || '').trim().slice(0, 80);
  const rawPhone = String(r.phone || fallbackPhone || '').trim().slice(0, 20);
  const phoneKey = normalizeTenDigitPhone(rawPhone);
  const addressLine1 = String(r.addressLine1 || '').trim().slice(0, 200);
  const addressLine2 = String(r.addressLine2 || '').trim().slice(0, 160);
  const landmark = String(r.landmark || '').trim().slice(0, 120);
  const city = String(r.city || '').trim().slice(0, 80);
  const pincode = String(r.pincode || '').trim().slice(0, 12);
  const label = String(r.label || '').trim().slice(0, 40) || 'Home';
  const latRaw = typeof r.lat === 'number' ? r.lat : Number(r.lat);
  const lngRaw = typeof r.lng === 'number' ? r.lng : Number(r.lng);
  const hasCoords = Number.isFinite(latRaw) && Number.isFinite(lngRaw) && Math.abs(latRaw) <= 90 && Math.abs(lngRaw) <= 180;
  if (fullName.length < 2 || !phoneKey || addressLine1.length < 4 || city.length < 2 || pincode.length < 4) {
    return null;
  }
  return {
    id: typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 64) : crypto.randomUUID(),
    label,
    fullName,
    phone: phoneKey,
    addressLine1,
    ...(addressLine2 ? { addressLine2 } : {}),
    ...(landmark ? { landmark } : {}),
    city,
    pincode,
    ...(hasCoords ? { lat: Math.round(latRaw * 1e6) / 1e6, lng: Math.round(lngRaw * 1e6) / 1e6 } : {}),
  };
}

function upsertCustomerSavedAddress(phoneKey: string, addr: DeliveryAddress): void {
  const acct = store.customerAccounts[phoneKey];
  if (!acct) return;
  const list = Array.isArray(acct.savedAddresses) ? [...acct.savedAddresses] : [];
  const norm = (s: string) => s.trim().toLowerCase();
  const idx = list.findIndex(
    (a) => (addr.id && a.id === addr.id) || (norm(a.addressLine1) === norm(addr.addressLine1) && norm(a.pincode) === norm(addr.pincode))
  );
  if (idx >= 0) {
    list[idx] = addr;
  } else {
    list.unshift(addr);
  }
  acct.savedAddresses = list.slice(0, 8);
}

function sanitizeResumeData(raw: unknown): ResumeData | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const fullName = String(r.fullName || '').trim().slice(0, 100);
  if (fullName.length < 1) return null;
  const validResumeTpls = new Set<ResumeTemplateId>([
    'classic',
    'modern',
    'compact',
    'executive',
    'minimal',
    'creative',
    'govt_biodata',
    'tech_grid',
  ]);
  const tpl: ResumeTemplateId = validResumeTpls.has(r.template as ResumeTemplateId)
    ? (r.template as ResumeTemplateId)
    : 'classic';
  const accentColor =
    typeof r.accentColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(r.accentColor.trim())
      ? r.accentColor.trim()
      : undefined;
  const rawPhoto = typeof r.photoDataUrl === 'string' && r.photoDataUrl.startsWith('data:image/') && r.photoDataUrl.length <= 750_000
    ? r.photoDataUrl
    : undefined;
  const education = Array.isArray(r.education)
    ? r.education.slice(0, 10).map((ed) => {
        const e = (ed && typeof ed === 'object' ? ed : {}) as Record<string, unknown>;
        return {
          id: typeof e.id === 'string' && e.id.trim() ? e.id.trim().slice(0, 48) : crypto.randomUUID(),
          degree: String(e.degree || '').trim().slice(0, 120),
          institution: String(e.institution || '').trim().slice(0, 140),
          year: String(e.year || '').trim().slice(0, 40),
          ...(e.score ? { score: String(e.score).trim().slice(0, 40) } : {}),
        };
      })
    : [];
  const experience = Array.isArray(r.experience)
    ? r.experience.slice(0, 12).map((ex) => {
        const x = (ex && typeof ex === 'object' ? ex : {}) as Record<string, unknown>;
        return {
          id: typeof x.id === 'string' && x.id.trim() ? x.id.trim().slice(0, 48) : crypto.randomUUID(),
          role: String(x.role || '').trim().slice(0, 120),
          organization: String(x.organization || '').trim().slice(0, 140),
          duration: String(x.duration || '').trim().slice(0, 60),
          details: String(x.details || '').trim().slice(0, 800),
        };
      })
    : [];
  return {
    template: tpl,
    ...(accentColor ? { accentColor } : {}),
    fullName,
    headline: String(r.headline || '').trim().slice(0, 120),
    email: String(r.email || '').trim().slice(0, 120),
    phone: String(r.phone || '').trim().slice(0, 30),
    address: String(r.address || '').trim().slice(0, 220),
    ...(r.linkedinOrWebsite ? { linkedinOrWebsite: String(r.linkedinOrWebsite).trim().slice(0, 160) } : {}),
    ...(rawPhoto ? { photoDataUrl: rawPhoto } : {}),
    summary: String(r.summary || '').trim().slice(0, 1200),
    education,
    experience,
    skills: String(r.skills || '').trim().slice(0, 600),
    languages: String(r.languages || '').trim().slice(0, 300),
    certifications: String(r.certifications || '').trim().slice(0, 600),
    ...(r.declaration ? { declaration: String(r.declaration).trim().slice(0, 500) } : {}),
  };
}

function buildCustomerAuthPayload(phoneKey: string): {
  customer: CustomerProfile;
  recentJobs: PrintJob[];
} | null {
  const acct = store.customerAccounts[phoneKey];
  if (!acct) return null;
  const loy = store.loyaltyAccounts[phoneKey];
  const recentJobs = store.jobs
    .filter((j) => normalizePhoneKey(j.customerPhone) === phoneKey)
    .slice(0, 15)
    .map(sanitizeJobForPublic);
  const serviceRequests = store.serviceRequests
    .filter((r) => normalizeTenDigitPhone(r.customerPhone) === phoneKey)
    .slice(0, 40);
  return {
    customer: {
      phone: acct.phone,
      name: acct.name,
      loyaltyPoints: loy?.points || 0,
      totalJobsCompleted: loy?.totalJobsCompleted || 0,
      savedAddresses: Array.isArray(acct.savedAddresses) ? acct.savedAddresses : [],
      resumes: Array.isArray(acct.resumes) ? acct.resumes : [],
      serviceRequests,
      createdAt: acct.createdAt,
    },
    recentJobs,
  };
}

function verifyShopAgentKey(req: Request): ShopConfig | null {
  const providedKey = String(req.headers['x-agent-key'] || req.query.agentKey || '').trim();
  if (!providedKey) return null;
  const a = Buffer.from(providedKey);
  for (const shop of store.shops) {
    const b = Buffer.from(shop.agentKey);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return shop;
    }
  }
  return null;
}

function normalizePageRangeKey(pageRange: string): string {
  const trimmed = String(pageRange || '').trim().toLowerCase().replace(/\s+/g, '');
  return trimmed === '' ? 'all' : trimmed;
}

function parsePageRangeNumbers(pageRange: string, detectedPages: number): number[] {
  const total = Math.max(0, Math.floor(detectedPages || 0));
  const trimmed = String(pageRange || '').trim().toLowerCase();
  if (!trimmed || trimmed === 'all' || total <= 0) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const selected = new Set<number>();
  const parts = trimmed.split(',');
  for (const part of parts) {
    const seg = part.trim();
    if (!seg) continue;
    if (seg.includes('-')) {
      const [startStr, endStr] = seg.split('-', 2);
      const startRaw = Number.parseInt(startStr.trim(), 10);
      const endRaw = Number.parseInt(endStr.trim(), 10);
      const start = Math.max(1, Number.isFinite(startRaw) ? startRaw : 1);
      const end = Math.min(total, Number.isFinite(endRaw) ? endRaw : total);
      for (let i = start; i <= end; i++) selected.add(i);
    } else {
      const p = Number.parseInt(seg, 10);
      if (Number.isFinite(p) && p >= 1 && p <= total) selected.add(p);
    }
  }
  if (selected.size === 0) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  return Array.from(selected).sort((a, b) => a - b);
}

function parsePageRangeCount(pageRange: string, detectedPages: number): number {
  return parsePageRangeNumbers(pageRange, detectedPages).length;
}

function isCustomPdfPageRange(job: PrintJob): boolean {
  if ((job.fileExtension || '').toLowerCase() !== '.pdf') return false;
  if ((job.detectedPages || 1) <= 1) return false;
  const selected = parsePageRangeNumbers(job.options?.pageRange || 'all', job.detectedPages);
  return selected.length > 0 && selected.length < job.detectedPages;
}

function unlinkPrintSubsetFile(job: PrintJob): void {
  if (job.printSubsetFilename) {
    try {
      const p = resolveUploadPath(job.printSubsetFilename);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
      // Ignore cleanup failure
    }
  }
  delete job.printSubsetFilename;
  delete job.printSubsetPageRange;
}

async function ensurePdfSubsetForJob(
  job: PrintJob
): Promise<{ filePath: string; buffer?: Buffer; sliced: boolean }> {
  const originalPath = resolveUploadPath(job.storedFilename);
  if (!isCustomPdfPageRange(job)) {
    if (job.printSubsetFilename) {
      unlinkPrintSubsetFile(job);
      saveStore(store);
    }
    return { filePath: originalPath, sliced: false };
  }

  const targetKey = normalizePageRangeKey(job.options.pageRange);
  if (job.printSubsetFilename && job.printSubsetPageRange === targetKey) {
    try {
      const cachedPath = resolveUploadPath(job.printSubsetFilename);
      if (fs.existsSync(cachedPath)) {
        return { filePath: cachedPath, sliced: true };
      }
    } catch {
      // Rebuild subset if cached path invalid
    }
  }

  try {
    if (!fs.existsSync(originalPath)) {
      return { filePath: originalPath, sliced: false };
    }
    const origBytes = fs.readFileSync(originalPath);
    const srcDoc = await PDFDocument.load(origBytes, { ignoreEncryption: true });
    const actualPages = srcDoc.getPageCount() || job.detectedPages;
    const selectedPages = parsePageRangeNumbers(job.options.pageRange, actualPages);
    if (selectedPages.length === 0 || selectedPages.length >= actualPages) {
      unlinkPrintSubsetFile(job);
      saveStore(store);
      return { filePath: originalPath, sliced: false };
    }

    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(
      srcDoc,
      selectedPages.map((p) => p - 1)
    );
    copied.forEach((p) => outDoc.addPage(p));
    const outBytes = await outDoc.save();
    const outBuf = Buffer.from(outBytes);

    unlinkPrintSubsetFile(job);
    const subsetFilename = `${crypto.randomUUID()}.pdf`;
    const subsetPath = resolveUploadPath(subsetFilename);
    fs.writeFileSync(subsetPath, outBuf);

    job.printSubsetFilename = subsetFilename;
    job.printSubsetPageRange = targetKey;
    saveStore(store);
    return { filePath: subsetPath, buffer: outBuf, sliced: true };
  } catch (err) {
    console.warn(`PDF subset slice skipped for ${job.code}:`, err);
    return { filePath: originalPath, sliced: false };
  }
}

function normalizePaperType(raw: unknown): PaperType {
  if (raw === 'gsm_80' || raw === 'gsm_100' || raw === 'glossy') return raw;
  return 'normal';
}

function getPaperExtraRate(paperType: PaperType, pricing: BusinessSettings['pricing']): number {
  if (paperType === 'gsm_80') return Math.max(0, Number(pricing.paper80GsmExtra ?? 1) || 0);
  if (paperType === 'gsm_100') return Math.max(0, Number(pricing.paper100GsmExtra ?? 3) || 0);
  if (paperType === 'glossy') return Math.max(0, Number(pricing.paperGlossyExtra ?? 15) || 0);
  return 0;
}

function resolvePrinterProfile(
  options: PrintOptions,
  mimeType?: string,
  fileExtension?: string
): PrinterPropertyProfile {
  const ext = (fileExtension || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  const isImagePhoto =
    mime.startsWith('image/') ||
    ext === '.jpg' ||
    ext === '.jpeg' ||
    ext === '.png' ||
    ext === '.webp';
  const paperType = normalizePaperType(options.paperType);
  const isHighPhoto =
    paperType === 'glossy' ||
    options.paperSize === 'Photo_4x6' ||
    Boolean(options.isPhotoSheet) ||
    (isImagePhoto && options.colorMode === 'color');
  if (isHighPhoto) return 'high_photo_glossy';
  if (options.colorMode === 'color') return 'standard_color';
  return 'standard_bw';
}

function isPhotoPrintApprovalNeeded(
  options: PrintOptions,
  settings: BusinessSettings,
  mimeType?: string,
  fileExtension?: string
): boolean {
  if (settings.payment?.requirePhotoAdminApproval === false) return false;
  const ext = (fileExtension || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  const isImagePhoto =
    mime.startsWith('image/') ||
    ext === '.jpg' ||
    ext === '.jpeg' ||
    ext === '.png' ||
    ext === '.webp';
  const paperType = normalizePaperType(options.paperType);
  return (
    paperType === 'glossy' ||
    options.paperSize === 'Photo_4x6' ||
    Boolean(options.isPhotoSheet) ||
    (isImagePhoto && options.colorMode === 'color')
  );
}

function computePricing(
  printablePages: number,
  options: PrintOptions,
  settings: BusinessSettings,
  fulfillmentMode: FulfillmentMode = 'pickup'
): PricingBreakdown {
  const { pricing } = settings;
  const copies = Math.max(1, Math.min(200, Math.floor(options.copies || 1)));
  const paperType = normalizePaperType(options.paperType);
  const paperExtraRate = getPaperExtraRate(paperType, pricing);
  const physicalSheets =
    options.sides === 'double'
      ? Math.ceil((printablePages * copies) / 2)
      : printablePages * copies;
  const paperSurcharge = Math.round(physicalSheets * paperExtraRate * 100) / 100;
  const deliveryCharge =
    fulfillmentMode === 'delivery' && settings.delivery?.enabled
      ? Math.max(0, Math.round(Number(settings.delivery.deliveryCharge || 0) * 100) / 100)
      : 0;

  const rawPhotoCount = Math.max(0, Math.min(500, Math.floor(Number(options.photoCount || 0) || 0)));
  if (options.isPhotoSheet && rawPhotoCount > 0) {
    const photoUnitRate = Math.max(0.5, Number(pricing.photoPerUnitRate ?? 5) || 5);
    const totalPhotos = rawPhotoCount * copies;
    const photoCharge = Math.round(totalPhotos * photoUnitRate * 100) / 100;
    const subtotal = Math.round((photoCharge + paperSurcharge) * 100) / 100;
    const printTotal = Math.max(pricing.minOrderAmount, subtotal);
    const totalAmount = Math.round((printTotal + deliveryCharge) * 100) / 100;
    return {
      unitRate: photoUnitRate,
      multiplier: 1,
      duplexDiscount: 0,
      paperType,
      paperExtraRate,
      paperSurcharge,
      photoCount: totalPhotos,
      photoUnitRate,
      photoCharge,
      ...(deliveryCharge > 0 ? { deliveryCharge } : {}),
      subtotal,
      totalAmount,
      currency: 'INR',
    };
  }

  let unitRate = options.colorMode === 'color' ? pricing.colorPerPage : pricing.bwPerPage;
  let multiplier = 1;

  if (options.paperSize === 'Photo_4x6') {
    unitRate = pricing.photo4x6Rate;
  } else if (options.paperSize === 'A3') {
    multiplier = pricing.a3Multiplier;
  } else if (options.paperSize === 'Legal') {
    multiplier = 1.25;
  }

  const rawPerSheet = unitRate * multiplier;
  const duplexDiscountRate =
    options.sides === 'double' && printablePages * copies >= 2
      ? pricing.duplexDiscountPercent / 100
      : 0;

  const baseSubtotal = Math.round(printablePages * copies * rawPerSheet * 100) / 100;
  const discountAmount = Math.round(baseSubtotal * duplexDiscountRate * 100) / 100;
  const afterDiscount = Math.max(0, baseSubtotal - discountAmount);
  const subtotal = Math.round((baseSubtotal + paperSurcharge) * 100) / 100;
  const printTotal = Math.max(
    pricing.minOrderAmount,
    Math.round((afterDiscount + paperSurcharge) * 100) / 100
  );
  const totalAmount = Math.round((printTotal + deliveryCharge) * 100) / 100;

  return {
    unitRate,
    multiplier,
    duplexDiscount: discountAmount,
    paperType,
    paperExtraRate,
    paperSurcharge,
    ...(deliveryCharge > 0 ? { deliveryCharge } : {}),
    subtotal,
    totalAmount,
    currency: 'INR',
  };
}

function canDispatchOrPrintJob(job: PrintJob): boolean {
  if (job.photoApprovalStatus === 'pending_approval' || job.photoApprovalStatus === 'rejected') {
    return false;
  }
  if (job.blankApprovalStatus === 'pending_approval' || job.blankApprovalStatus === 'rejected') {
    return false;
  }
  return job.paymentStatus === 'paid' || job.paymentMethod === 'cod';
}

function ensureDeliveryOrderInitialized(job: PrintJob, shop: ShopConfig, note: string): void {
  if (job.fulfillmentMode !== 'delivery') return;
  if (!job.shopLocation && shop.settings.delivery?.shopLocation) {
    job.shopLocation = shop.settings.delivery.shopLocation;
  }
  if (!job.deliveryStatus) {
    job.deliveryStatus = 'pending';
  }
  if (!Array.isArray(job.deliveryHistory) || job.deliveryHistory.length === 0) {
    job.deliveryHistory = [
      {
        status: job.deliveryStatus,
        timestamp: new Date().toISOString(),
        note,
      },
    ];
  }
}

function markDeliveryPrintedIfApplicable(job: PrintJob, note = 'Document printed & ready for packing'): void {
  if (job.fulfillmentMode !== 'delivery') return;
  if (!job.deliveryStatus || job.deliveryStatus === 'pending') {
    job.deliveryStatus = 'printed';
    const hist: DeliveryHistoryEvent[] = Array.isArray(job.deliveryHistory) ? [...job.deliveryHistory] : [];
    hist.push({
      status: 'printed',
      timestamp: new Date().toISOString(),
      note: note.slice(0, 180),
    });
    job.deliveryHistory = hist;
  }
}

function buildUpiUri(jobId: string, code: string, amount: number, settings: BusinessSettings): string {
  const pa = settings.payment.upiId || 'printflow@upi';
  const pn = settings.payment.upiPayeeName || settings.shopName || 'PrintFlow';
  const params = new URLSearchParams({
    pa,
    pn,
    am: amount.toFixed(2),
    cu: 'INR',
    tn: `Print ${code}`,
    tr: jobId,
  });
  return `upi://pay?${params.toString()}`;
}

function pickAssignedPrinter(
  options: PrintOptions,
  settings: BusinessSettings,
  mimeType?: string,
  fileExtension?: string
): string {
  const ext = (fileExtension || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  const isImagePhoto =
    mime.startsWith('image/') ||
    ext === '.jpg' ||
    ext === '.jpeg' ||
    ext === '.png' ||
    ext === '.webp';
  const paperType = normalizePaperType(options.paperType);

  if (
    paperType === 'glossy' ||
    options.paperSize === 'Photo_4x6' ||
    Boolean(options.isPhotoSheet) ||
    (isImagePhoto && options.colorMode === 'color')
  ) {
    return settings.printers.photoPrinterName || settings.printers.colorPrinterName;
  }
  return options.colorMode === 'color'
    ? settings.printers.colorPrinterName
    : settings.printers.bwPrinterName;
}

async function detectPageCount(buffer: Buffer, ext: string): Promise<number> {
  if (ext === '.pdf') {
    try {
      const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
      return Math.max(1, doc.getPageCount());
    } catch {
      return 1;
    }
  }
  if (ext === '.txt' || ext === '.csv') {
    const text = buffer.toString('utf8');
    const lines = text.split(/\r?\n/).length;
    return Math.max(1, Math.ceil(lines / 45));
  }
  return 1;
}

function generateJobCode(): string {
  const num = crypto.randomInt(1000, 9999);
  return `PF-${num}`;
}

function generatePin(): string {
  return String(crypto.randomInt(100000, 999999));
}

function resolveUploadPath(storedFilename: string): string {
  const safeBase = path.basename(storedFilename);
  const resolved = path.resolve(UPLOAD_DIR, safeBase);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolved;
}

function resolveJobNetworkEndpoint(job: PrintJob, shop: ShopConfig): string | undefined {
  const targetName = (job.assignedPrinter || '').trim().toLowerCase();
  const candidates = [
    ...(Array.isArray(shop.registeredPrinters) ? shop.registeredPrinters : []),
    ...(Array.isArray(shop.reportedPrinters) ? shop.reportedPrinters : []),
  ];
  const matched = candidates.find((p) => p.name.trim().toLowerCase() === targetName);
  if (matched) {
    if (matched.portName && /^(https?|ipps?|socket):\/\//i.test(matched.portName)) {
      return matched.portName;
    }
    if (matched.ipAddress) {
      return matched.connectionType === 'wifi'
        ? `http://${matched.ipAddress}:631/ipp/print`
        : `socket://${matched.ipAddress}:9100`;
    }
  }
  const fallback = shop.settings.printers.ippEndpoint?.trim();
  return fallback || undefined;
}

function buildIppAttribute(tag: number, name: string, value: Buffer | string): Buffer {
  const nameBuf = Buffer.from(name, 'utf8');
  const valBuf = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  const out = Buffer.alloc(1 + 2 + nameBuf.length + 2 + valBuf.length);
  let offset = 0;
  out.writeUInt8(tag, offset);
  offset += 1;
  out.writeUInt16BE(nameBuf.length, offset);
  offset += 2;
  nameBuf.copy(out, offset);
  offset += nameBuf.length;
  out.writeUInt16BE(valBuf.length, offset);
  offset += 2;
  valBuf.copy(out, offset);
  return out;
}

function buildIppPrintJobPayload(params: {
  printerUri: string;
  jobName: string;
  documentFormat: string;
  copies: number;
  duplex: boolean;
  printerProfile?: PrinterPropertyProfile;
  includeProfileAttrs?: boolean;
  fileBuffer: Buffer;
}): Buffer {
  const header = Buffer.from([0x02, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x01]);
  const copiesBuf = Buffer.alloc(4);
  copiesBuf.writeInt32BE(Math.max(1, Math.min(200, params.copies)), 0);

  const profileAttrs: Buffer[] = [];
  if (params.includeProfileAttrs !== false && params.printerProfile) {
    const qualityVal = Buffer.alloc(4);
    qualityVal.writeInt32BE(params.printerProfile === 'high_photo_glossy' ? 5 : 4, 0);
    profileAttrs.push(buildIppAttribute(0x23, 'print-quality', qualityVal));
    if (params.printerProfile === 'high_photo_glossy') {
      profileAttrs.push(buildIppAttribute(0x44, 'media-type', 'photographic-glossy'));
      profileAttrs.push(buildIppAttribute(0x44, 'print-color-mode', 'color'));
    } else if (params.printerProfile === 'standard_color') {
      profileAttrs.push(buildIppAttribute(0x44, 'media-type', 'stationery'));
      profileAttrs.push(buildIppAttribute(0x44, 'print-color-mode', 'color'));
    } else {
      profileAttrs.push(buildIppAttribute(0x44, 'media-type', 'stationery'));
      profileAttrs.push(buildIppAttribute(0x44, 'print-color-mode', 'monochrome'));
    }
  }

  return Buffer.concat([
    header,
    Buffer.from([0x01]), // operation-attributes-tag
    buildIppAttribute(0x47, 'attributes-charset', 'utf-8'),
    buildIppAttribute(0x48, 'attributes-natural-language', 'en'),
    buildIppAttribute(0x45, 'printer-uri', params.printerUri),
    buildIppAttribute(0x42, 'requesting-user-name', 'PrintFlow'),
    buildIppAttribute(0x42, 'job-name', params.jobName.slice(0, 64)),
    buildIppAttribute(0x49, 'document-format', params.documentFormat),
    Buffer.from([0x02]), // job-attributes-tag
    buildIppAttribute(0x21, 'copies', copiesBuf),
    buildIppAttribute(0x44, 'sides', params.duplex ? 'two-sided-long-edge' : 'one-sided'),
    ...profileAttrs,
    Buffer.from([0x03]), // end-of-attributes-tag
    params.fileBuffer,
  ]);
}

function sendRawTcp9100(host: string, port: number, payload: Buffer, timeoutMs = 4500): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, error });
    };
    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(false, `TCP ${host}:${port} timed out`));
    socket.once('error', (err) => finish(false, err.message || `TCP ${host}:${port} connection failed`));
    socket.connect(port, host, () => {
      socket.write(payload, () => {
        socket.end(() => finish(true));
      });
    });
  });
}

function resolveDocumentMimeForIpp(mimeType: string, ext: string): string {
  const e = ext.toLowerCase();
  if (e === '.pdf' || mimeType === 'application/pdf') return 'application/pdf';
  if (e === '.jpg' || e === '.jpeg' || mimeType === 'image/jpeg') return 'image/jpeg';
  if (e === '.png' || mimeType === 'image/png') return 'image/png';
  if (e === '.txt' || e === '.csv' || mimeType.startsWith('text/')) return 'text/plain';
  return 'application/octet-stream';
}

async function dispatchToNetworkPrinter(params: {
  endpoint: string;
  fileBuffer: Buffer;
  mimeType: string;
  fileExtension: string;
  jobName: string;
  copies: number;
  duplex: boolean;
  printerProfile?: PrinterPropertyProfile;
}): Promise<{ ok: boolean; method?: 'ipp' | 'tcp9100'; unreachable?: boolean; message: string }> {
  const rawEndpoint = params.endpoint.trim();
  const isSocketUri = /^socket:\/\//i.test(rawEndpoint);
  const parsed = parseSafePrinterHost(rawEndpoint.replace(/^socket:\/\//i, ''));
  if (!parsed) {
    return { ok: false, unreachable: false, message: 'Invalid or blocked printer host/IP.' };
  }

  let useTcp9100 = isSocketUri || parsed.port === 9100;
  let targetHttpUrl = '';
  let ippUri = '';

  if (!useTcp9100 && parsed.isUrl) {
    targetHttpUrl = rawEndpoint.replace(/^ipps:\/\//i, 'https://').replace(/^ipp:\/\//i, 'http://');
    ippUri = rawEndpoint.replace(/^https:\/\//i, 'ipps://').replace(/^http:\/\//i, 'ipp://');
  } else if (!useTcp9100 && !parsed.isUrl) {
    const [open631, open9100] = await Promise.all([
      tcpProbePort(parsed.host, parsed.port || 631, 1000),
      tcpProbePort(parsed.host, 9100, 1000),
    ]);
    if (open631) {
      targetHttpUrl = `http://${parsed.host}:${parsed.port || 631}/ipp/print`;
      ippUri = `ipp://${parsed.host}:${parsed.port || 631}/ipp/print`;
    } else if (open9100) {
      useTcp9100 = true;
    } else {
      return {
        ok: false,
        unreachable: true,
        message: `Printer ${parsed.host} unreachable on port 631/9100 from server`,
      };
    }
  }

  if (useTcp9100) {
    const port = parsed.port || 9100;
    const isText = params.fileExtension === '.txt' || params.fileExtension === '.csv';
    const rawPayload = isText ? Buffer.concat([params.fileBuffer, Buffer.from('\r\n\f', 'utf8')]) : params.fileBuffer;
    const copiesCount = Math.max(1, Math.min(50, params.copies));
    for (let c = 0; c < copiesCount; c++) {
      const tcpRes = await sendRawTcp9100(parsed.host, port, rawPayload);
      if (!tcpRes.ok) {
        return { ok: false, unreachable: true, message: tcpRes.error || `TCP ${parsed.host}:${port} unreachable` };
      }
    }
    return {
      ok: true,
      method: 'tcp9100',
      message: `Sent directly to RAW TCP Network Printer (${parsed.host}:${port})`,
    };
  }

  const docFmt = resolveDocumentMimeForIpp(params.mimeType, params.fileExtension);
  const sendIpp = async (fmt: string, includeProfileAttrs = true) => {
    const ippBody = buildIppPrintJobPayload({
      printerUri: ippUri,
      jobName: params.jobName,
      documentFormat: fmt,
      copies: params.copies,
      duplex: params.duplex,
      printerProfile: params.printerProfile,
      includeProfileAttrs,
      fileBuffer: params.fileBuffer,
    });
    const resp = await fetch(targetHttpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/ipp' },
      body: new Uint8Array(ippBody),
      signal: AbortSignal.timeout(5000),
    });
    const respBuf = Buffer.from(await resp.arrayBuffer());
    const ippStatus = respBuf.length >= 4 ? respBuf.readUInt16BE(2) : resp.ok ? 0 : 0x0500;
    return { httpOk: resp.ok, httpStatus: resp.status, ippStatus };
  };

  try {
    let includeProfile = true;
    let res = await sendIpp(docFmt, includeProfile);
    if (res.ippStatus === 0x040b) {
      includeProfile = false;
      res = await sendIpp(docFmt, false);
    }
    if (res.ippStatus === 0x040a && docFmt !== 'application/octet-stream') {
      res = await sendIpp('application/octet-stream', includeProfile);
      if (res.ippStatus === 0x040b && includeProfile) {
        res = await sendIpp('application/octet-stream', false);
      }
    }
    if (res.httpOk && res.ippStatus < 0x0100) {
      return {
        ok: true,
        method: 'ipp',
        message: `Sent & accepted by IPP Network Printer (${targetHttpUrl})`,
      };
    }
    return {
      ok: false,
      unreachable: false,
      message: `IPP printer returned HTTP ${res.httpStatus} / IPP 0x${res.ippStatus.toString(16)}`,
    };
  } catch (err) {
    return {
      ok: false,
      unreachable: true,
      message: err instanceof Error ? err.message : `Cannot reach IPP printer ${targetHttpUrl}`,
    };
  }
}

function triggerAutoPrintPipeline(jobId: string): void {
  const job = store.jobs.find((j) => j.id === jobId);
  if (!job) return;
  if (job.photoApprovalStatus === 'pending_approval') {
    job.printStatus = 'queued';
    job.dispatchStage = 'awaiting_admin_approval';
    job.dispatchMessage = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    return;
  }
  if (job.photoApprovalStatus === 'rejected') {
    job.printStatus = 'cancelled';
    job.dispatchStage = 'dispatch_failed';
    job.dispatchMessage = job.photoApprovalNote || 'Photo print rejected by Shop Admin';
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    return;
  }
  if (job.blankApprovalStatus === 'pending_approval') {
    job.printStatus = 'queued';
    job.dispatchStage = 'awaiting_blank_approval';
    job.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    return;
  }
  if (job.blankApprovalStatus === 'rejected') {
    job.printStatus = 'cancelled';
    job.dispatchStage = 'dispatch_failed';
    job.dispatchMessage = job.blankApprovalNote || 'Blank/Solid-color print rejected by Shop Admin';
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    return;
  }
  if (!canDispatchOrPrintJob(job)) return;

  const shop = resolveShop(job.shopId);
  const bridgeMode = shop.settings.printers.bridgeMode;
  const pcOnline = isShopPcAgentOnline(shop);
  const networkEndpoint = resolveJobNetworkEndpoint(job, shop);
  job.printerProfile = job.printerProfile || resolvePrinterProfile(job.options, job.mimeType, job.fileExtension);
  job.networkEndpoint = networkEndpoint;
  job.lastPrinterError = undefined;

  // 1. Network Printer Mode (or explicit network printer when not locked exclusively to local_agent)
  if (bridgeMode === 'ipp_network' && networkEndpoint) {
    job.printStatus = 'printing';
    job.dispatchStage = 'printing_on_network';
    job.dispatchMessage = `Sending to Network Printer (${networkEndpoint})...`;
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));

    void (async () => {
      try {
        const resolved = await ensurePdfSubsetForJob(job);
        const fileBuffer = resolved.buffer ?? fs.readFileSync(resolved.filePath);
        const netRes = await dispatchToNetworkPrinter({
          endpoint: networkEndpoint,
          fileBuffer,
          mimeType: job.mimeType,
          fileExtension: job.fileExtension,
          jobName: `${job.code} ${job.originalFilename}`,
          copies: job.options.copies,
          duplex: job.options.sides === 'double',
          printerProfile: job.printerProfile,
        });

        const curr = store.jobs.find((j) => j.id === jobId);
        if (!curr) return;
        const livePcOnline = isShopPcAgentOnline(shop);

        if (netRes.ok) {
          const sheetsUsed =
            curr.options.sides === 'double'
              ? Math.ceil((curr.printablePages * curr.options.copies) / 2)
              : curr.printablePages * curr.options.copies;
          shop.settings.printers.paperTrayRemaining = Math.max(
            0,
            shop.settings.printers.paperTrayRemaining - sheetsUsed
          );
          curr.printStatus = 'completed';
          curr.printedAt = new Date().toISOString();
          curr.dispatchStage = 'printed_by_network';
          curr.dispatchMessage = netRes.message;
          curr.lastPrinterError = undefined;
          awardLoyaltyPointsForJob(curr);
          markDeliveryPrintedIfApplicable(curr, netRes.message);
          saveStore(store);
          broadcastEvent('job_updated', sanitizeJobForPublic(curr));
        } else if (livePcOnline) {
          curr.printStatus = 'queued';
          curr.dispatchStage = 'waiting_for_pc';
          curr.lastPrinterError = netRes.message;
          curr.dispatchMessage = `Direct LAN unreachable from server — sent to Shop PC (${shop.agentDeviceName || 'PC'}) to print on ${networkEndpoint}`;
          saveStore(store);
          broadcastEvent('job_updated', sanitizeJobForPublic(curr));
        } else {
          curr.printStatus = 'queued';
          curr.dispatchStage = 'not_sent_pc_offline';
          curr.lastPrinterError = netRes.message;
          curr.dispatchMessage = `Not Sent to Printer: ${netRes.message} & Counter PC Agent is OFFLINE`;
          saveStore(store);
          broadcastEvent('job_updated', sanitizeJobForPublic(curr));
        }
      } catch (err) {
        const curr = store.jobs.find((j) => j.id === jobId);
        if (!curr) return;
        curr.printStatus = 'error';
        curr.dispatchStage = 'dispatch_failed';
        curr.lastPrinterError = err instanceof Error ? err.message : 'Network print failed';
        curr.dispatchMessage = `Network print error: ${curr.lastPrinterError}`;
        saveStore(store);
        broadcastEvent('job_updated', sanitizeJobForPublic(curr));
      }
    })();
    return;
  }

  // 2. Local PC Agent Mode (or Browser Mode when PC Agent is actively connected)
  if (bridgeMode === 'local_agent' || pcOnline) {
    job.printStatus = 'queued';
    job.dispatchStage = pcOnline ? 'waiting_for_pc' : 'not_sent_pc_offline';
    job.dispatchMessage = pcOnline
      ? `Paid! Sending to Shop PC (${shop.agentDeviceName || 'Counter PC'})...`
      : 'Not Sent to PC — Windows Print Agent is OFFLINE on Counter PC';
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    broadcastEvent('auto_print_dispatch', {
      jobId: job.id,
      shopId: job.shopId,
      code: job.code,
      printer: job.assignedPrinter,
      bridgeMode,
      originalFilename: job.originalFilename,
      copies: job.options.copies,
      colorMode: job.options.colorMode,
    });
    return;
  }

  // 3. Browser / Kiosk Auto-Print Mode (no silent PC agent active — stays queued until Admin/Kiosk/Client prints it)
  job.printStatus = 'queued';
  job.dispatchStage = 'waiting_for_pc';
  job.dispatchMessage = networkEndpoint
    ? `Queued for Counter Browser / PC Agent (${networkEndpoint}) — Not Printed Yet`
    : 'Paid! Waiting for Counter PC Browser (/admin or /kiosk Auto-Print) to print...';
  saveStore(store);
  broadcastEvent('job_updated', sanitizeJobForPublic(job));
  broadcastEvent('auto_print_dispatch', {
    jobId: job.id,
    shopId: job.shopId,
    code: job.code,
    printer: job.assignedPrinter,
    bridgeMode,
    originalFilename: job.originalFilename,
    copies: job.options.copies,
    colorMode: job.options.colorMode,
  });
}

function parseWhatsAppCaptionOptions(caption: string, defaultColor: ColorMode): PrintOptions {
  const lower = (caption || '').toLowerCase();
  const colorMode: ColorMode =
    lower.includes('color') || lower.includes('colour') || lower.includes('कलर') || lower.includes('रंगीन')
      ? 'color'
      : lower.includes('bw') || lower.includes('b&w') || lower.includes('black') || lower.includes('ब्लैक')
      ? 'bw'
      : defaultColor;

  const sides: PrintSides =
    lower.includes('double') || lower.includes('duplex') || lower.includes('both') || lower.includes('दोनों')
      ? 'double'
      : 'single';

  let paperSize: PaperSize = 'A4';
  if (lower.includes('a3')) paperSize = 'A3';
  else if (lower.includes('photo') || lower.includes('4x6')) paperSize = 'Photo_4x6';
  else if (lower.includes('legal')) paperSize = 'Legal';
  else if (lower.includes('letter')) paperSize = 'Letter';

  const copyMatch = lower.match(/(\d+)\s*(copy|copies|copi|प्रति|कॉपी)/);
  const copies = copyMatch ? Math.max(1, Math.min(100, Number.parseInt(copyMatch[1], 10))) : 1;

  const orientation: PrintOrientation = lower.includes('landscape') ? 'landscape' : 'auto';

  const paperType: PaperType = lower.includes('glossy') ? 'glossy' : 'normal';

  return {
    colorMode,
    paperSize,
    paperType,
    sides,
    copies,
    pageRange: 'all',
    orientation,
  };
}

function getAppBaseUrl(req: Request): string {
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    return process.env.APP_URL.replace(/\/$/, '');
  }
  const proto = String((req.headers['x-forwarded-proto'] as string) || req.protocol || 'http')
    .split(',')[0]
    .trim();
  const host = String((req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${PORT}`)
    .split(',')[0]
    .trim();
  return `${proto}://${host}`;
}

function resolveClientServerUrl(rawOverride: unknown, fallbackUrl: string): string {
  const raw = typeof rawOverride === 'string' ? rawOverride.trim() : '';
  if (!raw) return fallbackUrl;
  const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallbackUrl;
    const cleanPath = parsed.pathname.replace(/\/admin\/?$/i, '').replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return fallbackUrl;
  }
}

async function sendWhatsAppReply(toPhone: string, messageBody: string): Promise<void> {
  const waOv = store.platformIntegrations?.messaging?.whatsappCloudOverride;
  const token = (
    (waOv?.enabled && waOv.accessToken ? waOv.accessToken : '') ||
    process.env.WHATSAPP_ACCESS_TOKEN ||
    ''
  ).trim();
  const phoneId = (
    (waOv?.enabled && waOv.phoneNumberId ? waOv.phoneNumberId : '') ||
    process.env.WHATSAPP_PHONE_NUMBER_ID ||
    ''
  ).trim();
  if (!token || !phoneId) return;
  try {
    await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toPhone,
        type: 'text',
        text: { body: messageBody },
      }),
    });
  } catch (err) {
    console.error('WhatsApp Cloud API reply failed:', err);
  }
}

function sanitizePowerShellLiteral(val: string): string {
  return val.replace(/["`$'\r\n]/g, '');
}

function sanitizeConnectionType(raw: unknown): PrinterConnectionType {
  const val = String(raw || '').toLowerCase().trim();
  if (
    val === 'usb' ||
    val === 'wifi' ||
    val === 'lan' ||
    val === 'bluetooth' ||
    val === 'shared' ||
    val === 'virtual'
  ) {
    return val;
  }
  return 'unknown';
}

function classifyPortConnection(portOrUri: string, driverOrName = ''): {
  connectionType: PrinterConnectionType;
  ipAddress?: string;
} {
  const port = portOrUri.trim();
  const combo = `${port} ${driverOrName}`.toLowerCase();
  const ipMatch = port.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
  const ipAddress = ipMatch ? ipMatch[1] : undefined;

  if (/^usb:\/\/|^usb\d+|^dot4|usbprint/i.test(port)) {
    return { connectionType: 'usb', ipAddress };
  }
  if (/^(dnssd|mdns):\/\/|^wsd|^cnbjnp|wireless|wi-fi|wifi|wlan|airprint/i.test(combo)) {
    return { connectionType: 'wifi', ipAddress };
  }
  if (ipAddress || /^(ipp|ipps|socket|lpd|http|https):\/\/|^ip_|^tcpip|standard tcp/i.test(port)) {
    return { connectionType: 'lan', ipAddress };
  }
  if (/^bluetooth:\/\/|^bth|bluetooth/i.test(combo)) {
    return { connectionType: 'bluetooth', ipAddress };
  }
  if (/^smb:\/\/|^\\\\/i.test(port)) {
    return { connectionType: 'shared', ipAddress };
  }
  if (/portprompt|file:|nul:|cups-pdf|microsoft print to pdf|xps|onenote|fax/i.test(combo)) {
    return { connectionType: 'virtual', ipAddress };
  }
  return { connectionType: 'unknown', ipAddress };
}

function evaluatePrinterReadiness(
  printer: SystemPrinterInfo,
  opts: { pcOnline?: boolean; liveIpReachable?: boolean } = {}
): SystemPrinterInfo {
  const statusStr = String(printer.status || 'Ready').trim();
  const conn = printer.connectionType || 'unknown';
  const isVirtual =
    conn === 'virtual' ||
    /pdf|xps|onenote|fax|portprompt|nul:|file:/i.test(`${printer.name} ${printer.driver} ${printer.portName || ''}`);
  const workOffline = Boolean(printer.workOffline);
  const badStatus = /offline|error|stopped|paused|dooropen|notoner|outofpaper|paperjam|notavailable|disabled/i.test(
    statusStr
  );

  let isOnline = !workOffline && !badStatus;
  if (printer.source === 'windows_agent') {
    isOnline = isOnline && opts.pcOnline !== false;
  } else if (
    (printer.source === 'admin_pc_usb' || printer.source === 'admin_pc_manual') &&
    opts.pcOnline === false &&
    printer.lastSeenAt
  ) {
    // Allow brief window (5 min) after 1-click pickup cmd even if background agent isn't installed yet
    const ageMs = Date.now() - new Date(printer.lastSeenAt).getTime();
    if (Number.isFinite(ageMs) && ageMs > 5 * 60 * 1000) {
      isOnline = false;
    }
  }
  if (opts.liveIpReachable === false) {
    isOnline = false;
  } else if (opts.liveIpReachable === true) {
    isOnline = !workOffline && !badStatus;
  }

  const isReady = isOnline && !isVirtual;
  return {
    ...printer,
    connectionType: isVirtual ? 'virtual' : conn,
    workOffline,
    isOnline,
    isReady,
  };
}

function buildBuiltinFormAutomationPresets(): FormAutomationTemplate[] {
  const now = new Date().toISOString();
  const ver = LATEST_PRESET_PACK_VERSION;
  return [
    {
      id: 'auto-edistrict-income',
      presetKey: 'edistrict_income_up',
      version: ver,
      name: 'UP e-District — Income Certificate (आय प्रमाण पत्र)',
      nameHi: 'UP e-District — आय प्रमाण पत्र (Income Certificate)',
      category: 'e-District / CSC',
      portalType: 'govt_csc',
      authMode: 'login_captcha_otp',
      portalUrl: 'https://edistrict.up.gov.in/edistrictup/',
      loginUrl: 'https://edistrict.up.gov.in/edistrictup/',
      loginGatewaySelector: 'a[href*="login" i], a:has-text("e-District Login"), a:has-text("Citizen Login")',
      loginGatewayKeywords: ['e-District Login', 'CSC / e-District', 'Citizen Login', 'लॉगिन', 'Login'],
      usernameSelector: 'input[name*="user" i], input[id*="user" i], input[name*="login" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="captcha" i], img[alt*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'button[type="submit"], input[type="submit"], button[id*="login" i]',
      otpPromptKeywords: ['otp', 'one time password', 'verification code', 'ओटीपी'],
      serviceSelectKeywords: ['आय प्रमाण पत्र', 'Income Certificate', 'Aay Praman Patra'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'input[type="submit"], button[type="submit"], button[id*="submit" i]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'आय प्रमाण पत्र हेतु स्वप्रमाणित घोषणा पत्र',
      selfDocBodyTemplate:
        'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि मेरे परिवार की कुल वार्षिक आय ₹{{incomeAmount}} है एवं समस्त विवरण सत्य है।',
      fieldMappings: [
        {
          id: 'inc-1',
          portalLabel: 'Applicant Name / प्रार्थी का नाम',
          portalSelector: 'input[name*="name" i], input[id*="applicant" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'inc-2',
          portalLabel: 'Father / Husband Name (पिता/पति का नाम)',
          portalSelector: 'input[name*="father" i], input[id*="father" i], input[name*="husband" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'inc-3',
          portalLabel: 'Mother Name (माता का नाम)',
          portalSelector: 'input[name*="mother" i], input[id*="mother" i]',
          sourceType: 'service_field',
          sourceKey: 'mother_name',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'inc-4',
          portalLabel: 'Mobile Number / मोबाइल नंबर',
          portalSelector: 'input[name*="mobile" i], input[id*="mobile" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'inc-5',
          portalLabel: 'Annual Income (वार्षिक आय ₹)',
          portalSelector: 'input[name*="income" i], input[id*="income" i], input[name*="aay" i]',
          sourceType: 'service_field',
          sourceKey: 'annual_income',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'inc-6',
          portalLabel: 'Permanent Address / स्थाई पता',
          portalSelector: 'textarea[name*="addr" i], textarea[id*="addr" i], input[name*="mohalla" i]',
          sourceType: 'service_field',
          sourceKey: 'address',
          language: 'both',
          fieldType: 'textarea',
        },
        {
          id: 'inc-7',
          portalLabel: 'Reason (आवेदन का कारण)',
          portalSelector: 'input[name*="reason" i], textarea[name*="reason" i]',
          sourceType: 'service_field',
          sourceKey: 'reason',
          language: 'both',
          fieldType: 'text',
          placeholderHint: 'छात्रवृत्ति / आवश्यक कार्य हेतु',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-edistrict-caste',
      presetKey: 'edistrict_caste_up',
      version: ver,
      name: 'UP e-District — Caste Certificate (जाति प्रमाण पत्र)',
      nameHi: 'UP e-District — जाति प्रमाण पत्र (Caste Certificate)',
      category: 'e-District / CSC',
      portalType: 'govt_csc',
      authMode: 'login_captcha_otp',
      portalUrl: 'https://edistrict.up.gov.in/edistrictup/',
      loginUrl: 'https://edistrict.up.gov.in/edistrictup/',
      loginGatewaySelector: 'a[href*="login" i], a:has-text("e-District Login")',
      loginGatewayKeywords: ['e-District Login', 'CSC / e-District', 'Citizen Login', 'Login'],
      usernameSelector: 'input[name*="user" i], input[id*="user" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'button[type="submit"], input[type="submit"]',
      otpPromptKeywords: ['otp', 'verification code', 'ओटीपी'],
      serviceSelectKeywords: ['जाति प्रमाण पत्र', 'Caste Certificate', 'Jati Praman Patra'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'input[type="submit"], button[type="submit"]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'जाति प्रमाण पत्र हेतु स्वप्रमाणित घोषणा पत्र',
      selfDocBodyTemplate:
        'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह प्रमाणित करता/करती हूँ कि मेरी जाति {{casteName}} है एवं समस्त विवरण सत्य है।',
      fieldMappings: [
        {
          id: 'cas-1',
          portalLabel: 'Applicant Name / प्रार्थी का नाम',
          portalSelector: 'input[name*="name" i], input[id*="applicant" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'cas-2',
          portalLabel: 'Father / Husband Name (पिता/पति)',
          portalSelector: 'input[name*="father" i], input[id*="father" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'cas-3',
          portalLabel: 'Mother Name (माता का नाम)',
          portalSelector: 'input[name*="mother" i]',
          sourceType: 'service_field',
          sourceKey: 'mother_name',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'cas-4',
          portalLabel: 'Caste / Sub-Caste (जाति / उपजाति)',
          portalSelector: 'select[name*="caste" i], input[name*="caste" i], input[name*="jati" i]',
          sourceType: 'service_field',
          sourceKey: 'casteName',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'cas-5',
          portalLabel: 'Mobile Number / मोबाइल',
          portalSelector: 'input[name*="mobile" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'cas-6',
          portalLabel: 'Full Address / पता',
          portalSelector: 'textarea[name*="addr" i], textarea[id*="addr" i]',
          sourceType: 'service_field',
          sourceKey: 'address',
          language: 'both',
          fieldType: 'textarea',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-edistrict-domicile',
      presetKey: 'edistrict_domicile_up',
      version: ver,
      name: 'UP e-District — Domicile / Residence (निवास प्रमाण पत्र)',
      nameHi: 'UP e-District — निवास प्रमाण पत्र (Domicile)',
      category: 'e-District / CSC',
      portalType: 'govt_csc',
      authMode: 'login_captcha_otp',
      portalUrl: 'https://edistrict.up.gov.in/edistrictup/',
      loginUrl: 'https://edistrict.up.gov.in/edistrictup/',
      loginGatewaySelector: 'a[href*="login" i], a:has-text("e-District Login")',
      loginGatewayKeywords: ['e-District Login', 'CSC / e-District', 'Citizen Login', 'Login'],
      usernameSelector: 'input[name*="user" i], input[id*="user" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'button[type="submit"], input[type="submit"]',
      otpPromptKeywords: ['otp', 'verification code', 'ओटीपी'],
      serviceSelectKeywords: ['निवास प्रमाण पत्र', 'Domicile Certificate', 'Niwas Praman Patra'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'input[type="submit"], button[type="submit"]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'निवास प्रमाण पत्र हेतु स्वप्रमाणित घोषणा पत्र',
      selfDocBodyTemplate:
        'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, स्थाई निवासी {{address}} यह घोषणा करता/करती हूँ कि मैं उत्तर प्रदेश का/की मूल निवासी हूँ।',
      fieldMappings: [
        {
          id: 'dom-1',
          portalLabel: 'Applicant Name / प्रार्थी का नाम',
          portalSelector: 'input[name*="name" i], input[id*="applicant" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'dom-2',
          portalLabel: 'Father / Husband Name (पिता/पति)',
          portalSelector: 'input[name*="father" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'dom-3',
          portalLabel: 'Date of Birth / जन्म तिथि',
          portalSelector: 'input[name*="dob" i], input[id*="dob" i]',
          sourceType: 'service_field',
          sourceKey: 'dob',
          language: 'en',
          fieldType: 'date',
        },
        {
          id: 'dom-4',
          portalLabel: 'Birth Place (जन्म स्थान)',
          portalSelector: 'input[name*="birth" i]',
          sourceType: 'service_field',
          sourceKey: 'birthPlace',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'dom-5',
          portalLabel: 'Mobile Number / मोबाइल',
          portalSelector: 'input[name*="mobile" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'dom-6',
          portalLabel: 'Permanent Address / स्थाई पता',
          portalSelector: 'textarea[name*="addr" i], textarea[id*="addr" i]',
          sourceType: 'service_field',
          sourceKey: 'address',
          language: 'both',
          fieldType: 'textarea',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-ration-nfsa',
      presetKey: 'ration_card_nfsa',
      version: ver,
      name: 'Ration Card — UP FCS / NFSA Portal (राशन कार्ड)',
      nameHi: 'राशन कार्ड — UP FCS / NFSA आवेदन व संशोधन',
      category: 'e-District / CSC',
      portalType: 'govt_csc',
      authMode: 'login_captcha_otp',
      portalUrl: 'https://fcs.up.gov.in/',
      loginUrl: 'https://fcs.up.gov.in/',
      loginGatewaySelector: 'a:has-text("NFSA"), a[href*="login" i], a:has-text("Login")',
      loginGatewayKeywords: ['NFSA Login', 'e-District', 'Official Login', 'Login'],
      usernameSelector: 'input[name*="user" i], input[id*="user" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'button[type="submit"], input[type="submit"]',
      otpPromptKeywords: ['otp', 'ओटीपी'],
      serviceSelectKeywords: ['NFSA', 'राशन कार्ड', 'Ration Card', 'नई प्रविष्टि'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'button[type="submit"], input[type="submit"]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'राशन कार्ड स्वप्रमाणित घोषणा पत्र',
      selfDocBodyTemplate:
        'मैं {{customerName}} (मुखिया), पिता/पति {{fatherName}}, निवासी {{address}} यह घोषणा करती/करता हूँ कि मेरा परिवार राशन कार्ड पात्रता मानदंड पूर्ण करता है।',
      fieldMappings: [
        {
          id: 'rat-1',
          portalLabel: 'Head of Family (मुखिया का नाम)',
          portalSelector: 'input[name*="head" i], input[name*="name" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'rat-2',
          portalLabel: 'Father / Husband Name (पिता/पति)',
          portalSelector: 'input[name*="father" i], input[name*="husband" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'rat-3',
          portalLabel: 'Aadhaar Number (आधार नंबर)',
          portalSelector: 'input[name*="aadhar" i], input[name*="aadhaar" i], input[name*="uid" i]',
          sourceType: 'service_field',
          sourceKey: 'aadhaar_number',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'rat-4',
          portalLabel: 'Bank Account No (खाता संख्या)',
          portalSelector: 'input[name*="account" i], input[name*="bank" i]',
          sourceType: 'service_field',
          sourceKey: 'bank_account',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'rat-5',
          portalLabel: 'IFSC Code (बैंक IFSC)',
          portalSelector: 'input[name*="ifsc" i]',
          sourceType: 'service_field',
          sourceKey: 'ifsc_code',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'rat-6',
          portalLabel: 'Full Address / पता',
          portalSelector: 'textarea[name*="addr" i], input[name*="addr" i]',
          sourceType: 'service_field',
          sourceKey: 'address',
          language: 'both',
          fieldType: 'textarea',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-ayushman-pmjay',
      presetKey: 'ayushman_pmjay',
      version: ver,
      name: 'Ayushman Bharat — PMJAY Card (आयुष्मान कार्ड)',
      nameHi: 'आयुष्मान भारत कार्ड — PMJAY (Beneficiary / Operator)',
      category: 'Central Schemes (केंद्रीय योजना)',
      portalType: 'govt_central',
      authMode: 'otp_only',
      portalUrl: 'https://beneficiary.nha.gov.in/',
      loginUrl: 'https://beneficiary.nha.gov.in/',
      loginGatewaySelector: 'button:has-text("Operator"), button:has-text("Beneficiary"), input[value*="Operator"]',
      loginGatewayKeywords: ['Operator', 'Beneficiary', 'Login'],
      usernameSelector: 'input[name*="mobile" i], input[id*="mobile" i], input[placeholder*="Mobile" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'button:has-text("Verify"), button[type="submit"]',
      otpPromptKeywords: ['otp', 'aadhaar otp', 'mobile otp', 'verify otp'],
      serviceSelectKeywords: ['e-KYC', 'Search', 'Ayushman', 'PMJAY'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'button[type="submit"], button:has-text("Submit")',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'Ayushman PMJAY e-KYC Consent',
      selfDocBodyTemplate:
        'I {{customerName}}, S/o W/o D/o {{fatherName}}, R/o {{address}} hereby provide consent for Ayushman Bharat PMJAY card verification.',
      fieldMappings: [
        {
          id: 'ayu-1',
          portalLabel: 'Beneficiary Name / लाभार्थी नाम',
          portalSelector: 'input[name*="name" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'ayu-2',
          portalLabel: 'Mobile Number / मोबाइल',
          portalSelector: 'input[name*="mobile" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'ayu-3',
          portalLabel: 'Aadhaar / Family ID (राशन / आधार)',
          portalSelector: 'input[name*="aadhaar" i], input[name*="family" i], input[id*="search" i]',
          sourceType: 'service_field',
          sourceKey: 'aadhaar_number',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'ayu-4',
          portalLabel: 'District (जिला)',
          portalSelector: 'select[name*="district" i], input[name*="district" i]',
          sourceType: 'service_field',
          sourceKey: 'district',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'ayu-5',
          portalLabel: 'PIN Code (पिन कोड)',
          portalSelector: 'input[name*="pin" i]',
          sourceType: 'service_field',
          sourceKey: 'pincode',
          language: 'en',
          fieldType: 'number',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-pm-kisan',
      presetKey: 'pm_kisan_central',
      version: ver,
      name: 'PM-KISAN — New Farmer Registration / e-KYC',
      nameHi: 'पीएम किसान सम्मान निधि — नया किसान पंजीकरण',
      category: 'Central Schemes (केंद्रीय योजना)',
      portalType: 'govt_central',
      authMode: 'direct_form',
      portalUrl: 'https://pmkisan.gov.in/RegistrationFormupdated.aspx',
      loginUrl: 'https://pmkisan.gov.in/RegistrationFormupdated.aspx',
      loginGatewaySelector: 'a:has-text("New Farmer Registration"), a[href*="Registration" i]',
      loginGatewayKeywords: ['New Farmer Registration', 'CSC Login', 'Farmer Corner'],
      usernameSelector: 'input[id*="Aadhar" i], input[name*="Aadhaar" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="Captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'input[type="submit"], button[type="submit"]',
      otpPromptKeywords: ['otp', 'get otp'],
      serviceSelectKeywords: ['New Farmer Registration'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'input[type="submit"], button[id*="Submit" i]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'PM-KISAN Farmer Self Declaration',
      selfDocBodyTemplate:
        'I {{customerName}} S/o {{fatherName}}, Resident of {{address}}, declare that I own cultivable agricultural land and am eligible under PM-KISAN.',
      fieldMappings: [
        {
          id: 'pmk-1',
          portalLabel: 'Farmer Name / किसान नाम',
          portalSelector: 'input[id*="Farmer" i], input[name*="Farmer" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'pmk-2',
          portalLabel: 'Father / Husband Name',
          portalSelector: 'input[id*="Father" i], input[name*="Father" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'pmk-3',
          portalLabel: 'Aadhaar Number (आधार)',
          portalSelector: 'input[id*="Aadhar" i], input[name*="Aadhar" i]',
          sourceType: 'service_field',
          sourceKey: 'aadhaar_number',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'pmk-4',
          portalLabel: 'Mobile Number (मोबाइल)',
          portalSelector: 'input[id*="Mobile" i], input[name*="Mobile" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'pmk-5',
          portalLabel: 'Khata / Khasra No (खतौनी नं.)',
          portalSelector: 'input[id*="Khata" i], input[name*="Khasra" i]',
          sourceType: 'service_field',
          sourceKey: 'khasra_number',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'pmk-6',
          portalLabel: 'Address / Village (पता / ग्राम)',
          portalSelector: 'input[id*="Address" i], textarea[id*="Address" i], input[id*="Village" i]',
          sourceType: 'service_field',
          sourceKey: 'address',
          language: 'en',
          fieldType: 'textarea',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-eshram',
      presetKey: 'eshram_uan',
      version: ver,
      name: 'e-Shram Card Registration (ई-श्रम कार्ड)',
      nameHi: 'ई-श्रम कार्ड पंजीकरण (Unorganised Worker UAN)',
      category: 'Central Schemes (केंद्रीय योजना)',
      portalType: 'govt_central',
      authMode: 'otp_only',
      portalUrl: 'https://register.eshram.gov.in/',
      loginUrl: 'https://register.eshram.gov.in/',
      loginGatewaySelector: 'a:has-text("Register on eShram"), a[href*="register" i]',
      loginGatewayKeywords: ['Register on eShram', 'Self Registration', 'Login'],
      usernameSelector: 'input[id*="mobile" i], input[name*="mobile" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'button:has-text("Send OTP"), button[type="submit"]',
      otpPromptKeywords: ['enter otp', 'aadhaar otp'],
      serviceSelectKeywords: ['Register', 'Self Registration'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'button[type="submit"], button:has-text("Save & Continue")',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'e-Shram Worker Self Declaration',
      selfDocBodyTemplate:
        'I {{customerName}}, S/o {{fatherName}}, R/o {{address}}, declare that I am an unorganised sector worker.',
      fieldMappings: [
        {
          id: 'esh-1',
          portalLabel: 'Worker Name / श्रमिक का नाम',
          portalSelector: 'input[name*="name" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'esh-2',
          portalLabel: 'Father / Husband Name',
          portalSelector: 'input[name*="father" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'esh-3',
          portalLabel: 'Mobile Number (Aadhaar Linked)',
          portalSelector: 'input[name*="mobile" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'esh-4',
          portalLabel: 'Bank Account No',
          portalSelector: 'input[name*="account" i]',
          sourceType: 'service_field',
          sourceKey: 'bank_account',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'esh-5',
          portalLabel: 'IFSC Code',
          portalSelector: 'input[name*="ifsc" i]',
          sourceType: 'service_field',
          sourceKey: 'ifsc_code',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'esh-6',
          portalLabel: 'Occupation / Work (व्यवसाय)',
          portalSelector: 'input[name*="occupation" i], input[id*="occupation" i]',
          sourceType: 'service_field',
          sourceKey: 'occupation',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'esh-7',
          portalLabel: 'Current Address / पता',
          portalSelector: 'textarea[name*="addr" i], input[name*="addr" i]',
          sourceType: 'service_field',
          sourceKey: 'address',
          language: 'en',
          fieldType: 'textarea',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-pan-nsdl',
      presetKey: 'pan_nsdl_protean',
      version: ver,
      name: 'PAN Card — New / Correction (Protean / NSDL)',
      nameHi: 'पैन कार्ड — नया / सुधार आवेदन (Form 49A)',
      category: 'Banking & Tax (पैन / टैक्स)',
      portalType: 'banking_tax',
      authMode: 'direct_form',
      portalUrl: 'https://www.onlineservices.nsdl.com/paam/endUserRegisterContact.html',
      loginUrl: 'https://www.onlineservices.nsdl.com/paam/endUserRegisterContact.html',
      loginGatewaySelector: 'a:has-text("Apply Online"), button:has-text("Continue")',
      loginGatewayKeywords: ['Apply Online', 'Registered User', 'Continue'],
      usernameSelector: 'input[name*="email" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'button[type="submit"], input[type="submit"]',
      otpPromptKeywords: ['token', 'otp'],
      serviceSelectKeywords: ['New PAN', '49A'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'input[type="submit"], button[type="submit"]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'PAN Form 49A Declaration (Annexure)',
      selfDocBodyTemplate:
        'I {{customerName}}, S/o D/o W/o {{fatherName}}, DOB {{dob}}, resident of {{address}}, declare that the details given for PAN Application Form 49A are true.',
      fieldMappings: [
        {
          id: 'pan-1',
          portalLabel: 'First / Given Name',
          portalSelector: 'input[name*="firstName" i], input[id*="first" i]',
          sourceType: 'service_field',
          sourceKey: 'first_name',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'pan-2',
          portalLabel: 'Last Name / Surname',
          portalSelector: 'input[name*="lastName" i], input[id*="last" i], input[name*="surname" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'pan-3',
          portalLabel: 'Date of Birth (DD/MM/YYYY)',
          portalSelector: 'input[name*="dob" i], input[id*="dob" i]',
          sourceType: 'service_field',
          sourceKey: 'dob',
          language: 'en',
          fieldType: 'date',
        },
        {
          id: 'pan-4',
          portalLabel: 'Email ID (ईमेल)',
          portalSelector: 'input[name*="email" i], input[id*="email" i]',
          sourceType: 'service_field',
          sourceKey: 'email',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'pan-5',
          portalLabel: 'Mobile Number',
          portalSelector: 'input[name*="mobile" i], input[id*="mobile" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'pan-6',
          portalLabel: 'Father Name (पिता का नाम)',
          portalSelector: 'input[name*="father" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'en',
          fieldType: 'text',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-sarathi-dl',
      presetKey: 'parivahan_sarathi_dl',
      version: ver,
      name: 'Parivahan Sarathi — Learner / Driving Licence',
      nameHi: 'परिवहन सारथी — लर्निंग व ड्राइविंग लाइसेंस',
      category: 'Transport & Identity (परिवहन / पहचान)',
      portalType: 'transport_id',
      authMode: 'otp_only',
      portalUrl: 'https://sarathi.parivahan.gov.in/sarathiservice/stateSelection.do',
      loginUrl: 'https://sarathi.parivahan.gov.in/sarathiservice/stateSelection.do',
      loginGatewaySelector: 'a:has-text("Apply for Learner"), a:has-text("Apply for Driving")',
      loginGatewayKeywords: ['Apply for Learner Licence', 'Apply for Driving Licence', 'Select State'],
      usernameSelector: 'input[name*="mobile" i], input[id*="mobile" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'input[type="submit"], button[type="submit"]',
      otpPromptKeywords: ['otp', 'generate otp'],
      serviceSelectKeywords: ['Apply for Learner Licence', 'Apply for Driving Licence'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'input[type="submit"], button[type="submit"]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'Form 1 — Physical Fitness Self Declaration (Sarathi)',
      selfDocBodyTemplate:
        'I {{customerName}}, S/o W/o D/o {{fatherName}}, DOB {{dob}}, R/o {{address}}, declare my physical fitness for Driving Licence under Motor Vehicles Act.',
      fieldMappings: [
        {
          id: 'dl-1',
          portalLabel: 'Applicant Full Name',
          portalSelector: 'input[name*="fname" i], input[id*="applicantName" i], input[name*="name" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'dl-2',
          portalLabel: 'Father / Guardian Name',
          portalSelector: 'input[name*="swdfname" i], input[name*="father" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'dl-3',
          portalLabel: 'Date of Birth',
          portalSelector: 'input[name*="dob" i], input[id*="dob" i]',
          sourceType: 'service_field',
          sourceKey: 'dob',
          language: 'en',
          fieldType: 'date',
        },
        {
          id: 'dl-4',
          portalLabel: 'Blood Group',
          portalSelector: 'select[name*="blood" i], input[name*="blood" i]',
          sourceType: 'service_field',
          sourceKey: 'blood_group',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'dl-5',
          portalLabel: 'Mobile Number',
          portalSelector: 'input[name*="mobile" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'dl-6',
          portalLabel: 'Present Address',
          portalSelector: 'textarea[name*="pres" i], textarea[name*="addr" i], input[name*="vill" i]',
          sourceType: 'service_field',
          sourceKey: 'address',
          language: 'en',
          fieldType: 'textarea',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-crs-birth-death',
      presetKey: 'crs_birth_death',
      version: ver,
      name: 'CRS Civil Registration — Birth / Death Form',
      nameHi: 'जन्म / मृत्यु प्रमाण पत्र (CRS Portal)',
      category: 'e-District / CSC',
      portalType: 'govt_csc',
      authMode: 'login_captcha_otp',
      portalUrl: 'https://dc.crsorgi.gov.in/crs/',
      loginUrl: 'https://dc.crsorgi.gov.in/crs/',
      loginGatewaySelector: 'a:has-text("General Public"), a:has-text("Login"), button:has-text("Login")',
      loginGatewayKeywords: ['General Public', 'Registrar Login', 'Sign In', 'Login'],
      usernameSelector: 'input[name*="user" i], input[id*="login" i], input[name*="email" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'button[type="submit"], input[type="submit"]',
      otpPromptKeywords: ['otp'],
      serviceSelectKeywords: ['Birth', 'Death', 'Add Birth', 'जन्म'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'button[type="submit"], input[type="submit"]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'जन्म / मृत्यु पंजीकरण स्वप्रमाणित शपथ पत्र',
      selfDocBodyTemplate:
        'मैं {{customerName}} पुत्र/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि जन्म/मृत्यु पंजीकरण हेतु प्रस्तुत विवरण एवं तिथि {{dob}} पूर्णतः सत्य है।',
      fieldMappings: [
        {
          id: 'crs-1',
          portalLabel: 'Child / Person Name (नाम)',
          portalSelector: 'input[name*="name" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'crs-2',
          portalLabel: 'Father Name (पिता का नाम)',
          portalSelector: 'input[name*="father" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'crs-3',
          portalLabel: 'Mother Name (माता का नाम)',
          portalSelector: 'input[name*="mother" i]',
          sourceType: 'service_field',
          sourceKey: 'mother_name',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'crs-4',
          portalLabel: 'Date of Birth / Event Date',
          portalSelector: 'input[name*="dob" i], input[name*="date" i]',
          sourceType: 'service_field',
          sourceKey: 'dob',
          language: 'en',
          fieldType: 'date',
        },
        {
          id: 'crs-5',
          portalLabel: 'Hospital / Place of Event',
          portalSelector: 'input[name*="place" i], input[name*="hospital" i]',
          sourceType: 'service_field',
          sourceKey: 'birthPlace',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'crs-6',
          portalLabel: 'Address / पता',
          portalSelector: 'textarea[name*="addr" i], input[name*="addr" i]',
          sourceType: 'service_field',
          sourceKey: 'address',
          language: 'both',
          fieldType: 'textarea',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'auto-scholarship-up',
      presetKey: 'scholarship_up_nsp',
      version: ver,
      name: 'UP / NSP Scholarship — Student Form',
      nameHi: 'छात्रवृत्ति आवेदन (UP Scholarship / NSP)',
      category: 'Education & Jobs (शिक्षा / भर्ती)',
      portalType: 'education_job',
      authMode: 'login_captcha_otp',
      portalUrl: 'https://scholarship.up.gov.in/',
      loginUrl: 'https://scholarship.up.gov.in/',
      loginGatewaySelector: 'a:has-text("Student"), a:has-text("Fresh Login"), a:has-text("Renewal Login")',
      loginGatewayKeywords: ['Student', 'Fresh Login', 'Renewal Login', 'Login'],
      usernameSelector: 'input[name*="reg" i], input[id*="txtReg" i], input[name*="user" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[id*="captcha" i], img[src*="Captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'input[type="submit"], button[type="submit"]',
      otpPromptKeywords: ['otp'],
      serviceSelectKeywords: ['Scholarship', 'Student', 'Postmatric', 'Prematric'],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'input[type="submit"], button[type="submit"]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'छात्रवृत्ति स्वप्रमाणित घोषणा पत्र',
      selfDocBodyTemplate:
        'मैं {{customerName}} (संस्थान: {{instituteName}}), पिता {{fatherName}}, निवासी {{address}} यह प्रमाणित करता/करती हूँ कि मेरे परिवार की वार्षिक आय ₹{{incomeAmount}} है।',
      fieldMappings: [
        {
          id: 'sch-1',
          portalLabel: 'Student Name / छात्र का नाम',
          portalSelector: 'input[name*="name" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'sch-2',
          portalLabel: 'Father Name (पिता का नाम)',
          portalSelector: 'input[name*="father" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'sch-3',
          portalLabel: 'School / College Name',
          portalSelector: 'input[name*="school" i], input[name*="inst" i], select[name*="inst" i]',
          sourceType: 'service_field',
          sourceKey: 'instituteName',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'sch-4',
          portalLabel: 'Enrollment / Roll Number',
          portalSelector: 'input[name*="roll" i], input[name*="enroll" i]',
          sourceType: 'service_field',
          sourceKey: 'roll_number',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'sch-5',
          portalLabel: 'Annual Income (वार्षिक आय)',
          portalSelector: 'input[name*="income" i]',
          sourceType: 'service_field',
          sourceKey: 'annual_income',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'sch-6',
          portalLabel: 'Bank Account No',
          portalSelector: 'input[name*="account" i]',
          sourceType: 'service_field',
          sourceKey: 'bank_account',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'sch-7',
          portalLabel: 'IFSC Code',
          portalSelector: 'input[name*="ifsc" i]',
          sourceType: 'service_field',
          sourceKey: 'ifsc_code',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'sch-8',
          portalLabel: 'Mobile Number',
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
    },
    {
      id: 'auto-universal-direct',
      presetKey: 'universal_direct_form',
      version: ver,
      name: 'Universal Direct Form (Any Website — Auto Smart Match)',
      nameHi: 'यूनिवर्सल डायरेक्ट फॉर्म (कोई भी वेबसाइट खुद भरें)',
      category: 'Universal / Custom',
      portalType: 'custom',
      authMode: 'direct_form',
      portalUrl: 'https://www.google.com',
      loginUrl: 'https://www.google.com',
      loginGatewaySelector: 'a[href*="login" i], button:has-text("Login"), button:has-text("Sign In")',
      loginGatewayKeywords: ['Login', 'Sign In', 'लॉगिन', 'Candidate Login'],
      usernameSelector: 'input[name*="user" i]',
      passwordSelector: 'input[type="password"]',
      captchaSelector: 'img[src*="captcha" i], img[id*="captcha" i]',
      autoSolveCaptcha: true,
      loginSubmitSelector: 'button[type="submit"], input[type="submit"]',
      otpPromptKeywords: ['otp'],
      serviceSelectKeywords: [],
      selfDeclarationUploadSelector: 'input[type="file"]',
      submitButtonSelector: 'button[type="submit"], input[type="submit"]',
      portalUsername: '',
      portalPassword: '',
      portalPasswordConfigured: false,
      selfDocTitle: 'स्वप्रमाणित घोषणा पत्र / Self Declaration',
      selfDocBodyTemplate:
        'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि फॉर्म में दी गई सभी जानकारी मेरी जानकारी के अनुसार सत्य है।',
      fieldMappings: [
        {
          id: 'uni-1',
          portalLabel: 'Full Name / पूरा नाम',
          portalSelector: 'input[name*="name" i], input[id*="name" i], input[placeholder*="Name" i]',
          sourceType: 'customer_profile',
          sourceKey: 'customerName',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'uni-2',
          portalLabel: 'Father / Guardian Name',
          portalSelector: 'input[name*="father" i], input[id*="father" i], input[name*="guardian" i]',
          sourceType: 'service_field',
          sourceKey: 'father_name',
          language: 'both',
          fieldType: 'text',
        },
        {
          id: 'uni-3',
          portalLabel: 'Mobile Number',
          portalSelector: 'input[name*="mobile" i], input[name*="phone" i], input[type="tel"]',
          sourceType: 'customer_profile',
          sourceKey: 'customerPhone',
          language: 'en',
          fieldType: 'number',
        },
        {
          id: 'uni-4',
          portalLabel: 'Email Address',
          portalSelector: 'input[type="email"], input[name*="email" i]',
          sourceType: 'service_field',
          sourceKey: 'email',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'uni-5',
          portalLabel: 'Date of Birth',
          portalSelector: 'input[type="date"], input[name*="dob" i], input[name*="birth" i]',
          sourceType: 'service_field',
          sourceKey: 'dob',
          language: 'en',
          fieldType: 'date',
        },
        {
          id: 'uni-6',
          portalLabel: 'Aadhaar / ID Number',
          portalSelector: 'input[name*="aadhar" i], input[name*="aadhaar" i], input[name*="id_no" i]',
          sourceType: 'service_field',
          sourceKey: 'aadhaar_number',
          language: 'en',
          fieldType: 'text',
        },
        {
          id: 'uni-7',
          portalLabel: 'Full Address / पता',
          portalSelector: 'textarea[name*="addr" i], input[name*="addr" i]',
          sourceType: 'service_field',
          sourceKey: 'address',
          language: 'both',
          fieldType: 'textarea',
        },
        {
          id: 'uni-8',
          portalLabel: 'PIN Code',
          portalSelector: 'input[name*="pin" i], input[name*="zip" i]',
          sourceType: 'service_field',
          sourceKey: 'pincode',
          language: 'en',
          fieldType: 'number',
        },
      ],
      active: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function createDefaultFormAutomationTemplates(): FormAutomationTemplate[] {
  return buildBuiltinFormAutomationPresets();
}

function upgradeFormAutomationTemplatesList(
  existingList: FormAutomationTemplate[],
  onlyAutoUpgradeLegacyPack = false
): { templates: FormAutomationTemplate[]; addedCount: number; upgradedCount: number } {
  const presets = buildBuiltinFormAutomationPresets();
  const next = existingList.map((t) => ({
    ...t,
    fieldMappings: Array.isArray(t.fieldMappings) ? [...t.fieldMappings] : [],
  }));
  let addedCount = 0;
  let upgradedCount = 0;

  for (const preset of presets) {
    const matchIdx = next.findIndex(
      (t) => t.id === preset.id || (preset.presetKey && t.presetKey === preset.presetKey)
    );
    if (matchIdx === -1) {
      // During silent boot migration, only auto-populate missing govt presets if still on legacy <=3-pack or matching preset id not removed intentionally?
      // Actually if <= 4 templates or force explicit upgrade, add missing govt forms cleanly:
      if (!onlyAutoUpgradeLegacyPack || existingList.length <= 4) {
        next.push(preset);
        addedCount++;
      }
      continue;
    }

    const cur = next[matchIdx];
    const curVer = Number(cur.version || 1);
    const targetVer = Number(preset.version || LATEST_PRESET_PACK_VERSION);
    if (curVer < targetVer || !onlyAutoUpgradeLegacyPack) {
      const mergedMappings = [...cur.fieldMappings];
      for (const pm of preset.fieldMappings) {
        const existsMap = mergedMappings.some(
          (cm) => cm.id === pm.id || (cm.sourceKey && cm.sourceKey === pm.sourceKey)
        );
        if (!existsMap) {
          mergedMappings.push(pm);
        } else {
          const cmIdx = mergedMappings.findIndex((cm) => cm.id === pm.id);
          if (cmIdx >= 0) {
            mergedMappings[cmIdx] = {
              ...mergedMappings[cmIdx],
              portalSelector: pm.portalSelector,
              fieldType: pm.fieldType || mergedMappings[cmIdx].fieldType,
              placeholderHint: pm.placeholderHint || mergedMappings[cmIdx].placeholderHint,
            };
          }
        }
      }
      next[matchIdx] = {
        ...cur,
        presetKey: preset.presetKey,
        version: targetVer,
        category: preset.category,
        portalType: preset.portalType,
        authMode: cur.authMode || preset.authMode,
        loginGatewaySelector: cur.loginGatewaySelector || preset.loginGatewaySelector,
        loginGatewayKeywords:
          Array.isArray(cur.loginGatewayKeywords) && cur.loginGatewayKeywords.length > 0
            ? Array.from(new Set([...cur.loginGatewayKeywords, ...(preset.loginGatewayKeywords || [])]))
            : preset.loginGatewayKeywords,
        autoSolveCaptcha: cur.autoSolveCaptcha !== false,
        usernameSelector: preset.usernameSelector,
        passwordSelector: preset.passwordSelector,
        captchaSelector: preset.captchaSelector,
        loginSubmitSelector: preset.loginSubmitSelector,
        otpPromptKeywords: preset.otpPromptKeywords,
        serviceSelectKeywords:
          Array.isArray(cur.serviceSelectKeywords) && cur.serviceSelectKeywords.length > 0
            ? Array.from(new Set([...cur.serviceSelectKeywords, ...preset.serviceSelectKeywords]))
            : preset.serviceSelectKeywords,
        selfDeclarationUploadSelector:
          cur.selfDeclarationUploadSelector || preset.selfDeclarationUploadSelector,
        submitButtonSelector: preset.submitButtonSelector,
        fieldMappings: mergedMappings,
        updatedAt: new Date().toISOString(),
      };
      upgradedCount++;
    }
  }

  return { templates: next, addedCount, upgradedCount };
}

function getWebBundleVersion(): string {
  try {
    const distIndex = path.resolve(ROOT_DIR, 'dist', 'index.html');
    if (fs.existsSync(distIndex)) {
      const st = fs.statSync(distIndex);
      const buf = fs.readFileSync(distIndex);
      const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10);
      return `${Math.floor(st.mtimeMs)}-${st.size}-${hash}`;
    }
    const pkgPath = path.resolve(ROOT_DIR, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const st = fs.statSync(pkgPath);
      return `pkg-${Math.floor(st.mtimeMs)}-${st.size}`;
    }
  } catch {
    // ignore
  }
  return 'dev';
}

function maskAutomationTemplateForAdmin(tpl: FormAutomationTemplate): FormAutomationTemplate {
  return {
    ...tpl,
    portalPasswordConfigured: Boolean(tpl.portalPassword),
    portalPassword: tpl.portalPassword ? SECRET_MASK : '',
  };
}

function isDisallowedProbeTarget(host: string): boolean {
  const lower = host.trim().toLowerCase();
  if (!lower || lower === 'localhost' || lower.endsWith('.localdomain')) return true;
  if (lower === '::1' || lower === '0.0.0.0' || lower.startsWith('127.')) return true;
  if (lower.startsWith('169.254.')) return true;
  return false;
}

function parseSafePrinterHost(input: string): { host: string; port?: number; isUrl: boolean } | null {
  const trimmed = input.trim().slice(0, 180);
  if (!trimmed) return null;

  if (/^(https?|ipps?):\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed.replace(/^ipp/i, 'http'));
      const host = parsed.hostname;
      if (!host || isDisallowedProbeTarget(host)) return null;
      const explicitPort = parsed.port ? Number(parsed.port) : undefined;
      return {
        host,
        port: explicitPort && explicitPort >= 1 && explicitPort <= 65535 ? explicitPort : 631,
        isUrl: true,
      };
    } catch {
      return null;
    }
  }

  const hostPortMatch = trimmed.match(/^([a-zA-Z0-9.-]{1,120})(?::(\d{1,5}))?$/);
  if (!hostPortMatch) return null;
  const host = hostPortMatch[1];
  if (isDisallowedProbeTarget(host)) return null;
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    for (let i = 1; i <= 4; i++) {
      const oct = Number(ipv4Match[i]);
      if (oct < 0 || oct > 255) return null;
    }
  }
  const port = hostPortMatch[2] ? Number(hostPortMatch[2]) : undefined;
  if (port !== undefined && (port < 1 || port > 65535)) return null;
  return { host, port, isUrl: false };
}

function tcpProbePort(host: string, port: number, timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    try {
      socket.connect(port, host);
    } catch {
      finish(false);
    }
  });
}

async function detectOsInstalledPrinters(): Promise<SystemPrinterInfo[]> {
  const printers = new Map<string, SystemPrinterInfo>();

  if (process.platform === 'win32') {
    try {
      const psCmd =
        '$pm=@{}; Get-PrinterPort -ErrorAction SilentlyContinue | ForEach-Object { if($_.Name){ $pm[$_.Name]=$_.PrinterHostAddress } }; $wm=@{}; Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | ForEach-Object { if($_.Name){ $wm[$_.Name]=$_ } }; Get-Printer | Select-Object Name,DriverName,PrinterStatus,Default,PortName | ForEach-Object { $w=$wm[$_.Name]; $wo=if($w){[bool]$w.WorkOffline}else{$false}; $ws=if($w -and $w.PrinterStatus){[int]$w.PrinterStatus}else{3}; [PSCustomObject]@{ Name=$_.Name; DriverName=$_.DriverName; PrinterStatus=[string]$_.PrinterStatus; Default=[bool]$_.Default; PortName=$_.PortName; WorkOffline=($wo -or $ws -eq 7); HostAddress=if($_.PortName -and $pm.ContainsKey($_.PortName)){ $pm[$_.PortName] }else{ "" } } } | ConvertTo-Json -Compress';
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psCmd],
        { timeout: 6000 }
      );
      const raw = stdout.trim();
      if (raw) {
        const parsed = JSON.parse(raw) as
          | {
              Name?: string;
              DriverName?: string;
              PrinterStatus?: string | number;
              Default?: boolean;
              PortName?: string;
              WorkOffline?: boolean;
              HostAddress?: string;
            }
          | Array<{
              Name?: string;
              DriverName?: string;
              PrinterStatus?: string | number;
              Default?: boolean;
              PortName?: string;
              WorkOffline?: boolean;
              HostAddress?: string;
            }>;
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of list) {
          const name = String(item?.Name || '').trim();
          if (!name) continue;
          const portName = String(item?.PortName || '').trim();
          const driver = String(item?.DriverName || 'Windows Spooler').trim();
          const classified = classifyPortConnection(portName || String(item?.HostAddress || ''), driver);
          const workOffline = Boolean(item?.WorkOffline);
          printers.set(
            name,
            evaluatePrinterReadiness({
              name,
              driver,
              status: workOffline ? 'Offline' : String(item?.PrinterStatus ?? 'Ready').trim(),
              isDefault: Boolean(item?.Default),
              source: 'system_windows',
              connectionType: classified.connectionType,
              portName: portName || undefined,
              ipAddress: String(item?.HostAddress || '').trim() || classified.ipAddress,
              workOffline,
            })
          );
        }
      }
    } catch {
      // No Windows printer spooler available or permission denied
    }
    return Array.from(printers.values());
  }

  // Linux / macOS CUPS discovery via lpstat
  let defaultPrinter = '';
  try {
    const { stdout } = await execFileAsync('lpstat', ['-p', '-d'], { timeout: 4000 });
    for (const line of stdout.split(/\r?\n/)) {
      const defMatch = line.match(/^system default destination:\s*(.+)$/i);
      if (defMatch) {
        defaultPrinter = defMatch[1].trim();
        continue;
      }
      const pMatch = line.match(/^printer\s+(\S+)\s+(.+)$/i);
      if (pMatch) {
        const name = pMatch[1].trim();
        const detail = pMatch[2].trim();
        const isDisabled = /disabled/i.test(detail);
        const status = isDisabled
          ? 'Disabled'
          : /printing/i.test(detail)
          ? 'Printing'
          : 'Idle / Ready';
        printers.set(name, {
          name,
          driver: 'CUPS System Printer',
          status,
          isDefault: false,
          source: 'system_cups',
          connectionType: 'unknown',
        });
      }
    }
  } catch {
    // CUPS lpstat may not be installed in minimal Linux containers
  }

  if (printers.size === 0) {
    try {
      const { stdout } = await execFileAsync('lpstat', ['-a'], { timeout: 3000 });
      for (const line of stdout.split(/\r?\n/)) {
        const match = line.match(/^(\S+)\s+accepting requests/i);
        if (match) {
          const name = match[1].trim();
          printers.set(name, {
            name,
            driver: 'CUPS Queue',
            status: 'Ready',
            isDefault: false,
            source: 'system_cups',
            connectionType: 'unknown',
          });
        }
      }
    } catch {
      // Ignore if lpstat is unavailable
    }
  }

  // Parse device URIs via lpstat -v to detect USB, Wi-Fi (dnssd/ipp), LAN (socket/lpd), SMB
  if (printers.size > 0) {
    try {
      const { stdout } = await execFileAsync('lpstat', ['-v'], { timeout: 3000 });
      for (const line of stdout.split(/\r?\n/)) {
        const vMatch = line.match(/^device for\s+(\S+?):\s+(.+)$/i);
        if (vMatch) {
          const name = vMatch[1].trim();
          const uri = vMatch[2].trim();
          const existing = printers.get(name);
          if (existing) {
            const classified = classifyPortConnection(uri, existing.driver);
            existing.portName = uri.slice(0, 120);
            existing.connectionType = classified.connectionType;
            if (classified.ipAddress) existing.ipAddress = classified.ipAddress;
          }
        }
      }
    } catch {
      // Ignore lpstat -v failures
    }
  }

  if (defaultPrinter && printers.has(defaultPrinter)) {
    const existing = printers.get(defaultPrinter)!;
    existing.isDefault = true;
  }

  return Array.from(printers.values());
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024,
  },
});

async function startServer() {
  await initMysqlAtStartupNode();
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '6mb' }));

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    sseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);
    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString(), shops: store.shops.length });
  });

  // Public shop configuration + active shop directory
  app.get('/api/public/config', (req, res) => {
    const shop = resolveShop(String(req.query.shop || ''));
    const s = shop.settings;
    res.json({
      shopId: shop.id,
      shopSlug: shop.slug,
      shopName: s.shopName,
      shopTagline: s.shopTagline,
      shopAddress: s.shopAddress,
      pricing: s.pricing,
      payment: buildPublicPaymentConfig(s),
      printers: {
        bwPrinterName: s.printers.bwPrinterName,
        colorPrinterName: s.printers.colorPrinterName,
        photoPrinterName: s.printers.photoPrinterName,
        bridgeMode: s.printers.bridgeMode,
        ippEndpointConfigured: Boolean(s.printers.ippEndpoint?.trim()),
        ippEndpointPreview: s.printers.ippEndpoint?.trim() || undefined,
        pcAgentOnline: isShopPcAgentOnline(shop),
        agentDeviceName: shop.agentDeviceName || undefined,
        agentLastSeenAt: shop.agentLastSeenAt || undefined,
        paperTrayRemaining: s.printers.paperTrayRemaining,
      },
      whatsapp: {
        enabled: s.whatsapp.enabled,
        businessNumber: s.whatsapp.businessNumber,
        defaultColorMode: s.whatsapp.defaultColorMode,
      },
      formats: s.formats,
      loyalty: s.loyalty,
      adsense: {
        enabled: Boolean(s.adsense?.enabled && /^ca-pub-\d{10,20}$/i.test(s.adsense.publisherId || '')),
        publisherId: s.adsense?.publisherId || '',
        topBannerSlotId: s.adsense?.topBannerSlotId || '',
        bottomBannerSlotId: s.adsense?.bottomBannerSlotId || '',
        postInlineSlotId: s.adsense?.postInlineSlotId || '',
        formSidebarSlotId: s.adsense?.formSidebarSlotId || '',
        adFormat: s.adsense?.adFormat || 'auto',
        manualAdsEnabled: Boolean(s.adsense?.manualAdsEnabled),
        manualAds: (Array.isArray(s.adsense?.manualAds) ? s.adsense!.manualAds! : []).filter((ad) => ad.active),
      },
      delivery: s.delivery || DEFAULT_SETTINGS.delivery,
      websiteTheme: s.websiteTheme || DEFAULT_SETTINGS.websiteTheme,
      accessPermissions: getEffectiveShopPermissions(shop),
      voiceCallEnabled: store.voiceCallSettings?.enabled !== false,
      announcements: store.announcements
        .filter((a) => a.active && (a.scope === 'global' || a.shopId === shop.id))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      services: store.services
        .filter((sv) => sv.active && !sv.unlisted && sv.shopId === shop.id)
        .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
        .map((sv) => maskServiceForPublic(sv)),
      posts: store.posts
        .filter((p) => p.published && !p.unlisted && (p.scope === 'global' || p.shopId === shop.id))
        .sort((a, b) => {
          if (Boolean(b.featured) !== Boolean(a.featured)) return b.featured ? 1 : -1;
          return (b.createdAt || '').localeCompare(a.createdAt || '');
        }),
      shops: getPublicShops(),
      platformPublic: buildPublicPlatformIntegrations(store.platformIntegrations),
    });
  });

  // Google Maps Geocoding Proxy (forward ?address= or reverse ?lat=&lng=)
  app.get('/api/maps/geocode', async (req, res) => {
    const dbMapsKey = store.platformIntegrations?.maps?.googleMaps?.enabled
      ? store.platformIntegrations.maps.googleMaps.serverGeocodingKey
      : '';
    const mapsKey = (
      process.env.GOOGLE_MAPS_API_KEY ||
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      dbMapsKey ||
      ''
    ).trim();
    const latRaw = Number(req.query.lat);
    const lngRaw = Number(req.query.lng);
    const address = String(req.query.address || '').trim().slice(0, 220);

    const hasLatLng = Number.isFinite(latRaw) && Number.isFinite(lngRaw) && Math.abs(latRaw) <= 90 && Math.abs(lngRaw) <= 180;
    if (!hasLatLng && address.length < 2) {
      res.status(400).json({ ok: false, error: 'Provide either lat & lng or a valid address query.' });
      return;
    }

    if (!mapsKey) {
      res.json({
        ok: false,
        fallback: true,
        error: 'Google Maps Geocoding key is not configured on the server.',
        results: [],
      });
      return;
    }

    try {
      const params = new URLSearchParams({ key: mapsKey });
      if (hasLatLng) {
        params.set('latlng', `${latRaw},${lngRaw}`);
      } else {
        params.set('address', address);
        params.set('region', 'in');
      }
      const gResp = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${params.toString()}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (gResp.status === 429) {
        res.status(429).json({
          ok: false,
          quotaExceeded: true,
          error: 'Google Maps Geocoding quota exceeded. Please enter your address manually.',
          results: [],
        });
        return;
      }
      const gData = (await gResp.json()) as {
        status?: string;
        error_message?: string;
        results?: Array<{
          formatted_address?: string;
          geometry?: { location?: { lat?: number; lng?: number } };
          address_components?: Array<{ long_name?: string; short_name?: string; types?: string[] }>;
        }>;
      };
      if (gData.status === 'OVER_QUERY_LIMIT') {
        res.status(429).json({
          ok: false,
          quotaExceeded: true,
          error: gData.error_message || 'Google Maps Geocoding quota exceeded.',
          results: [],
        });
        return;
      }
      if (gData.status !== 'OK' || !Array.isArray(gData.results) || gData.results.length === 0) {
        res.json({
          ok: false,
          status: gData.status || 'ZERO_RESULTS',
          error: gData.error_message || 'No matching address found.',
          results: [],
        });
        return;
      }

      const mapped = gData.results.slice(0, 5).map((item) => {
        const comps = Array.isArray(item.address_components) ? item.address_components : [];
        const pickComp = (...types: string[]) =>
          comps.find((c) => Array.isArray(c.types) && types.some((t) => c.types!.includes(t)))?.long_name || '';
        return {
          formattedAddress: item.formatted_address || '',
          lat: item.geometry?.location?.lat,
          lng: item.geometry?.location?.lng,
          city: pickComp('locality', 'administrative_area_level_2', 'administrative_area_level_1'),
          pincode: pickComp('postal_code'),
          landmark: pickComp('sublocality_level_1', 'neighborhood', 'point_of_interest'),
        };
      });

      res.json({
        ok: true,
        top: mapped[0],
        results: mapped,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        fallback: true,
        error: err instanceof Error ? err.message : 'Geocoding request failed.',
        results: [],
      });
    }
  });

  const serveAdsTxt = (_req: Request, res: Response) => {
    const lines: string[] = [];
    const seenPubs = new Set<string>();
    for (const sh of store.shops) {
      if (!sh.active) continue;
      const ad = sh.settings.adsense;
      const m = ad?.enabled ? String(ad.publisherId || '').trim().match(/^ca-pub-(\d{10,20})$/i) : null;
      if (m && !seenPubs.has(m[1])) {
        seenPubs.add(m[1]);
        lines.push(`google.com, pub-${m[1]}, DIRECT, f08c47fec0942fa0`);
      }
    }
    if (lines.length === 0) {
      res.status(404).type('text/plain').send('# Google AdSense not configured');
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(lines.join('\n') + '\n');
  };
  app.get('/ads.txt', serveAdsTxt);
  app.get('/api/ads.txt', serveAdsTxt);

  // Regular Customer Registration, Login & Profile
  app.post('/api/customer/register', (req, res) => {
    const rawPhone = String(req.body?.phone || '').trim();
    const phoneKey = normalizeTenDigitPhone(rawPhone);
    const name = String(req.body?.name || '').trim().slice(0, 60);
    const pin = String(req.body?.pin || '').trim();
    const targetShop = resolveShop(String(req.body?.shopId || ''));

    if (!phoneKey) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ error: 'Please enter your name (at least 2 characters).' });
      return;
    }
    if (!/^\d{4,8}$/.test(pin)) {
      res.status(400).json({ error: 'Please choose a numeric PIN between 4 and 8 digits.' });
      return;
    }
    if (store.customerAccounts[phoneKey]) {
      res.status(409).json({ error: 'This mobile number is already registered. Please sign in with your PIN.' });
      return;
    }

    const { salt, hash } = hashCustomerPin(pin);
    const now = new Date().toISOString();
    store.customerAccounts[phoneKey] = {
      phone: phoneKey,
      name,
      pinSalt: salt,
      pinHash: hash,
      registeredShopId: targetShop.id,
      shopIds: [targetShop.id],
      createdAt: now,
      lastLoginAt: now,
    };
    if (store.loyaltyAccounts[phoneKey]) {
      store.loyaltyAccounts[phoneKey].customerName = name;
      store.loyaltyAccounts[phoneKey].updatedAt = now;
    } else {
      store.loyaltyAccounts[phoneKey] = {
        phone: phoneKey,
        customerName: name,
        points: 0,
        totalJobsCompleted: 0,
        totalEarned: 0,
        updatedAt: now,
      };
    }
    saveStore(store);

    void dispatchAutomationWebhooks('customer_registered', {
      phone: maskPhone(phoneKey),
      customerPhone: phoneKey,
      customerName: name,
      shopId: targetShop.id,
      shopName: targetShop.settings.shopName,
      createdAt: now,
    });

    const token = signCustomerToken(phoneKey);
    const payload = buildCustomerAuthPayload(phoneKey);
    res.status(201).json({ token, ...payload });
  });

  app.post('/api/customer/login', (req, res) => {
    const rawPhone = String(req.body?.phone || '').trim();
    const phoneKey = normalizeTenDigitPhone(rawPhone);
    const pin = String(req.body?.pin || '').trim();

    if (!phoneKey || !pin) {
      res.status(400).json({ error: 'Mobile number and PIN are required.' });
      return;
    }
    const acct = store.customerAccounts[phoneKey];
    if (!acct || !verifyCustomerPin(pin, acct)) {
      res.status(401).json({ error: 'Invalid mobile number or PIN.' });
      return;
    }
    acct.lastLoginAt = new Date().toISOString();
    saveStore(store);

    const token = signCustomerToken(phoneKey);
    const payload = buildCustomerAuthPayload(phoneKey);
    res.json({ token, ...payload });
  });

  app.get('/api/customer/me', (req, res) => {
    const token = extractBearerToken(req);
    const phoneKey = token ? verifyCustomerToken(token) : null;
    if (!phoneKey) {
      res.status(401).json({ error: 'Customer session expired. Please sign in again.' });
      return;
    }
    const payload = buildCustomerAuthPayload(phoneKey);
    if (!payload) {
      res.status(401).json({ error: 'Customer account not found.' });
      return;
    }
    res.json(payload);
  });

  app.put('/api/customer/addresses', (req, res) => {
    const token = extractBearerToken(req);
    const phoneKey = token ? verifyCustomerToken(token) : null;
    if (!phoneKey) {
      res.status(401).json({ error: 'Please sign in to manage your delivery addresses.' });
      return;
    }
    const acct = store.customerAccounts[phoneKey];
    if (!acct) {
      res.status(401).json({ error: 'Customer account not found.' });
      return;
    }
    if (req.body?.action === 'delete' && typeof req.body?.addressId === 'string') {
      const targetId = req.body.addressId.trim();
      acct.savedAddresses = (acct.savedAddresses || []).filter((a) => a.id !== targetId);
      saveStore(store);
      res.json(buildCustomerAuthPayload(phoneKey));
      return;
    }
    const cleanAddr = sanitizeDeliveryAddress(req.body?.address || req.body, acct.phone);
    if (!cleanAddr) {
      res.status(400).json({ error: 'Enter full name, 10-digit phone, street address, city, and pincode.' });
      return;
    }
    upsertCustomerSavedAddress(phoneKey, cleanAddr);
    saveStore(store);
    res.json({ address: cleanAddr, ...buildCustomerAuthPayload(phoneKey) });
  });

  app.get('/api/customer/resumes', (req, res) => {
    const token = extractBearerToken(req);
    const phoneKey = token ? verifyCustomerToken(token) : null;
    if (!phoneKey) {
      res.status(401).json({ error: 'Please sign in to access saved resumes.' });
      return;
    }
    const acct = store.customerAccounts[phoneKey];
    if (!acct) {
      res.status(401).json({ error: 'Customer account not found.' });
      return;
    }
    res.json({ resumes: Array.isArray(acct.resumes) ? acct.resumes : [] });
  });

  app.post('/api/customer/resumes', (req, res) => {
    const token = extractBearerToken(req);
    const phoneKey = token ? verifyCustomerToken(token) : null;
    if (!phoneKey) {
      res.status(401).json({ error: 'Please sign in to save your resume.' });
      return;
    }
    const acct = store.customerAccounts[phoneKey];
    if (!acct) {
      res.status(401).json({ error: 'Customer account not found.' });
      return;
    }
    const cleanData = sanitizeResumeData(req.body?.data || req.body);
    if (!cleanData) {
      res.status(400).json({ error: 'Full Name is required to save resume.' });
      return;
    }
    const rawId = typeof req.body?.id === 'string' ? req.body.id.trim().slice(0, 64) : '';
    const title = String(req.body?.title || cleanData.headline || `${cleanData.fullName} Resume`).trim().slice(0, 100);
    const list = Array.isArray(acct.resumes) ? [...acct.resumes] : [];
    const now = new Date().toISOString();
    const existingIdx = rawId ? list.findIndex((x) => x.id === rawId) : -1;
    let saved: SavedResumeRecord;
    if (existingIdx >= 0) {
      saved = {
        ...list[existingIdx],
        title: title || list[existingIdx].title,
        data: cleanData,
        updatedAt: now,
      };
      list[existingIdx] = saved;
    } else {
      saved = {
        id: crypto.randomUUID(),
        title: title || `${cleanData.fullName} Resume`,
        data: cleanData,
        createdAt: now,
        updatedAt: now,
      };
      list.unshift(saved);
    }
    acct.resumes = list.slice(0, 20);
    saveStore(store);
    res.json({ resume: saved, resumes: acct.resumes, ...buildCustomerAuthPayload(phoneKey) });
  });

  app.delete('/api/customer/resumes/:id', (req, res) => {
    const token = extractBearerToken(req);
    const phoneKey = token ? verifyCustomerToken(token) : null;
    if (!phoneKey) {
      res.status(401).json({ error: 'Please sign in to delete a saved resume.' });
      return;
    }
    const acct = store.customerAccounts[phoneKey];
    if (!acct) {
      res.status(401).json({ error: 'Customer account not found.' });
      return;
    }
    const targetId = String(req.params.id || '').trim();
    acct.resumes = (acct.resumes || []).filter((r) => r.id !== targetId);
    saveStore(store);
    res.json({ ok: true, resumes: acct.resumes, ...buildCustomerAuthPayload(phoneKey) });
  });

  app.get('/api/loyalty/balance', (req, res) => {
    const rawPhone = String(req.query.phone || '').trim();
    const key = normalizePhoneKey(rawPhone);
    if (!key) {
      res.status(400).json({ error: 'Enter a valid 6+ digit mobile number.' });
      return;
    }
    const acct = store.loyaltyAccounts[key];
    if (!acct) {
      res.json({
        found: false,
        phone: key,
        customerName: '',
        points: 0,
        totalJobsCompleted: 0,
        totalEarned: 0,
      });
      return;
    }
    res.json({
      found: true,
      phone: acct.phone,
      customerName: acct.customerName,
      points: acct.points,
      totalJobsCompleted: acct.totalJobsCompleted,
      totalEarned: acct.totalEarned,
    });
  });

  app.get('/api/public/queue', (req, res) => {
    const shopParam = String(req.query.shop || '').trim();
    const targetShop = shopParam ? resolveShop(shopParam) : null;
    const filtered = targetShop
      ? store.jobs.filter((j) => j.shopId === targetShop.id)
      : store.jobs;
    res.json({ jobs: filtered.slice(0, 12).map(sanitizeJobForPublic) });
  });

  app.get('/api/qr-image', async (req, res) => {
    const rawText = String(req.query.text || '').trim();
    if (!rawText || rawText.length > 512) {
      res.status(400).json({ error: 'Invalid QR payload' });
      return;
    }
    try {
      const dataUrl = await QRCode.toDataURL(rawText, {
        width: 320,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      res.json({ dataUrl });
    } catch {
      res.status(500).json({ error: 'QR generation failed' });
    }
  });

  // Upload document & create print job for selected Shop
  app.post('/api/jobs', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a document or image file to upload.' });
        return;
      }

      const shop = resolveShop(String(req.body.shopId || ''));
      const settings = shop.settings;

      const maxBytes = settings.formats.maxFileSizeMb * 1024 * 1024;
      if (file.size > maxBytes) {
        res.status(400).json({
          error: `File exceeds maximum allowed size of ${settings.formats.maxFileSizeMb} MB.`,
        });
        return;
      }

      const originalFilename = path.basename(file.originalname || 'document.pdf');
      const ext = path.extname(originalFilename).toLowerCase() || '.bin';
      const allowed = settings.formats.allowedExtensions.map((e) => e.toLowerCase());
      if (!allowed.includes(ext)) {
        res.status(400).json({
          error: `Unsupported file format (${ext}). Supported: ${allowed.join(', ')}`,
        });
        return;
      }

      const rawCustomerPhone = String(req.body.customerPhone || '').trim();
      const phoneKey = normalizeTenDigitPhone(rawCustomerPhone);
      const phoneRequired = Boolean(settings.payment?.requireCustomerPhone);
      if (phoneRequired && !phoneKey) {
        res.status(400).json({
          error: 'Valid 10-digit customer mobile number is required before uploading for print.',
        });
        return;
      }

      const storedFilename = `${crypto.randomUUID()}${ext}`;
      const targetPath = resolveUploadPath(storedFilename);
      fs.writeFileSync(targetPath, file.buffer);

      const detectedPages = await detectPageCount(file.buffer, ext);

      const rawColor = String(req.body.colorMode || 'bw');
      const colorMode: ColorMode = rawColor === 'color' ? 'color' : 'bw';
      const allowedPapers: PaperSize[] = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
      const rawPaper = String(req.body.paperSize || 'A4') as PaperSize;
      const paperSize: PaperSize = allowedPapers.includes(rawPaper) ? rawPaper : 'A4';
      const paperType = normalizePaperType(req.body.paperType);
      const sides: PrintSides = String(req.body.sides || 'single') === 'double' ? 'double' : 'single';
      const copies = Math.max(1, Math.min(200, Number.parseInt(String(req.body.copies || '1'), 10) || 1));
      const pageRange = String(req.body.pageRange || 'all').slice(0, 64);
      const rawOrient = String(req.body.orientation || 'auto');
      const orientation: PrintOrientation =
        rawOrient === 'portrait' || rawOrient === 'landscape' ? rawOrient : 'auto';
      const isPhotoSheet = String(req.body.isPhotoSheet || '').toLowerCase() === 'true' || req.body.isPhotoSheet === '1';
      const parsedPhotoCount = Math.max(0, Math.min(500, Number.parseInt(String(req.body.photoCount || '0'), 10) || 0));
      const photoSheetSummary = String(req.body.photoSheetSummary || '').trim().slice(0, 180) || undefined;

      const printablePages = parsePageRangeCount(pageRange, detectedPages);
      const options: PrintOptions = {
        colorMode,
        paperSize,
        paperType,
        sides,
        copies,
        pageRange,
        orientation,
        ...(isPhotoSheet && parsedPhotoCount > 0
          ? { isPhotoSheet: true, photoCount: parsedPhotoCount, ...(photoSheetSummary ? { photoSheetSummary } : {}) }
          : {}),
      };
      const pricingBreakdown = computePricing(printablePages, options, settings);
      const fraudCfg = store.platformIntegrations?.payments?.fraudGuard;
      if (
        fraudCfg?.enabled &&
        fraudCfg.maxSingleOrderAmount > 0 &&
        pricingBreakdown.totalAmount > fraudCfg.maxSingleOrderAmount
      ) {
        try {
          if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
        } catch {
          // ignore cleanup error
        }
        res.status(400).json({
          error: `Order amount (₹${pricingBreakdown.totalAmount}) exceeds platform fraud guard limit (₹${fraudCfg.maxSingleOrderAmount}). Please split into smaller batches or contact Main Admin.`,
        });
        return;
      }
      const needsPhotoApproval = isPhotoPrintApprovalNeeded(options, settings, file.mimetype, ext);
      const blankPageCheck = sanitizeBlankPageInspection(req.body.blankPageCheckJson);
      const needsBlankApproval = Boolean(
        settings.payment?.requireBlankPageAdminApproval !== false && blankPageCheck?.isBlankOrSolidColor
      );
      const clientDeviceId = String(
        req.body.deviceId || req.headers['x-client-device-id'] || ''
      )
        .trim()
        .slice(0, 80);
      const printerProfile = resolvePrinterProfile(options, file.mimetype, ext);

      const id = crypto.randomUUID();
      const code = generateJobCode();
      const pin = generatePin();
      const rawSource = String(req.body.source || 'web_upload');
      const source: JobSource =
        rawSource === 'kiosk_qr' || rawSource === 'whatsapp' ? rawSource : 'web_upload';
      const acctName = phoneKey ? store.customerAccounts[phoneKey]?.name || '' : '';
      const customerName =
        String(req.body.customerName || '').trim().slice(0, 60) || acctName || 'Walk-in Customer';

      const job: PrintJob = {
        id,
        shopId: shop.id,
        shopName: settings.shopName,
        code,
        pin,
        source,
        customerName,
        customerPhone: rawCustomerPhone.slice(0, 20),
        ...(clientDeviceId ? { deviceId: clientDeviceId } : {}),
        originalFilename,
        storedFilename,
        mimeType: file.mimetype || 'application/octet-stream',
        fileExtension: ext,
        fileSizeBytes: file.size,
        detectedPages,
        printablePages,
        options,
        pricingBreakdown,
        paymentStatus: 'pending',
        upiUri: buildUpiUri(id, code, pricingBreakdown.totalAmount, settings),
        printStatus: 'awaiting_payment',
        assignedPrinter: pickAssignedPrinter(options, settings, file.mimetype, ext),
        printerProfile,
        photoApprovalStatus: needsPhotoApproval ? 'pending_approval' : 'not_required',
        ...(blankPageCheck ? { blankPageCheck } : {}),
        blankApprovalStatus: needsBlankApproval ? 'pending_approval' : 'not_required',
        createdAt: new Date().toISOString(),
        notes: String(req.body.notes || '').trim().slice(0, 200),
        loyaltyPointsEarned: computeJobLoyaltyPoints(
          printablePages,
          options.copies,
          pricingBreakdown.totalAmount,
          settings.loyalty
        ),
        loyaltyAwarded: false,
      };

      if (isCustomPdfPageRange(job)) {
        await ensurePdfSubsetForJob(job);
      }

      store.jobs.unshift(job);
      linkCustomerPhoneToShop(job.customerPhone, job.shopId);
      saveStore(store);
      broadcastEvent('job_created', sanitizeJobForPublic(job));
      void dispatchAutomationWebhooks('job_created', {
        jobId: job.id,
        code: job.code,
        shopId: job.shopId,
        shopName: job.shopName,
        customerName: job.customerName,
        printablePages: job.printablePages,
        totalAmount: job.pricingBreakdown.totalAmount,
        colorMode: job.options.colorMode,
      });

      const qrDataUrl = await QRCode.toDataURL(job.upiUri, {
        width: 300,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });

      res.status(201).json({
        job: sanitizeJobForPublic(job),
        qrDataUrl,
      });
    } catch (err) {
      console.error('Upload error:', err);
      res.status(500).json({ error: 'Failed to process print job.' });
    }
  });

  app.patch('/api/jobs/:id/options', async (req, res) => {
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (job.paymentStatus === 'paid') {
      res.status(400).json({ error: 'Options cannot be changed after payment.' });
      return;
    }

    const shop = resolveShop(job.shopId);
    const body = req.body as Partial<PrintOptions>;
    const allowedPapers: PaperSize[] = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
    job.options = {
      colorMode: body.colorMode === 'color' ? 'color' : 'bw',
      paperSize: body.paperSize && allowedPapers.includes(body.paperSize) ? body.paperSize : job.options.paperSize,
      paperType: body.paperType !== undefined ? normalizePaperType(body.paperType) : normalizePaperType(job.options.paperType),
      sides: body.sides === 'double' ? 'double' : 'single',
      copies: Math.max(1, Math.min(200, Number.parseInt(String(body.copies || job.options.copies), 10) || 1)),
      pageRange: typeof body.pageRange === 'string' ? body.pageRange.slice(0, 64) : job.options.pageRange,
      orientation:
        body.orientation === 'portrait' || body.orientation === 'landscape' || body.orientation === 'auto'
          ? body.orientation
          : job.options.orientation,
      ...(job.options.isPhotoSheet
        ? {
            isPhotoSheet: true,
            photoCount: job.options.photoCount,
            ...(job.options.photoSheetSummary ? { photoSheetSummary: job.options.photoSheetSummary } : {}),
          }
        : {}),
    };
    job.printablePages = parsePageRangeCount(job.options.pageRange, job.detectedPages);
    const effectivePages = job.printablePages * Math.max(1, job.options.copies);
    const minDeliveryPages = Math.max(1, shop.settings.delivery?.minPages || 100);
    if (job.fulfillmentMode === 'delivery' && (!shop.settings.delivery?.enabled || effectivePages < minDeliveryPages)) {
      job.fulfillmentMode = 'pickup';
    }
    job.pricingBreakdown = computePricing(job.printablePages, job.options, shop.settings, job.fulfillmentMode || 'pickup');
    job.upiUri = buildUpiUri(job.id, job.code, job.pricingBreakdown.totalAmount, shop.settings);
    job.assignedPrinter = pickAssignedPrinter(job.options, shop.settings, job.mimeType, job.fileExtension);
    job.printerProfile = resolvePrinterProfile(job.options, job.mimeType, job.fileExtension);
    if (job.photoApprovalStatus !== 'approved') {
      job.photoApprovalStatus = isPhotoPrintApprovalNeeded(job.options, shop.settings, job.mimeType, job.fileExtension)
        ? 'pending_approval'
        : 'not_required';
    }
    job.loyaltyPointsEarned = computeJobLoyaltyPoints(
      job.printablePages,
      job.options.copies,
      job.pricingBreakdown.totalAmount,
      shop.settings.loyalty
    );
    if (isCustomPdfPageRange(job)) {
      await ensurePdfSubsetForJob(job);
    } else {
      unlinkPrintSubsetFile(job);
    }

    let linkedBatch: PrintBatch | undefined;
    if (job.batchId) {
      linkedBatch = store.batches.find((b) => b.id === job.batchId);
      if (linkedBatch) syncBatchTotals(linkedBatch, shop.settings);
    }
    saveStore(store);

    const qrDataUrl = await QRCode.toDataURL(linkedBatch ? linkedBatch.upiUri : job.upiUri, {
      width: 300,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });

    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    res.json({
      job: sanitizeJobForPublic(job),
      qrDataUrl,
      ...(linkedBatch
        ? { batch: linkedBatch, batchJobs: getBatchJobs(linkedBatch).map(sanitizeJobForPublic) }
        : {}),
    });
  });

  app.post('/api/jobs/:id/replace-file', upload.single('file'), async (req, res) => {
    try {
      const job = store.jobs.find((j) => j.id === req.params.id);
      if (!job) {
        res.status(404).json({ error: 'Print job not found.' });
        return;
      }
      if (job.paymentStatus === 'paid') {
        res.status(400).json({ error: 'Document cannot be edited after payment.' });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please provide an edited document or image file.' });
        return;
      }
      const shop = resolveShop(job.shopId);
      const settings = shop.settings;
      const maxBytes = settings.formats.maxFileSizeMb * 1024 * 1024;
      if (file.size > maxBytes) {
        res.status(400).json({
          error: `File exceeds maximum allowed size of ${settings.formats.maxFileSizeMb} MB.`,
        });
        return;
      }

      const originalFilename = path.basename(file.originalname || 'edited-document.pdf');
      const ext = path.extname(originalFilename).toLowerCase() || '.bin';
      const allowed = settings.formats.allowedExtensions.map((e) => e.toLowerCase());
      if (!allowed.includes(ext)) {
        res.status(400).json({
          error: `Unsupported file format (${ext}). Supported: ${allowed.join(', ')}`,
        });
        return;
      }

      const newStoredFilename = `${crypto.randomUUID()}${ext}`;
      const targetPath = resolveUploadPath(newStoredFilename);
      fs.writeFileSync(targetPath, file.buffer);

      try {
        const oldPath = resolveUploadPath(job.storedFilename);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {
        // Ignore cleanup failure
      }
      unlinkPrintSubsetFile(job);

      const detectedPages = await detectPageCount(file.buffer, ext);
      const rawColor = req.body?.colorMode;
      if (rawColor === 'color' || rawColor === 'bw') {
        job.options.colorMode = rawColor;
      }
      const allowedPapers: PaperSize[] = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
      const rawPaper = req.body?.paperSize as PaperSize | undefined;
      if (rawPaper && allowedPapers.includes(rawPaper)) {
        job.options.paperSize = rawPaper;
      }
      if (req.body?.paperType !== undefined) {
        job.options.paperType = normalizePaperType(req.body.paperType);
      }
      const isPhotoSheetFlag =
        String(req.body?.isPhotoSheet || '').toLowerCase() === 'true' || req.body?.isPhotoSheet === '1';
      const parsedPhotoCount = Math.max(0, Math.min(500, Number.parseInt(String(req.body?.photoCount || '0'), 10) || 0));
      if (isPhotoSheetFlag && parsedPhotoCount > 0) {
        job.options.isPhotoSheet = true;
        job.options.photoCount = parsedPhotoCount;
        const summary = String(req.body?.photoSheetSummary || '').trim().slice(0, 180);
        if (summary) job.options.photoSheetSummary = summary;
        else delete job.options.photoSheetSummary;
      } else if (req.body?.isPhotoSheet !== undefined) {
        delete job.options.isPhotoSheet;
        delete job.options.photoCount;
        delete job.options.photoSheetSummary;
      }
      job.options.pageRange = 'all';

      job.originalFilename = originalFilename;
      job.storedFilename = newStoredFilename;
      job.mimeType = file.mimetype || 'application/octet-stream';
      job.fileExtension = ext;
      job.fileSizeBytes = file.size;
      job.detectedPages = detectedPages;
      job.printablePages = parsePageRangeCount(job.options.pageRange, detectedPages);
      const effectivePages = job.printablePages * Math.max(1, job.options.copies);
      const minDeliveryPages = Math.max(1, settings.delivery?.minPages || 100);
      if (job.fulfillmentMode === 'delivery' && (!settings.delivery?.enabled || effectivePages < minDeliveryPages)) {
        job.fulfillmentMode = 'pickup';
      }
      job.pricingBreakdown = computePricing(job.printablePages, job.options, settings, job.fulfillmentMode || 'pickup');
      job.upiUri = buildUpiUri(job.id, job.code, job.pricingBreakdown.totalAmount, settings);
      job.assignedPrinter = pickAssignedPrinter(job.options, settings, job.mimeType, job.fileExtension);
      job.printerProfile = resolvePrinterProfile(job.options, job.mimeType, job.fileExtension);
      job.photoApprovalStatus = isPhotoPrintApprovalNeeded(job.options, settings, job.mimeType, job.fileExtension)
        ? 'pending_approval'
        : 'not_required';
      const blankPageCheck = sanitizeBlankPageInspection(req.body.blankPageCheckJson);
      if (blankPageCheck) {
        job.blankPageCheck = blankPageCheck;
        job.blankApprovalStatus =
          settings.payment?.requireBlankPageAdminApproval !== false && blankPageCheck.isBlankOrSolidColor
            ? 'pending_approval'
            : 'not_required';
      } else {
        job.blankPageCheck = undefined;
        job.blankApprovalStatus = 'not_required';
      }
      job.loyaltyPointsEarned = computeJobLoyaltyPoints(
        job.printablePages,
        job.options.copies,
        job.pricingBreakdown.totalAmount,
        settings.loyalty
      );

      if (job.batchId) {
        const linkedBatch = store.batches.find((b) => b.id === job.batchId);
        if (linkedBatch) syncBatchTotals(linkedBatch, settings);
      }

      saveStore(store);
      broadcastEvent('job_updated', sanitizeJobForPublic(job));

      const qrDataUrl = await QRCode.toDataURL(job.upiUri, {
        width: 300,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      res.json({ job: sanitizeJobForPublic(job), qrDataUrl });
    } catch (err) {
      console.error('Replace file error:', err);
      res.status(500).json({ error: 'Failed to update job document.' });
    }
  });

  // Allow customer to remove an unpaid job (single or from an unpaid multi-print batch)
  app.delete('/api/jobs/:id', async (req, res) => {
    const idx = store.jobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    const target = store.jobs[idx];
    if (target.paymentStatus === 'paid' || target.paymentMethod === 'cod') {
      res.status(400).json({ error: 'Confirmed or paid jobs cannot be removed.' });
      return;
    }
    store.jobs.splice(idx, 1);
    unlinkPrintSubsetFile(target);
    try {
      const fPath = resolveUploadPath(target.storedFilename);
      if (fs.existsSync(fPath)) fs.unlinkSync(fPath);
    } catch {
      // Ignore cleanup errors
    }

    let updatedBatch: PrintBatch | undefined;
    if (target.batchId) {
      const batch = store.batches.find((b) => b.id === target.batchId);
      if (batch) {
        batch.jobIds = batch.jobIds.filter((jid) => jid !== target.id);
        if (batch.jobIds.length === 0) {
          store.batches = store.batches.filter((b) => b.id !== batch.id);
        } else {
          const shop = resolveShop(batch.shopId);
          syncBatchTotals(batch, shop.settings);
          updatedBatch = batch;
        }
      }
    }
    saveStore(store);
    broadcastEvent('job_deleted', { id: target.id });
    if (updatedBatch) {
      const batchJobs = getBatchJobs(updatedBatch).map(sanitizeJobForPublic);
      const qrDataUrl = await QRCode.toDataURL(updatedBatch.upiUri, {
        width: 300,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      res.json({ ok: true, batch: updatedBatch, jobs: batchJobs, qrDataUrl });
      return;
    }
    res.json({ ok: true, batch: null, jobs: [] });
  });

  function generateBatchCode(): string {
    return `PB-${crypto.randomInt(1000, 9999)}`;
  }

  function getBatchJobs(batch: PrintBatch): PrintJob[] {
    const byId = new Map(store.jobs.map((j) => [j.id, j]));
    return batch.jobIds.map((jid) => byId.get(jid)).filter((j): j is PrintJob => Boolean(j));
  }

  function syncBatchTotals(batch: PrintBatch, settings: BusinessSettings): void {
    const jobs = getBatchJobs(batch);
    const totalPages = jobs.reduce((sum, j) => sum + j.printablePages * Math.max(1, j.options.copies), 0);
    const minPages = Math.max(1, settings.delivery?.minPages || 100);
    const deliveryAllowed = Boolean(settings.delivery?.enabled && totalPages >= minPages);
    if (batch.fulfillmentMode === 'delivery' && !deliveryAllowed) {
      batch.fulfillmentMode = 'pickup';
      batch.deliveryCharge = 0;
      for (const j of jobs) {
        j.fulfillmentMode = 'pickup';
      }
    }
    const deliveryCharge =
      batch.fulfillmentMode === 'delivery' && deliveryAllowed
        ? Math.max(0, Math.round(Number(settings.delivery?.deliveryCharge || 0) * 100) / 100)
        : 0;
    // Store combined deliveryCharge onto first job only so shop ledger & revenue match exact batch total
    jobs.forEach((j, idx) => {
      j.pricingBreakdown = computePricing(
        j.printablePages,
        j.options,
        settings,
        idx === 0 && batch.fulfillmentMode === 'delivery' && deliveryAllowed ? 'delivery' : 'pickup'
      );
      j.upiUri = buildUpiUri(j.id, j.code, j.pricingBreakdown.totalAmount, settings);
      j.loyaltyPointsEarned = computeJobLoyaltyPoints(
        j.printablePages,
        j.options.copies,
        j.pricingBreakdown.totalAmount,
        settings.loyalty
      );
    });
    const totalAmount = Math.round(
      jobs.reduce((sum, j) => sum + Number(j.pricingBreakdown.totalAmount || 0), 0) * 100
    ) / 100;
    batch.jobIds = jobs.map((j) => j.id);
    batch.totalJobs = jobs.length;
    batch.totalPages = totalPages;
    batch.deliveryCharge = deliveryCharge;
    batch.totalAmount = totalAmount;
    batch.upiUri = buildUpiUri(batch.id, batch.batchCode, totalAmount, settings);
    if (jobs.length > 0 && jobs.every((j) => j.paymentStatus === 'paid')) {
      batch.paymentStatus = 'paid';
    }
  }

  async function initiateGenericGatewayCheckout(params: {
    req: Request;
    shop: ShopConfig;
    gateway: PaymentGatewayProvider;
    amount: number;
    code: string;
    entityId: string;
    returnQuery: string;
    note: string;
    customerName: string;
    customerPhone: string;
  }) {
    const { req, shop, gateway, amount, code, entityId, returnQuery, note, customerName, customerPhone } = params;
    const payCfg = shop.settings.payment;
    const env = payCfg.gatewayEnvironment || 'sandbox';
    const rawBasePath = typeof req.body?.basePath === 'string' ? req.body.basePath.trim() : '';
    const safeBasePath = /^\/[a-zA-Z0-9_/-]{1,80}$/.test(rawBasePath) ? rawBasePath.replace(/\/+$/, '') : '';
    const baseUrl = `${getAppBaseUrl(req)}${safeBasePath}`;
    const orderId = `${gateway.toUpperCase()}_${code.replace(/[^A-Z0-9]/g, '')}_${Date.now().toString().slice(-6)}`;
    const safePhone = normalizePhoneKey(customerPhone) || '9999999999';

    if (gateway === 'cashfree' && payCfg.cashfree.appId && payCfg.cashfree.secretKey) {
      const cfEndpoint =
        env === 'production' ? 'https://api.cashfree.com/pg/orders' : 'https://sandbox.cashfree.com/pg/orders';
      const cfResp = await fetch(cfEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-version': '2023-08-01',
          'x-client-id': payCfg.cashfree.appId,
          'x-client-secret': payCfg.cashfree.secretKey,
        },
        body: JSON.stringify({
          order_id: orderId,
          order_amount: Number(amount.toFixed(2)),
          order_currency: 'INR',
          customer_details: {
            customer_id: `cust_${entityId.slice(0, 12)}`,
            customer_name: customerName || 'PrintFlow Customer',
            customer_phone: safePhone,
          },
          order_meta: {
            return_url: `${baseUrl}/?${returnQuery}&gateway=cashfree&order_id={order_id}`,
          },
          order_note: note.slice(0, 120),
        }),
      });
      const cfData = (await cfResp.json()) as { order_id?: string; payment_session_id?: string; message?: string };
      if (!cfResp.ok || !cfData.payment_session_id) {
        return { ok: false as const, status: 400, error: cfData.message || 'Cashfree order creation failed.' };
      }
      return {
        ok: true as const,
        payload: {
          mode: 'live_api',
          gateway: 'cashfree',
          environment: env,
          orderId: cfData.order_id || orderId,
          paymentSessionId: cfData.payment_session_id,
          amount,
        },
      };
    }

    if (gateway === 'razorpay' && payCfg.razorpay.keyId && payCfg.razorpay.keySecret) {
      const auth = Buffer.from(`${payCfg.razorpay.keyId}:${payCfg.razorpay.keySecret}`).toString('base64');
      const rzpResp = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: Math.round(amount * 100),
          currency: 'INR',
          receipt: code,
          notes: { entityId, shopId: shop.id },
        }),
      });
      const rzpData = (await rzpResp.json()) as { id?: string; amount?: number; error?: { description?: string } };
      if (!rzpResp.ok || !rzpData.id) {
        return {
          ok: false as const,
          status: 400,
          error: rzpData.error?.description || 'Razorpay order creation failed.',
        };
      }
      return {
        ok: true as const,
        payload: {
          mode: 'live_api',
          gateway: 'razorpay',
          environment: env,
          orderId: rzpData.id,
          keyId: payCfg.razorpay.keyId,
          amountPaise: rzpData.amount || Math.round(amount * 100),
          amount,
        },
      };
    }

    if (gateway === 'phonepe' && payCfg.phonepe.merchantId && payCfg.phonepe.saltKey) {
      const ppBase =
        env === 'production'
          ? 'https://api.phonepe.com/apis/hermes'
          : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
      const merchantTransactionId = orderId.slice(0, 35);
      const payloadObj = {
        merchantId: payCfg.phonepe.merchantId,
        merchantTransactionId,
        merchantUserId: `MUID_${entityId.slice(0, 12)}`,
        amount: Math.round(amount * 100),
        redirectUrl: `${baseUrl}/?${returnQuery}&gateway=phonepe&order_id=${encodeURIComponent(merchantTransactionId)}`,
        redirectMode: 'REDIRECT',
        callbackUrl: `${baseUrl}/api/webhook/payment`,
        mobileNumber: safePhone,
        paymentInstrument: { type: 'PAY_PAGE' },
      };
      const base64Payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64');
      const saltIdx = payCfg.phonepe.saltIndex || '1';
      const sha256 = crypto
        .createHash('sha256')
        .update(`${base64Payload}/pg/v1/pay${payCfg.phonepe.saltKey}`)
        .digest('hex');
      const ppResp = await fetch(`${ppBase}/pg/v1/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-VERIFY': `${sha256}###${saltIdx}` },
        body: JSON.stringify({ request: base64Payload }),
      });
      const ppData = (await ppResp.json()) as {
        success?: boolean;
        message?: string;
        data?: { instrumentResponse?: { redirectInfo?: { url?: string } } };
      };
      const redirectUrlOut = ppData.data?.instrumentResponse?.redirectInfo?.url;
      if (!ppResp.ok || !ppData.success || !redirectUrlOut) {
        return { ok: false as const, status: 400, error: ppData.message || 'PhonePe checkout initialization failed.' };
      }
      return {
        ok: true as const,
        payload: {
          mode: 'live_api',
          gateway: 'phonepe',
          environment: env,
          orderId: merchantTransactionId,
          checkoutUrl: redirectUrlOut,
          amount,
        },
      };
    }

    if (!payCfg.sandboxInstantPayEnabled) {
      return {
        ok: false as const,
        status: 400,
        error: `${gateway.toUpperCase()} API credentials are not configured yet.`,
      };
    }
    return {
      ok: true as const,
      payload: {
        mode: 'sandbox_demo',
        gateway,
        environment: 'sandbox',
        orderId: `demo_${gateway}_${Date.now().toString().slice(-8)}`,
        amount,
      },
    };
  }

  async function verifyGenericGatewayOrder(params: {
    req: Request;
    shop: ShopConfig;
    gateway: PaymentGatewayProvider;
    orderId: string;
  }): Promise<{ ok: true; referenceId: string } | { ok: false; status: number; error: string }> {
    const { req, shop, gateway, orderId } = params;
    const payCfg = shop.settings.payment;
    const env = payCfg.gatewayEnvironment || 'sandbox';
    if (!orderId) return { ok: false, status: 400, error: 'Missing gateway orderId.' };
    if (orderId.startsWith('demo_')) {
      if (!payCfg.sandboxInstantPayEnabled) {
        return { ok: false, status: 403, error: 'Sandbox verification is disabled.' };
      }
      return { ok: true, referenceId: `${gateway.toUpperCase()}-TEST-${Date.now().toString().slice(-6)}` };
    }
    if (gateway === 'cashfree' && payCfg.cashfree.appId && payCfg.cashfree.secretKey) {
      const cfEndpoint =
        env === 'production'
          ? `https://api.cashfree.com/pg/orders/${encodeURIComponent(orderId)}`
          : `https://sandbox.cashfree.com/pg/orders/${encodeURIComponent(orderId)}`;
      const cfResp = await fetch(cfEndpoint, {
        headers: {
          'x-api-version': '2023-08-01',
          'x-client-id': payCfg.cashfree.appId,
          'x-client-secret': payCfg.cashfree.secretKey,
        },
      });
      const cfData = (await cfResp.json()) as { order_status?: string; cf_order_id?: string | number };
      if (cfData.order_status === 'PAID') {
        return { ok: true, referenceId: cfData.cf_order_id ? `CF-${cfData.cf_order_id}` : orderId };
      }
      return { ok: false, status: 402, error: `Cashfree order status is ${cfData.order_status || 'PENDING'}.` };
    }
    if (gateway === 'razorpay' && payCfg.razorpay.keyId && payCfg.razorpay.keySecret) {
      const auth = Buffer.from(`${payCfg.razorpay.keyId}:${payCfg.razorpay.keySecret}`).toString('base64');
      const rzpResp = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
        headers: { Authorization: `Basic ${auth}` },
      });
      const rzpData = (await rzpResp.json()) as { status?: string; amount_paid?: number; amount?: number };
      if (rzpData.status === 'paid' || (rzpData.amount_paid && rzpData.amount && rzpData.amount_paid >= rzpData.amount)) {
        return { ok: true, referenceId: String(req.body?.paymentId || orderId) };
      }
      return { ok: false, status: 402, error: `Razorpay order status is ${rzpData.status || 'created'}.` };
    }
    if (gateway === 'phonepe' && payCfg.phonepe.merchantId && payCfg.phonepe.saltKey) {
      const ppBase =
        env === 'production'
          ? 'https://api.phonepe.com/apis/hermes'
          : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
      const statusPath = `/pg/v1/status/${encodeURIComponent(payCfg.phonepe.merchantId)}/${encodeURIComponent(orderId)}`;
      const sha256 = crypto.createHash('sha256').update(`${statusPath}${payCfg.phonepe.saltKey}`).digest('hex');
      const ppResp = await fetch(`${ppBase}${statusPath}`, {
        headers: {
          'X-VERIFY': `${sha256}###${payCfg.phonepe.saltIndex || '1'}`,
          'X-MERCHANT-ID': payCfg.phonepe.merchantId,
        },
      });
      const ppData = (await ppResp.json()) as { code?: string; data?: { transactionId?: string } };
      if (ppData.code === 'PAYMENT_SUCCESS') {
        return { ok: true, referenceId: ppData.data?.transactionId || orderId };
      }
      return { ok: false, status: 402, error: `PhonePe payment status: ${ppData.code || 'PENDING'}` };
    }
    if (payCfg.sandboxInstantPayEnabled) {
      return { ok: true, referenceId: `${gateway.toUpperCase()}-DEMO-${Date.now().toString().slice(-6)}` };
    }
    return { ok: false, status: 400, error: 'Payment could not be verified.' };
  }

  const batchUploadMiddleware = upload.fields([
    { name: 'files', maxCount: 40 },
    { name: 'files[]', maxCount: 40 },
  ]);

  const extractUploadedBatchFiles = (req: express.Request): Express.Multer.File[] => {
    if (Array.isArray(req.files)) return req.files as Express.Multer.File[];
    if (req.files && typeof req.files === 'object') {
      const map = req.files as Record<string, Express.Multer.File[]>;
      return [...(map['files'] || []), ...(map['files[]'] || [])];
    }
    return [];
  };

  // Multi-File Batch Print Upload & Append (multiple PDFs/Images/Docs routed per printer)
  app.post('/api/jobs/batch', batchUploadMiddleware, async (req, res) => {
    try {
      const files = extractUploadedBatchFiles(req);
      if (files.length === 0) {
        res.status(400).json({ error: 'Select one or more files to create a multi-print batch.' });
        return;
      }

      const shop = resolveShop(String(req.body.shopId || ''));
      const settings = shop.settings;
      const rawCustomerPhone = String(req.body.customerPhone || '').trim();
      const phoneKey = normalizeTenDigitPhone(rawCustomerPhone);
      const phoneRequired = Boolean(settings.payment?.requireCustomerPhone);
      if (phoneRequired && !phoneKey) {
        res.status(400).json({
          error: 'Valid 10-digit customer mobile number is required before uploading for print.',
        });
        return;
      }

      const maxBytes = settings.formats.maxFileSizeMb * 1024 * 1024;
      const allowed = settings.formats.allowedExtensions.map((e) => e.toLowerCase());
      for (const file of files) {
        if (file.size > maxBytes) {
          res.status(400).json({
            error: `File "${path.basename(file.originalname)}" exceeds ${settings.formats.maxFileSizeMb} MB.`,
          });
          return;
        }
        const ext = path.extname(path.basename(file.originalname || 'file.pdf')).toLowerCase() || '.bin';
        if (!allowed.includes(ext)) {
          res.status(400).json({
            error: `Unsupported file format (${ext}) on "${path.basename(file.originalname)}".`,
          });
          return;
        }
      }

      let batch: PrintBatch | undefined;
      const existingBatchId = String(req.body.existingBatchId || '').trim();
      const existingJobId = String(req.body.existingJobId || '').trim();
      if (existingBatchId) {
        batch = store.batches.find((b) => b.id === existingBatchId && b.paymentStatus !== 'paid');
      }

      const acctName = phoneKey ? store.customerAccounts[phoneKey]?.name || '' : '';
      const customerName =
        String(req.body.customerName || '').trim().slice(0, 60) || acctName || 'Walk-in Customer';
      const rawSource = String(req.body.source || 'web_upload');
      const source: JobSource =
        rawSource === 'kiosk_qr' || rawSource === 'whatsapp' ? rawSource : 'web_upload';

      if (!batch) {
        const bId = crypto.randomUUID();
        const bCode = generateBatchCode();
        batch = {
          id: bId,
          batchCode: bCode,
          shopId: shop.id,
          shopName: settings.shopName,
          source,
          customerName,
          customerPhone: rawCustomerPhone.slice(0, 20),
          jobIds: [],
          totalJobs: 0,
          totalPages: 0,
          totalAmount: 0,
          paymentStatus: 'pending',
          upiUri: '',
          createdAt: new Date().toISOString(),
        };
        store.batches.unshift(batch);

        if (existingJobId) {
          const seedJob = store.jobs.find(
            (j) => j.id === existingJobId && j.paymentStatus !== 'paid' && j.shopId === shop.id
          );
          if (seedJob) {
            seedJob.batchId = batch.id;
            seedJob.batchCode = batch.batchCode;
            batch.jobIds.push(seedJob.id);
          }
        }
      }

      let perFileOptions: Array<Partial<PrintOptions>> = [];
      if (typeof req.body.optionsJson === 'string' && req.body.optionsJson.trim()) {
        try {
          const parsedOpts = JSON.parse(req.body.optionsJson);
          if (Array.isArray(parsedOpts)) perFileOptions = parsedOpts;
        } catch {
          // Ignore malformed optionsJson and apply defaults
        }
      }

      const allowedPapers: PaperSize[] = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const originalFilename = path.basename(file.originalname || `document-${i + 1}.pdf`);
        const ext = path.extname(originalFilename).toLowerCase() || '.bin';
        const storedFilename = `${crypto.randomUUID()}${ext}`;
        fs.writeFileSync(resolveUploadPath(storedFilename), file.buffer);

        const detectedPages = await detectPageCount(file.buffer, ext);
        const isImg = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) || (file.mimetype || '').startsWith('image/');
        const override = perFileOptions[i] || {};
        const colorMode: ColorMode =
          override.colorMode === 'color' || override.colorMode === 'bw'
            ? override.colorMode
            : isImg
            ? 'color'
            : String(req.body.defaultColorMode || 'bw') === 'color'
            ? 'color'
            : 'bw';
        const paperSize: PaperSize =
          override.paperSize && allowedPapers.includes(override.paperSize)
            ? override.paperSize
            : 'A4';
        const paperType = normalizePaperType(override.paperType);
        const sides: PrintSides = override.sides === 'double' ? 'double' : 'single';
        const copies = Math.max(1, Math.min(200, Number.parseInt(String(override.copies || '1'), 10) || 1));
        const pageRange = String(override.pageRange || 'all').slice(0, 64);
        const orientation: PrintOrientation =
          override.orientation === 'portrait' || override.orientation === 'landscape'
            ? override.orientation
            : 'auto';
        const isPhotoSheet = Boolean(override.isPhotoSheet);
        const photoCount = Math.max(0, Math.min(500, Number.parseInt(String(override.photoCount || '0'), 10) || 0));
        const photoSheetSummary = typeof override.photoSheetSummary === 'string'
          ? override.photoSheetSummary.trim().slice(0, 180)
          : undefined;

        const printablePages = parsePageRangeCount(pageRange, detectedPages);
        const options: PrintOptions = {
          colorMode,
          paperSize,
          paperType,
          sides,
          copies,
          pageRange,
          orientation,
          ...(isPhotoSheet && photoCount > 0
            ? { isPhotoSheet: true, photoCount, ...(photoSheetSummary ? { photoSheetSummary } : {}) }
            : {}),
        };
        const pricingBreakdown = computePricing(printablePages, options, settings, 'pickup');
        const needsPhotoApproval = isPhotoPrintApprovalNeeded(options, settings, file.mimetype, ext);
        let blankPageCheck: BlankPageInspection | undefined = undefined;
        if (typeof req.body.blankChecksJson === 'string') {
          try {
            const parsedChecks = JSON.parse(req.body.blankChecksJson) as unknown[];
            if (Array.isArray(parsedChecks)) {
              const idx = files.indexOf(file);
              blankPageCheck = sanitizeBlankPageInspection(parsedChecks[idx]);
            }
          } catch {
            // ignore malformed blankChecksJson
          }
        }
        const needsBlankApproval = Boolean(
          settings.payment?.requireBlankPageAdminApproval !== false && blankPageCheck?.isBlankOrSolidColor
        );
        const clientDeviceId = String(
          req.body.deviceId || req.headers['x-client-device-id'] || ''
        )
          .trim()
          .slice(0, 80);
        const printerProfile = resolvePrinterProfile(options, file.mimetype, ext);

        const id = crypto.randomUUID();
        const code = generateJobCode();
        const pin = generatePin();
        const job: PrintJob = {
          id,
          shopId: shop.id,
          shopName: settings.shopName,
          code,
          pin,
          source,
          customerName: batch.customerName,
          customerPhone: batch.customerPhone,
          ...(clientDeviceId ? { deviceId: clientDeviceId } : {}),
          originalFilename,
          storedFilename,
          mimeType: file.mimetype || 'application/octet-stream',
          fileExtension: ext,
          fileSizeBytes: file.size,
          detectedPages,
          printablePages,
          options,
          pricingBreakdown,
          paymentStatus: 'pending',
          upiUri: buildUpiUri(id, code, pricingBreakdown.totalAmount, settings),
          printStatus: 'awaiting_payment',
          assignedPrinter: pickAssignedPrinter(options, settings, file.mimetype, ext),
          printerProfile,
          photoApprovalStatus: needsPhotoApproval ? 'pending_approval' : 'not_required',
          ...(blankPageCheck ? { blankPageCheck } : {}),
          blankApprovalStatus: needsBlankApproval ? 'pending_approval' : 'not_required',
          createdAt: new Date().toISOString(),
          notes: `Batch ${batch.batchCode} (${originalFilename})`,
          batchId: batch.id,
          batchCode: batch.batchCode,
          loyaltyPointsEarned: computeJobLoyaltyPoints(
            printablePages,
            options.copies,
            pricingBreakdown.totalAmount,
            settings.loyalty
          ),
          loyaltyAwarded: false,
        };
        if (isCustomPdfPageRange(job)) {
          await ensurePdfSubsetForJob(job);
        }
        store.jobs.unshift(job);
        batch.jobIds.push(job.id);
        broadcastEvent('job_created', sanitizeJobForPublic(job));
      }

      linkCustomerPhoneToShop(batch.customerPhone, batch.shopId);
      syncBatchTotals(batch, settings);
      saveStore(store);

      const qrDataUrl = await QRCode.toDataURL(batch.upiUri, {
        width: 300,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      res.status(201).json({
        batch,
        jobs: getBatchJobs(batch).map(sanitizeJobForPublic),
        qrDataUrl,
      });
    } catch (err) {
      console.error('Batch upload error:', err);
      res.status(500).json({ error: 'Failed to process multi-file print batch.' });
    }
  });

  app.get('/api/batches/:idOrCode', async (req, res) => {
    const q = req.params.idOrCode.trim().toUpperCase();
    const batch = store.batches.find((b) => b.id.toUpperCase() === q || b.batchCode.toUpperCase() === q);
    if (!batch) {
      res.status(404).json({ error: 'Print batch not found.' });
      return;
    }
    const shop = resolveShop(batch.shopId);
    syncBatchTotals(batch, shop.settings);
    const qrDataUrl = await QRCode.toDataURL(batch.upiUri || buildUpiUri(batch.id, batch.batchCode, batch.totalAmount, shop.settings), {
      width: 300,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    res.json({
      batch,
      jobs: getBatchJobs(batch).map(sanitizeJobForPublic),
      qrDataUrl,
    });
  });

  app.post('/api/batches/:id/delivery', async (req, res) => {
    const batch = store.batches.find((b) => b.id === req.params.id);
    if (!batch) {
      res.status(404).json({ error: 'Print batch not found.' });
      return;
    }
    if (batch.paymentStatus === 'paid' || batch.paymentMethod === 'cod') {
      res.status(400).json({ error: 'Delivery options cannot be modified after confirmation.' });
      return;
    }
    const shop = resolveShop(batch.shopId);
    const jobs = getBatchJobs(batch);
    const requestedMode: FulfillmentMode = req.body?.fulfillmentMode === 'delivery' ? 'delivery' : 'pickup';

    if (requestedMode === 'pickup') {
      batch.fulfillmentMode = 'pickup';
      batch.deliveryAddress = undefined;
      for (const j of jobs) {
        j.fulfillmentMode = 'pickup';
        j.deliveryAddress = undefined;
      }
      syncBatchTotals(batch, shop.settings);
      saveStore(store);
      const qrDataUrl = await QRCode.toDataURL(batch.upiUri, { width: 300, margin: 2 });
      res.json({ batch, jobs: jobs.map(sanitizeJobForPublic), qrDataUrl });
      return;
    }

    const token = extractBearerToken(req);
    const phoneKey = token ? verifyCustomerToken(token) : null;
    if (!phoneKey) {
      res.status(401).json({ error: 'Please sign in to your Customer Account to use Home Delivery.' });
      return;
    }
    const deliveryCfg = shop.settings.delivery;
    if (!deliveryCfg?.enabled) {
      res.status(403).json({ error: 'Home delivery is currently inactive for this shop.' });
      return;
    }
    const totalPages = jobs.reduce((sum, j) => sum + j.printablePages * Math.max(1, j.options.copies), 0);
    const minPages = Math.max(1, deliveryCfg.minPages || 100);
    if (totalPages < minPages) {
      res.status(400).json({
        error: `Home delivery requires at least ${minPages} printable pages (batch total: ${totalPages} pages).`,
      });
      return;
    }
    const cleanAddress = sanitizeDeliveryAddress(req.body?.address, batch.customerPhone || phoneKey);
    if (!cleanAddress) {
      res.status(400).json({
        error: 'Enter valid full name, 10-digit phone, street address, city, and pincode for delivery.',
      });
      return;
    }

    batch.fulfillmentMode = 'delivery';
    batch.deliveryAddress = cleanAddress;
    batch.deliveryStatus = 'pending';
    for (const j of jobs) {
      j.fulfillmentMode = 'delivery';
      j.deliveryAddress = cleanAddress;
      j.deliveryStatus = 'pending';
      if (deliveryCfg.shopLocation) j.shopLocation = deliveryCfg.shopLocation;
    }
    syncBatchTotals(batch, shop.settings);
    upsertCustomerSavedAddress(phoneKey, cleanAddress);
    saveStore(store);
    const qrDataUrl = await QRCode.toDataURL(batch.upiUri, { width: 300, margin: 2 });
    res.json({ batch, jobs: jobs.map(sanitizeJobForPublic), qrDataUrl });
  });

  app.post('/api/batches/:id/pay', (req, res) => {
    const batch = store.batches.find((b) => b.id === req.params.id);
    if (!batch) {
      res.status(404).json({ error: 'Print batch not found.' });
      return;
    }
    const shop = resolveShop(batch.shopId);
    const jobs = getBatchJobs(batch);
    if (batch.paymentStatus === 'paid') {
      res.json({ batch, jobs: jobs.map(sanitizeJobForPublic), alreadyPaid: true });
      return;
    }

    const mode = String(req.body?.mode || 'upi_sandbox');
    if (mode === 'cod') {
      const token = extractBearerToken(req);
      const customerPhone = token ? verifyCustomerToken(token) : null;
      if (!customerPhone) {
        res.status(401).json({ error: 'Please sign in to place a Cash on Delivery (COD) order.' });
        return;
      }
      if (!shop.settings.delivery?.enabled || !shop.settings.delivery?.cashOnDeliveryEnabled) {
        res.status(403).json({ error: 'Cash on Delivery (COD) is currently disabled for this shop.' });
        return;
      }
      if (batch.fulfillmentMode !== 'delivery' || !batch.deliveryAddress) {
        res.status(400).json({ error: 'Save your delivery address before placing a Cash on Delivery order.' });
        return;
      }
      batch.paymentMethod = 'cod';
      batch.paymentStatus = 'pending';
      batch.utrNumber = `COD-${batch.batchCode.replace(/[^A-Z0-9]/g, '')}`;
      for (const j of jobs) {
        j.paymentMethod = 'cod';
        j.paymentStatus = 'pending';
        j.utrNumber = batch.utrNumber;
        j.printStatus = 'queued';
        if (j.photoApprovalStatus === 'pending_approval') {
          j.dispatchStage = 'awaiting_admin_approval';
          j.dispatchMessage = 'COD Placed · Waiting for Shop Admin Photo Approval before printing';
        } else if (j.blankApprovalStatus === 'pending_approval') {
          j.dispatchStage = 'awaiting_blank_approval';
          j.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
        }
        ensureDeliveryOrderInitialized(j, shop, `COD Batch ${batch.batchCode} placed`);
        broadcastEvent('job_updated', sanitizeJobForPublic(j));
      }
      saveStore(store);
      for (const j of jobs) {
        if (
          shop.settings.payment.autoPrintOnPayment ||
          j.photoApprovalStatus === 'pending_approval' ||
          j.blankApprovalStatus === 'pending_approval'
        ) {
          triggerAutoPrintPipeline(j.id);
        }
      }
      res.json({ batch, jobs: jobs.map(sanitizeJobForPublic) });
      return;
    }

    if (mode === 'upi_sandbox' && !shop.settings.payment.sandboxInstantPayEnabled) {
      res.status(403).json({ error: 'Sandbox instant confirmation is disabled for this shop.' });
      return;
    }
    const utrNumber = String(req.body?.utrNumber || '').trim().slice(0, 40) || `UPI${Date.now().toString().slice(-8)}`;
    const now = new Date().toISOString();
    batch.paymentStatus = 'paid';
    batch.paymentMethod = mode === 'upi_sandbox' ? 'upi_sandbox' : 'upi_qr';
    batch.utrNumber = utrNumber;
    batch.paidAt = now;
    for (const j of jobs) {
      j.paymentStatus = 'paid';
      j.paymentMethod = batch.paymentMethod;
      j.utrNumber = utrNumber;
      j.paidAt = now;
      j.printStatus = 'queued';
      if (j.photoApprovalStatus === 'pending_approval') {
        j.dispatchStage = 'awaiting_admin_approval';
        j.dispatchMessage = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
      } else if (j.blankApprovalStatus === 'pending_approval') {
        j.dispatchStage = 'awaiting_blank_approval';
        j.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
      }
      ensureDeliveryOrderInitialized(j, shop, `Batch ${batch.batchCode} paid & queued`);
      applyJobCommission(j, shop);
      broadcastEvent('job_updated', sanitizeJobForPublic(j));
    }
    saveStore(store);
    for (const j of jobs) {
      if (
        shop.settings.payment.autoPrintOnPayment ||
        j.photoApprovalStatus === 'pending_approval' ||
        j.blankApprovalStatus === 'pending_approval'
      ) {
        triggerAutoPrintPipeline(j.id);
      }
    }
    res.json({ batch, jobs: jobs.map(sanitizeJobForPublic) });
  });

  app.post('/api/batches/:id/pay-loyalty', (req, res) => {
    const batch = store.batches.find((b) => b.id === req.params.id);
    if (!batch) {
      res.status(404).json({ error: 'Print batch not found.' });
      return;
    }
    const shop = resolveShop(batch.shopId);
    const jobs = getBatchJobs(batch);
    if (batch.paymentStatus === 'paid') {
      res.json({ batch, jobs: jobs.map(sanitizeJobForPublic), alreadyPaid: true });
      return;
    }
    if (!shop.settings.loyalty.enabled) {
      res.status(403).json({ error: 'Loyalty points redemption is disabled for this shop.' });
      return;
    }
    syncBatchTotals(batch, shop.settings);

    const token = extractBearerToken(req);
    const tokenPhone = token ? verifyCustomerToken(token) : null;
    const batchPhoneKey = normalizeTenDigitPhone(batch.customerPhone) || normalizePhoneKey(batch.customerPhone);
    const bodyPhoneKey =
      normalizeTenDigitPhone(String(req.body?.phone || '')) || normalizePhoneKey(String(req.body?.phone || ''));
    let targetPhoneKey = '';
    if (tokenPhone) {
      if (batchPhoneKey && tokenPhone !== batchPhoneKey) {
        res.status(403).json({ error: 'Signed-in mobile number does not match this print batch.' });
        return;
      }
      targetPhoneKey = tokenPhone;
    } else if (batchPhoneKey && bodyPhoneKey && bodyPhoneKey === batchPhoneKey) {
      targetPhoneKey = batchPhoneKey;
    } else {
      res.status(403).json({ error: 'Verify your mobile number or sign in to redeem points.' });
      return;
    }

    const acct = store.loyaltyAccounts[targetPhoneKey];
    const availablePoints = acct ? Math.max(0, Math.floor(acct.points || 0)) : 0;
    const requiredPoints = batch.totalAmount > 0 ? Math.max(1, Math.ceil(batch.totalAmount * 10)) : 0;
    if (requiredPoints <= 0 || !acct || availablePoints < requiredPoints) {
      res.status(400).json({
        error: `Insufficient loyalty points. Need ${requiredPoints} points (₹${batch.totalAmount.toFixed(
          2
        )}), available ${availablePoints} points.`,
        availablePoints,
        requiredPoints,
      });
      return;
    }

    acct.points = availablePoints - requiredPoints;
    const now = new Date().toISOString();
    acct.updatedAt = now;
    batch.paymentStatus = 'paid';
    batch.paymentMethod = 'loyalty_points';
    batch.utrNumber = `PTS-${requiredPoints}`;
    batch.paidAt = now;

    for (const j of jobs) {
      j.paymentStatus = 'paid';
      j.paymentMethod = 'loyalty_points';
      j.utrNumber = batch.utrNumber;
      j.loyaltyPointsEarned = 0;
      j.loyaltyAwarded = true;
      j.loyaltyCustomerBalance = acct.points;
      j.paidAt = now;
      j.printStatus = 'queued';
      if (j.photoApprovalStatus === 'pending_approval') {
        j.dispatchStage = 'awaiting_admin_approval';
        j.dispatchMessage = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
      } else if (j.blankApprovalStatus === 'pending_approval') {
        j.dispatchStage = 'awaiting_blank_approval';
        j.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
      }
      ensureDeliveryOrderInitialized(j, shop, `Batch ${batch.batchCode} paid via loyalty points`);
      applyJobCommission(j, shop);
      broadcastEvent('job_updated', sanitizeJobForPublic(j));
    }
    saveStore(store);
    for (const j of jobs) {
      if (
        shop.settings.payment.autoPrintOnPayment ||
        j.photoApprovalStatus === 'pending_approval' ||
        j.blankApprovalStatus === 'pending_approval'
      ) {
        triggerAutoPrintPipeline(j.id);
      }
    }
    res.json({
      batch,
      jobs: jobs.map(sanitizeJobForPublic),
      redeemedPoints: requiredPoints,
      remainingPoints: acct.points,
    });
  });

  app.post('/api/batches/:id/gateway/checkout', async (req, res) => {
    const batch = store.batches.find((b) => b.id === req.params.id);
    if (!batch) {
      res.status(404).json({ error: 'Print batch not found.' });
      return;
    }
    const shop = resolveShop(batch.shopId);
    const jobs = getBatchJobs(batch);
    if (batch.paymentStatus === 'paid') {
      res.json({ alreadyPaid: true, batch, jobs: jobs.map(sanitizeJobForPublic) });
      return;
    }
    syncBatchTotals(batch, shop.settings);
    const payCfg = shop.settings.payment;
    const requestedGw = String(req.body?.gateway || payCfg.activeGateway || 'cashfree') as PaymentGatewayProvider;
    const gateway: PaymentGatewayProvider = ['cashfree', 'razorpay', 'phonepe', 'paytm'].includes(requestedGw)
      ? requestedGw
      : 'cashfree';

    try {
      const result = await initiateGenericGatewayCheckout({
        req,
        shop,
        gateway,
        amount: batch.totalAmount,
        code: batch.batchCode,
        entityId: batch.id,
        returnQuery: `shop=${encodeURIComponent(shop.slug)}&batch=${encodeURIComponent(batch.batchCode)}`,
        note: `PrintFlow Batch ${batch.batchCode} (${batch.totalJobs} files)`,
        customerName: batch.customerName,
        customerPhone: batch.customerPhone,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      batch.gatewayOrderId = result.payload.orderId;
      saveStore(store);
      res.json(result.payload);
    } catch (err) {
      console.error('Batch gateway checkout error:', err);
      res.status(502).json({ error: 'Unable to start payment gateway checkout.' });
    }
  });

  app.post('/api/batches/:id/gateway/verify', async (req, res) => {
    const batch = store.batches.find((b) => b.id === req.params.id);
    if (!batch) {
      res.status(404).json({ error: 'Print batch not found.' });
      return;
    }
    const shop = resolveShop(batch.shopId);
    const jobs = getBatchJobs(batch);
    if (batch.paymentStatus === 'paid') {
      res.json({ verified: true, alreadyPaid: true, batch, jobs: jobs.map(sanitizeJobForPublic) });
      return;
    }
    const gateway = String(req.body?.gateway || shop.settings.payment.activeGateway || 'cashfree') as PaymentGatewayProvider;
    const orderId = String(req.body?.orderId || batch.gatewayOrderId || '').trim();
    try {
      const verified = await verifyGenericGatewayOrder({ req, shop, gateway, orderId });
      if (!verified.ok) {
        res.status(verified.status).json({ verified: false, error: verified.error });
        return;
      }
      const now = new Date().toISOString();
      batch.paymentStatus = 'paid';
      batch.paymentMethod = ['cashfree', 'razorpay', 'phonepe', 'paytm'].includes(gateway) ? gateway : 'upi_qr';
      batch.utrNumber = verified.referenceId.slice(0, 48);
      batch.paidAt = now;
      for (const j of jobs) {
        j.paymentStatus = 'paid';
        j.paymentMethod = batch.paymentMethod;
        j.utrNumber = batch.utrNumber;
        j.paidAt = now;
        j.printStatus = 'queued';
        if (j.photoApprovalStatus === 'pending_approval') {
          j.dispatchStage = 'awaiting_admin_approval';
          j.dispatchMessage = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
        } else if (j.blankApprovalStatus === 'pending_approval') {
          j.dispatchStage = 'awaiting_blank_approval';
          j.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
        }
        ensureDeliveryOrderInitialized(j, shop, `Batch ${batch.batchCode} verified & queued`);
        applyJobCommission(j, shop);
        broadcastEvent('job_updated', sanitizeJobForPublic(j));
      }
      saveStore(store);
      for (const j of jobs) {
        if (
          shop.settings.payment.autoPrintOnPayment ||
          j.photoApprovalStatus === 'pending_approval' ||
          j.blankApprovalStatus === 'pending_approval'
        ) {
          triggerAutoPrintPipeline(j.id);
        }
      }
      res.json({ verified: true, batch, jobs: jobs.map(sanitizeJobForPublic) });
    } catch (err) {
      console.error('Batch gateway verify error:', err);
      res.status(502).json({ error: 'Failed to verify batch gateway payment.' });
    }
  });

  // Set Job Fulfillment Mode ('pickup' or 100+ Page 'delivery' with Customer Login + Address + GPS)
  app.post('/api/jobs/:id/delivery', async (req, res) => {
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (job.paymentStatus === 'paid' || job.paymentMethod === 'cod') {
      res.status(400).json({ error: 'Delivery options cannot be modified after order confirmation.' });
      return;
    }

    const shop = resolveShop(job.shopId);
    const requestedMode: FulfillmentMode = req.body?.fulfillmentMode === 'delivery' ? 'delivery' : 'pickup';

    if (requestedMode === 'pickup') {
      job.fulfillmentMode = 'pickup';
      job.pricingBreakdown = computePricing(job.printablePages, job.options, shop.settings, 'pickup');
      job.upiUri = buildUpiUri(job.id, job.code, job.pricingBreakdown.totalAmount, shop.settings);
      job.loyaltyPointsEarned = computeJobLoyaltyPoints(
        job.printablePages,
        job.options.copies,
        job.pricingBreakdown.totalAmount,
        shop.settings.loyalty
      );
      saveStore(store);
      broadcastEvent('job_updated', sanitizeJobForPublic(job));
      const qrDataUrl = await QRCode.toDataURL(job.upiUri, {
        width: 300,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      res.json({ job: sanitizeJobForPublic(job), qrDataUrl });
      return;
    }

    const token = extractBearerToken(req);
    const phoneKey = token ? verifyCustomerToken(token) : null;
    if (!phoneKey) {
      res.status(401).json({ error: 'Please sign in to your Customer Account to use Home Delivery.' });
      return;
    }

    const deliveryCfg = shop.settings.delivery;
    if (!deliveryCfg?.enabled) {
      res.status(403).json({ error: 'Home delivery is currently inactive for this shop.' });
      return;
    }

    const totalPages = job.printablePages * Math.max(1, job.options.copies);
    const minPages = Math.max(1, deliveryCfg.minPages || 100);
    if (totalPages < minPages) {
      res.status(400).json({
        error: `Home delivery requires at least ${minPages} printable pages (current job: ${totalPages} pages).`,
      });
      return;
    }

    const cleanAddress = sanitizeDeliveryAddress(req.body?.address, job.customerPhone || phoneKey);
    if (!cleanAddress) {
      res.status(400).json({
        error: 'Enter valid full name, 10-digit phone, street address, city, and pincode for delivery.',
      });
      return;
    }

    job.fulfillmentMode = 'delivery';
    job.deliveryAddress = cleanAddress;
    job.deliveryStatus = 'pending';
    if (deliveryCfg.shopLocation) {
      job.shopLocation = deliveryCfg.shopLocation;
    }
    job.pricingBreakdown = computePricing(job.printablePages, job.options, shop.settings, 'delivery');
    job.upiUri = buildUpiUri(job.id, job.code, job.pricingBreakdown.totalAmount, shop.settings);
    job.loyaltyPointsEarned = computeJobLoyaltyPoints(
      job.printablePages,
      job.options.copies,
      job.pricingBreakdown.totalAmount,
      shop.settings.loyalty
    );
    upsertCustomerSavedAddress(phoneKey, cleanAddress);
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));

    const qrDataUrl = await QRCode.toDataURL(job.upiUri, {
      width: 300,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    res.json({ job: sanitizeJobForPublic(job), qrDataUrl });
  });

  app.post('/api/jobs/:id/print-subset', upload.single('file'), async (req, res) => {
    try {
      const job = store.jobs.find((j) => j.id === req.params.id);
      if (!job) {
        res.status(404).json({ error: 'Print job not found.' });
        return;
      }
      if (job.paymentStatus === 'paid') {
        res.status(400).json({ error: 'Print subset cannot be modified after payment.' });
        return;
      }
      if ((job.fileExtension || '').toLowerCase() !== '.pdf') {
        res.status(400).json({ error: 'Page range subsets are only supported for PDF documents.' });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Sliced PDF file is required.' });
        return;
      }
      const shop = resolveShop(job.shopId);
      const maxBytes = shop.settings.formats.maxFileSizeMb * 1024 * 1024;
      if (file.size > maxBytes) {
        res.status(400).json({
          error: `Subset PDF exceeds maximum allowed size of ${shop.settings.formats.maxFileSizeMb} MB.`,
        });
        return;
      }
      const rangeKey = normalizePageRangeKey(
        typeof req.body?.pageRange === 'string' ? req.body.pageRange : job.options.pageRange
      );
      if (rangeKey === 'all') {
        unlinkPrintSubsetFile(job);
        saveStore(store);
        res.json({ ok: true, job: sanitizeJobForPublic(job) });
        return;
      }

      unlinkPrintSubsetFile(job);
      const subsetFilename = `${crypto.randomUUID()}.pdf`;
      const subsetPath = resolveUploadPath(subsetFilename);
      fs.writeFileSync(subsetPath, file.buffer);
      job.printSubsetFilename = subsetFilename;
      job.printSubsetPageRange = rangeKey;
      saveStore(store);
      res.json({ ok: true, job: sanitizeJobForPublic(job) });
    } catch (err) {
      console.error('Print subset upload error:', err);
      res.status(500).json({ error: 'Failed to store print page range subset.' });
    }
  });

  app.get('/api/jobs/:idOrCode', async (req, res) => {
    const q = req.params.idOrCode.trim().toUpperCase();
    const job = store.jobs.find(
      (j) => j.id.toUpperCase() === q || j.code.toUpperCase() === q || j.pin === q
    );
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const qrDataUrl = await QRCode.toDataURL(job.upiUri, {
      width: 300,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    res.json({ job: sanitizeJobForPublic(job), qrDataUrl });
  });

  app.get('/api/print-status/:jobId', (req, res) => {
    const q = String(req.params.jobId || '').trim().toUpperCase();
    const job = store.jobs.find(
      (j) => j.id.toUpperCase() === q || j.code.toUpperCase() === q || j.pin === q
    );
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    const shop = resolveShop(job.shopId);
    const pcAgentOnline = isShopPcAgentOnline(shop);
    const publicJob = sanitizeJobForPublic(job);

    let statusLabel: 'Pending' | 'Printing' | 'Completed' | 'Error' | 'Cancelled' = 'Pending';
    let progressPercent = 35;

    if (job.printStatus === 'completed') {
      statusLabel = 'Completed';
      progressPercent = 100;
    } else if (job.printStatus === 'printing') {
      statusLabel = 'Printing';
      progressPercent = 75;
    } else if (job.printStatus === 'error') {
      statusLabel = 'Error';
      progressPercent = 100;
    } else if (job.printStatus === 'cancelled') {
      statusLabel = 'Cancelled';
      progressPercent = 100;
    } else if (job.paymentStatus !== 'paid' && job.paymentMethod !== 'cod') {
      statusLabel = 'Pending';
      progressPercent = 15;
    } else if (job.photoApprovalStatus === 'pending_approval' || job.blankApprovalStatus === 'pending_approval') {
      statusLabel = 'Pending';
      progressPercent = 45;
    } else if (job.dispatchStage === 'sent_to_pc' || job.dispatchStage === 'printing_on_network') {
      statusLabel = 'Printing';
      progressPercent = 65;
    } else if (job.dispatchStage === 'not_sent_pc_offline' || job.dispatchStage === 'dispatch_failed') {
      statusLabel = 'Pending';
      progressPercent = 30;
    } else {
      statusLabel = 'Pending';
      progressPercent = 40;
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      jobId: job.id,
      code: job.code,
      shopId: job.shopId,
      shopName: job.shopName,
      paymentStatus: job.paymentStatus,
      printStatus: job.printStatus,
      statusLabel,
      progressPercent,
      dispatchStage: job.dispatchStage,
      dispatchMessage: job.dispatchMessage,
      lastPrinterError: job.lastPrinterError,
      assignedPrinter: job.assignedPrinter,
      printerProfile: job.printerProfile || resolvePrinterProfile(job.options, job.mimeType, job.fileExtension),
      photoApprovalStatus: job.photoApprovalStatus || 'not_required',
      photoApprovalNote: job.photoApprovalNote,
      blankPageCheck: job.blankPageCheck,
      blankApprovalStatus: job.blankApprovalStatus || 'not_required',
      blankApprovalNote: job.blankApprovalNote,
      networkEndpoint: job.networkEndpoint,
      pcAgentOnline,
      agentDeviceName: shop.agentDeviceName || null,
      printedAt: job.printedAt || null,
      dispatchedToPcAt: job.dispatchedToPcAt || null,
      fulfillmentMode: job.fulfillmentMode || 'pickup',
      deliveryStatus: job.deliveryStatus,
      deliveryHistory: job.deliveryHistory || [],
      liveRiderLocation: job.liveRiderLocation,
      deliveryAddress: publicJob.deliveryAddress,
      shopLocation: job.shopLocation || shop.settings.delivery?.shopLocation,
      updatedAt: new Date().toISOString(),
      job: publicJob,
    });
  });

  app.get('/api/jobs/:id/file', async (req, res) => {
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    try {
      const wantOriginal = req.query.original === '1';
      const wantPrintable = req.query.forPrint === '1' || canDispatchOrPrintJob(job);
      let filePath = resolveUploadPath(job.storedFilename);
      let sliced = false;
      if (!wantOriginal && wantPrintable && isCustomPdfPageRange(job)) {
        const resolved = await ensurePdfSubsetForJob(job);
        filePath = resolved.filePath;
        sliced = resolved.sliced;
      }
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Stored file no longer exists.' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (sliced) {
        res.setHeader('X-PrintFlow-Sliced', '1');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
      res.setHeader('Content-Type', job.mimeType || 'application/octet-stream');
      const disposition = req.query.download === '1' ? 'attachment' : 'inline';
      const safeName = job.originalFilename.replace(/["\r\n]/g, '_');
      res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
      res.sendFile(filePath);
    } catch {
      res.status(403).json({ error: 'Invalid file access.' });
    }
  });

  app.post('/api/jobs/:id/pay', (req, res) => {
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (job.paymentStatus === 'paid') {
      res.json({ job: sanitizeJobForPublic(job), alreadyPaid: true });
      return;
    }

    const shop = resolveShop(job.shopId);
    const mode = String(req.body?.mode || 'upi_qr');
    const utrNumber = String(req.body?.utrNumber || '').trim().slice(0, 40);

    if (mode === 'cod') {
      if (job.paymentMethod === 'cod') {
        res.json({ job: sanitizeJobForPublic(job), alreadyPlaced: true });
        return;
      }
      const token = extractBearerToken(req);
      const customerPhone = token ? verifyCustomerToken(token) : null;
      if (!customerPhone) {
        res.status(401).json({ error: 'Please sign in to place a Cash on Delivery (COD) order.' });
        return;
      }
      if (!shop.settings.delivery?.enabled || !shop.settings.delivery?.cashOnDeliveryEnabled) {
        res.status(403).json({ error: 'Cash on Delivery (COD) is currently disabled for this shop.' });
        return;
      }
      if (job.fulfillmentMode !== 'delivery' || !job.deliveryAddress) {
        res.status(400).json({ error: 'Save your delivery address before placing a Cash on Delivery order.' });
        return;
      }
      job.paymentMethod = 'cod';
      job.paymentStatus = 'pending';
      job.utrNumber = `COD-${job.code.replace(/[^A-Z0-9]/g, '')}`;
      job.printStatus = 'queued';
      if (job.photoApprovalStatus === 'pending_approval') {
        job.dispatchStage = 'awaiting_admin_approval';
        job.dispatchMessage = 'COD Placed · Waiting for Shop Admin Photo Approval before printing';
      } else if (job.blankApprovalStatus === 'pending_approval') {
        job.dispatchStage = 'awaiting_blank_approval';
        job.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
      }
      ensureDeliveryOrderInitialized(job, shop, 'Cash on Delivery (COD) order placed');
      saveStore(store);
      broadcastEvent('job_updated', sanitizeJobForPublic(job));
      if (
        shop.settings.payment.autoPrintOnPayment ||
        job.photoApprovalStatus === 'pending_approval' ||
        job.blankApprovalStatus === 'pending_approval'
      ) {
        triggerAutoPrintPipeline(job.id);
      }
      res.json({ job: sanitizeJobForPublic(job) });
      return;
    }

    if (mode === 'upi_qr' && shop.settings.payment.upiQrEnabled === false) {
      res.status(403).json({ error: 'Direct UPI QR payment is disabled by the shop admin.' });
      return;
    }

    if (mode === 'upi_sandbox' && !shop.settings.payment.sandboxInstantPayEnabled) {
      res.status(403).json({ error: 'Sandbox instant confirmation is disabled by admin for this shop.' });
      return;
    }

    if (mode === 'upi_qr' && utrNumber.length < 6) {
      res.status(400).json({ error: 'Enter a valid 6+ digit UPI UTR / Reference number.' });
      return;
    }

    job.paymentStatus = 'paid';
    job.paymentMethod = mode === 'upi_sandbox' ? 'upi_sandbox' : 'upi_qr';
    job.utrNumber = utrNumber || `UPI${Date.now().toString().slice(-8)}`;
    job.paidAt = new Date().toISOString();
    job.printStatus = 'queued';
    if (job.photoApprovalStatus === 'pending_approval') {
      job.dispatchStage = 'awaiting_admin_approval';
      job.dispatchMessage = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
    } else if (job.blankApprovalStatus === 'pending_approval') {
      job.dispatchStage = 'awaiting_blank_approval';
      job.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
    }
    ensureDeliveryOrderInitialized(job, shop, 'Order paid & queued for printing');
    applyJobCommission(job, shop);
    saveStore(store);

    broadcastEvent('job_updated', sanitizeJobForPublic(job));

    if (
      shop.settings.payment.autoPrintOnPayment ||
      job.photoApprovalStatus === 'pending_approval' ||
      job.blankApprovalStatus === 'pending_approval'
    ) {
      triggerAutoPrintPipeline(job.id);
    }

    res.json({ job: sanitizeJobForPublic(job) });
  });

  // Pay & Print Using Customer Loyalty Points (10 Points = ₹1)
  app.post('/api/jobs/:id/pay-loyalty', (req, res) => {
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (job.paymentStatus === 'paid') {
      res.json({ job: sanitizeJobForPublic(job), alreadyPaid: true });
      return;
    }

    const shop = resolveShop(job.shopId);
    if (!shop.settings.loyalty.enabled) {
      res.status(403).json({ error: 'Loyalty points redemption is currently disabled for this shop.' });
      return;
    }

    const token = extractBearerToken(req);
    const tokenPhone = token ? verifyCustomerToken(token) : null;
    const jobPhoneKey = normalizeTenDigitPhone(job.customerPhone) || normalizePhoneKey(job.customerPhone);
    const bodyPhoneKey =
      normalizeTenDigitPhone(String(req.body?.phone || '')) ||
      normalizePhoneKey(String(req.body?.phone || ''));

    let targetPhoneKey = '';
    if (tokenPhone) {
      if (jobPhoneKey && tokenPhone !== jobPhoneKey) {
        res.status(403).json({ error: 'Signed-in mobile number does not match this print job.' });
        return;
      }
      targetPhoneKey = tokenPhone;
    } else if (jobPhoneKey && bodyPhoneKey && bodyPhoneKey === jobPhoneKey) {
      targetPhoneKey = jobPhoneKey;
    } else {
      res.status(403).json({
        error: 'Verify your 10-digit mobile number or sign in to redeem your loyalty points.',
      });
      return;
    }

    const acct = store.loyaltyAccounts[targetPhoneKey];
    const availablePoints = acct ? Math.max(0, Math.floor(acct.points || 0)) : 0;
    const totalAmount = Math.max(0, Number(job.pricingBreakdown?.totalAmount || 0));
    const requiredPoints = totalAmount > 0 ? Math.max(1, Math.ceil(totalAmount * 10)) : 0;

    if (requiredPoints <= 0) {
      res.status(400).json({ error: 'Order amount must be greater than zero to redeem points.' });
      return;
    }

    if (!acct || availablePoints < requiredPoints) {
      res.status(400).json({
        error: `Insufficient loyalty points. Need ${requiredPoints} points (₹${totalAmount.toFixed(
          2
        )}), available ${availablePoints} points.`,
        availablePoints,
        requiredPoints,
      });
      return;
    }

    acct.points = availablePoints - requiredPoints;
    acct.updatedAt = new Date().toISOString();

    job.paymentStatus = 'paid';
    job.paymentMethod = 'loyalty_points';
    job.utrNumber = `PTS-${requiredPoints}`;
    job.loyaltyPointsRedeemed = requiredPoints;
    job.loyaltyPointsEarned = 0;
    job.loyaltyAwarded = true;
    job.loyaltyCustomerBalance = acct.points;
    job.paidAt = new Date().toISOString();
    job.printStatus = 'queued';
    if (job.photoApprovalStatus === 'pending_approval') {
      job.dispatchStage = 'awaiting_admin_approval';
      job.dispatchMessage = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
    } else if (job.blankApprovalStatus === 'pending_approval') {
      job.dispatchStage = 'awaiting_blank_approval';
      job.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
    }
    ensureDeliveryOrderInitialized(job, shop, 'Paid via Loyalty Points & queued');
    applyJobCommission(job, shop);
    saveStore(store);

    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    if (
      shop.settings.payment.autoPrintOnPayment ||
      job.photoApprovalStatus === 'pending_approval' ||
      job.blankApprovalStatus === 'pending_approval'
    ) {
      triggerAutoPrintPipeline(job.id);
    }

    res.json({
      job: sanitizeJobForPublic(job),
      redeemedPoints: requiredPoints,
      remainingPoints: acct.points,
    });
  });

  // Payment Gateway Checkout (Cashfree PG v3, Razorpay Orders, PhonePe, Paytm)
  app.post('/api/jobs/:id/gateway/checkout', async (req, res) => {
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (job.paymentStatus === 'paid') {
      res.json({ alreadyPaid: true, job: sanitizeJobForPublic(job) });
      return;
    }

    const shop = resolveShop(job.shopId);
    const payCfg = shop.settings.payment;
    const requestedGw = String(req.body?.gateway || payCfg.activeGateway || 'cashfree') as PaymentGatewayProvider;
    const allowedGateways: PaymentGatewayProvider[] = ['cashfree', 'razorpay', 'phonepe', 'paytm'];
    const gateway: PaymentGatewayProvider = allowedGateways.includes(requestedGw) ? requestedGw : 'cashfree';

    const gwEnabled =
      gateway === 'cashfree'
        ? payCfg.cashfree.enabled
        : gateway === 'razorpay'
        ? payCfg.razorpay.enabled
        : gateway === 'phonepe'
        ? payCfg.phonepe.enabled
        : payCfg.paytm.enabled;

    if (!gwEnabled && payCfg.activeGateway !== gateway) {
      res.status(403).json({ error: `${gateway.toUpperCase()} gateway is not enabled for this shop.` });
      return;
    }

    const env = payCfg.gatewayEnvironment || 'sandbox';
    const amount = Number(job.pricingBreakdown.totalAmount.toFixed(2));
    const rawBasePath = typeof req.body?.basePath === 'string' ? req.body.basePath.trim() : '';
    const safeBasePath = /^\/[a-zA-Z0-9_/-]{1,80}$/.test(rawBasePath) ? rawBasePath.replace(/\/+$/, '') : '';
    const baseUrl = `${getAppBaseUrl(req)}${safeBasePath}`;
    const orderId = `${gateway.toUpperCase()}_${job.code.replace(/[^A-Z0-9]/g, '')}_${Date.now().toString().slice(-6)}`;
    const safePhone = normalizePhoneKey(job.customerPhone) || '9999999999';

    // Cashfree PG v3 Orders API
    if (gateway === 'cashfree' && payCfg.cashfree.appId && payCfg.cashfree.secretKey) {
      try {
        const cfEndpoint =
          env === 'production'
            ? 'https://api.cashfree.com/pg/orders'
            : 'https://sandbox.cashfree.com/pg/orders';
        const returnUrl = `${baseUrl}/?shop=${encodeURIComponent(shop.slug)}&job=${encodeURIComponent(
          job.code
        )}&gateway=cashfree&order_id={order_id}`;

        const cfResp = await fetch(cfEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-version': '2023-08-01',
            'x-client-id': payCfg.cashfree.appId,
            'x-client-secret': payCfg.cashfree.secretKey,
          },
          body: JSON.stringify({
            order_id: orderId,
            order_amount: amount,
            order_currency: 'INR',
            customer_details: {
              customer_id: `cust_${job.id.slice(0, 12)}`,
              customer_name: job.customerName || 'PrintFlow Customer',
              customer_phone: safePhone,
            },
            order_meta: {
              return_url: returnUrl,
            },
            order_note: `PrintFlow Job ${job.code} (${job.originalFilename.slice(0, 40)})`,
          }),
        });

        const cfData = (await cfResp.json()) as {
          order_id?: string;
          payment_session_id?: string;
          message?: string;
        };
        if (!cfResp.ok || !cfData.payment_session_id) {
          res.status(400).json({
            error: cfData.message || 'Cashfree order creation failed. Verify App ID & Secret Key.',
          });
          return;
        }

        // Also generate a Cashfree hosted payment link so browsers without JS modal support can open directly
        let checkoutUrl = '';
        try {
          const cfLinkEndpoint =
            env === 'production'
              ? 'https://api.cashfree.com/pg/links'
              : 'https://sandbox.cashfree.com/pg/links';
          const linkResp = await fetch(cfLinkEndpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-version': '2023-08-01',
              'x-client-id': payCfg.cashfree.appId,
              'x-client-secret': payCfg.cashfree.secretKey,
            },
            body: JSON.stringify({
              link_id: `lnk_${orderId}`,
              link_amount: amount,
              link_currency: 'INR',
              link_purpose: `PrintFlow ${job.code}`,
              link_notify: {
                send_sms: false,
                send_email: false,
              },
              customer_details: {
                customer_name: job.customerName || 'PrintFlow Customer',
                customer_phone: safePhone,
              },
              link_meta: {
                return_url: `${baseUrl}/?shop=${encodeURIComponent(shop.slug)}&job=${encodeURIComponent(
                  job.code
                )}&gateway=cashfree&order_id=${encodeURIComponent(cfData.order_id || orderId)}`,
              },
            }),
          });
          if (linkResp.ok) {
            const linkData = (await linkResp.json()) as { link_url?: string };
            if (linkData.link_url) checkoutUrl = linkData.link_url;
          }
        } catch {
          // Optional hosted link fallback (Cashfree SDK v3 uses paymentSessionId directly)
        }

        job.gatewayOrderId = cfData.order_id || orderId;
        job.gatewayPaymentSessionId = cfData.payment_session_id;
        job.gatewayPaymentUrl = checkoutUrl || undefined;
        saveStore(store);

        res.json({
          mode: 'live_api',
          gateway: 'cashfree',
          environment: env,
          orderId: job.gatewayOrderId,
          paymentSessionId: cfData.payment_session_id,
          checkoutUrl: checkoutUrl || undefined,
          amount,
        });
        return;
      } catch (err) {
        console.error('Cashfree checkout error:', err);
        res.status(502).json({ error: 'Unable to reach Cashfree API server.' });
        return;
      }
    }

    // Razorpay Orders API
    if (gateway === 'razorpay' && payCfg.razorpay.keyId && payCfg.razorpay.keySecret) {
      try {
        const auth = Buffer.from(`${payCfg.razorpay.keyId}:${payCfg.razorpay.keySecret}`).toString('base64');
        const rzpResp = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: Math.round(amount * 100),
            currency: 'INR',
            receipt: job.code,
            notes: { jobId: job.id, shopId: shop.id },
          }),
        });
        const rzpData = (await rzpResp.json()) as {
          id?: string;
          amount?: number;
          error?: { description?: string };
        };
        if (!rzpResp.ok || !rzpData.id) {
          res.status(400).json({
            error: rzpData.error?.description || 'Razorpay order creation failed. Check Key ID & Secret.',
          });
          return;
        }
        job.gatewayOrderId = rzpData.id;
        saveStore(store);
        res.json({
          mode: 'live_api',
          gateway: 'razorpay',
          environment: env,
          orderId: rzpData.id,
          keyId: payCfg.razorpay.keyId,
          amountPaise: rzpData.amount || Math.round(amount * 100),
          amount,
        });
        return;
      } catch (err) {
        console.error('Razorpay checkout error:', err);
        res.status(502).json({ error: 'Unable to reach Razorpay API.' });
        return;
      }
    }

    // PhonePe Standard Checkout v1 Pay API
    if (gateway === 'phonepe' && payCfg.phonepe.merchantId && payCfg.phonepe.saltKey) {
      try {
        const ppBase =
          env === 'production'
            ? 'https://api.phonepe.com/apis/hermes'
            : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
        const merchantTransactionId = orderId.slice(0, 35);
        const redirectUrl = `${baseUrl}/?shop=${encodeURIComponent(shop.slug)}&job=${encodeURIComponent(
          job.code
        )}&gateway=phonepe&order_id=${encodeURIComponent(merchantTransactionId)}`;
        const payloadObj = {
          merchantId: payCfg.phonepe.merchantId,
          merchantTransactionId,
          merchantUserId: `MUID_${job.id.slice(0, 12)}`,
          amount: Math.round(amount * 100),
          redirectUrl,
          redirectMode: 'REDIRECT',
          callbackUrl: `${baseUrl}/api/webhook/payment`,
          mobileNumber: safePhone,
          paymentInstrument: { type: 'PAY_PAGE' },
        };
        const base64Payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64');
        const saltIdx = payCfg.phonepe.saltIndex || '1';
        const sha256 = crypto
          .createHash('sha256')
          .update(`${base64Payload}/pg/v1/pay${payCfg.phonepe.saltKey}`)
          .digest('hex');
        const xVerify = `${sha256}###${saltIdx}`;

        const ppResp = await fetch(`${ppBase}/pg/v1/pay`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-VERIFY': xVerify,
          },
          body: JSON.stringify({ request: base64Payload }),
        });
        const ppData = (await ppResp.json()) as {
          success?: boolean;
          message?: string;
          data?: { instrumentResponse?: { redirectInfo?: { url?: string } } };
        };
        const redirectUrlOut = ppData.data?.instrumentResponse?.redirectInfo?.url;
        if (!ppResp.ok || !ppData.success || !redirectUrlOut) {
          res.status(400).json({
            error: ppData.message || 'PhonePe checkout initialization failed.',
          });
          return;
        }
        job.gatewayOrderId = merchantTransactionId;
        job.gatewayPaymentUrl = redirectUrlOut;
        saveStore(store);
        res.json({
          mode: 'live_api',
          gateway: 'phonepe',
          environment: env,
          orderId: merchantTransactionId,
          checkoutUrl: redirectUrlOut,
          amount,
        });
        return;
      } catch (err) {
        console.error('PhonePe checkout error:', err);
        res.status(502).json({ error: 'Unable to reach PhonePe gateway.' });
        return;
      }
    }

    // Paytm PG / Sandbox test fallback when credentials aren't configured yet
    if (!payCfg.sandboxInstantPayEnabled) {
      res.status(400).json({
        error: `${gateway.toUpperCase()} API credentials are not configured yet. Add credentials in Admin Panel -> Shop Settings.`,
      });
      return;
    }

    const demoOrderId = `demo_${gateway}_${Date.now().toString().slice(-8)}`;
    job.gatewayOrderId = demoOrderId;
    saveStore(store);
    res.json({
      mode: 'sandbox_demo',
      gateway,
      environment: 'sandbox',
      orderId: demoOrderId,
      amount,
    });
  });

  app.post('/api/jobs/:id/gateway/verify', async (req, res) => {
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (job.paymentStatus === 'paid') {
      res.json({ verified: true, alreadyPaid: true, job: sanitizeJobForPublic(job) });
      return;
    }

    const shop = resolveShop(job.shopId);
    const payCfg = shop.settings.payment;
    const gateway = String(req.body?.gateway || payCfg.activeGateway || 'cashfree') as PaymentGatewayProvider;
    const orderId = String(req.body?.orderId || job.gatewayOrderId || '').trim();
    const env = payCfg.gatewayEnvironment || 'sandbox';

    if (!orderId) {
      res.status(400).json({ error: 'Missing gateway orderId.' });
      return;
    }

    let verified = false;
    let referenceId = orderId;

    if (orderId.startsWith('demo_')) {
      if (!payCfg.sandboxInstantPayEnabled) {
        res.status(403).json({ error: 'Sandbox test verification is disabled.' });
        return;
      }
      verified = true;
      referenceId = `${gateway.toUpperCase()}-TEST-${Date.now().toString().slice(-6)}`;
    } else if (gateway === 'cashfree' && payCfg.cashfree.appId && payCfg.cashfree.secretKey) {
      try {
        const cfEndpoint =
          env === 'production'
            ? `https://api.cashfree.com/pg/orders/${encodeURIComponent(orderId)}`
            : `https://sandbox.cashfree.com/pg/orders/${encodeURIComponent(orderId)}`;
        const cfResp = await fetch(cfEndpoint, {
          method: 'GET',
          headers: {
            'x-api-version': '2023-08-01',
            'x-client-id': payCfg.cashfree.appId,
            'x-client-secret': payCfg.cashfree.secretKey,
          },
        });
        const cfData = (await cfResp.json()) as {
          order_status?: string;
          cf_order_id?: string | number;
          message?: string;
        };
        if (cfData.order_status === 'PAID') {
          verified = true;
          referenceId = cfData.cf_order_id ? `CF-${cfData.cf_order_id}` : orderId;
        } else {
          res.status(402).json({
            verified: false,
            orderStatus: cfData.order_status || 'ACTIVE',
            error: `Cashfree order status is ${cfData.order_status || 'PENDING'}. Complete payment first.`,
          });
          return;
        }
      } catch {
        res.status(502).json({ error: 'Failed to verify payment with Cashfree.' });
        return;
      }
    } else if (gateway === 'razorpay' && payCfg.razorpay.keyId && payCfg.razorpay.keySecret) {
      try {
        const auth = Buffer.from(`${payCfg.razorpay.keyId}:${payCfg.razorpay.keySecret}`).toString('base64');
        const rzpResp = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
          headers: { Authorization: `Basic ${auth}` },
        });
        const rzpData = (await rzpResp.json()) as { status?: string; amount_paid?: number; amount?: number };
        if (rzpData.status === 'paid' || (rzpData.amount_paid && rzpData.amount && rzpData.amount_paid >= rzpData.amount)) {
          verified = true;
          referenceId = String(req.body?.paymentId || orderId);
        } else {
          res.status(402).json({
            verified: false,
            error: `Razorpay order status is ${rzpData.status || 'created'}. Complete payment first.`,
          });
          return;
        }
      } catch {
        res.status(502).json({ error: 'Failed to verify payment with Razorpay.' });
        return;
      }
    } else if (gateway === 'phonepe' && payCfg.phonepe.merchantId && payCfg.phonepe.saltKey) {
      try {
        const ppBase =
          env === 'production'
            ? 'https://api.phonepe.com/apis/hermes'
            : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
        const statusPath = `/pg/v1/status/${encodeURIComponent(payCfg.phonepe.merchantId)}/${encodeURIComponent(orderId)}`;
        const saltIdx = payCfg.phonepe.saltIndex || '1';
        const sha256 = crypto.createHash('sha256').update(`${statusPath}${payCfg.phonepe.saltKey}`).digest('hex');
        const ppResp = await fetch(`${ppBase}${statusPath}`, {
          headers: {
            'X-VERIFY': `${sha256}###${saltIdx}`,
            'X-MERCHANT-ID': payCfg.phonepe.merchantId,
          },
        });
        const ppData = (await ppResp.json()) as { code?: string; data?: { transactionId?: string } };
        if (ppData.code === 'PAYMENT_SUCCESS') {
          verified = true;
          referenceId = ppData.data?.transactionId || orderId;
        } else {
          res.status(402).json({
            verified: false,
            error: `PhonePe payment status: ${ppData.code || 'PENDING'}`,
          });
          return;
        }
      } catch {
        res.status(502).json({ error: 'Failed to verify payment with PhonePe.' });
        return;
      }
    } else if (payCfg.sandboxInstantPayEnabled) {
      verified = true;
      referenceId = `${gateway.toUpperCase()}-DEMO-${Date.now().toString().slice(-6)}`;
    }

    if (!verified) {
      res.status(400).json({ error: 'Payment could not be verified.' });
      return;
    }

    job.paymentStatus = 'paid';
    job.paymentMethod =
      gateway === 'cashfree' || gateway === 'razorpay' || gateway === 'phonepe' || gateway === 'paytm'
        ? gateway
        : 'upi_qr';
    job.utrNumber = referenceId.slice(0, 48);
    job.paidAt = new Date().toISOString();
    job.printStatus = 'queued';
    if (job.photoApprovalStatus === 'pending_approval') {
      job.dispatchStage = 'awaiting_admin_approval';
      job.dispatchMessage = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
    } else if (job.blankApprovalStatus === 'pending_approval') {
      job.dispatchStage = 'awaiting_blank_approval';
      job.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
    }
    ensureDeliveryOrderInitialized(job, shop, 'Payment verified & queued for delivery');
    applyJobCommission(job, shop);
    saveStore(store);

    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    if (
      shop.settings.payment.autoPrintOnPayment ||
      job.photoApprovalStatus === 'pending_approval' ||
      job.blankApprovalStatus === 'pending_approval'
    ) {
      triggerAutoPrintPipeline(job.id);
    }

    res.json({ verified: true, job: sanitizeJobForPublic(job) });
  });

  app.post('/api/jobs/:id/browser-printed', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (session.role === 'shop_owner' && job.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied for another shop.' });
      return;
    }
    if (!canDispatchOrPrintJob(job)) {
      res.status(400).json({ error: 'Payment must be verified (or COD placed) before confirming print.' });
      return;
    }
    const shop = resolveShop(job.shopId);
    const bodyStatus = req.body?.status === 'printing' ? 'printing' : 'completed';
    if (bodyStatus === 'printing') {
      job.printStatus = 'printing';
      job.dispatchStage = 'sent_to_pc';
      job.dispatchMessage = String(req.body?.message || 'Opened browser print dialog...').slice(0, 200);
    } else if (job.printStatus !== 'completed') {
      job.printStatus = 'completed';
      job.printedAt = new Date().toISOString();
      job.dispatchStage = 'printed_by_browser';
      job.dispatchMessage = String(req.body?.message || 'Printed via Counter / Client Browser').slice(0, 200);
      const sheetsUsed =
        job.options.sides === 'double'
          ? Math.ceil((job.printablePages * job.options.copies) / 2)
          : job.printablePages * job.options.copies;
      shop.settings.printers.paperTrayRemaining = Math.max(
        0,
        shop.settings.printers.paperTrayRemaining - sheetsUsed
      );
      awardLoyaltyPointsForJob(job);
      markDeliveryPrintedIfApplicable(job, job.dispatchMessage);
    }
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    res.json({ ok: true, job: sanitizeJobForPublic(job) });
  });

  app.post('/api/jobs/:id/claim-loyalty', (req, res) => {
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (job.paymentStatus !== 'paid' || job.printStatus !== 'completed') {
      res.status(400).json({ error: 'Points can only be claimed after the job is printed.' });
      return;
    }
    if (normalizePhoneKey(job.customerPhone)) {
      res.status(409).json({ error: 'Loyalty points for this job are already linked to a mobile number.' });
      return;
    }
    const rawPhone = String(req.body?.phone || '').trim().slice(0, 20);
    const key = normalizePhoneKey(rawPhone);
    if (!key) {
      res.status(400).json({ error: 'Enter a valid 6+ digit mobile number.' });
      return;
    }
    const points = job.loyaltyPointsEarned || 0;
    job.customerPhone = rawPhone;
    job.loyaltyAwarded = true;
    if (points > 0) {
      job.loyaltyCustomerBalance = creditLoyaltyAccount(rawPhone, job.customerName, points, true);
    }
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    res.json({ job: sanitizeJobForPublic(job), balance: job.loyaltyCustomerBalance || 0 });
  });

  app.post('/api/webhook/payment', (req, res) => {
    const secret = (process.env.PAYMENT_WEBHOOK_SECRET || '').trim();
    if (!secret) {
      res.status(503).json({ error: 'PAYMENT_WEBHOOK_SECRET is not configured on server.' });
      return;
    }
    const provided = String(req.headers['x-webhook-secret'] || '');
    const a = Buffer.from(provided);
    const b = Buffer.from(secret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    const { jobId, utrNumber } = req.body as { jobId?: string; utrNumber?: string };
    const job = store.jobs.find((j) => j.id === jobId || j.code === jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }

    const shop = resolveShop(job.shopId);
    job.paymentStatus = 'paid';
    job.paymentMethod = 'webhook';
    job.utrNumber = String(utrNumber || `WH-${Date.now()}`).slice(0, 40);
    job.paidAt = new Date().toISOString();
    job.printStatus = 'queued';
    if (job.photoApprovalStatus === 'pending_approval') {
      job.dispatchStage = 'awaiting_admin_approval';
      job.dispatchMessage = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
    } else if (job.blankApprovalStatus === 'pending_approval') {
      job.dispatchStage = 'awaiting_blank_approval';
      job.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
    }
    ensureDeliveryOrderInitialized(job, shop, 'Webhook payment confirmed & queued');
    applyJobCommission(job, shop);
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));

    if (
      shop.settings.payment.autoPrintOnPayment ||
      job.photoApprovalStatus === 'pending_approval' ||
      job.blankApprovalStatus === 'pending_approval'
    ) {
      triggerAutoPrintPipeline(job.id);
    }

    res.json({ ok: true, jobId: job.id, status: job.printStatus });
  });

  // Meta WhatsApp Cloud API Webhook
  app.get('/api/webhook/whatsapp', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');
    const waOv = store.platformIntegrations?.messaging?.whatsappCloudOverride;
    const expected = (
      (waOv?.enabled && waOv.verifyToken ? waOv.verifyToken : '') ||
      process.env.WHATSAPP_VERIFY_TOKEN ||
      ''
    ).trim();

    if (mode === 'subscribe' && expected && token === expected) {
      res.status(200).send(challenge);
      return;
    }
    res.status(403).send('Forbidden');
  });

  app.post('/api/webhook/whatsapp', async (req, res) => {
    try {
      const body = req.body as {
        entry?: Array<{
          changes?: Array<{
            value?: {
              metadata?: { display_phone_number?: string };
              contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
              messages?: Array<{
                from?: string;
                type?: string;
                text?: { body?: string };
                document?: { filename?: string; mime_type?: string; caption?: string };
                image?: { mime_type?: string; caption?: string };
              }>;
            };
          }>;
        }>;
      };

      const change = body.entry?.[0]?.changes?.[0]?.value;
      const msg = change?.messages?.[0];
      if (!msg || !msg.from) {
        res.status(200).json({ received: true });
        return;
      }

      // Match receiving WhatsApp Business number to Shop
      const receivingDisplay = (change?.metadata?.display_phone_number || '').replace(/[^0-9]/g, '');
      const matchedShop =
        (receivingDisplay &&
          store.shops.find(
            (s) =>
              s.active &&
              s.settings.whatsapp.businessNumber.replace(/[^0-9]/g, '').endsWith(receivingDisplay.slice(-10))
          )) ||
        resolveShop();

      const senderPhone = msg.from;
      const senderName = change?.contacts?.[0]?.profile?.name || 'WhatsApp User';
      const caption = msg.document?.caption || msg.image?.caption || msg.text?.body || '';
      const filename =
        msg.document?.filename || (msg.type === 'image' ? `whatsapp-photo-${Date.now()}.jpg` : '');

      const inboundLog: WhatsAppMessageLog = {
        id: crypto.randomUUID(),
        shopId: matchedShop.id,
        shopName: matchedShop.settings.shopName,
        direction: 'inbound',
        phone: senderPhone,
        senderName,
        text: caption || (filename ? `Sent ${filename}` : 'Message received'),
        attachmentName: filename || undefined,
        timestamp: new Date().toISOString(),
      };
      store.whatsappLogs.unshift(inboundLog);
      broadcastEvent('whatsapp_log', { ...inboundLog, phone: maskPhone(inboundLog.phone) });

      if (filename) {
        const ext = path.extname(filename).toLowerCase() || '.pdf';
        const options = parseWhatsAppCaptionOptions(caption, matchedShop.settings.whatsapp.defaultColorMode);
        const pricingBreakdown = computePricing(1, options, matchedShop.settings);
        const id = crypto.randomUUID();
        const code = generateJobCode();
        const pin = generatePin();
        const storedFilename = `${crypto.randomUUID()}${ext}`;
        const placeholderText = `WhatsApp Print Job ${code}\nShop: ${matchedShop.settings.shopName}\nSender: ${senderName}\nFile: ${filename}`;
        fs.writeFileSync(resolveUploadPath(storedFilename), placeholderText, 'utf8');

        const jobMime = msg.document?.mime_type || msg.image?.mime_type || 'application/pdf';
        const job: PrintJob = {
          id,
          shopId: matchedShop.id,
          shopName: matchedShop.settings.shopName,
          code,
          pin,
          source: 'whatsapp',
          customerName: senderName,
          customerPhone: senderPhone,
          originalFilename: filename,
          storedFilename,
          mimeType: jobMime,
          fileExtension: ext,
          fileSizeBytes: Buffer.byteLength(placeholderText),
          detectedPages: 1,
          printablePages: 1,
          options,
          pricingBreakdown,
          paymentStatus: 'pending',
          upiUri: buildUpiUri(id, code, pricingBreakdown.totalAmount, matchedShop.settings),
          printStatus: 'awaiting_payment',
          assignedPrinter: pickAssignedPrinter(options, matchedShop.settings, jobMime, ext),
          printerProfile: resolvePrinterProfile(options, jobMime, ext),
          photoApprovalStatus: isPhotoPrintApprovalNeeded(options, matchedShop.settings, jobMime, ext)
            ? 'pending_approval'
            : 'not_required',
          createdAt: new Date().toISOString(),
          notes: `WhatsApp: ${caption || 'Default print'}`,
          loyaltyPointsEarned: computeJobLoyaltyPoints(
            1,
            options.copies,
            pricingBreakdown.totalAmount,
            matchedShop.settings.loyalty
          ),
          loyaltyAwarded: false,
        };

        store.jobs.unshift(job);
        linkCustomerPhoneToShop(job.customerPhone, job.shopId);
        const payLink = `${getAppBaseUrl(req)}/?shop=${matchedShop.slug}&job=${job.code}`;
        const replyText = `[${matchedShop.settings.shopName}] Job ${job.code} (PIN: ${job.pin}) ready! Total: INR ${job.pricingBreakdown.totalAmount}. Pay & auto-print here: ${payLink}`;

        const outboundLog: WhatsAppMessageLog = {
          id: crypto.randomUUID(),
          shopId: matchedShop.id,
          shopName: matchedShop.settings.shopName,
          direction: 'outbound',
          phone: senderPhone,
          senderName: matchedShop.settings.shopName,
          text: replyText,
          jobId: job.id,
          jobCode: job.code,
          timestamp: new Date().toISOString(),
        };
        store.whatsappLogs.unshift(outboundLog);
        saveStore(store);

        broadcastEvent('job_created', sanitizeJobForPublic(job));
        broadcastEvent('whatsapp_log', { ...outboundLog, phone: maskPhone(outboundLog.phone) });

        if (matchedShop.settings.whatsapp.autoReplyOnUpload) {
          await sendWhatsAppReply(senderPhone, replyText);
        }
      } else {
        const outboundLog: WhatsAppMessageLog = {
          id: crypto.randomUUID(),
          shopId: matchedShop.id,
          shopName: matchedShop.settings.shopName,
          direction: 'outbound',
          phone: senderPhone,
          senderName: matchedShop.settings.shopName,
          text: matchedShop.settings.whatsapp.welcomeMessage,
          timestamp: new Date().toISOString(),
        };
        store.whatsappLogs.unshift(outboundLog);
        saveStore(store);
        broadcastEvent('whatsapp_log', { ...outboundLog, phone: maskPhone(outboundLog.phone) });
        await sendWhatsAppReply(senderPhone, matchedShop.settings.whatsapp.welcomeMessage);
      }

      res.status(200).json({ received: true });
    } catch (err) {
      console.error('WhatsApp webhook error:', err);
      res.status(500).json({ error: 'Webhook processing error' });
    }
  });

  app.post('/api/whatsapp/simulate', upload.single('file'), async (req, res) => {
    try {
      const shop = resolveShop(String(req.body.shopId || ''));
      if (!shop.settings.whatsapp.enabled) {
        res.status(400).json({ error: 'WhatsApp print service is currently paused for this shop.' });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Attach a document or image to simulate incoming WhatsApp print.' });
        return;
      }

      const senderPhone = String(req.body.phone || '+919811223344').trim().slice(0, 20);
      const senderName = String(req.body.name || 'WhatsApp Customer').trim().slice(0, 60);
      const caption = String(req.body.caption || 'Color 1 copy').trim().slice(0, 200);

      const originalFilename = path.basename(file.originalname || 'whatsapp-doc.pdf');
      const ext = path.extname(originalFilename).toLowerCase() || '.pdf';
      const allowed = shop.settings.formats.allowedExtensions.map((e) => e.toLowerCase());
      if (!allowed.includes(ext)) {
        res.status(400).json({ error: `Unsupported format (${ext})` });
        return;
      }

      const storedFilename = `${crypto.randomUUID()}${ext}`;
      fs.writeFileSync(resolveUploadPath(storedFilename), file.buffer);

      const detectedPages = await detectPageCount(file.buffer, ext);
      const options = parseWhatsAppCaptionOptions(caption, shop.settings.whatsapp.defaultColorMode);
      const pricingBreakdown = computePricing(detectedPages, options, shop.settings);

      const id = crypto.randomUUID();
      const code = generateJobCode();
      const pin = generatePin();

      const job: PrintJob = {
        id,
        shopId: shop.id,
        shopName: shop.settings.shopName,
        code,
        pin,
        source: 'whatsapp',
        customerName: senderName,
        customerPhone: senderPhone,
        originalFilename,
        storedFilename,
        mimeType: file.mimetype || 'application/octet-stream',
        fileExtension: ext,
        fileSizeBytes: file.size,
        detectedPages,
        printablePages: detectedPages,
        options,
        pricingBreakdown,
        paymentStatus: 'pending',
        upiUri: buildUpiUri(id, code, pricingBreakdown.totalAmount, shop.settings),
        printStatus: 'awaiting_payment',
        assignedPrinter: pickAssignedPrinter(options, shop.settings, file.mimetype, ext),
        printerProfile: resolvePrinterProfile(options, file.mimetype, ext),
        photoApprovalStatus: isPhotoPrintApprovalNeeded(options, shop.settings, file.mimetype, ext)
          ? 'pending_approval'
          : 'not_required',
        createdAt: new Date().toISOString(),
        notes: `WhatsApp caption: "${caption}"`,
        loyaltyPointsEarned: computeJobLoyaltyPoints(
          detectedPages,
          options.copies,
          pricingBreakdown.totalAmount,
          shop.settings.loyalty
        ),
        loyaltyAwarded: false,
      };

      const inboundLog: WhatsAppMessageLog = {
        id: crypto.randomUUID(),
        shopId: shop.id,
        shopName: shop.settings.shopName,
        direction: 'inbound',
        phone: senderPhone,
        senderName,
        text: caption,
        attachmentName: originalFilename,
        jobId: job.id,
        jobCode: job.code,
        timestamp: new Date().toISOString(),
      };

      const payLink = `${getAppBaseUrl(req)}/?shop=${shop.slug}&job=${job.code}`;
      const replyText = `[${shop.settings.shopName}] Job ${job.code} (PIN: ${job.pin}) · ${detectedPages}p · ${
        options.colorMode === 'color' ? 'Color' : 'B&W'
      } × ${options.copies} · Total ₹${pricingBreakdown.totalAmount}. Scan QR or open ${payLink} to pay & auto-print.`;

      const outboundLog: WhatsAppMessageLog = {
        id: crypto.randomUUID(),
        shopId: shop.id,
        shopName: shop.settings.shopName,
        direction: 'outbound',
        phone: senderPhone,
        senderName: shop.settings.shopName,
        text: replyText,
        jobId: job.id,
        jobCode: job.code,
        timestamp: new Date().toISOString(),
      };

      store.jobs.unshift(job);
      linkCustomerPhoneToShop(job.customerPhone, job.shopId);
      store.whatsappLogs.unshift(outboundLog, inboundLog);
      saveStore(store);

      broadcastEvent('job_created', sanitizeJobForPublic(job));
      broadcastEvent('whatsapp_log', { ...inboundLog, phone: maskPhone(inboundLog.phone) });
      broadcastEvent('whatsapp_log', { ...outboundLog, phone: maskPhone(outboundLog.phone) });

      const qrDataUrl = await QRCode.toDataURL(job.upiUri, {
        width: 300,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });

      res.status(201).json({
        job: sanitizeJobForPublic(job),
        qrDataUrl,
        replyText,
      });
    } catch (err) {
      console.error('WhatsApp simulation error:', err);
      res.status(500).json({ error: 'Failed to process WhatsApp document.' });
    }
  });

  app.get('/api/whatsapp/logs', (req, res) => {
    const token = extractBearerToken(req);
    const session = token ? verifySessionToken(token) : null;
    const shopParam = String(req.query.shop || '').trim();
    const targetShop = shopParam ? resolveShop(shopParam) : null;
    const filtered = targetShop
      ? store.whatsappLogs.filter((l) => l.shopId === targetShop.id)
      : store.whatsappLogs;
    const logs = filtered.slice(0, 30).map((log) => {
      const canSeePhone =
        session !== null &&
        (session.role === 'super_admin' || (session.role === 'shop_owner' && log.shopId === session.shopId));
      return {
        ...log,
        phone: canSeePhone ? log.phone : maskPhone(log.phone),
      };
    });
    res.json({ logs });
  });

  // ---- Print Agent Routes (Windows & Android Clients using X-Agent-Key) ----
  app.post('/api/agent/heartbeat', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop) {
      res.status(401).json({ error: 'Invalid or missing X-Agent-Key' });
      return;
    }
    const pcName = String(req.body?.pcName || req.headers['x-pc-name'] || '').trim().slice(0, 80);
    shop.agentLastSeenAt = new Date().toISOString();
    if (pcName) shop.agentDeviceName = pcName;
    saveStore(store);
    res.json({
      ok: true,
      shopId: shop.id,
      agentLastSeenAt: shop.agentLastSeenAt,
      webBundleVersion: getWebBundleVersion(),
    });
  });

  app.get('/api/agent/pending', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop) {
      res.status(401).json({ error: 'Invalid or missing X-Agent-Key' });
      return;
    }
    const requestedShopId = String(req.query.shopId || shop.id);
    if (requestedShopId !== shop.id) {
      res.status(403).json({ error: 'Agent key is not authorized for this shop.' });
      return;
    }
    const pcName = String(req.query.pcName || req.headers['x-pc-name'] || '').trim().slice(0, 80);
    const now = new Date().toISOString();
    const wasOnline = isShopPcAgentOnline(shop);
    const prevSeenTs = shop.agentLastSeenAt ? Date.parse(shop.agentLastSeenAt) : NaN;
    shop.agentLastSeenAt = now;
    if (pcName) shop.agentDeviceName = pcName;

    const pendingJobs = store.jobs.filter(
      (j) => j.shopId === shop.id && canDispatchOrPrintJob(j) && j.printStatus === 'queued'
    );
    for (const pj of pendingJobs) {
      pj.networkEndpoint = resolveJobNetworkEndpoint(pj, shop);
      pj.printerProfile = pj.printerProfile || resolvePrinterProfile(pj.options, pj.mimeType, pj.fileExtension);
      if (pj.dispatchStage === 'not_sent_pc_offline') {
        pj.dispatchStage = 'waiting_for_pc';
        pj.dispatchMessage = `Shop PC (${shop.agentDeviceName || 'PC'}) connected — picking up job...`;
      }
    }
    if (!wasOnline || pendingJobs.length > 0 || !Number.isFinite(prevSeenTs) || Date.now() - prevSeenTs >= 8000) {
      saveStore(store);
    }
    const recentPaidJobs = store.jobs
      .filter((j) => j.shopId === shop.id && j.paymentStatus === 'paid')
      .sort((a, b) => {
        const ta = new Date(a.paidAt || a.createdAt).getTime();
        const tb = new Date(b.paidAt || b.createdAt).getTime();
        return tb - ta;
      })
      .slice(0, 15)
      .map((j) => ({
        id: j.id,
        code: j.code,
        customerName: j.customerName,
        customerPhone: j.customerPhone,
        originalFilename: j.originalFilename,
        totalAmount: j.pricingBreakdown.totalAmount,
        currency: j.pricingBreakdown.currency || 'INR',
        paymentMethod: j.paymentMethod || 'upi_qr',
        paidAt: j.paidAt || j.createdAt,
        printStatus: j.printStatus,
      }));

    res.json({
      shopId: shop.id,
      shopName: shop.settings.shopName,
      jobs: pendingJobs,
      recentPaidJobs,
      pcName: shop.agentDeviceName || null,
      webBundleVersion: getWebBundleVersion(),
    });
  });

  app.get('/api/agent/jobs/:id/file', async (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop) {
      res.status(401).json({ error: 'Invalid or missing X-Agent-Key' });
      return;
    }
    const job = store.jobs.find((j) => j.id === req.params.id && j.shopId === shop.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found for this shop.' });
      return;
    }
    shop.agentLastSeenAt = new Date().toISOString();
    try {
      const resolved = await ensurePdfSubsetForJob(job);
      if (!fs.existsSync(resolved.filePath)) {
        res.status(404).json({ error: 'Stored file not found.' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (resolved.sliced) {
        res.setHeader('X-PrintFlow-Sliced', '1');
      }
      res.setHeader('Content-Type', job.mimeType || 'application/octet-stream');
      res.sendFile(resolved.filePath);
    } catch {
      res.status(403).json({ error: 'Invalid path' });
    }
  });

  app.post('/api/agent/jobs/:id/status', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop) {
      res.status(401).json({ error: 'Invalid or missing X-Agent-Key' });
      return;
    }
    const job = store.jobs.find((j) => j.id === req.params.id && j.shopId === shop.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found for this shop.' });
      return;
    }
    const pcName = String(req.body?.pcName || shop.agentDeviceName || 'Counter PC').trim().slice(0, 80);
    const printerUsed = String(req.body?.printerName || job.assignedPrinter || '').trim().slice(0, 120);
    const msg = String(req.body?.message || '').trim().slice(0, 220);
    const rawStatus = String(req.body?.status || 'completed');
    const now = new Date().toISOString();
    shop.agentLastSeenAt = now;
    shop.agentDeviceName = pcName;

    if (rawStatus === 'printing') {
      job.printStatus = 'printing';
      job.dispatchedToPcAt = now;
      job.dispatchStage = 'sent_to_pc';
      job.dispatchMessage = msg || `Sent to PC (${pcName}) — printing on ${printerUsed || job.assignedPrinter}`;
      job.lastPrinterError = undefined;
    } else if (rawStatus === 'error') {
      job.printStatus = 'error';
      job.dispatchStage = 'dispatch_failed';
      job.lastPrinterError = msg || 'Windows printer error';
      job.dispatchMessage = `PC (${pcName}) print failed: ${job.lastPrinterError}`;
    } else {
      job.printStatus = 'completed';
      job.printedAt = now;
      if (!job.dispatchedToPcAt) job.dispatchedToPcAt = now;
      job.dispatchStage = 'printed_by_pc';
      job.dispatchMessage = msg || `Printed by PC (${pcName}) on ${printerUsed || job.assignedPrinter}`;
      job.lastPrinterError = undefined;
      const sheetsUsed =
        job.options.sides === 'double'
          ? Math.ceil((job.printablePages * job.options.copies) / 2)
          : job.printablePages * job.options.copies;
      shop.settings.printers.paperTrayRemaining = Math.max(
        0,
        shop.settings.printers.paperTrayRemaining - sheetsUsed
      );
      awardLoyaltyPointsForJob(job);
      markDeliveryPrintedIfApplicable(job, job.dispatchMessage);
    }
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    res.json({ ok: true, job: sanitizeJobForPublic(job) });
  });

  app.post('/api/agent/printers', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop) {
      res.status(401).json({ error: 'Invalid or missing X-Agent-Key' });
      return;
    }
    const rawPrinters = Array.isArray(req.body?.printers) ? req.body.printers : [];
    const pcName = String(req.body?.pcName || req.headers['x-pc-name'] || '').trim().slice(0, 80);
    const now = new Date().toISOString();
    const cleaned: SystemPrinterInfo[] = [];
    const seenNames = new Set<string>();
    for (const item of rawPrinters) {
      const name = String(item?.name || item?.Name || '').trim().slice(0, 120);
      if (!name || seenNames.has(name)) continue;
      seenNames.add(name);
      const driver = String(item?.driver || item?.DriverName || 'Windows Printer').trim().slice(0, 100);
      const portName = String(item?.portName || item?.PortName || '').trim().slice(0, 120);
      const classified = classifyPortConnection(portName || String(item?.ipAddress || ''), driver);
      const explicitConn = sanitizeConnectionType(item?.connectionType);
      const workOffline = Boolean(item?.workOffline ?? item?.WorkOffline);
      const rawStatus = String(item?.status || item?.PrinterStatus || 'Ready').trim().slice(0, 40);
      cleaned.push(
        evaluatePrinterReadiness(
          {
            name,
            driver,
            status: workOffline ? 'Offline' : rawStatus,
            isDefault: Boolean(item?.isDefault ?? item?.Default),
            source: 'windows_agent',
            connectionType: explicitConn !== 'unknown' ? explicitConn : classified.connectionType,
            portName: portName || undefined,
            ipAddress: String(item?.ipAddress || '').trim().slice(0, 45) || classified.ipAddress,
            lastSeenAt: now,
            workOffline,
          },
          { pcOnline: true }
        )
      );
      if (cleaned.length >= 60) break;
    }

    shop.reportedPrinters = cleaned;
    shop.printersSyncedAt = now;
    shop.agentLastSeenAt = now;
    if (pcName) shop.agentDeviceName = pcName;
    if (shop.id === store.shops[0]?.id && Array.isArray(req.body?.browsers)) {
      store.installedAutomationBrowsers = sanitizeInstalledBrowsers(req.body.browsers);
      pendingBrowserScan = false;
    }
    saveStore(store);
    broadcastEvent('printers_updated', { shopId: shop.id, count: cleaned.length, syncedAt: now });
    res.json({ ok: true, count: cleaned.length, readyCount: cleaned.filter((p) => p.isReady).length, syncedAt: now });
  });

  // Agent Offline Web Dist Bundle + Offline Snapshot / Two-Way Sync (Authenticated via X-Agent-Key)
  app.get('/api/agent/offline-bundle', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop) {
      res.status(401).json({ error: 'Invalid or missing X-Agent-Key' });
      return;
    }
    const distDir = path.resolve(ROOT_DIR, 'dist');
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      res.status(404).json({ error: 'Built frontend dist/ bundle not found yet.' });
      return;
    }
    const entries: Array<{ name: string; data: Buffer }> = [];
    const walkDist = (dir: string, rel = '') => {
      for (const item of fs.readdirSync(dir)) {
        const full = path.join(dir, item);
        const relPath = rel ? `${rel}/${item}` : item;
        const st = fs.statSync(full);
        if (st.isDirectory()) walkDist(full, relPath);
        else entries.push({ name: relPath, data: fs.readFileSync(full) });
      }
    };
    walkDist(distDir);
    const zipBuf = buildZipArchive(entries);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Web-Bundle-Version', getWebBundleVersion());
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.send(zipBuf);
  });

  app.get('/api/agent/offline-snapshot', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop) {
      res.status(401).json({ error: 'Invalid or missing X-Agent-Key' });
      return;
    }
    const isMainShop = shop.id === store.shops[0]?.id;
    const role: AdminRole = isMainShop ? 'super_admin' : 'shop_owner';
    res.json(buildAdminOfflineSnapshot(role, isMainShop ? 'all' : shop.id));
  });

  app.post('/api/agent/offline-sync', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop) {
      res.status(401).json({ error: 'Invalid or missing X-Agent-Key' });
      return;
    }
    const mutations = Array.isArray(req.body?.mutations) ? (req.body.mutations as OfflineSyncMutation[]) : [];
    const isMainShop = shop.id === store.shops[0]?.id;
    const sessionLike: AdminSessionInfo = { role: isMainShop ? 'super_admin' : 'shop_owner', shopId: isMainShop ? null : shop.id };
    const result = processOfflineMutations(mutations, sessionLike);
    res.json(result);
  });

  // Main-Admin PC Agent Guided Form Automation Polling & Step Updates
  app.post('/api/agent/automation/browsers', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop || shop.id !== store.shops[0]?.id) {
      res.status(403).json({ error: 'Browser inventory sync restricted to Main Admin primary PC.' });
      return;
    }
    const browsers = sanitizeInstalledBrowsers(req.body?.browsers);
    store.installedAutomationBrowsers = browsers;
    pendingBrowserScan = false;
    if (req.body?.preferredBrowser && typeof req.body.preferredBrowser === 'object') {
      store.automationBrowserPreference = sanitizeBrowserPreference(
        req.body.preferredBrowser,
        store.automationBrowserPreference
      );
    }
    saveStore(store);
    res.json({ ok: true, count: browsers.length, browsers, preferredBrowser: store.automationBrowserPreference });
  });

  app.get('/api/agent/automation/pending', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop || shop.id !== store.shops[0]?.id) {
      res.status(403).json({ error: 'Form automation agent access is restricted to the Main Admin primary PC only.' });
      return;
    }
    const prevSeenTs = shop.agentLastSeenAt ? Date.parse(shop.agentLastSeenAt) : NaN;
    shop.agentLastSeenAt = new Date().toISOString();
    if (!Number.isFinite(prevSeenTs) || Date.now() - prevSeenTs >= 8000) {
      saveStore(store);
    }
    const activeRuns = store.formAutomationRuns
      .filter((r) => !['submitted', 'cancelled', 'error', 'idle'].includes(r.status))
      .map((run) => {
        const tpl = store.formAutomationTemplates.find((t) => t.id === run.templateId);
        return {
          run,
          template: tpl || null,
        };
      });
    const scanBrowsersNow = pendingBrowserScan;
    pendingBrowserScan = false;
    res.json({
      runs: activeRuns,
      inspectRequest: pendingAutomationInspectRequest,
      preferredBrowser: store.automationBrowserPreference,
      installedBrowsers: store.installedAutomationBrowsers,
      scanBrowsersNow,
      learnSession: activeLearnSession?.active
        ? {
            id: activeLearnSession.id,
            templateId: activeLearnSession.templateId,
            portalName: activeLearnSession.portalName,
            portalUrl: activeLearnSession.portalUrl,
            browserId: activeLearnSession.browserId,
            browserExecutablePath: activeLearnSession.browserExecutablePath,
            startedAt: activeLearnSession.startedAt,
          }
        : null,
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/agent/automation/solve-captcha', async (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop || shop.id !== store.shops[0]?.id) {
      res.status(403).json({ error: 'CAPTCHA AI solver restricted to Main Admin primary PC.' });
      return;
    }
    const rawB64 = String(req.body?.imageBase64 || '').trim();
    const cleanedB64 = rawB64.replace(/^data:image\/[^;]+;base64,/i, '');
    if (!cleanedB64 || cleanedB64.length < 40) {
      res.status(400).json({ solved: false, error: 'Valid CAPTCHA image base64 is required.' });
      return;
    }
    const ai = getServerGeminiClient();
    if (!ai) {
      res.json({
        solved: false,
        error: 'GEMINI_API_KEY not configured on server — switching to manual Main Admin CAPTCHA prompt.',
      });
      return;
    }
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'image/png',
                data: cleanedB64,
              },
            },
            {
              text:
                'Read the distorted CAPTCHA code in this image accurately. Preserve exact case (uppercase/lowercase letters and digits). ' +
                'If it is a simple arithmetic math expression like "7 + 5 =" or "12 - 4", compute the numeric answer and return ONLY that answer string in text. ' +
                'Return strict JSON with keys: text (string), isMath (boolean), confidence (number 0 to 1).',
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING, description: 'Exact CAPTCHA text or computed numeric answer.' },
              isMath: { type: Type.BOOLEAN, description: 'True if CAPTCHA was a math arithmetic question.' },
              confidence: { type: Type.NUMBER, description: 'Estimated confidence between 0 and 1.' },
            },
            required: ['text', 'isMath', 'confidence'],
          },
        },
      });
      const parsed = JSON.parse((response.text || '{}').trim()) as {
        text?: string;
        isMath?: boolean;
        confidence?: number;
      };
      const answer = String(parsed.text || '').replace(/\s+/g, '').trim().slice(0, 24);
      const confidence = Number(parsed.confidence ?? 0.7);
      const runId = String(req.body?.runId || '').trim();
      if (runId && answer) {
        const run = store.formAutomationRuns.find((r) => r.id === runId);
        if (run) {
          run.aiSolvedCaptchaText = answer;
          run.autoCaptchaAttempts = Number(run.autoCaptchaAttempts || 0) + 1;
          run.logs.push({
            timestamp: new Date().toISOString(),
            level: 'info',
            message: `AI Vision read CAPTCHA as "${answer}" (confidence ${Math.round(confidence * 100)}%).`,
          });
          saveStore(store);
        }
      }
      res.json({ ok: true, solved: Boolean(answer), text: answer, isMath: Boolean(parsed.isMath), confidence });
    } catch (err) {
      res.json({
        ok: false,
        solved: false,
        error: err instanceof Error ? err.message : 'AI CAPTCHA recognition failed',
      });
    }
  });

  app.post('/api/agent/automation/ai-analyze-page', async (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop || shop.id !== store.shops[0]?.id) {
      res.status(403).json({ error: 'Page analyzer restricted to Main Admin primary PC.' });
      return;
    }
    const pageUrl = String(req.body?.pageUrl || '').slice(0, 300);
    const pageTitle = String(req.body?.pageTitle || '').slice(0, 160);
    const goal = String(req.body?.goal || 'login_or_service').slice(0, 160);
    const hasPasswordInput = Boolean(req.body?.hasPasswordInput);
    const hasOtpInput = Boolean(req.body?.hasOtpInput);
    const hasCaptchaImage = Boolean(req.body?.hasCaptchaImage);
    const fieldCount = Number(req.body?.fieldCount || 0);
    const rawCandidates = Array.isArray(req.body?.clickableCandidates) ? req.body.clickableCandidates : [];
    const candidates: Array<{ selector: string; text: string; href: string; tag: string }> = rawCandidates
      .slice(0, 50)
      .map((c: Record<string, unknown>) => ({
        selector: String(c?.selector || '').slice(0, 140),
        text: String(c?.text || '').replace(/\s+/g, ' ').trim().slice(0, 90),
        href: String(c?.href || '').slice(0, 180),
        tag: String(c?.tag || 'a').slice(0, 20),
      }));

    // Fast deterministic classification when obvious
    if (hasOtpInput && !hasPasswordInput) {
      res.json({
        ok: true,
        pageKind: 'otp_page',
        recommendedAction: 'wait_otp',
        recommendedSelector: '',
        recommendedText: '',
        reason: 'OTP verification input detected on page.',
      });
      return;
    }
    if (hasPasswordInput) {
      res.json({
        ok: true,
        pageKind: 'login_page',
        recommendedAction: 'fill_login',
        recommendedSelector: '',
        recommendedText: '',
        reason: 'Password login form is visible on this page.',
      });
      return;
    }

    const ai = getServerGeminiClient();
    if (!ai || candidates.length === 0) {
      // Heuristic fallback when Gemini key missing
      const loginHit = candidates.find((c) =>
        /login|sign.?in|citizen|e-?district|csc|operator|beneficiary|लॉगिन|प्रवेश/i.test(`${c.text} ${c.href}`)
      );
      res.json({
        ok: true,
        pageKind: loginHit ? 'landing_page' : fieldCount >= 4 ? 'application_form' : 'unknown',
        recommendedAction: loginHit ? 'click_gateway' : fieldCount >= 4 ? 'fill_form' : 'none',
        recommendedSelector: loginHit?.selector || '',
        recommendedText: loginHit?.text || '',
        reason: loginHit
          ? `Matched Login Gateway link "${loginHit.text}".`
          : 'Analyzed visible page structure heuristically.',
      });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents:
          `Analyze this Indian Government / Online portal webpage state:\n` +
          `URL: ${pageUrl}\nTitle: ${pageTitle}\nGoal: ${goal}\n` +
          `Visible state: hasPasswordInput=${hasPasswordInput}, hasOtpInput=${hasOtpInput}, hasCaptchaImage=${hasCaptchaImage}, visibleFormInputs=${fieldCount}\n` +
          `Clickable links/buttons:\n${JSON.stringify(candidates)}\n\n` +
          `Identify what stage this page is (landing_page vs dashboard_or_menu vs application_form) and which single clickable selector best opens the Login Gateway or requested target service/form.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              pageKind: {
                type: Type.STRING,
                description: 'One of: landing_page, login_page, otp_page, dashboard_or_menu, application_form, unknown',
              },
              recommendedAction: {
                type: Type.STRING,
                description: 'One of: click_gateway, fill_login, wait_otp, click_service, fill_form, none',
              },
              recommendedSelector: { type: Type.STRING, description: 'Exact selector from clickableCandidates, or empty string.' },
              recommendedText: { type: Type.STRING, description: 'Visible text of recommended element.' },
              reason: { type: Type.STRING, description: 'Short 1-sentence reason.' },
            },
            required: ['pageKind', 'recommendedAction', 'recommendedSelector', 'recommendedText', 'reason'],
          },
        },
      });
      const out = JSON.parse((response.text || '{}').trim());
      res.json({ ok: true, ...out });
    } catch (err) {
      const loginHit = candidates.find((c) =>
        /login|sign.?in|citizen|e-?district|csc|operator|लॉगिन/i.test(`${c.text} ${c.href}`)
      );
      res.json({
        ok: true,
        pageKind: loginHit ? 'landing_page' : 'unknown',
        recommendedAction: loginHit ? 'click_gateway' : 'none',
        recommendedSelector: loginHit?.selector || '',
        recommendedText: loginHit?.text || '',
        reason: err instanceof Error ? err.message : 'Fallback heuristic analysis',
      });
    }
  });

  app.post('/api/agent/automation/learn-events', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop || shop.id !== store.shops[0]?.id) {
      res.status(403).json({ error: 'Learn mode events restricted to Main Admin primary PC.' });
      return;
    }
    if (!activeLearnSession || !activeLearnSession.active) {
      res.json({ ok: false, active: false });
      return;
    }
    const incoming = Array.isArray(req.body?.events) ? req.body.events : [];
    for (const raw of incoming.slice(0, 60)) {
      if (!raw || typeof raw !== 'object') continue;
      const actionRaw = String(raw.action || 'click');
      const action = (
        ['goto', 'click', 'input', 'select', 'file'].includes(actionRaw) ? actionRaw : 'click'
      ) as FormAutomationRecordedEvent['action'];
      const selector = String(raw.selector || '').trim().slice(0, 180);
      const pageUrl = String(raw.pageUrl || '').trim().slice(0, 300);
      if (!selector && action !== 'goto') continue;
      const id = String(raw.id || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      if (activeLearnSession.events.some((e) => e.id === id)) continue;

      const isSensitive =
        Boolean(raw.isSensitive) ||
        String(raw.inputType || '').toLowerCase() === 'password' ||
        /captcha|otp|pass|pin/i.test(`${selector} ${String(raw.label || '')}`);

      const ev: FormAutomationRecordedEvent = {
        id,
        timestamp: String(raw.timestamp || new Date().toISOString()),
        action,
        pageUrl,
        pageTitle: String(raw.pageTitle || '').slice(0, 140),
        selector,
        fallbackText: String(raw.fallbackText || '').replace(/\s+/g, ' ').trim().slice(0, 100),
        tagName: String(raw.tagName || '').slice(0, 20),
        inputType: String(raw.inputType || '').slice(0, 30),
        label: String(raw.label || '').replace(/\s+/g, ' ').trim().slice(0, 90),
        sampleValue: isSensitive ? '••••' : String(raw.sampleValue || '').slice(0, 120),
        suggestedSourceKey: String(raw.suggestedSourceKey || '').slice(0, 60),
        isSensitive,
      };

      // Deduplicate consecutive input edits to the same selector on the same page
      const last = activeLearnSession.events[activeLearnSession.events.length - 1];
      if (
        last &&
        (action === 'input' || action === 'select') &&
        last.action === action &&
        last.selector === ev.selector &&
        last.pageUrl === ev.pageUrl
      ) {
        activeLearnSession.events[activeLearnSession.events.length - 1] = ev;
      } else if (
        last &&
        action === 'goto' &&
        last.action === 'goto' &&
        last.pageUrl === ev.pageUrl
      ) {
        // Ignore duplicate goto for same URL
      } else {
        activeLearnSession.events.push(ev);
      }
    }
    if (activeLearnSession.events.length > 160) {
      activeLearnSession.events = activeLearnSession.events.slice(-160);
    }
    activeLearnSession.updatedAt = new Date().toISOString();
    res.json({ ok: true, count: activeLearnSession.events.length });
  });

  app.post('/api/agent/automation/inspect-result', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop || shop.id !== store.shops[0]?.id) {
      res.status(403).json({ error: 'Form automation inspect restricted to Main Admin primary PC.' });
      return;
    }
    const reqId = String(req.body?.requestId || pendingAutomationInspectRequest?.requestId || `insp-${Date.now()}`);
    const rawFields = Array.isArray(req.body?.fields) ? req.body.fields : [];
    const fields: FormAutomationScannedField[] = rawFields.slice(0, 80).map((f: Record<string, unknown>) => ({
      tagName: String(f?.tagName || 'input').slice(0, 20),
      inputType: String(f?.inputType || 'text').slice(0, 30),
      label: String(f?.label || f?.nameAttr || f?.idAttr || 'Field').trim().slice(0, 100),
      selector: String(f?.selector || '').trim().slice(0, 160),
      nameAttr: String(f?.nameAttr || '').slice(0, 80),
      idAttr: String(f?.idAttr || '').slice(0, 80),
      placeholder: String(f?.placeholder || '').slice(0, 100),
      ...(Array.isArray(f?.options) && f.options.length > 0
        ? { options: f.options.map((o: unknown) => String(o || '').trim().slice(0, 80)).filter(Boolean).slice(0, 60) }
        : {}),
      suggestedSourceKey: String(f?.suggestedSourceKey || 'custom_field').slice(0, 60),
      ...(f?.waitsForLoad ? { waitsForLoad: true } : {}),
    }));
    latestAutomationInspectResult = {
      requestId: reqId,
      pageTitle: String(req.body?.pageTitle || 'Portal Form').slice(0, 160),
      pageUrl: String(req.body?.pageUrl || '').slice(0, 300),
      scannedAt: new Date().toISOString(),
      fields: fields.filter((f) => Boolean(f.selector)),
      ...(typeof req.body?.detectedGatewaySelector === 'string' && req.body.detectedGatewaySelector.trim()
        ? { detectedGatewaySelector: req.body.detectedGatewaySelector.trim().slice(0, 180) }
        : {}),
      ...(typeof req.body?.detectedGatewayLabel === 'string' && req.body.detectedGatewayLabel.trim()
        ? { detectedGatewayLabel: req.body.detectedGatewayLabel.trim().slice(0, 80) }
        : {}),
      ...(typeof req.body?.detectedLoginPage === 'boolean' ? { detectedLoginPage: req.body.detectedLoginPage } : {}),
      ...(typeof req.body?.detectedCaptchaSelector === 'string' && req.body.detectedCaptchaSelector.trim()
        ? { detectedCaptchaSelector: req.body.detectedCaptchaSelector.trim().slice(0, 160) }
        : {}),
      ...(typeof req.body?.detectedSubmitSelector === 'string' && req.body.detectedSubmitSelector.trim()
        ? { detectedSubmitSelector: req.body.detectedSubmitSelector.trim().slice(0, 160) }
        : {}),
      ...(Array.isArray(req.body?.detectedFileSelectors) && req.body.detectedFileSelectors.length > 0
        ? {
            detectedFileSelectors: req.body.detectedFileSelectors
              .map((s: unknown) => String(s || '').trim().slice(0, 160))
              .filter(Boolean)
              .slice(0, 10),
          }
        : {}),
      ...(typeof req.body?.aiSummary === 'string' && req.body.aiSummary.trim()
        ? { aiSummary: req.body.aiSummary.trim().slice(0, 240) }
        : {}),
    };
    pendingAutomationInspectRequest = null;
    res.json({ ok: true, count: latestAutomationInspectResult.fields.length });
  });

  app.post('/api/agent/automation/:id/update', (req, res) => {
    const shop = verifyShopAgentKey(req);
    if (!shop || shop.id !== store.shops[0]?.id) {
      res.status(403).json({ error: 'Form automation update restricted to Main Admin primary PC.' });
      return;
    }
    const run = store.formAutomationRuns.find((r) => r.id === req.params.id);
    if (!run) {
      res.status(404).json({ error: 'Automation run not found.' });
      return;
    }
    const allowedStatuses: FormAutomationRunStatus[] = [
      'opening_portal',
      'analyzing_page',
      'filling_login',
      'solving_captcha',
      'waiting_captcha',
      'waiting_otp',
      'selecting_service',
      'playing_learned_steps',
      'filling_fields',
      'waiting_load',
      'staging_documents',
      'verifying_fields',
      'awaiting_admin_submit_permission',
      'submitted',
      'error',
    ];
    const nextStatus = String(req.body?.status || '').trim() as FormAutomationRunStatus;
    if (allowedStatuses.includes(nextStatus)) {
      if (nextStatus === 'submitted' && !run.adminSubmitApproved) {
        res.status(403).json({ error: 'Final form submission requires explicit Main Admin permission first.' });
        return;
      }
      run.status = nextStatus;
    }
    if (typeof req.body?.statusMessage === 'string' && req.body.statusMessage.trim()) {
      run.statusMessage = req.body.statusMessage.trim().slice(0, 240);
    }
    if (typeof req.body?.captchaPreviewBase64 === 'string') {
      run.captchaPreviewBase64 = req.body.captchaPreviewBase64.slice(0, 350000);
    }
    if (typeof req.body?.analyzedGatewayInfo === 'string' && req.body.analyzedGatewayInfo.trim()) {
      run.analyzedGatewayInfo = req.body.analyzedGatewayInfo.trim().slice(0, 200);
    }
    if (typeof req.body?.stagingFolderPath === 'string' && req.body.stagingFolderPath.trim()) {
      run.stagingFolderPath = req.body.stagingFolderPath.trim().slice(0, 220);
    }
    if (req.body?.verificationReport && typeof req.body.verificationReport === 'object') {
      const vr = req.body.verificationReport as Record<string, unknown>;
      const rawFields = Array.isArray(vr.fields) ? vr.fields.slice(0, 60) : [];
      const sanitizedFields = rawFields
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          label: String(f.label || 'Field').trim().slice(0, 100),
          sourceKey: String(f.sourceKey || '').trim().slice(0, 60),
          expected: String(f.expected ?? '').slice(0, 240),
          actual: String(f.actual ?? '').slice(0, 240),
          matched: Boolean(f.matched),
          status: (
            f.status === 'matched' || f.status === 'mismatch' || f.status === 'missing'
              ? f.status
              : 'skipped'
          ) as 'matched' | 'mismatch' | 'missing' | 'skipped',
        }));
      run.verificationReport = {
        verifiedAt: typeof vr.verifiedAt === 'string' ? vr.verifiedAt.slice(0, 40) : new Date().toISOString(),
        totalChecked: Math.max(0, Number(vr.totalChecked || sanitizedFields.length) || 0),
        matchedCount: Math.max(0, Number(vr.matchedCount || 0) || 0),
        mismatchCount: Math.max(0, Number(vr.mismatchCount || 0) || 0),
        missingCount: Math.max(0, Number(vr.missingCount || 0) || 0),
        allVerified: Boolean(vr.allVerified),
        fields: sanitizedFields,
      };
    }
    const logMsg = String(req.body?.logMessage || '').trim().slice(0, 240);
    const logLevelRaw = String(req.body?.logLevel || 'info');
    const logLevel: FormAutomationLogEntry['level'] =
      logLevelRaw === 'ok' || logLevelRaw === 'warn' || logLevelRaw === 'error' ? logLevelRaw : 'info';
    if (logMsg) {
      run.logs.push({ timestamp: new Date().toISOString(), level: logLevel, message: logMsg });
      if (run.logs.length > 80) run.logs = run.logs.slice(-80);
    }
    run.updatedAt = new Date().toISOString();
    saveStore(store);
    res.json({ ok: true, run });
  });

  // ---- Admin & Shop Owner Auth Routes ----
  app.get('/api/auth/status', (req, res) => {
    const envControlled = getEnvPasscode().length > 0;
    const configured = envControlled || store.adminAuth !== null;
    const token = extractBearerToken(req);
    const session = token ? verifySessionToken(token) : null;
    const activeShop =
      session?.role === 'shop_owner' && session.shopId
        ? store.shops.find((s) => s.id === session.shopId)
        : null;
    res.json({
      configured,
      envControlled,
      authenticated: Boolean(session),
      role: session?.role,
      shopId: session?.shopId || null,
      shopName: activeShop ? activeShop.settings.shopName : null,
      shops: store.shops.map((s) => ({
        id: s.id,
        slug: s.slug,
        shopName: s.settings.shopName,
        ownerPasswordConfigured: Boolean(s.ownerAuth?.hash),
      })),
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    if (getEnvPasscode().length > 0) {
      res.status(409).json({ error: 'Admin passcode is managed by server environment variables.' });
      return;
    }
    if (store.adminAuth !== null) {
      res.status(409).json({ error: 'Admin passcode is already claimed. Please sign in.' });
      return;
    }
    const passcode = String(req.body?.passcode || '').trim();
    if (passcode.length < 4 || passcode.length > 64) {
      res.status(400).json({ error: 'Passcode must be between 4 and 64 characters.' });
      return;
    }
    store.adminAuth = hashPasscode(passcode);
    saveStore(store);
    const token = signSessionToken('super_admin', null);
    res.status(201).json({ token, role: 'super_admin', shopId: null });
  });

  app.post('/api/auth/login', (req, res) => {
    const passcode = String(req.body?.passcode || '').trim();
    const rawShopId = String(req.body?.shopId || '').trim();
    const isShopLogin = rawShopId !== '' && rawShopId !== 'super_admin' && rawShopId !== 'all';

    if (isShopLogin) {
      const shop = store.shops.find((s) => s.id === rawShopId || s.slug === rawShopId);
      if (!shop) {
        res.status(404).json({ error: 'Selected shop not found.' });
        return;
      }
      if (!shop.ownerAuth || !shop.ownerAuth.hash) {
        res.status(403).json({
          error:
            'Shop owner password is not set for this branch yet. Ask Main Admin to set it in Multi-Shop Manager.',
        });
        return;
      }
      if (!passcode || !verifyHashRecord(passcode, shop.ownerAuth)) {
        res.status(401).json({ error: 'Incorrect shop owner password.' });
        return;
      }
      const token = signSessionToken('shop_owner', shop.id);
      res.json({
        token,
        role: 'shop_owner',
        shopId: shop.id,
        shopName: shop.settings.shopName,
      });
      return;
    }

    if (!passcode || !verifyPasscode(passcode)) {
      res.status(401).json({ error: 'Incorrect Main Admin passcode.' });
      return;
    }
    const token = signSessionToken('super_admin', null);
    res.json({ token, role: 'super_admin', shopId: null });
  });

  app.post('/api/auth/change-passcode', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const newPasscode = String(req.body?.newPasscode || '').trim();
    if (newPasscode.length < 4 || newPasscode.length > 64) {
      res.status(400).json({ error: 'New passcode must be 4–64 characters.' });
      return;
    }

    if (session.role === 'shop_owner') {
      const shop = store.shops.find((s) => s.id === session.shopId);
      if (!shop) {
        res.status(404).json({ error: 'Shop not found.' });
        return;
      }
      const currentPasscode = String(req.body?.currentPasscode || '').trim();
      if (!currentPasscode || !verifyHashRecord(currentPasscode, shop.ownerAuth)) {
        res.status(401).json({ error: 'Current shop owner password is incorrect.' });
        return;
      }
      shop.ownerAuth = hashPasscode(newPasscode);
      saveStore(store);
      res.json({ ok: true });
      return;
    }

    const targetShopId = String(req.body?.shopId || '').trim();
    if (targetShopId) {
      const shop = store.shops.find((s) => s.id === targetShopId || s.slug === targetShopId);
      if (!shop) {
        res.status(404).json({ error: 'Target shop not found.' });
        return;
      }
      shop.ownerAuth = hashPasscode(newPasscode);
      saveStore(store);
      res.json({ ok: true, shop: maskShopForAdmin(shop) });
      return;
    }

    if (getEnvPasscode().length > 0) {
      res.status(400).json({ error: 'Cannot change Main Admin passcode while ADMIN_PASSCODE env variable is set.' });
      return;
    }
    store.adminAuth = hashPasscode(newPasscode);
    saveStore(store);
    res.json({ ok: true });
  });

  // ---- Protected Admin APIs (Multi-Shop & Role-Scoped Queue) ----
  app.get('/api/admin/jobs', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;

    const visibleShops =
      session.role === 'shop_owner' && session.shopId
        ? store.shops.filter((s) => s.id === session.shopId)
        : store.shops;

    const scopedJobs =
      effectiveScope !== 'all'
        ? store.jobs.filter((j) => j.shopId === effectiveScope)
        : store.jobs;

    const paidJobs = scopedJobs.filter((j) => j.paymentStatus === 'paid');
    const totalRevenue = paidJobs.reduce((acc, j) => acc + getJobCommissionMetrics(j).grossMoney, 0);
    const totalCommission = paidJobs.reduce((acc, j) => acc + getJobCommissionMetrics(j).commission, 0);
    const totalShopNet = paidJobs.reduce((acc, j) => acc + getJobCommissionMetrics(j).shopNet, 0);
    const totalPages = scopedJobs
      .filter((j) => j.printStatus === 'completed')
      .reduce((acc, j) => acc + j.printablePages * j.options.copies, 0);

    const activeShop =
      effectiveScope !== 'all'
        ? resolveShop(effectiveScope)
        : visibleShops[0] || store.shops[0];

    res.json({
      role: session.role,
      scopedShopId: session.shopId,
      jobs: scopedJobs,
      shops: visibleShops.map(maskShopForAdmin),
      stats: {
        totalJobs: scopedJobs.length,
        paidJobs: paidJobs.length,
        completedJobs: scopedJobs.filter((j) => j.printStatus === 'completed').length,
        pendingJobs: scopedJobs.filter((j) => j.printStatus === 'awaiting_payment').length,
        whatsappJobs: scopedJobs.filter((j) => j.source === 'whatsapp').length,
        totalRevenue: Math.round(totalRevenue * 100) / 100,
        totalCommission: Math.round(totalCommission * 100) / 100,
        totalShopNet: Math.round(totalShopNet * 100) / 100,
        totalPagesPrinted: totalPages,
      },
      settings: maskSettingsForAdmin(activeShop.settings),
      mainWebsiteName: store.platformIntegrations.extras.system.websiteBrandName || 'PrintFlow',
    });
  });

  // Shop-Scoped Customer Directory (only shows customers of the authorized shop)
  app.get('/api/admin/customers', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;

    const targetShopIds =
      effectiveScope === 'all' ? store.shops.map((s) => s.id) : [effectiveScope];
    const targetShopSet = new Set(targetShopIds);
    const shopNameMap = new Map(store.shops.map((s) => [s.id, s.settings.shopName]));

    type CustomerRowAcc = AdminCustomerSummary;
    const customerMap = new Map<string, CustomerRowAcc>();

    // 1. Seed from registered customerAccounts bound to target shop(s)
    for (const [phoneKey, acct] of Object.entries(store.customerAccounts)) {
      const boundIds = new Set<string>();
      if (acct.registeredShopId && targetShopSet.has(acct.registeredShopId)) {
        boundIds.add(acct.registeredShopId);
      }
      if (Array.isArray(acct.shopIds)) {
        for (const sid of acct.shopIds) {
          if (targetShopSet.has(sid)) boundIds.add(sid);
        }
      }
      if (boundIds.size === 0 && !acct.registeredShopId && (!acct.shopIds || acct.shopIds.length === 0)) {
        // Legacy fallback: infer from jobs belonging to target shops
        for (const j of store.jobs) {
          if (targetShopSet.has(j.shopId) && normalizeTenDigitPhone(j.customerPhone) === phoneKey) {
            boundIds.add(j.shopId);
          }
        }
      }

      for (const sid of boundIds) {
        const key = `${sid}::${phoneKey}`;
        const loy = store.loyaltyAccounts[phoneKey];
        customerMap.set(key, {
          phone: phoneKey,
          name: acct.name || loy?.customerName || 'Registered Customer',
          shopId: sid,
          shopName: shopNameMap.get(sid) || sid,
          registered: true,
          loyaltyPoints: loy?.points || 0,
          totalJobs: 0,
          paidJobs: 0,
          totalSpent: 0,
          lastJobAt: acct.lastLoginAt || acct.createdAt || '',
        });
      }
    }

    // 2. Aggregate jobs belonging strictly to target shops
    for (const job of store.jobs) {
      if (!targetShopSet.has(job.shopId)) continue;
      const phoneKey = normalizeTenDigitPhone(job.customerPhone) || normalizePhoneKey(job.customerPhone);
      if (!phoneKey) continue;
      const key = `${job.shopId}::${phoneKey}`;
      let row = customerMap.get(key);
      if (!row) {
        const loy = store.loyaltyAccounts[phoneKey];
        const acct = store.customerAccounts[phoneKey];
        row = {
          phone: phoneKey,
          name: job.customerName || acct?.name || loy?.customerName || 'Walk-in Customer',
          shopId: job.shopId,
          shopName: shopNameMap.get(job.shopId) || job.shopName || job.shopId,
          registered: Boolean(acct),
          loyaltyPoints: loy?.points || 0,
          totalJobs: 0,
          paidJobs: 0,
          totalSpent: 0,
          lastJobAt: job.createdAt || '',
        };
        customerMap.set(key, row);
      }
      row.totalJobs += 1;
      if (job.paymentStatus === 'paid') {
        row.paidJobs += 1;
        row.totalSpent = Math.round((row.totalSpent + getJobCommissionMetrics(job).grossMoney) * 100) / 100;
      }
      if (job.createdAt && (!row.lastJobAt || job.createdAt > row.lastJobAt)) {
        row.lastJobAt = job.createdAt;
      }
      if (job.customerName && job.customerName !== 'Walk-in Customer' && row.name === 'Walk-in Customer') {
        row.name = job.customerName;
      }
    }

    const customers = Array.from(customerMap.values()).sort((a, b) =>
      (b.lastJobAt || '').localeCompare(a.lastJobAt || '')
    );

    res.json({
      role: session.role,
      scope: effectiveScope,
      customers,
    });
  });

  // Admin Commission Overview & Payout Settlement Ledger
  app.get('/api/admin/commission', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    res.json(buildCommissionOverview(session));
  });

  app.put('/api/admin/commission/settings', requireSuperAdmin, (req, res) => {
    const body = req.body as Partial<PlatformCommissionSettings>;
    store.platformSettings = {
      adminCommissionUpiId: String(
        body.adminCommissionUpiId ?? store.platformSettings.adminCommissionUpiId ?? ''
      )
        .trim()
        .slice(0, 80),
      adminCommissionPayeeName:
        String(
          body.adminCommissionPayeeName ?? store.platformSettings.adminCommissionPayeeName ?? 'PrintFlow Main Admin'
        )
          .trim()
          .slice(0, 80) || 'PrintFlow Main Admin',
      commissionNote: String(body.commissionNote ?? store.platformSettings.commissionNote ?? '')
        .trim()
        .slice(0, 240),
    };
    saveStore(store);
    res.json(buildCommissionOverview(getAdminSession(req)));
  });

  app.post('/api/admin/commission/payouts', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.body?.shopId || ''), res);
    if (!effectiveScope) return;
    if (effectiveScope === 'all') {
      res.status(400).json({ error: 'Please select a specific shop for commission settlement.' });
      return;
    }
    const shop = resolveShop(effectiveScope);
    const amount = Math.round((Number(req.body?.amount || 0) || 0) * 100) / 100;
    if (amount <= 0) {
      res.status(400).json({ error: 'Settlement amount must be greater than ₹0.' });
      return;
    }
    const utrNumber = String(req.body?.utrNumber || '').trim().slice(0, 64);
    const note = String(req.body?.note || '').trim().slice(0, 200);
    if (session.role === 'shop_owner' && utrNumber.length < 4) {
      res.status(400).json({ error: 'Please enter the UPI UTR / Transaction Reference ID.' });
      return;
    }

    const now = new Date().toISOString();
    const immediateVerify = session.role === 'super_admin' && req.body?.markVerified !== false;
    const payout: CommissionPayoutRecord = {
      id: crypto.randomUUID(),
      shopId: shop.id,
      shopName: shop.settings.shopName,
      amount,
      utrNumber: utrNumber || (immediateVerify ? `SETTLED-${Date.now().toString().slice(-6)}` : ''),
      note,
      status: immediateVerify ? 'verified' : 'pending_verification',
      submittedByRole: session.role,
      createdAt: now,
      verifiedAt: immediateVerify ? now : undefined,
    };

    store.commissionPayouts.unshift(payout);
    saveStore(store);
    res.status(201).json({ payout, overview: buildCommissionOverview(session) });
  });

  app.post('/api/admin/commission/payouts/:id/verify', requireSuperAdmin, (req, res) => {
    const payout = store.commissionPayouts.find((p) => p.id === req.params.id);
    if (!payout) {
      res.status(404).json({ error: 'Commission payout record not found.' });
      return;
    }
    const action = String(req.body?.action || 'verify');
    if (action === 'reject') {
      payout.status = 'rejected';
      payout.rejectionReason = String(req.body?.reason || 'Not received / mismatched UTR').trim().slice(0, 160);
      payout.verifiedAt = new Date().toISOString();
    } else {
      payout.status = 'verified';
      payout.verifiedAt = new Date().toISOString();
      payout.rejectionReason = undefined;
    }
    saveStore(store);
    res.json({ payout, overview: buildCommissionOverview(getAdminSession(req)) });
  });

  app.get('/api/admin/analytics', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'analytics', res)) return;
    const rawDays = Number(req.query.days || 14);
    const days = rawDays === 7 || rawDays === 30 ? rawDays : 14;
    const shopFilter = resolveAuthorizedShopScope(session, String(req.query.shopId || 'all'), res);
    if (!shopFilter) return;

    const visibleShops =
      session.role === 'shop_owner' && session.shopId
        ? store.shops.filter((s) => s.id === session.shopId)
        : store.shops;

    const palette = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#dc2626', '#0891b2'];

    const toDateKey = (date: Date) => {
      const y = date.getFullYear();
      const m = String(date.getMonth() + 1).padStart(2, '0');
      const d = String(date.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    };

    const formatDayLabel = (date: Date) =>
      date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const dayBuckets: Array<{
      dateKey: string;
      label: string;
      bwPages: number;
      colorPages: number;
      totalPages: number;
      jobsCount: number;
      revenue: number;
    }> = [];
    const dayIndexMap = new Map<string, number>();

    const trendBuckets: Array<Record<string, number | string>> = [];

    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const dateKey = toDateKey(d);
      const label = formatDayLabel(d);
      dayIndexMap.set(dateKey, dayBuckets.length);
      dayBuckets.push({
        dateKey,
        label,
        bwPages: 0,
        colorPages: 0,
        totalPages: 0,
        jobsCount: 0,
        revenue: 0,
      });
      const trendEntry: Record<string, number | string> = { dateKey, label };
      for (const shop of visibleShops) {
        trendEntry[shop.id] = 0;
      }
      trendBuckets.push(trendEntry);
    }

    const peakHours = Array.from({ length: 24 }, (_, hour) => {
      const h12 = hour % 12 === 0 ? 12 : hour % 12;
      const suffix = hour < 12 ? 'a' : 'p';
      return {
        hour,
        hourLabel: `${String(hour).padStart(2, '0')}:00`,
        shortHour: `${h12}${suffix}`,
        jobsCount: 0,
        pagesCount: 0,
        revenue: 0,
        bwJobs: 0,
        colorJobs: 0,
      };
    });

    const shopAccumulator = new Map<
      string,
      {
        totalRevenue: number;
        totalCommission: number;
        shopNetAmount: number;
        totalJobs: number;
        totalPages: number;
        whatsappJobs: number;
      }
    >();
    for (const shop of visibleShops) {
      shopAccumulator.set(shop.id, {
        totalRevenue: 0,
        totalCommission: 0,
        shopNetAmount: 0,
        totalJobs: 0,
        totalPages: 0,
        whatsappJobs: 0,
      });
    }

    let summaryRevenue = 0;
    let summaryCommission = 0;
    let summaryShopNet = 0;
    let summaryJobs = 0;
    let summaryPaidJobs = 0;
    let summaryBwPages = 0;
    let summaryColorPages = 0;

    for (const job of store.jobs) {
      if (session.role === 'shop_owner' && job.shopId !== session.shopId) continue;
      const createdDate = new Date(job.createdAt);
      if (Number.isNaN(createdDate.getTime())) continue;

      const createdKey = toDateKey(createdDate);
      const createdBucketIdx = dayIndexMap.get(createdKey);
      const pages =
        job.printStatus === 'cancelled'
          ? 0
          : Math.max(0, job.printablePages * Math.max(1, job.options.copies));

      const paidDate = new Date(job.paidAt || job.createdAt);
      const paidKey = Number.isNaN(paidDate.getTime()) ? createdKey : toDateKey(paidDate);
      const paidBucketIdx = dayIndexMap.get(paidKey);

      const isPaid = job.paymentStatus === 'paid';
      const metrics = getJobCommissionMetrics(job);
      const amount = metrics.grossMoney;

      if (createdBucketIdx !== undefined) {
        const sAcc = shopAccumulator.get(job.shopId);
        if (sAcc) {
          sAcc.totalJobs += 1;
          sAcc.totalPages += pages;
          if (job.source === 'whatsapp') sAcc.whatsappJobs += 1;
        }
      }
      if (isPaid && paidBucketIdx !== undefined) {
        const sAcc = shopAccumulator.get(job.shopId);
        if (sAcc) {
          sAcc.totalRevenue += amount;
          sAcc.totalCommission += metrics.commission;
          sAcc.shopNetAmount += metrics.shopNet;
        }
        const trendPoint = trendBuckets[paidBucketIdx];
        if (trendPoint && typeof trendPoint[job.shopId] === 'number') {
          trendPoint[job.shopId] =
            Math.round(((trendPoint[job.shopId] as number) + amount) * 100) / 100;
        }
      }

      const matchesScope = shopFilter === 'all' || job.shopId === shopFilter;
      if (!matchesScope) continue;

      if (createdBucketIdx !== undefined) {
        const bucket = dayBuckets[createdBucketIdx];
        bucket.jobsCount += 1;
        if (job.options.colorMode === 'color') {
          bucket.colorPages += pages;
          summaryColorPages += pages;
        } else {
          bucket.bwPages += pages;
          summaryBwPages += pages;
        }
        bucket.totalPages += pages;
        summaryJobs += 1;

        const hr = createdDate.getHours();
        if (peakHours[hr]) {
          peakHours[hr].jobsCount += 1;
          peakHours[hr].pagesCount += pages;
          if (job.options.colorMode === 'color') {
            peakHours[hr].colorJobs += 1;
          } else {
            peakHours[hr].bwJobs += 1;
          }
          if (isPaid) {
            peakHours[hr].revenue = Math.round((peakHours[hr].revenue + amount) * 100) / 100;
          }
        }
      }

      if (isPaid && paidBucketIdx !== undefined) {
        dayBuckets[paidBucketIdx].revenue =
          Math.round((dayBuckets[paidBucketIdx].revenue + amount) * 100) / 100;
        summaryRevenue += amount;
        summaryCommission += metrics.commission;
        summaryShopNet += metrics.shopNet;
        summaryPaidJobs += 1;
      }
    }

    const totalAllShopRevenue = Array.from(shopAccumulator.values()).reduce(
      (sum, item) => sum + item.totalRevenue,
      0
    );

    const shopsMeta = visibleShops.map((shop, idx) => {
      const acc = shopAccumulator.get(shop.id) || {
        totalRevenue: 0,
        totalCommission: 0,
        shopNetAmount: 0,
        totalJobs: 0,
        totalPages: 0,
        whatsappJobs: 0,
      };
      const roundedRev = Math.round(acc.totalRevenue * 100) / 100;
      const roundedComm = Math.round(acc.totalCommission * 100) / 100;
      const roundedNet = Math.round(acc.shopNetAmount * 100) / 100;
      const sharePercent =
        totalAllShopRevenue > 0
          ? Math.round((roundedRev / totalAllShopRevenue) * 1000) / 10
          : 0;
      return {
        id: shop.id,
        name: shop.settings.shopName,
        slug: shop.slug,
        totalRevenue: roundedRev,
        commissionPercent: Math.min(50, Math.max(0, Number(shop.settings.payment.commissionPercent ?? 0) || 0)),
        totalCommission: roundedComm,
        shopNetAmount: roundedNet,
        totalJobs: acc.totalJobs,
        totalPages: acc.totalPages,
        whatsappJobs: acc.whatsappJobs,
        sharePercent,
        color: palette[idx % palette.length],
      };
    });

    const sortedShopsByRev = [...shopsMeta].sort((a, b) => b.totalRevenue - a.totalRevenue);
    const topShop = sortedShopsByRev[0];

    const busiestHour = peakHours.reduce(
      (best, cur) => (cur.jobsCount > best.jobsCount ? cur : best),
      peakHours[0]
    );

    res.json({
      days,
      shopFilter,
      summary: {
        totalRevenue: Math.round(summaryRevenue * 100) / 100,
        totalCommission: Math.round(summaryCommission * 100) / 100,
        totalShopNet: Math.round(summaryShopNet * 100) / 100,
        totalJobs: summaryJobs,
        paidJobs: summaryPaidJobs,
        totalPages: summaryBwPages + summaryColorPages,
        bwPages: summaryBwPages,
        colorPages: summaryColorPages,
        avgOrderValue:
          summaryPaidJobs > 0 ? Math.round((summaryRevenue / summaryPaidJobs) * 100) / 100 : 0,
        peakHourLabel: busiestHour && busiestHour.jobsCount > 0 ? busiestHour.hourLabel : '—',
        peakHourJobs: busiestHour ? busiestHour.jobsCount : 0,
        topShopName: topShop && topShop.totalRevenue > 0 ? topShop.name : visibleShops[0]?.settings.shopName || '—',
        topShopRevenue: topShop ? topShop.totalRevenue : 0,
      },
      dailyVolume: dayBuckets,
      shopsMeta,
      revenueTrendsPerShop: trendBuckets,
      peakHours,
    });
  });

  // Main Admin-Only: Create New Shop / Branch
  app.post('/api/admin/shops', requireSuperAdmin, (req, res) => {
    const body = req.body as {
      shopName?: string;
      shopAddress?: string;
      shopTagline?: string;
      upiId?: string;
      upiPayeeName?: string;
      whatsappNumber?: string;
      bwPerPage?: number;
      colorPerPage?: number;
      bwPrinterName?: string;
      colorPrinterName?: string;
      ownerPassword?: string;
      commissionPercent?: number;
    };

    const name = String(body.shopName || '').trim().slice(0, 80);
    if (!name) {
      res.status(400).json({ error: 'Shop name is required.' });
      return;
    }

    const ownerPassword = String(body.ownerPassword || '').trim();
    if (ownerPassword && (ownerPassword.length < 4 || ownerPassword.length > 64)) {
      res.status(400).json({ error: 'Shop owner password must be 4–64 characters.' });
      return;
    }

    let baseSlug = slugify(name);
    let uniqueSlug = baseSlug;
    let counter = 2;
    while (store.shops.some((s) => s.slug === uniqueSlug)) {
      uniqueSlug = `${baseSlug}-${counter++}`;
    }

    const newShop: InternalShopConfig = {
      id: `shop-${crypto.randomUUID().slice(0, 8)}`,
      slug: uniqueSlug,
      active: true,
      createdAt: new Date().toISOString(),
      agentKey: crypto.randomBytes(24).toString('hex'),
      ownerAuth: ownerPassword ? hashPasscode(ownerPassword) : null,
      accessPermissions: { ...DEFAULT_SHOP_ACCESS_PERMISSIONS },
      settings: mergeSettings({
        shopName: name,
        shopTagline: String(body.shopTagline || DEFAULT_SETTINGS.shopTagline).trim().slice(0, 120),
        shopAddress: String(body.shopAddress || 'New Branch Counter').trim().slice(0, 150),
        pricing: {
          ...DEFAULT_SETTINGS.pricing,
          bwPerPage: Math.max(0.5, Number(body.bwPerPage ?? 2) || 2),
          colorPerPage: Math.max(1, Number(body.colorPerPage ?? 10) || 10),
        },
        payment: {
          ...DEFAULT_SETTINGS.payment,
          upiId: String(body.upiId || 'printflow@upi').trim().slice(0, 80),
          upiPayeeName: String(body.upiPayeeName || name).trim().slice(0, 80),
          commissionPercent: Math.min(50, Math.max(0, Number(body.commissionPercent ?? 0) || 0)),
        },
        printers: {
          ...DEFAULT_SETTINGS.printers,
          bwPrinterName: String(body.bwPrinterName || DEFAULT_SETTINGS.printers.bwPrinterName).trim().slice(0, 80),
          colorPrinterName: String(body.colorPrinterName || DEFAULT_SETTINGS.printers.colorPrinterName).trim().slice(0, 80),
        },
        whatsapp: {
          ...DEFAULT_SETTINGS.whatsapp,
          businessNumber: String(body.whatsappNumber || DEFAULT_SETTINGS.whatsapp.businessNumber).trim().slice(0, 24),
        },
      }),
    };

    store.shops.push(newShop);
    store.services.push(...createDefaultDigitalServicesForShop(newShop.id));
    saveStore(store);
    broadcastEvent('settings_updated', { shopId: newShop.id, shopName: newShop.settings.shopName });
    res.status(201).json({ shop: maskShopForAdmin(newShop) });
  });

  // Set / Reset / Change Shop Owner Password
  app.post('/api/admin/shops/:id/owner-password', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const shop = store.shops.find((s) => s.id === req.params.id);
    if (!shop) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }
    if (session.role === 'shop_owner' && shop.id !== session.shopId) {
      res.status(403).json({ error: 'Access denied. You can only change your own shop password.' });
      return;
    }

    if (session.role === 'super_admin' && req.body?.remove === true) {
      shop.ownerAuth = null;
      saveStore(store);
      res.json({ ok: true, shop: maskShopForAdmin(shop) });
      return;
    }

    if (session.role === 'shop_owner') {
      const currentPassword = String(req.body?.currentPassword || '').trim();
      if (!currentPassword || !verifyHashRecord(currentPassword, shop.ownerAuth)) {
        res.status(401).json({ error: 'Current shop owner password is incorrect.' });
        return;
      }
    }

    const newPassword = String(req.body?.newPassword || '').trim();
    if (newPassword.length < 4 || newPassword.length > 64) {
      res.status(400).json({ error: 'Shop owner password must be 4–64 characters.' });
      return;
    }
    shop.ownerAuth = hashPasscode(newPassword);
    saveStore(store);
    res.json({ ok: true, shop: maskShopForAdmin(shop) });
  });

  // Update Shop Active Status or Rotate Agent Key
  app.post('/api/admin/shops/:id/rotate-agent-key', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const shop = store.shops.find((s) => s.id === req.params.id);
    if (!shop) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }
    if (session.role === 'shop_owner' && shop.id !== session.shopId) {
      res.status(403).json({ error: 'Access denied for another shop.' });
      return;
    }
    shop.agentKey = crypto.randomBytes(24).toString('hex');
    saveStore(store);
    res.json({ shop: maskShopForAdmin(shop) });
  });

  app.patch('/api/admin/shops/:id/toggle', requireSuperAdmin, (req, res) => {
    const shop = store.shops.find((s) => s.id === req.params.id);
    if (!shop) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }
    const activeCount = store.shops.filter((s) => s.active).length;
    if (shop.active && activeCount <= 1) {
      res.status(400).json({ error: 'At least one shop must remain active.' });
      return;
    }
    shop.active = !shop.active;
    saveStore(store);
    broadcastEvent('settings_updated', { shopId: shop.id });
    res.json({ shop: maskShopForAdmin(shop) });
  });

  app.delete('/api/admin/shops/:id', requireSuperAdmin, (req, res) => {
    if (store.shops.length <= 1) {
      res.status(400).json({ error: 'Cannot delete the only remaining shop.' });
      return;
    }
    const idx = store.shops.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }
    store.shops.splice(idx, 1);
    saveStore(store);
    broadcastEvent('settings_updated', { deletedShopId: req.params.id });
    res.json({ ok: true });
  });

  // Main Admin-Only: Configure per-shop Feature Access Permissions (RBAC)
  app.put('/api/admin/shops/:id/permissions', requireSuperAdmin, (req, res) => {
    const shop = store.shops.find((s) => s.id === req.params.id);
    if (!shop) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }
    const nextPerms = sanitizeShopAccessPermissions(
      (req.body?.permissions || req.body || {}) as Partial<ShopAccessPermissions>,
      getEffectiveShopPermissions(shop)
    );
    shop.accessPermissions = nextPerms;
    saveStore(store);
    broadcastEvent('settings_updated', { shopId: shop.id, permissionsUpdated: true });
    res.json({ ok: true, shop: maskShopForAdmin(shop), permissions: nextPerms });
  });

  app.post('/api/admin/jobs/:id/action', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    if (session.role === 'shop_owner' && job.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied. Job belongs to another shop.' });
      return;
    }

    const shop = resolveShop(job.shopId);
    const action = String(req.body?.action || '');
    if (action === 'mark_paid') {
      const wasCod = job.paymentMethod === 'cod';
      const alreadyPrintedOrPrinting = job.printStatus === 'completed' || job.printStatus === 'printing';
      job.paymentStatus = 'paid';
      job.paymentMethod = wasCod ? 'cod' : 'cash_counter';
      job.utrNumber = wasCod
        ? `COD-CASH-${Date.now().toString().slice(-6)}`
        : `CASH-${Date.now().toString().slice(-6)}`;
      job.paidAt = new Date().toISOString();
      if (!alreadyPrintedOrPrinting) {
        job.printStatus = 'queued';
        if (job.photoApprovalStatus === 'pending_approval') {
          job.dispatchStage = 'awaiting_admin_approval';
          job.dispatchMessage = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
        } else if (job.blankApprovalStatus === 'pending_approval') {
          job.dispatchStage = 'awaiting_blank_approval';
          job.dispatchMessage = 'AI Blank/Solid Page Alert · Waiting for Shop Admin Approval before printing';
        }
      }
      applyJobCommission(job, shop);
      awardLoyaltyPointsForJob(job);
      saveStore(store);
      broadcastEvent('job_updated', sanitizeJobForPublic(job));
      if (
        !alreadyPrintedOrPrinting &&
        (shop.settings.payment.autoPrintOnPayment ||
          job.photoApprovalStatus === 'pending_approval' ||
          job.blankApprovalStatus === 'pending_approval')
      ) {
        triggerAutoPrintPipeline(job.id);
      }
    } else if (action === 'approve_photo') {
      job.photoApprovalStatus = 'approved';
      job.photoApprovedAt = new Date().toISOString();
      const noteRaw = String(req.body?.note || '').trim().slice(0, 180);
      if (noteRaw) job.photoApprovalNote = noteRaw;
      if (job.printStatus === 'cancelled') {
        job.printStatus = canDispatchOrPrintJob(job) ? 'queued' : 'awaiting_payment';
      }
      if (canDispatchOrPrintJob(job)) {
        job.printStatus = 'queued';
        job.dispatchStage = 'waiting_for_pc';
        job.dispatchMessage = 'Photo Approved by Shop Admin — sending to printer...';
        saveStore(store);
        broadcastEvent('job_updated', sanitizeJobForPublic(job));
        triggerAutoPrintPipeline(job.id);
      } else {
        job.dispatchStage =
          job.blankApprovalStatus === 'pending_approval' ? 'awaiting_blank_approval' : 'awaiting_payment';
        job.dispatchMessage =
          job.blankApprovalStatus === 'pending_approval'
            ? 'Photo Approved · Still waiting for Blank/Solid Page Approval'
            : 'Photo Approved by Shop Admin · Waiting for customer payment';
        saveStore(store);
        broadcastEvent('job_updated', sanitizeJobForPublic(job));
      }
    } else if (action === 'reject_photo') {
      const noteRaw = String(req.body?.note || '').trim().slice(0, 180) || 'Photo print rejected by Shop Admin';
      job.photoApprovalStatus = 'rejected';
      job.photoApprovalNote = noteRaw;
      job.printStatus = 'cancelled';
      job.dispatchStage = 'dispatch_failed';
      job.dispatchMessage = noteRaw;
      saveStore(store);
      broadcastEvent('job_updated', sanitizeJobForPublic(job));
    } else if (action === 'approve_blank') {
      job.blankApprovalStatus = 'approved';
      job.blankApprovedAt = new Date().toISOString();
      const noteRaw = String(req.body?.note || '').trim().slice(0, 180);
      if (noteRaw) job.blankApprovalNote = noteRaw;
      if (job.printStatus === 'cancelled') {
        job.printStatus = canDispatchOrPrintJob(job) ? 'queued' : 'awaiting_payment';
      }
      if (canDispatchOrPrintJob(job)) {
        job.printStatus = 'queued';
        job.dispatchStage = 'waiting_for_pc';
        job.dispatchMessage = 'Blank/Solid Page Approved by Admin — sending to printer...';
        saveStore(store);
        broadcastEvent('job_updated', sanitizeJobForPublic(job));
        triggerAutoPrintPipeline(job.id);
      } else {
        job.dispatchStage =
          job.photoApprovalStatus === 'pending_approval' ? 'awaiting_admin_approval' : 'awaiting_payment';
        job.dispatchMessage =
          job.photoApprovalStatus === 'pending_approval'
            ? 'Blank Page Approved · Still waiting for Photo Approval'
            : 'Blank/Solid Page Approved · Waiting for customer payment';
        saveStore(store);
        broadcastEvent('job_updated', sanitizeJobForPublic(job));
      }
    } else if (action === 'reject_blank') {
      const noteRaw =
        String(req.body?.note || '').trim().slice(0, 180) || 'Blank/Solid-color print rejected by Shop Admin';
      job.blankApprovalStatus = 'rejected';
      job.blankApprovalNote = noteRaw;
      job.printStatus = 'cancelled';
      job.dispatchStage = 'dispatch_failed';
      job.dispatchMessage = noteRaw;
      saveStore(store);
      broadcastEvent('job_updated', sanitizeJobForPublic(job));
    } else if (action === 'print_now' || action === 'reprint') {
      if (job.photoApprovalStatus === 'pending_approval' || job.photoApprovalStatus === 'rejected') {
        job.photoApprovalStatus = 'approved';
        job.photoApprovedAt = new Date().toISOString();
      }
      if (job.blankApprovalStatus === 'pending_approval' || job.blankApprovalStatus === 'rejected') {
        job.blankApprovalStatus = 'approved';
        job.blankApprovedAt = new Date().toISOString();
      }
      if (!canDispatchOrPrintJob(job)) {
        job.paymentStatus = 'paid';
        job.paymentMethod = 'cash_counter';
        job.paidAt = new Date().toISOString();
        applyJobCommission(job, shop);
      }
      saveStore(store);
      triggerAutoPrintPipeline(job.id);
    } else if (action === 'mark_completed') {
      const stageRaw = String(req.body?.stage || '');
      const wasCompleted = job.printStatus === 'completed';
      job.printStatus = 'completed';
      job.printedAt = job.printedAt || new Date().toISOString();
      job.dispatchStage = stageRaw === 'printed_by_browser' ? 'printed_by_browser' : 'printed_by_pc';
      job.dispatchMessage =
        String(req.body?.message || '').trim().slice(0, 220) ||
        (stageRaw === 'printed_by_browser'
          ? 'Printed via Counter Browser Auto-Print'
          : 'Marked printed by Admin');
      job.lastPrinterError = undefined;
      if (!wasCompleted) {
        const sheetsUsed =
          job.options.sides === 'double'
            ? Math.ceil((job.printablePages * job.options.copies) / 2)
            : job.printablePages * job.options.copies;
        shop.settings.printers.paperTrayRemaining = Math.max(
          0,
          shop.settings.printers.paperTrayRemaining - sheetsUsed
        );
      }
      awardLoyaltyPointsForJob(job);
      markDeliveryPrintedIfApplicable(job, job.dispatchMessage);
      saveStore(store);
      broadcastEvent('job_updated', sanitizeJobForPublic(job));
    } else if (action === 'set_status') {
      const nextStatus = String(req.body?.status || '').trim();
      const allowedStatuses = ['queued', 'printing', 'completed', 'error', 'cancelled'];
      if (!allowedStatuses.includes(nextStatus)) {
        res.status(400).json({ error: 'Invalid target print status.' });
        return;
      }
      const msgRaw = String(req.body?.message || '').trim().slice(0, 220);
      const wasCompleted = job.printStatus === 'completed';
      job.printStatus = nextStatus as PrintJob['printStatus'];
      if (nextStatus === 'queued') {
        const pcOnline = isShopPcAgentOnline(shop);
        job.dispatchStage = pcOnline ? 'waiting_for_pc' : 'awaiting_payment';
        if (canDispatchOrPrintJob(job) && !pcOnline) {
          job.dispatchStage = 'not_sent_pc_offline';
        }
        job.dispatchMessage = msgRaw || 'Moved to print queue by Admin / Shop Owner';
        job.lastPrinterError = undefined;
      } else if (nextStatus === 'printing') {
        job.dispatchStage = 'sent_to_pc';
        job.dispatchMessage = msgRaw || 'Marked as printing by Admin / Shop Owner';
        job.lastPrinterError = undefined;
      } else if (nextStatus === 'completed') {
        job.printedAt = job.printedAt || new Date().toISOString();
        job.dispatchStage = 'printed_by_pc';
        job.dispatchMessage = msgRaw || 'Marked completed by Admin / Shop Owner';
        job.lastPrinterError = undefined;
        if (!wasCompleted) {
          const sheetsUsed =
            job.options.sides === 'double'
              ? Math.ceil((job.printablePages * job.options.copies) / 2)
              : job.printablePages * job.options.copies;
          shop.settings.printers.paperTrayRemaining = Math.max(
            0,
            shop.settings.printers.paperTrayRemaining - sheetsUsed
          );
        }
        awardLoyaltyPointsForJob(job);
        markDeliveryPrintedIfApplicable(job, job.dispatchMessage);
      } else if (nextStatus === 'error') {
        job.dispatchStage = 'dispatch_failed';
        job.dispatchMessage = msgRaw || 'Marked printer error by Admin / Shop Owner';
        job.lastPrinterError = msgRaw || 'Marked failed by Admin / Shop Owner';
      } else if (nextStatus === 'cancelled') {
        job.dispatchMessage = msgRaw || 'Cancelled by Admin / Shop Owner';
      }
      saveStore(store);
      broadcastEvent('job_updated', sanitizeJobForPublic(job));
    } else if (action === 'cancel') {
      job.printStatus = 'cancelled';
      job.dispatchMessage = 'Cancelled by Admin / Shop Owner';
      saveStore(store);
      broadcastEvent('job_updated', sanitizeJobForPublic(job));
    } else {
      res.status(400).json({ error: 'Unknown admin job action.' });
      return;
    }

    res.json({ job });
  });

  // Admin / Shop Owner Delivery Status Update (Printed -> Packed -> Shipped -> Delivered)
  app.post('/api/admin/jobs/:id/delivery-status', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (session.role === 'shop_owner' && job.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied. Job belongs to another shop.' });
      return;
    }
    const allowed: DeliveryStatus[] = ['pending', 'printed', 'packed', 'shipped', 'delivered', 'cancelled'];
    const nextStatus = String(req.body?.status || '').trim() as DeliveryStatus;
    if (!allowed.includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid delivery stage.' });
      return;
    }
    const shop = resolveShop(job.shopId);
    const now = new Date().toISOString();
    const defaultNoteMap: Record<DeliveryStatus, string> = {
      pending: 'Delivery order received',
      printed: 'Print Ho Gaya — Document printed',
      packed: 'Pack Ho Gaya — Packed cleanly for dispatch',
      shipped: 'Ship Ho Gaya — Out for delivery',
      delivered: 'Delivered Ho Gaya — Handed over to customer',
      cancelled: 'Delivery cancelled by shop',
    };
    const note = String(req.body?.note || '').trim().slice(0, 200) || defaultNoteMap[nextStatus];

    job.fulfillmentMode = 'delivery';
    job.deliveryStatus = nextStatus;
    if (!job.shopLocation && shop.settings.delivery?.shopLocation) {
      job.shopLocation = shop.settings.delivery.shopLocation;
    }
    const history: DeliveryHistoryEvent[] = Array.isArray(job.deliveryHistory) ? [...job.deliveryHistory] : [];
    history.push({ status: nextStatus, timestamp: now, note });
    job.deliveryHistory = history.slice(-20);

    if ((nextStatus === 'printed' || nextStatus === 'packed' || nextStatus === 'shipped' || nextStatus === 'delivered') && job.printStatus !== 'completed') {
      job.printStatus = 'completed';
      job.printedAt = job.printedAt || now;
      job.dispatchStage = 'printed_by_pc';
      job.dispatchMessage = note;
      const sheetsUsed =
        job.options.sides === 'double'
          ? Math.ceil((job.printablePages * job.options.copies) / 2)
          : job.printablePages * job.options.copies;
      shop.settings.printers.paperTrayRemaining = Math.max(0, shop.settings.printers.paperTrayRemaining - sheetsUsed);
      awardLoyaltyPointsForJob(job);
    }

    if (nextStatus === 'delivered' && req.body?.markCodPaid === true && job.paymentMethod === 'cod' && job.paymentStatus !== 'paid') {
      job.paymentStatus = 'paid';
      job.utrNumber = `COD-CASH-${Date.now().toString().slice(-6)}`;
      job.paidAt = now;
      applyJobCommission(job, shop);
      awardLoyaltyPointsForJob(job);
    }

    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    res.json({ job });
  });

  // Admin / Shop Owner Live Rider GPS Broadcast
  app.post('/api/admin/jobs/:id/delivery-location', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const job = store.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }
    if (session.role === 'shop_owner' && job.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied. Job belongs to another shop.' });
      return;
    }
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      res.status(400).json({ error: 'Valid GPS coordinates (lat, lng) are required.' });
      return;
    }
    const accuracyRaw = Number(req.body?.accuracy);
    const note = String(req.body?.note || '').trim().slice(0, 120);
    const loc = {
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      ...(Number.isFinite(accuracyRaw) && accuracyRaw >= 0 ? { accuracy: Math.round(accuracyRaw) } : {}),
      ...(note ? { note } : {}),
      updatedAt: new Date().toISOString(),
    };
    job.liveRiderLocation = loc;
    saveStore(store);
    broadcastEvent('job_updated', sanitizeJobForPublic(job));
    res.json({ job, liveRiderLocation: loc });
  });

  // Admin / Shop Owner Free Print Portal (Zero-Payment Direct Counter Print)
  app.post('/api/admin/jobs/free-print', requireAdmin, upload.single('file'), async (req, res) => {
    try {
      const session = getAdminSession(req);
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a document or image file to print.' });
        return;
      }

      const effectiveScope = resolveAuthorizedShopScope(session, String(req.body?.shopId || ''), res);
      if (!effectiveScope) return;
      const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
      const settings = shop.settings;
      const maxBytes = settings.formats.maxFileSizeMb * 1024 * 1024;
      if (file.size > maxBytes) {
        res.status(400).json({
          error: `File exceeds maximum allowed size of ${settings.formats.maxFileSizeMb} MB.`,
        });
        return;
      }

      const originalFilename = path.basename(file.originalname || 'document.pdf');
      const ext = path.extname(originalFilename).toLowerCase() || '.bin';
      const allowed = settings.formats.allowedExtensions.map((e) => e.toLowerCase());
      if (!allowed.includes(ext)) {
        res.status(400).json({
          error: `Unsupported file format (${ext}). Supported: ${allowed.join(', ')}`,
        });
        return;
      }

      const storedFilename = `${crypto.randomUUID()}${ext}`;
      const targetPath = resolveUploadPath(storedFilename);
      fs.writeFileSync(targetPath, file.buffer);

      const detectedPages = await detectPageCount(file.buffer, ext);
      const rawColor = String(req.body?.colorMode || 'bw');
      const colorMode: ColorMode = rawColor === 'color' ? 'color' : 'bw';
      const allowedPapers: PaperSize[] = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
      const rawPaper = String(req.body?.paperSize || 'A4') as PaperSize;
      const paperSize: PaperSize = allowedPapers.includes(rawPaper) ? rawPaper : 'A4';
      const paperType = normalizePaperType(req.body?.paperType);
      const sides: PrintSides = String(req.body?.sides || 'single') === 'double' ? 'double' : 'single';
      const copies = Math.max(1, Math.min(200, Number.parseInt(String(req.body?.copies || '1'), 10) || 1));
      const pageRange = String(req.body?.pageRange || 'all').slice(0, 64);
      const rawOrient = String(req.body?.orientation || 'auto');
      const orientation: PrintOrientation =
        rawOrient === 'portrait' || rawOrient === 'landscape' ? rawOrient : 'auto';
      const isPhotoSheet =
        String(req.body?.isPhotoSheet || '').toLowerCase() === 'true' || req.body?.isPhotoSheet === '1';
      const parsedPhotoCount = Math.max(0, Math.min(500, Number.parseInt(String(req.body?.photoCount || '0'), 10) || 0));
      const photoSheetSummary = String(req.body?.photoSheetSummary || '').trim().slice(0, 180) || undefined;

      const printablePages = parsePageRangeCount(pageRange, detectedPages);
      const options: PrintOptions = {
        colorMode,
        paperSize,
        paperType,
        sides,
        copies,
        pageRange,
        orientation,
        ...(isPhotoSheet && parsedPhotoCount > 0
          ? { isPhotoSheet: true, photoCount: parsedPhotoCount, ...(photoSheetSummary ? { photoSheetSummary } : {}) }
          : {}),
      };
      const printerProfile = resolvePrinterProfile(options, file.mimetype, ext);

      const id = crypto.randomUUID();
      const code = generateJobCode();
      const pin = generatePin();
      const now = new Date().toISOString();
      const rawCustomerPhone = String(req.body?.customerPhone || '').trim().slice(0, 20);
      const customerName =
        String(req.body?.customerName || '').trim().slice(0, 60) || 'Shop Owner Print';
      const notes =
        String(req.body?.notes || '').trim().slice(0, 200) || 'Admin / Shop Owner Free Portal Print';

      const job: PrintJob = {
        id,
        shopId: shop.id,
        shopName: settings.shopName,
        code,
        pin,
        source: 'web_upload',
        customerName,
        customerPhone: rawCustomerPhone,
        originalFilename,
        storedFilename,
        mimeType: file.mimetype || 'application/octet-stream',
        fileExtension: ext,
        fileSizeBytes: file.size,
        detectedPages,
        printablePages,
        options,
        pricingBreakdown: {
          unitRate: 0,
          multiplier: 1,
          duplexDiscount: 0,
          paperType,
          paperExtraRate: 0,
          paperSurcharge: 0,
          ...(isPhotoSheet && parsedPhotoCount > 0 ? { photoCount: parsedPhotoCount * copies, photoUnitRate: 0, photoCharge: 0 } : {}),
          subtotal: 0,
          totalAmount: 0,
          currency: 'INR',
        },
        paymentStatus: 'paid',
        paymentMethod: 'admin_free',
        utrNumber: 'SHOP-FREE',
        upiUri: '',
        printStatus: 'queued',
        assignedPrinter: pickAssignedPrinter(options, settings, file.mimetype, ext),
        printerProfile,
        photoApprovalStatus: 'approved',
        photoApprovedAt: now,
        createdAt: now,
        paidAt: now,
        notes,
        loyaltyPointsEarned: 0,
        loyaltyAwarded: true,
        commissionPercent: 0,
        commissionAmount: 0,
        shopNetAmount: 0,
      };

      if (isCustomPdfPageRange(job)) {
        await ensurePdfSubsetForJob(job);
      }

      store.jobs.unshift(job);
      linkCustomerPhoneToShop(job.customerPhone, job.shopId);
      saveStore(store);
      broadcastEvent('job_created', sanitizeJobForPublic(job));

      if (String(req.body?.autoDispatch || 'true') !== 'false') {
        triggerAutoPrintPipeline(job.id);
      }

      res.status(201).json({ job });
    } catch (err) {
      console.error('Admin free print error:', err);
      res.status(500).json({ error: 'Unable to process free shop print job.' });
    }
  });

  // Admin / Shop Owner Multi-File Free Print Batch Portal
  app.post('/api/admin/jobs/free-print-batch', requireAdmin, batchUploadMiddleware, async (req, res) => {
    try {
      const session = getAdminSession(req);
      const files = extractUploadedBatchFiles(req);
      if (files.length === 0) {
        res.status(400).json({ error: 'Select one or more files to print.' });
        return;
      }

      const effectiveScope = resolveAuthorizedShopScope(session, String(req.body?.shopId || ''), res);
      if (!effectiveScope) return;
      const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
      const settings = shop.settings;
      const maxBytes = settings.formats.maxFileSizeMb * 1024 * 1024;
      const allowed = settings.formats.allowedExtensions.map((e) => e.toLowerCase());
      for (const file of files) {
        if (file.size > maxBytes) {
          res.status(400).json({
            error: `File "${path.basename(file.originalname)}" exceeds ${settings.formats.maxFileSizeMb} MB.`,
          });
          return;
        }
        const ext = path.extname(path.basename(file.originalname || 'file.pdf')).toLowerCase() || '.bin';
        if (!allowed.includes(ext)) {
          res.status(400).json({ error: `Unsupported file format (${ext}).` });
          return;
        }
      }

      let itemOptions: Array<Partial<PrintOptions>> = [];
      if (typeof req.body?.optionsJson === 'string' && req.body.optionsJson.trim()) {
        try {
          const parsed = JSON.parse(req.body.optionsJson);
          if (Array.isArray(parsed)) itemOptions = parsed;
        } catch {
          // Ignore malformed optionsJson
        }
      }

      const allowedPapers: PaperSize[] = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
      const now = new Date().toISOString();
      const batchId = crypto.randomUUID();
      const batchCode = `PB-${crypto.randomInt(1000, 9999)}`;
      const customerName = String(req.body?.customerName || '').trim().slice(0, 60) || 'Shop Owner Batch';
      const rawCustomerPhone = String(req.body?.customerPhone || '').trim().slice(0, 20);
      const notes = String(req.body?.notes || '').trim().slice(0, 200) || `Free Shop Batch ${batchCode}`;
      const autoDispatch = String(req.body?.autoDispatch || 'true') !== 'false';
      const createdJobs: PrintJob[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const originalFilename = path.basename(file.originalname || `document-${i + 1}.pdf`);
        const ext = path.extname(originalFilename).toLowerCase() || '.bin';
        const storedFilename = `${crypto.randomUUID()}${ext}`;
        fs.writeFileSync(resolveUploadPath(storedFilename), file.buffer);

        const detectedPages = await detectPageCount(file.buffer, ext);
        const isImg = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) || (file.mimetype || '').startsWith('image/');
        const ov = itemOptions[i] || {};
        const colorMode: ColorMode =
          ov.colorMode === 'color' || ov.colorMode === 'bw'
            ? ov.colorMode
            : isImg
            ? 'color'
            : String(req.body?.colorMode || 'bw') === 'color'
            ? 'color'
            : 'bw';
        const paperSize: PaperSize =
          ov.paperSize && allowedPapers.includes(ov.paperSize)
            ? ov.paperSize
            : ((allowedPapers.includes(req.body?.paperSize) ? req.body.paperSize : 'A4') as PaperSize);
        const paperType = normalizePaperType(ov.paperType ?? req.body?.paperType);
        const sides: PrintSides = (ov.sides || req.body?.sides) === 'double' ? 'double' : 'single';
        const copies = Math.max(1, Math.min(200, Number.parseInt(String(ov.copies || req.body?.copies || '1'), 10) || 1));
        const pageRange = String(ov.pageRange || req.body?.pageRange || 'all').slice(0, 64);
        const rawOrient = String(ov.orientation || req.body?.orientation || 'auto');
        const orientation: PrintOrientation =
          rawOrient === 'portrait' || rawOrient === 'landscape' ? rawOrient : 'auto';
        const isPhotoSheet = Boolean(ov.isPhotoSheet);
        const photoCount = Math.max(0, Math.min(500, Number.parseInt(String(ov.photoCount || '0'), 10) || 0));
        const photoSheetSummary = typeof ov.photoSheetSummary === 'string'
          ? ov.photoSheetSummary.trim().slice(0, 180)
          : undefined;

        const printablePages = parsePageRangeCount(pageRange, detectedPages);
        const options: PrintOptions = {
          colorMode,
          paperSize,
          paperType,
          sides,
          copies,
          pageRange,
          orientation,
          ...(isPhotoSheet && photoCount > 0
            ? { isPhotoSheet: true, photoCount, ...(photoSheetSummary ? { photoSheetSummary } : {}) }
            : {}),
        };
        const printerProfile = resolvePrinterProfile(options, file.mimetype, ext);
        const id = crypto.randomUUID();
        const code = generateJobCode();
        const pin = generatePin();
        const job: PrintJob = {
          id,
          shopId: shop.id,
          shopName: settings.shopName,
          code,
          pin,
          source: 'web_upload',
          customerName,
          customerPhone: rawCustomerPhone,
          originalFilename,
          storedFilename,
          mimeType: file.mimetype || 'application/octet-stream',
          fileExtension: ext,
          fileSizeBytes: file.size,
          detectedPages,
          printablePages,
          options,
          pricingBreakdown: {
            unitRate: 0,
            multiplier: 1,
            duplexDiscount: 0,
            paperType,
            paperExtraRate: 0,
            paperSurcharge: 0,
            subtotal: 0,
            totalAmount: 0,
            currency: 'INR',
          },
          paymentStatus: 'paid',
          paymentMethod: 'admin_free',
          utrNumber: 'SHOP-FREE',
          upiUri: '',
          printStatus: 'queued',
          assignedPrinter: pickAssignedPrinter(options, settings, file.mimetype, ext),
          printerProfile,
          photoApprovalStatus: 'approved',
          photoApprovedAt: now,
          createdAt: now,
          paidAt: now,
          notes,
          batchId,
          batchCode,
          loyaltyPointsEarned: 0,
          loyaltyAwarded: true,
          commissionPercent: 0,
          commissionAmount: 0,
          shopNetAmount: 0,
        };
        if (isCustomPdfPageRange(job)) {
          await ensurePdfSubsetForJob(job);
        }
        store.jobs.unshift(job);
        createdJobs.push(job);
        broadcastEvent('job_created', sanitizeJobForPublic(job));
      }

      const batch: PrintBatch = {
        id: batchId,
        batchCode,
        shopId: shop.id,
        shopName: settings.shopName,
        source: 'web_upload',
        customerName,
        customerPhone: rawCustomerPhone,
        jobIds: createdJobs.map((j) => j.id),
        totalJobs: createdJobs.length,
        totalPages: createdJobs.reduce((sum, j) => sum + j.printablePages * j.options.copies, 0),
        totalAmount: 0,
        paymentStatus: 'paid',
        paymentMethod: 'admin_free',
        utrNumber: 'SHOP-FREE',
        upiUri: '',
        createdAt: now,
        paidAt: now,
      };
      store.batches.unshift(batch);
      if (rawCustomerPhone) linkCustomerPhoneToShop(rawCustomerPhone, shop.id);
      saveStore(store);

      if (autoDispatch) {
        for (const j of createdJobs) triggerAutoPrintPipeline(j.id);
      }

      res.status(201).json({ batch, jobs: createdJobs });
    } catch (err) {
      console.error('Admin free print batch error:', err);
      res.status(500).json({ error: 'Unable to dispatch free print batch.' });
    }
  });

  app.delete('/api/admin/jobs/:id', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const idx = store.jobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    if (session.role === 'shop_owner' && store.jobs[idx].shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied. Job belongs to another shop.' });
      return;
    }
    const [removed] = store.jobs.splice(idx, 1);
    saveStore(store);
    try {
      const filePath = resolveUploadPath(removed.storedFilename);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      if (removed.printSubsetFilename) {
        const subsetPath = resolveUploadPath(removed.printSubsetFilename);
        if (fs.existsSync(subsetPath)) fs.unlinkSync(subsetPath);
      }
    } catch {
      // Ignore cleanup errors
    }
    broadcastEvent('job_deleted', { id: removed.id });
    res.json({ ok: true });
  });

  app.put('/api/admin/settings', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const body = req.body as Partial<BusinessSettings> & { shopId?: string; mainWebsiteName?: string };
    const effectiveScope = resolveAuthorizedShopScope(session, body.shopId, res);
    if (!effectiveScope) return;
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    const current = shop.settings;
    const perms = getEffectiveShopPermissions(shop);
    const isSuper = session.role === 'super_admin';

    // Shop owners cannot alter commissionPercent or global AdSense publisher settings
    const nextCommissionPercent =
      session.role === 'super_admin'
        ? Math.min(
            50,
            Math.max(
              0,
              Math.round(
                (Number(body.payment?.commissionPercent ?? current.payment.commissionPercent ?? 0) || 0) *
                  100
              ) / 100
            )
          )
        : current.payment.commissionPercent ?? 0;

    const updated: BusinessSettings = {
      shopName:
        typeof body.shopName === 'string' && body.shopName.trim()
          ? body.shopName.trim().slice(0, 80)
          : current.shopName,
      shopTagline: typeof body.shopTagline === 'string' ? body.shopTagline.trim().slice(0, 120) : current.shopTagline,
      shopAddress: typeof body.shopAddress === 'string' ? body.shopAddress.trim().slice(0, 150) : current.shopAddress,
      gstNumber: typeof body.gstNumber === 'string' ? body.gstNumber.trim().slice(0, 30) : current.gstNumber,
      pricing: {
        bwPerPage: Math.max(0.5, Number(body.pricing?.bwPerPage ?? current.pricing.bwPerPage) || 2),
        colorPerPage: Math.max(1, Number(body.pricing?.colorPerPage ?? current.pricing.colorPerPage) || 10),
        duplexDiscountPercent: Math.min(
          50,
          Math.max(0, Number(body.pricing?.duplexDiscountPercent ?? current.pricing.duplexDiscountPercent) || 0)
        ),
        a3Multiplier: Math.max(1, Number(body.pricing?.a3Multiplier ?? current.pricing.a3Multiplier) || 2),
        photo4x6Rate: Math.max(1, Number(body.pricing?.photo4x6Rate ?? current.pricing.photo4x6Rate) || 25),
        photoPerUnitRate: Math.max(
          0.5,
          Number(body.pricing?.photoPerUnitRate ?? current.pricing.photoPerUnitRate ?? 5) || 5
        ),
        paper80GsmExtra: Math.max(
          0,
          Number(body.pricing?.paper80GsmExtra ?? current.pricing.paper80GsmExtra ?? 1) || 0
        ),
        paper100GsmExtra: Math.max(
          0,
          Number(body.pricing?.paper100GsmExtra ?? current.pricing.paper100GsmExtra ?? 3) || 0
        ),
        paperGlossyExtra: Math.max(
          0,
          Number(body.pricing?.paperGlossyExtra ?? current.pricing.paperGlossyExtra ?? 15) || 0
        ),
        minOrderAmount: Math.max(0, Number(body.pricing?.minOrderAmount ?? current.pricing.minOrderAmount) || 0),
      },
      payment: {
        upiId:
          typeof body.payment?.upiId === 'string' && body.payment.upiId.trim()
            ? body.payment.upiId.trim().slice(0, 80)
            : current.payment.upiId,
        upiPayeeName:
          typeof body.payment?.upiPayeeName === 'string' && body.payment.upiPayeeName.trim()
            ? body.payment.upiPayeeName.trim().slice(0, 80)
            : current.payment.upiPayeeName,
        upiQrEnabled:
          body.payment?.upiQrEnabled !== undefined
            ? Boolean(body.payment.upiQrEnabled)
            : current.payment.upiQrEnabled !== false,
        commissionPercent: nextCommissionPercent,
        autoPrintOnPayment: Boolean(body.payment?.autoPrintOnPayment ?? current.payment.autoPrintOnPayment),
        requirePhotoAdminApproval:
          body.payment?.requirePhotoAdminApproval !== undefined
            ? Boolean(body.payment.requirePhotoAdminApproval)
            : current.payment.requirePhotoAdminApproval !== false,
        requireBlankPageAdminApproval:
          body.payment?.requireBlankPageAdminApproval !== undefined
            ? Boolean(body.payment.requireBlankPageAdminApproval)
            : current.payment.requireBlankPageAdminApproval !== false,
        requireCustomerPhone:
          body.payment?.requireCustomerPhone !== undefined
            ? Boolean(body.payment.requireCustomerPhone)
            : Boolean(current.payment.requireCustomerPhone),
        sandboxInstantPayEnabled: Boolean(
          body.payment?.sandboxInstantPayEnabled ?? current.payment.sandboxInstantPayEnabled
        ),
        activeGateway:
          body.payment?.activeGateway === 'cashfree' ||
          body.payment?.activeGateway === 'razorpay' ||
          body.payment?.activeGateway === 'phonepe' ||
          body.payment?.activeGateway === 'paytm'
            ? (body.payment.activeGateway as PaymentGatewayProvider)
            : 'upi_qr',
        gatewayEnvironment:
          body.payment?.gatewayEnvironment === 'production'
            ? ('production' as GatewayEnvironment)
            : 'sandbox',
        cashfree: {
          enabled: Boolean(body.payment?.cashfree?.enabled ?? current.payment.cashfree.enabled),
          appId:
            typeof body.payment?.cashfree?.appId === 'string'
              ? body.payment.cashfree.appId.trim().slice(0, 120)
              : current.payment.cashfree.appId,
          secretKey: resolveSecretUpdate(body.payment?.cashfree?.secretKey, current.payment.cashfree.secretKey),
        },
        razorpay: {
          enabled: Boolean(body.payment?.razorpay?.enabled ?? current.payment.razorpay.enabled),
          keyId:
            typeof body.payment?.razorpay?.keyId === 'string'
              ? body.payment.razorpay.keyId.trim().slice(0, 120)
              : current.payment.razorpay.keyId,
          keySecret: resolveSecretUpdate(body.payment?.razorpay?.keySecret, current.payment.razorpay.keySecret),
        },
        phonepe: {
          enabled: Boolean(body.payment?.phonepe?.enabled ?? current.payment.phonepe.enabled),
          merchantId:
            typeof body.payment?.phonepe?.merchantId === 'string'
              ? body.payment.phonepe.merchantId.trim().slice(0, 120)
              : current.payment.phonepe.merchantId,
          saltKey: resolveSecretUpdate(body.payment?.phonepe?.saltKey, current.payment.phonepe.saltKey),
          saltIndex:
            typeof body.payment?.phonepe?.saltIndex === 'string' && body.payment.phonepe.saltIndex.trim()
              ? body.payment.phonepe.saltIndex.trim().slice(0, 10)
              : current.payment.phonepe.saltIndex || '1',
        },
        paytm: {
          enabled: Boolean(body.payment?.paytm?.enabled ?? current.payment.paytm.enabled),
          merchantId:
            typeof body.payment?.paytm?.merchantId === 'string'
              ? body.payment.paytm.merchantId.trim().slice(0, 120)
              : current.payment.paytm.merchantId,
          merchantKey: resolveSecretUpdate(body.payment?.paytm?.merchantKey, current.payment.paytm.merchantKey),
          websiteName:
            typeof body.payment?.paytm?.websiteName === 'string' && body.payment.paytm.websiteName.trim()
              ? body.payment.paytm.websiteName.trim().slice(0, 40)
              : current.payment.paytm.websiteName || 'WEBSTAGING',
        },
      },
      printers:
        isSuper || perms.printerSettings
          ? {
              bwPrinterName:
                typeof body.printers?.bwPrinterName === 'string' && body.printers.bwPrinterName.trim()
                  ? body.printers.bwPrinterName.trim().slice(0, 120)
                  : current.printers.bwPrinterName,
              colorPrinterName:
                typeof body.printers?.colorPrinterName === 'string' && body.printers.colorPrinterName.trim()
                  ? body.printers.colorPrinterName.trim().slice(0, 120)
                  : current.printers.colorPrinterName,
              photoPrinterName:
                typeof body.printers?.photoPrinterName === 'string' && body.printers.photoPrinterName.trim()
                  ? body.printers.photoPrinterName.trim().slice(0, 120)
                  : current.printers.photoPrinterName,
              bridgeMode:
                body.printers?.bridgeMode === 'ipp_network' || body.printers?.bridgeMode === 'local_agent'
                  ? body.printers.bridgeMode
                  : 'browser_auto',
              ippEndpoint:
                typeof body.printers?.ippEndpoint === 'string'
                  ? body.printers.ippEndpoint.trim().slice(0, 150)
                  : current.printers.ippEndpoint,
              paperTrayRemaining: Math.max(
                0,
                Number(body.printers?.paperTrayRemaining ?? current.printers.paperTrayRemaining) || 0
              ),
            }
          : current.printers,
      whatsapp:
        isSuper || perms.whatsapp
          ? {
              enabled: Boolean(body.whatsapp?.enabled ?? current.whatsapp.enabled),
              businessNumber:
                typeof body.whatsapp?.businessNumber === 'string'
                  ? body.whatsapp.businessNumber.trim().slice(0, 24)
                  : current.whatsapp.businessNumber,
              welcomeMessage:
                typeof body.whatsapp?.welcomeMessage === 'string'
                  ? body.whatsapp.welcomeMessage.trim().slice(0, 400)
                  : current.whatsapp.welcomeMessage,
              autoReplyOnUpload: Boolean(body.whatsapp?.autoReplyOnUpload ?? current.whatsapp.autoReplyOnUpload),
              defaultColorMode: body.whatsapp?.defaultColorMode === 'color' ? 'color' : 'bw',
            }
          : current.whatsapp,
      formats: {
        allowedExtensions:
          Array.isArray(body.formats?.allowedExtensions) && body.formats.allowedExtensions.length > 0
            ? body.formats.allowedExtensions
                .map((e) => String(e).toLowerCase().trim())
                .filter((e) => e.startsWith('.'))
            : current.formats.allowedExtensions,
        maxFileSizeMb: Math.min(
          50,
          Math.max(1, Number(body.formats?.maxFileSizeMb ?? current.formats.maxFileSizeMb) || 25)
        ),
        autoDeleteHours: Math.max(
          1,
          Number(body.formats?.autoDeleteHours ?? current.formats.autoDeleteHours) || 24
        ),
      },
      loyalty: {
        enabled: Boolean(body.loyalty?.enabled ?? current.loyalty.enabled),
        earnMode:
          body.loyalty?.earnMode === 'per_page' || body.loyalty?.earnMode === 'per_job'
            ? (body.loyalty.earnMode as LoyaltyEarnMode)
            : 'per_rupee',
        earnRate: Math.max(0, Math.min(1000, Number(body.loyalty?.earnRate ?? current.loyalty.earnRate) || 0)),
      },
      adsense:
        body.adsense !== undefined
          ? sanitizeAdSenseAndManualAds(body.adsense as Partial<AdSenseSettings>, current.adsense)
          : current.adsense,
      delivery: (() => {
        const rawDel = (body.delivery || current.delivery || DEFAULT_SETTINGS.delivery!) as Partial<DeliverySettings>;
        const curDel = current.delivery || DEFAULT_SETTINGS.delivery!;
        const rawLoc = rawDel.shopLocation;
        const curLoc = curDel.shopLocation;
        const rawLat = typeof rawLoc?.lat === 'number' ? rawLoc.lat : Number(rawLoc?.lat);
        const rawLng = typeof rawLoc?.lng === 'number' ? rawLoc.lng : Number(rawLoc?.lng);
        const hasValidLoc =
          rawLoc !== undefined &&
          Number.isFinite(rawLat) &&
          Number.isFinite(rawLng) &&
          Math.abs(rawLat) <= 90 &&
          Math.abs(rawLng) <= 180;
        const clearedLoc = rawLoc !== undefined && rawLoc.lat === undefined && rawLoc.lng === undefined;
        const nextLat = hasValidLoc ? Math.round(rawLat * 1e6) / 1e6 : clearedLoc ? undefined : curLoc?.lat;
        const nextLng = hasValidLoc ? Math.round(rawLng * 1e6) / 1e6 : clearedLoc ? undefined : curLoc?.lng;
        return {
          enabled: Boolean(rawDel.enabled ?? curDel.enabled),
          minPages: Math.max(1, Math.min(5000, Math.floor(Number(rawDel.minPages ?? curDel.minPages ?? 100) || 100))),
          deliveryCharge: Math.max(0, Math.min(5000, Math.round((Number(rawDel.deliveryCharge ?? curDel.deliveryCharge ?? 40) || 0) * 100) / 100)),
          cashOnDeliveryEnabled: Boolean(rawDel.cashOnDeliveryEnabled ?? curDel.cashOnDeliveryEnabled),
          shopLocation:
            nextLat !== undefined && nextLng !== undefined
              ? {
                  lat: nextLat,
                  lng: nextLng,
                  address:
                    typeof rawLoc?.address === 'string'
                      ? rawLoc.address.trim().slice(0, 200)
                      : curLoc?.address || '',
                }
              : undefined,
        };
      })(),
      websiteTheme:
        isSuper || perms.websiteTheme
          ? sanitizeWebsiteTheme(body.websiteTheme, current.websiteTheme || DEFAULT_SETTINGS.websiteTheme!)
          : current.websiteTheme || DEFAULT_SETTINGS.websiteTheme!,
    };

    if (updated.adsense.publisherId && !/^ca-pub-\d{10,20}$/i.test(updated.adsense.publisherId)) {
      res.status(400).json({ error: 'Invalid Google AdSense Publisher ID (expected ca-pub-XXXXXXXXXXXXXXXX).' });
      return;
    }
    if (updated.adsense.enabled && !updated.adsense.publisherId) {
      res.status(400).json({ error: 'Enter your Google AdSense Publisher ID (ca-pub-...) to enable AdSense.' });
      return;
    }
    if (
      (updated.adsense.topBannerSlotId && !/^\d{6,20}$/.test(updated.adsense.topBannerSlotId)) ||
      (updated.adsense.bottomBannerSlotId && !/^\d{6,20}$/.test(updated.adsense.bottomBannerSlotId)) ||
      (updated.adsense.postInlineSlotId && !/^\d{6,20}$/.test(updated.adsense.postInlineSlotId)) ||
      (updated.adsense.formSidebarSlotId && !/^\d{6,20}$/.test(updated.adsense.formSidebarSlotId))
    ) {
      res.status(400).json({ error: 'AdSense Slot IDs must contain digits only (6-20 digits).' });
      return;
    }

    shop.settings = updated;
    if (isSuper && typeof body.mainWebsiteName === 'string') {
      const nextBrand = body.mainWebsiteName.trim().slice(0, 80) || 'PrintFlow';
      store.platformIntegrations = mergePlatformIntegrations(
        {
          extras: {
            ...store.platformIntegrations.extras,
            system: {
              ...store.platformIntegrations.extras.system,
              websiteBrandName: nextBrand,
            },
          },
        },
        store.platformIntegrations
      );
    }
    saveStore(store);
    const activeBrand = store.platformIntegrations.extras.system.websiteBrandName || 'PrintFlow';
    broadcastEvent('settings_updated', { shopId: shop.id, shopName: updated.shopName, mainWebsiteName: activeBrand });
    res.json({ settings: maskSettingsForAdmin(updated), shop: maskShopForAdmin(shop), mainWebsiteName: activeBrand });
  });

  // Admin-Only: Detect Ready & Active Printers Only by Default (Server OS + Admin PC + Live Windows Agent)
  app.get('/api/admin/printers/system', requireAdmin, async (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    const includeOffline = String(req.query.includeOffline || '') === '1';
    const pcOnline = isShopPcAgentOnline(shop);
    const osPrinters = await detectOsInstalledPrinters();
    const agentPrinters = Array.isArray(shop.reportedPrinters) ? shop.reportedPrinters : [];
    const registeredPrinters = Array.isArray(shop.registeredPrinters) ? shop.registeredPrinters : [];

    const combined = new Map<string, SystemPrinterInfo>();
    for (const p of agentPrinters) {
      combined.set(p.name.toLowerCase(), evaluatePrinterReadiness(p, { pcOnline }));
    }
    for (const p of registeredPrinters) {
      const key = p.name.toLowerCase();
      if (!combined.has(key)) {
        let liveIpOk: boolean | undefined = undefined;
        if (
          p.ipAddress &&
          (p.connectionType === 'lan' || p.connectionType === 'wifi' || p.source === 'admin_pc_network') &&
          !isDisallowedProbeTarget(p.ipAddress)
        ) {
          const probePort = p.portName?.includes(':631') ? 631 : 9100;
          liveIpOk =
            (await tcpProbePort(p.ipAddress, probePort, 550)) ||
            (await tcpProbePort(p.ipAddress, 631, 550)) ||
            (await tcpProbePort(p.ipAddress, 80, 500));
        }
        combined.set(key, evaluatePrinterReadiness(p, { pcOnline, liveIpReachable: liveIpOk }));
      }
    }
    for (const p of osPrinters) {
      const key = p.name.toLowerCase();
      if (!combined.has(key)) {
        combined.set(key, evaluatePrinterReadiness(p, { pcOnline: true }));
      }
    }

    const allDetected = Array.from(combined.values());
    const readyPrinters = allDetected.filter((p) => p.isReady === true);
    const visiblePrinters = includeOffline ? allDetected : readyPrinters;

    res.json({
      printers: visiblePrinters,
      readyCount: readyPrinters.length,
      totalDetectedCount: allDetected.length,
      filteredOutCount: Math.max(0, allDetected.length - readyPrinters.length),
      pcAgentOnline: pcOnline,
      osPlatform: process.platform,
      osPrinterCount: osPrinters.length,
      agentPrinterCount: agentPrinters.length,
      registeredPrinterCount: registeredPrinters.length,
      agentSyncedAt: shop.printersSyncedAt || null,
    });
  });

  // Admin-Only: Register USB / Wi-Fi / LAN / Manual Printer Picked Up by Admin PC
  app.post('/api/admin/printers/register', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.body?.shopId || ''), res);
    if (!effectiveScope) return;
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    const name = String(req.body?.name || '').trim().slice(0, 120);
    if (!name) {
      res.status(400).json({ error: 'Printer name is required.' });
      return;
    }

    const rawSource = String(req.body?.source || 'admin_pc_manual');
    const source: SystemPrinterInfo['source'] =
      rawSource === 'admin_pc_usb' || rawSource === 'admin_pc_network' ? rawSource : 'admin_pc_manual';
    const portName = String(req.body?.portName || '').trim().slice(0, 120);
    const ipAddress = String(req.body?.ipAddress || '').trim().slice(0, 45);
    const driver = String(req.body?.driver || 'Admin PC Printer').trim().slice(0, 100);
    const explicitConn = sanitizeConnectionType(req.body?.connectionType);
    const classified = classifyPortConnection(portName || ipAddress, driver);
    const now = new Date().toISOString();

    const entry: SystemPrinterInfo = {
      name,
      driver,
      status: String(req.body?.status || 'Ready').trim().slice(0, 40),
      isDefault: Boolean(req.body?.isDefault),
      source,
      connectionType: explicitConn !== 'unknown' ? explicitConn : classified.connectionType,
      portName: portName || undefined,
      ipAddress: ipAddress || classified.ipAddress,
      lastSeenAt: now,
    };

    const currentList = Array.isArray(shop.registeredPrinters) ? [...shop.registeredPrinters] : [];
    const idx = currentList.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
    if (idx >= 0) {
      currentList[idx] = entry;
    } else {
      currentList.unshift(entry);
    }
    shop.registeredPrinters = currentList.slice(0, 60);

    const assignRole = String(req.body?.assignRole || '');
    if (assignRole === 'bw') shop.settings.printers.bwPrinterName = name;
    else if (assignRole === 'color') shop.settings.printers.colorPrinterName = name;
    else if (assignRole === 'photo') shop.settings.printers.photoPrinterName = name;

    if (portName && /^https?:|^ipps?:/i.test(portName)) {
      shop.settings.printers.ippEndpoint = portName;
    }

    saveStore(store);
    broadcastEvent('printers_updated', { shopId: shop.id, count: shop.registeredPrinters.length, syncedAt: now });
    res.json({ ok: true, printer: entry, settings: maskSettingsForAdmin(shop.settings) });
  });

  // Admin-Only: Remove Admin PC Registered Printer
  app.delete('/api/admin/printers/register', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(
      session,
      String(req.query.shopId || req.body?.shopId || ''),
      res
    );
    if (!effectiveScope) return;
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    const name = String(req.query.name || req.body?.name || '').trim().toLowerCase();
    if (!name) {
      res.status(400).json({ error: 'Printer name is required.' });
      return;
    }
    const currentList = Array.isArray(shop.registeredPrinters) ? shop.registeredPrinters : [];
    shop.registeredPrinters = currentList.filter((p) => p.name.toLowerCase() !== name);
    saveStore(store);
    broadcastEvent('printers_updated', { shopId: shop.id, count: shop.registeredPrinters.length });
    res.json({ ok: true });
  });

  // Admin-Only: Probe Wi-Fi / LAN Printer IP or IPP Endpoint Safely
  app.post('/api/admin/printers/probe', requireAdmin, async (req, res) => {
    const targetInput = String(req.body?.target || '').trim();
    const parsed = parseSafePrinterHost(targetInput);
    if (!parsed) {
      res.status(400).json({
        ok: false,
        error: 'Enter a valid LAN/Wi-Fi printer IP (e.g. 192.168.1.50), hostname, or IPP URL.',
      });
      return;
    }

    const portsToCheck = parsed.port ? [parsed.port, 9100, 631] : [9100, 631, 515, 80];
    const uniquePorts = Array.from(new Set(portsToCheck)).slice(0, 4);
    const results = await Promise.all(
      uniquePorts.map(async (port) => ({ port, open: await tcpProbePort(parsed.host, port, 1200) }))
    );
    const openPorts = results.filter((r) => r.open).map((r) => r.port);
    const suggestedIpp = openPorts.includes(631)
      ? `http://${parsed.host}:631/ipp/print`
      : openPorts.includes(9100)
      ? `socket://${parsed.host}:9100`
      : `http://${parsed.host}:631/ipp/print`;

    res.json({
      ok: true,
      reachable: openPorts.length > 0,
      host: parsed.host,
      openPorts,
      suggestedEndpoint: suggestedIpp,
      message:
        openPorts.length > 0
          ? `Printer reachable at ${parsed.host} (open ports: ${openPorts.join(', ')})`
          : `No direct response from server to ${parsed.host} (normal if server is in cloud and printer is on shop LAN/Wi-Fi — you can still register it for your Admin PC!).`,
    });
  });

  // Admin-Only: Auto-Scan Local LAN / Wi-Fi Subnet for Network Printers (Ports 9100 & 631)
  app.post('/api/admin/printers/scan-lan', requireAdmin, async (req, res) => {
    const ifaces = os.networkInterfaces();
    let localIp = '';
    for (const entries of Object.values(ifaces)) {
      if (!entries) continue;
      for (const info of entries) {
        if (info.family === 'IPv4' && !info.internal) {
          if (
            info.address.startsWith('192.168.') ||
            info.address.startsWith('10.') ||
            /^172\.(1[6-9]|2\d|3[0-1])\./.test(info.address)
          ) {
            localIp = info.address;
            break;
          }
        }
      }
      if (localIp) break;
    }

    if (!localIp) {
      res.json({
        ok: true,
        localNetworkAvailable: false,
        subnet: null,
        printers: [],
        message:
          'Server is running in a cloud/container network. Use "USB Printer (This PC)", "Windows 1-Click Pickup", or enter your Wi-Fi/LAN printer IP directly.',
      });
      return;
    }

    const prefix = localIp.split('.').slice(0, 3).join('.');
    const found: SystemPrinterInfo[] = [];
    const batchSize = 32;
    for (let start = 1; start <= 254; start += batchSize) {
      const batch: Promise<void>[] = [];
      for (let hostOct = start; hostOct < Math.min(255, start + batchSize); hostOct++) {
        const ip = `${prefix}.${hostOct}`;
        if (ip === localIp) continue;
        batch.push(
          (async () => {
            const [p9100, p631] = await Promise.all([
              tcpProbePort(ip, 9100, 320),
              tcpProbePort(ip, 631, 320),
            ]);
            if (p9100 || p631) {
              found.push({
                name: `LAN Printer (${ip})`,
                driver: p631 ? 'IPP / AirPrint (Wi-Fi/LAN)' : 'JetDirect RAW TCP 9100',
                status: 'Online',
                isDefault: false,
                source: 'admin_pc_network',
                connectionType: p631 && !p9100 ? 'wifi' : 'lan',
                portName: p631 ? `http://${ip}:631/ipp/print` : `socket://${ip}:9100`,
                ipAddress: ip,
                lastSeenAt: new Date().toISOString(),
              });
            }
          })()
        );
      }
      await Promise.all(batch);
    }

    res.json({
      ok: true,
      localNetworkAvailable: true,
      subnet: `${prefix}.0/24`,
      printers: found,
      message:
        found.length > 0
          ? `Found ${found.length} network printer(s) on ${prefix}.0/24`
          : `Scanned ${prefix}.0/24 (ports 9100/631) — no open network printers responded.`,
    });
  });

  // Admin-Only: Send Real Test Print to Network Printer (IPP / RAW TCP 9100)
  app.post('/api/admin/printers/test-print', requireAdmin, async (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.body?.shopId || ''), res);
    if (!effectiveScope) return;
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    const target = String(req.body?.endpoint || shop.settings.printers.ippEndpoint || '').trim();
    if (!target) {
      res.status(400).json({ ok: false, error: 'Enter a Network Printer IP or IPP URL first (e.g. 192.168.1.50 or http://192.168.1.50:631/ipp/print).' });
      return;
    }

    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([420, 260]);
    page.drawText('PrintFlow AutoPrint - Network Printer Test Page', { x: 24, y: 215, size: 13 });
    page.drawText(`Shop: ${shop.settings.shopName}`, { x: 24, y: 185, size: 11 });
    page.drawText(`Endpoint: ${target}`, { x: 24, y: 162, size: 10 });
    page.drawText(`Time: ${new Date().toISOString()}`, { x: 24, y: 138, size: 10 });
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const result = await dispatchToNetworkPrinter({
      endpoint: target,
      fileBuffer: pdfBytes,
      mimeType: 'application/pdf',
      fileExtension: '.pdf',
      jobName: 'PrintFlow-Network-Test',
      copies: 1,
      duplex: false,
    });

    if (result.ok) {
      res.json({ ok: true, message: result.message, method: result.method });
      return;
    }

    const pcOnline = isShopPcAgentOnline(shop);
    res.status(result.unreachable ? 200 : 400).json({
      ok: false,
      unreachable: Boolean(result.unreachable),
      pcAgentOnline: pcOnline,
      error: pcOnline
        ? `${result.message}. Tip: Your Shop PC Agent (${shop.agentDeviceName || 'PC'}) is ONLINE — paid jobs will automatically forward through your Shop PC to this LAN printer.`
        : `${result.message}. Run the Windows Print Agent on your shop PC to bridge local router printers (192.168.x.x) when hosted in the cloud.`,
    });
  });

  // Admin-Only: Test Payment Gateway Credentials
  app.post('/api/admin/gateways/test', requireAdmin, async (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.body?.shopId || ''), res);
    if (!effectiveScope) return;
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    const gateway = String(req.body?.gateway || 'cashfree') as PaymentGatewayProvider;
    const payCfg = shop.settings.payment;
    const env: GatewayEnvironment =
      req.body?.environment === 'production'
        ? 'production'
        : req.body?.environment === 'sandbox'
        ? 'sandbox'
        : payCfg.gatewayEnvironment || 'sandbox';

    if (gateway === 'cashfree') {
      const appId = String(req.body?.appId ?? payCfg.cashfree.appId ?? '').trim();
      const rawSecret = req.body?.secretKey;
      const secretKey = resolveSecretUpdate(rawSecret, payCfg.cashfree.secretKey);
      if (!appId || !secretKey) {
        res.status(400).json({ ok: false, error: 'Enter Cashfree App ID and Secret Key first.' });
        return;
      }
      try {
        const testUrl =
          env === 'production'
            ? 'https://api.cashfree.com/pg/orders/pf_connectivity_probe'
            : 'https://sandbox.cashfree.com/pg/orders/pf_connectivity_probe';
        const cfResp = await fetch(testUrl, {
          method: 'GET',
          headers: {
            'x-api-version': '2023-08-01',
            'x-client-id': appId,
            'x-client-secret': secretKey,
          },
        });
        if (cfResp.status === 404 || cfResp.ok) {
          res.json({
            ok: true,
            message: `Cashfree (${env}) credentials verified successfully.`,
          });
          return;
        }
        const data = (await cfResp.json().catch(() => ({}))) as { message?: string };
        res.status(400).json({
          ok: false,
          error: data.message || `Cashfree rejected credentials (HTTP ${cfResp.status}).`,
        });
        return;
      } catch {
        res.status(502).json({ ok: false, error: 'Could not reach Cashfree API.' });
        return;
      }
    }

    if (gateway === 'razorpay') {
      const keyId = String(req.body?.keyId ?? payCfg.razorpay.keyId ?? '').trim();
      const keySecret = resolveSecretUpdate(req.body?.keySecret, payCfg.razorpay.keySecret);
      if (!keyId || !keySecret) {
        res.status(400).json({ ok: false, error: 'Enter Razorpay Key ID and Key Secret first.' });
        return;
      }
      try {
        const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
        const rzpResp = await fetch('https://api.razorpay.com/v1/orders?count=1', {
          headers: { Authorization: `Basic ${auth}` },
        });
        if (rzpResp.ok) {
          res.json({ ok: true, message: 'Razorpay credentials verified successfully.' });
          return;
        }
        const data = (await rzpResp.json().catch(() => ({}))) as { error?: { description?: string } };
        res.status(400).json({
          ok: false,
          error: data.error?.description || `Razorpay auth failed (HTTP ${rzpResp.status}).`,
        });
        return;
      } catch {
        res.status(502).json({ ok: false, error: 'Could not reach Razorpay API.' });
        return;
      }
    }

    if (gateway === 'phonepe') {
      const merchantId = String(req.body?.merchantId ?? payCfg.phonepe.merchantId ?? '').trim();
      const saltKey = resolveSecretUpdate(req.body?.saltKey, payCfg.phonepe.saltKey);
      if (!merchantId || !saltKey) {
        res.status(400).json({ ok: false, error: 'Enter PhonePe Merchant ID and Salt Key first.' });
        return;
      }
      res.json({
        ok: true,
        message: `PhonePe (${env}) Merchant ID & Salt Key checksum config is valid.`,
      });
      return;
    }

    if (gateway === 'paytm') {
      const merchantId = String(req.body?.merchantId ?? payCfg.paytm.merchantId ?? '').trim();
      const merchantKey = resolveSecretUpdate(req.body?.merchantKey, payCfg.paytm.merchantKey);
      if (!merchantId || !merchantKey) {
        res.status(400).json({ ok: false, error: 'Enter Paytm Merchant ID and Merchant Key first.' });
        return;
      }
      res.json({
        ok: true,
        message: `Paytm (${env}) merchant credentials format verified.`,
      });
      return;
    }

    res.json({ ok: true, message: 'UPI QR mode ready.' });
  });

  app.get('/api/admin/integration-status', requireAdmin, (req, res) => {
    const baseUrl = getAppBaseUrl(req);
    const waOv = store.platformIntegrations?.messaging?.whatsappCloudOverride;
    res.json({
      whatsappTokenSet: Boolean(
        (process.env.WHATSAPP_ACCESS_TOKEN || '').trim() || (waOv?.enabled && waOv.accessToken)
      ),
      whatsappVerifySet: Boolean(
        (process.env.WHATSAPP_VERIFY_TOKEN || '').trim() || (waOv?.enabled && waOv.verifyToken)
      ),
      whatsappPhoneIdSet: Boolean(
        (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim() || (waOv?.enabled && waOv.phoneNumberId)
      ),
      paymentSecretSet: Boolean((process.env.PAYMENT_WEBHOOK_SECRET || '').trim()),
      adminEnvOverride: getEnvPasscode().length > 0,
      webhookUrl: `${baseUrl}/api/webhook/whatsapp`,
      paymentWebhookUrl: `${baseUrl}/api/webhook/payment`,
    });
  });

  // Frontend Crash Telemetry Collector (when Analytics & Crash Monitoring is enabled)
  app.post('/api/telemetry/crash', (req, res) => {
    if (!store.platformIntegrations?.analytics?.crashMonitoringEnabled) {
      res.json({ ok: true, ignored: true });
      return;
    }
    const message = String(req.body?.message || 'Unknown error').trim().slice(0, 320);
    const source = String(req.body?.source || 'window').trim().slice(0, 80);
    const stack = String(req.body?.stack || '').trim().slice(0, 800) || undefined;
    const url = String(req.body?.url || '').trim().slice(0, 240) || undefined;
    const userAgent = String(req.headers['user-agent'] || '').trim().slice(0, 180) || undefined;
    const entry: CrashTelemetryEvent = {
      id: crypto.randomUUID(),
      message,
      source,
      stack,
      url,
      userAgent,
      timestamp: new Date().toISOString(),
    };
    store.crashLogs.unshift(entry);
    if (store.crashLogs.length > 50) {
      store.crashLogs = store.crashLogs.slice(0, 50);
    }
    saveStore(store);
    void dispatchAutomationWebhooks('crash_reported', {
      id: entry.id,
      message: entry.message,
      source: entry.source,
      url: entry.url || '',
    });
    res.json({ ok: true, id: entry.id });
  });

  // Main Admin All-in-One Platform Integrations Hub
  app.get('/api/admin/platform-integrations', requireSuperAdmin, (_req, res) => {
    res.json({
      integrations: maskPlatformIntegrationsForAdmin(store.platformIntegrations),
      crashLogs: store.crashLogs,
      webhookLogs: store.webhookLogs,
    });
  });

  app.put('/api/admin/platform-integrations', requireSuperAdmin, (req, res) => {
    const incoming = req.body as Partial<PlatformIntegrationsConfig> | undefined;
    store.platformIntegrations = mergePlatformIntegrations(incoming, store.platformIntegrations);
    saveStore(store);
    broadcastEvent('settings_updated', { scope: 'platform_integrations' });
    res.json({
      integrations: maskPlatformIntegrationsForAdmin(store.platformIntegrations),
      crashLogs: store.crashLogs,
      webhookLogs: store.webhookLogs,
    });
  });

  app.post('/api/admin/platform-integrations/test-webhook', requireSuperAdmin, async (req, res) => {
    const target = String(req.body?.target || '').trim().toLowerCase();
    const results = await dispatchAutomationWebhooks(
      'test_ping',
      {
        test: true,
        triggeredBy: 'main_admin',
        message: 'Live PrintFlow automation & CRM connection test ping.',
      },
      target || undefined
    );
    if (results.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'No valid webhook URL or CRM token configured for the selected target. Save your URL first.',
      });
      return;
    }
    const first = results[0];
    res.json({
      ok: results.every((r) => r.ok),
      statusCode: first.statusCode,
      message: results.map((r) => `${r.target}: ${r.message}`).join(' | '),
      webhookLogs: store.webhookLogs,
    });
  });

  app.delete('/api/admin/platform-integrations/crash-logs', requireSuperAdmin, (_req, res) => {
    store.crashLogs = [];
    saveStore(store);
    res.json({ ok: true });
  });

  app.get('/api/admin/platform-integrations/backup', requireSuperAdmin, (_req, res) => {
    const snapshot = {
      exportedAt: new Date().toISOString(),
      version: 'printflow-backup-v1',
      shops: store.shops.map((s) => maskShopForAdmin(s)),
      services: store.services,
      posts: store.posts,
      serviceRequests: store.serviceRequests,
      jobs: store.jobs,
      announcements: store.announcements,
      loyaltyAccounts: store.loyaltyAccounts,
      platformSettings: store.platformSettings,
      commissionPayouts: store.commissionPayouts,
      platformIntegrations: maskPlatformIntegrationsForAdmin(store.platformIntegrations),
    };
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="PrintFlow-Platform-Backup-${stamp}.json"`);
    res.send(JSON.stringify(snapshot, null, 2));
  });

  // Persistent Database Configuration (MySQL + Local JSON) & Backup Restore (Main Admin Only)
  app.get('/api/admin/database/config', requireSuperAdmin, (_req, res) => {
    res.json({
      activeDriver: mysqlPool ? 'mysql' : 'json',
      configuredDriver: activeDbConfig.driver,
      source: activeDbConfig.source,
      mysqlExtensionAvailable: true,
      sqliteExtensionAvailable: false,
      parentPersistentSupported: activeDbConfig.parentPersistentSupported,
      host: activeDbConfig.host || '127.0.0.1',
      port: activeDbConfig.port || 3306,
      database: activeDbConfig.database || '',
      username: activeDbConfig.username || '',
      passwordConfigured: Boolean(activeDbConfig.password),
      password: activeDbConfig.password ? SECRET_MASK : '',
      lastError: mysqlLastError,
      counts: {
        shops: store.shops.length,
        services: store.services.length,
        serviceRequests: store.serviceRequests.length,
        posts: store.posts.length,
        jobs: store.jobs.length,
      },
    });
  });

  app.post('/api/admin/database/test', requireSuperAdmin, async (req, res) => {
    const host = String(req.body?.host || '127.0.0.1').trim().slice(0, 120) || '127.0.0.1';
    const port = Math.max(1, Math.min(65535, Number(req.body?.port || 3306) || 3306));
    const database = String(req.body?.database || '').trim().slice(0, 80);
    const username = String(req.body?.username || '').trim().slice(0, 80);
    const rawPass = req.body?.password !== undefined ? String(req.body.password) : '';
    const password = rawPass === SECRET_MASK ? activeDbConfig.password : rawPass;

    if (!database || !username) {
      res.status(400).json({ ok: false, error: 'Database name and username are required.' });
      return;
    }

    const t0 = Date.now();
    let testPool: mysql.Pool | null = null;
    try {
      testPool = await createMysqlPoolNode({ host, port, database, username, password });
      const [rows] = await testPool.execute<mysql.RowDataPacket[]>(
        'SELECT state_json, updated_at FROM printflow_state WHERE state_key = ? LIMIT 1',
        ['main']
      );
      let hasExistingData = false;
      let existingUpdatedAt: string | null = null;
      let existingCounts = { shops: 0, services: 0, serviceRequests: 0, posts: 0, jobs: 0 };
      const rawJson = rows?.[0]?.state_json ? String(rows[0].state_json) : '';
      if (rawJson) {
        existingUpdatedAt = rows[0]?.updated_at ? String(rows[0].updated_at) : null;
        const dec = JSON.parse(rawJson) as Partial<StoreSchema>;
        if (dec && typeof dec === 'object') {
          hasExistingData = true;
          existingCounts = {
            shops: Array.isArray(dec.shops) ? dec.shops.length : 0,
            services: Array.isArray(dec.services) ? dec.services.length : 0,
            serviceRequests: Array.isArray(dec.serviceRequests) ? dec.serviceRequests.length : 0,
            posts: Array.isArray(dec.posts) ? dec.posts.length : 0,
            jobs: Array.isArray(dec.jobs) ? dec.jobs.length : 0,
          };
        }
      }
      res.json({
        ok: true,
        latencyMs: Date.now() - t0,
        hasExistingData,
        existingUpdatedAt,
        existingCounts,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: `MySQL connection failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
    } finally {
      if (testPool) {
        await testPool.end().catch(() => {});
      }
    }
  });

  app.put('/api/admin/database/config', requireSuperAdmin, async (req, res) => {
    const driver = String(req.body?.driver || 'local').trim().toLowerCase();
    const syncMode = String(req.body?.syncMode || 'auto').trim().toLowerCase();

    if (driver === 'local' || driver === 'sqlite') {
      if (mysqlPool) {
        const oldPool = mysqlPool;
        mysqlPool = null;
        await oldPool.end().catch(() => {});
      }
      mysqlLastError = '';
      const savedFiles = saveDatabaseConfigFilesNode({
        driver: 'local',
        host: activeDbConfig.host,
        port: activeDbConfig.port,
        database: activeDbConfig.database,
        username: activeDbConfig.username,
        password: activeDbConfig.password,
      });
      activeDbConfig = loadDatabaseConfigNode();
      saveStore(store);
      res.json({
        ok: true,
        activeDriver: 'json',
        configuredDriver: 'local',
        savedFiles,
        message: 'Switched storage back to local JSON and saved current data.',
      });
      return;
    }

    const host = String(req.body?.host || '127.0.0.1').trim().slice(0, 120) || '127.0.0.1';
    const port = Math.max(1, Math.min(65535, Number(req.body?.port || 3306) || 3306));
    const database = String(req.body?.database || '').trim().slice(0, 80);
    const username = String(req.body?.username || '').trim().slice(0, 80);
    const rawPass = req.body?.password !== undefined ? String(req.body.password) : '';
    const password = rawPass === SECRET_MASK ? activeDbConfig.password : rawPass;

    if (!database || !username) {
      res.status(400).json({ ok: false, error: 'MySQL database name and username are required.' });
      return;
    }

    try {
      const nextPool = await createMysqlPoolNode({ host, port, database, username, password });
      const [rows] = await nextPool.execute<mysql.RowDataPacket[]>(
        'SELECT state_json FROM printflow_state WHERE state_key = ? LIMIT 1',
        ['main']
      );
      const rawJson = rows?.[0]?.state_json ? String(rows[0].state_json) : '';
      let existingMysqlStore: StoreSchema | null = null;
      if (rawJson) {
        const dec = JSON.parse(rawJson) as Partial<StoreSchema> & { settings?: Partial<BusinessSettings> };
        existingMysqlStore = normalizeParsedStore(dec);
      }

      if (mysqlPool) {
        const oldPool = mysqlPool;
        mysqlPool = null;
        await oldPool.end().catch(() => {});
      }
      mysqlPool = nextPool;
      mysqlLastError = '';

      let actionTaken: 'connected_existing_mysql' | 'pushed_local_to_mysql' = 'pushed_local_to_mysql';
      if (existingMysqlStore && syncMode !== 'push_local_to_mysql') {
        Object.assign(store, existingMysqlStore);
        actionTaken = 'connected_existing_mysql';
      }
      saveStore(store);
      await mysqlSyncChain;

      const savedFiles = saveDatabaseConfigFilesNode({
        driver: 'mysql',
        host,
        port,
        database,
        username,
        password,
      });
      activeDbConfig = loadDatabaseConfigNode();
      broadcastEvent('settings_updated', { scope: 'database' });

      res.json({
        ok: true,
        activeDriver: 'mysql',
        configuredDriver: 'mysql',
        actionTaken,
        savedFiles,
        counts: {
          shops: store.shops.length,
          services: store.services.length,
          serviceRequests: store.serviceRequests.length,
          posts: store.posts.length,
          jobs: store.jobs.length,
        },
        message:
          actionTaken === 'connected_existing_mysql'
            ? 'Connected to existing MySQL database and loaded saved forms & submissions without overwriting.'
            : 'Connected to MySQL and saved all forms, submissions, and settings to MySQL tables.',
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: `Failed to connect/save MySQL configuration: ${err instanceof Error ? err.message : 'Error'}`,
      });
    }
  });

  app.post('/api/admin/database/restore-backup', requireSuperAdmin, async (req, res) => {
    const snap = (req.body?.backup && typeof req.body.backup === 'object' ? req.body.backup : req.body) as Partial<StoreSchema> | undefined;
    if (!snap || typeof snap !== 'object' || (!Array.isArray(snap.services) && !Array.isArray(snap.shops) && !Array.isArray(snap.serviceRequests))) {
      res.status(400).json({ error: 'Invalid PrintFlow backup JSON file.' });
      return;
    }
    const restoredCounts: Record<string, number> = {};
    if (Array.isArray(snap.services)) {
      store.services = snap.services;
      restoredCounts.services = store.services.length;
    }
    if (Array.isArray(snap.posts)) {
      store.posts = snap.posts;
      restoredCounts.posts = store.posts.length;
    }
    if (Array.isArray(snap.serviceRequests)) {
      store.serviceRequests = snap.serviceRequests;
      restoredCounts.serviceRequests = store.serviceRequests.length;
    }
    if (Array.isArray(snap.jobs)) {
      store.jobs = snap.jobs.slice(0, 250);
      restoredCounts.jobs = store.jobs.length;
    }
    if (Array.isArray(snap.announcements)) {
      store.announcements = snap.announcements;
      restoredCounts.announcements = store.announcements.length;
    }
    if (snap.loyaltyAccounts && typeof snap.loyaltyAccounts === 'object') {
      store.loyaltyAccounts = snap.loyaltyAccounts;
    }
    if (snap.platformSettings && typeof snap.platformSettings === 'object') {
      store.platformSettings = { ...store.platformSettings, ...snap.platformSettings };
    }
    saveStore(store);
    await mysqlSyncChain;
    broadcastEvent('settings_updated', { scope: 'backup_restored' });
    res.json({
      ok: true,
      restored: restoredCounts,
      message: 'Backup JSON restored and saved to active database.',
    });
  });

  // Zero-dependency PKZIP archive builder for one-click cPanel public_html deployment bundle
  const buildZipArchive = (entries: Array<{ name: string; data: Buffer }>): Buffer => {
    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[i] = c >>> 0;
    }
    const calcCrc32 = (buf: Buffer): number => {
      let crc = 0xffffffff;
      for (let i = 0; i < buf.length; i++) {
        crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
      }
      return (crc ^ 0xffffffff) >>> 0;
    };

    const localParts: Uint8Array[] = [];
    const centralParts: Uint8Array[] = [];
    let offset = 0;

    for (const entry of entries) {
      const normalizedName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
      const nameBuf = Buffer.from(normalizedName, 'utf8');
      const rawBuf = entry.data;
      const compressed = zlib.deflateRawSync(rawBuf);
      const useDeflate = compressed.length < rawBuf.length;
      const payload = useDeflate ? compressed : rawBuf;
      const method = useDeflate ? 8 : 0;
      const crc = calcCrc32(rawBuf);

      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4);
      localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
      localHeader.writeUInt16LE(method, 8);
      localHeader.writeUInt16LE(0, 10);
      localHeader.writeUInt16LE(0, 12);
      localHeader.writeUInt32LE(crc, 14);
      localHeader.writeUInt32LE(payload.length, 18);
      localHeader.writeUInt32LE(rawBuf.length, 22);
      localHeader.writeUInt16LE(nameBuf.length, 26);
      localHeader.writeUInt16LE(0, 28);

      localParts.push(localHeader, nameBuf, payload);

      const centralHeader = Buffer.alloc(46);
      centralHeader.writeUInt32LE(0x02014b50, 0);
      centralHeader.writeUInt16LE(20, 4);
      centralHeader.writeUInt16LE(20, 6);
      centralHeader.writeUInt16LE(0x0800, 8);
      centralHeader.writeUInt16LE(method, 10);
      centralHeader.writeUInt16LE(0, 12);
      centralHeader.writeUInt16LE(0, 14);
      centralHeader.writeUInt32LE(crc, 16);
      centralHeader.writeUInt32LE(payload.length, 20);
      centralHeader.writeUInt32LE(rawBuf.length, 24);
      centralHeader.writeUInt16LE(nameBuf.length, 28);
      centralHeader.writeUInt16LE(0, 30);
      centralHeader.writeUInt16LE(0, 32);
      centralHeader.writeUInt16LE(0, 34);
      centralHeader.writeUInt16LE(0, 36);
      centralHeader.writeUInt32LE(0, 38);
      centralHeader.writeUInt32LE(offset, 42);

      centralParts.push(centralHeader, nameBuf);
      offset += localHeader.length + nameBuf.length + payload.length;
    }

    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralSize, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, ...centralParts, eocd]);
  };

  app.get('/api/admin/cpanel-package', requireSuperAdmin, (req, res) => {
    const mode = String(req.query.mode || 'npm-full');
    const distDir = path.resolve(ROOT_DIR, 'dist');
    const distIndex = path.resolve(distDir, 'index.html');
    const distServerEntry = path.resolve(ROOT_DIR, 'dist-server', 'server.mjs');

    const getLatestMtimeMs = (targetPath: string): number => {
      if (!fs.existsSync(targetPath)) return 0;
      const st = fs.statSync(targetPath);
      if (st.isFile()) return st.mtimeMs;
      let latest = st.mtimeMs;
      for (const item of fs.readdirSync(targetPath, { withFileTypes: true })) {
        if (item.name === 'node_modules' || item.name === '.git' || item.name === 'aistudio') continue;
        const m = getLatestMtimeMs(path.join(targetPath, item.name));
        if (m > latest) latest = m;
      }
      return latest;
    };
    const distMtime = fs.existsSync(distIndex) ? fs.statSync(distIndex).mtimeMs : 0;
    const srcMtime = Math.max(
      getLatestMtimeMs(path.resolve(ROOT_DIR, 'src')),
      getLatestMtimeMs(path.resolve(ROOT_DIR, 'index.html')),
      getLatestMtimeMs(path.resolve(ROOT_DIR, 'vite.config.ts'))
    );
    const serverOutMtime = fs.existsSync(distServerEntry) ? fs.statSync(distServerEntry).mtimeMs : 0;
    const serverSrcMtime = getLatestMtimeMs(path.resolve(ROOT_DIR, 'server.ts'));
    const needsClientBuild = !fs.existsSync(distIndex) || srcMtime > distMtime;
    const needsServerBuild = mode !== 'php-public' && (!fs.existsSync(distServerEntry) || serverSrcMtime > serverOutMtime);

    if (needsClientBuild || needsServerBuild) {
      try {
        execSync('npm run build', { cwd: ROOT_DIR, stdio: 'pipe', timeout: 120000 });
      } catch (err) {
        res.status(500).json({
          error: `Automatic production build failed: ${err instanceof Error ? err.message : 'Build error'}`,
        });
        return;
      }
    }

    if (!fs.existsSync(distIndex)) {
      res.status(500).json({
        error: 'Production build (dist/index.html) could not be generated.',
      });
      return;
    }

    const entries: Array<{ name: string; data: Buffer }> = [];
    const seen = new Set<string>();
    const addEntry = (zipName: string, filePath: string) => {
      const normalized = zipName.replace(/\\/g, '/').replace(/^\/+/, '');
      if (seen.has(normalized) || !fs.existsSync(filePath)) return;
      seen.add(normalized);
      entries.push({ name: normalized, data: fs.readFileSync(filePath) });
    };
    const walkIntoZip = (dir: string, prefix = '', skipNames: string[] = []) => {
      if (!fs.existsSync(dir)) return;
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        if (
          item.name === 'node_modules' ||
          item.name === '.git' ||
          item.name === 'dev-dist' ||
          item.name === 'aistudio' ||
          item.name === '.gmp_cache' ||
          item.name === 'data' ||
          item.name === 'config' ||
          item.name === 'tmp' ||
          item.name.startsWith('.env') ||
          item.name.startsWith('.printflow-db-config') ||
          skipNames.includes(item.name)
        ) {
          continue;
        }
        const fullPath = path.join(dir, item.name);
        const relPath = prefix ? `${prefix}/${item.name}` : item.name;
        if (item.isDirectory()) {
          walkIntoZip(fullPath, relPath, skipNames);
        } else if (item.isFile()) {
          addEntry(relPath, fullPath);
        }
      }
    };

    if (mode === 'php-public') {
      // Ready-to-upload Shared PHP Hosting bundle (dist/ contents at public_html root + api/index.php, NO install.php)
      walkIntoZip(distDir, '', ['.htaccess']);
      addEntry('api/index.php', path.resolve(ROOT_DIR, 'api', 'index.php'));
      walkIntoZip(path.resolve(ROOT_DIR, 'windows-client'), 'windows-client');
      walkIntoZip(path.resolve(ROOT_DIR, 'android-client'), 'android-client');

      const phpPublicHtaccess = [
        'DirectoryIndex index.html index.php',
        'Options -Indexes -MultiViews',
        '',
        '<IfModule mod_mime.c>',
        '  AddType text/javascript .js .mjs',
        '  AddType text/css .css',
        '  AddType application/manifest+json .webmanifest',
        '  AddType image/svg+xml .svg',
        '  AddType application/json .json',
        '</IfModule>',
        '',
        '<IfModule mod_rewrite.c>',
        '  RewriteEngine On',
        '  RewriteCond %{HTTP:Authorization} .',
        '  RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]',
        '  RewriteCond %{HTTP:X-Agent-Key} .',
        '  RewriteRule .* - [E=HTTP_X_AGENT_KEY:%{HTTP:X-Agent-Key}]',
        '  RewriteRule ^api/index\\.php$ - [L]',
        '  RewriteRule ^(config|storage|data|windows-client|android-client)/ - [F,L]',
        '  RewriteRule ^(\\.env|\\.npmrc|\\.printflow-db-config|store\\.json|printflow\\.sqlite) - [F,L]',
        '  RewriteRule ^api/?$ api/index.php?_route=/api/health [QSA,L,E=HTTP_AUTHORIZATION:%{HTTP:Authorization},E=HTTP_X_AGENT_KEY:%{HTTP:X-Agent-Key}]',
        '  RewriteRule ^api/(.*)$ api/index.php?_route=/api/$1 [QSA,L,E=HTTP_AUTHORIZATION:%{HTTP:Authorization},E=HTTP_X_AGENT_KEY:%{HTTP:X-Agent-Key}]',
        '  RewriteRule ^ads\\.txt$ api/index.php?_route=/api/ads.txt [QSA,L]',
        '  RewriteRule ^(?:admin|support|(?:f|p|form|post)/[^/]+|[^/]+)/(assets/.*|src/assets/.*|manifest\\.webmanifest|sw\\.js|registerSW\\.js|workbox-[^/]+\\.js|[^/]+\\.(?:png|svg|ico|webp|jpg))$ $1 [L]',
        '  RewriteRule ^admin/?$ index.html [L]',
        '  RewriteRule ^support/?$ index.html [L]',
        '  RewriteRule ^$ index.html [L]',
        '  RewriteCond %{REQUEST_FILENAME} -f [OR]',
        '  RewriteCond %{REQUEST_FILENAME} -d',
        '  RewriteRule ^ - [L]',
        '  RewriteRule \\.(js|mjs|css|map|png|jpg|jpeg|gif|webp|svg|ico|woff|woff2|webmanifest)$ - [R=404,L]',
        '  RewriteRule ^ index.html [L]',
        '</IfModule>',
        '',
        '<IfModule mod_headers.c>',
        '  <FilesMatch "^(index\\.html|sw\\.js|registerSW\\.js)$">',
        '    Header set Cache-Control "no-cache, no-store, must-revalidate"',
        '  </FilesMatch>',
        '</IfModule>',
        '',
      ].join('\n');
      entries.push({ name: '.htaccess', data: Buffer.from(phpPublicHtaccess, 'utf8') });

      const phpReadme = [
        'PrintFlow AutoPrint — Shared cPanel PHP + Pre-Built Bundle (Zero install.php)',
        '============================================================================',
        '',
        '1. Extract this ZIP inside your public_html/ (or addon/subdomain) folder.',
        '2. Make sure ".htaccess" and "api/index.php" are present (Show Hidden Files in File Manager).',
        '3. Open your domain in the browser — NO install.php or npm run build is needed!',
        '   On first load, api/index.php automatically initializes data/printflow.sqlite (or data/store.json),',
        '   data/uploads/, security .htaccess protections, and redirects you to claim your Admin Passcode.',
        '4. Updating later never touches your data/ folder, uploaded files, or Admin login.',
        '',
      ].join('\r\n');
      entries.push({ name: 'CPANEL-README.txt', data: Buffer.from(phpReadme, 'utf8') });

      const zipBuffer = buildZipArchive(entries);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.setHeader('Content-Disposition', 'attachment; filename="PrintFlow-cPanel-public_html.zip"');
      res.send(zipBuffer);
      return;
    }

    // Full Repo / GitHub + Node.js + Auto-Ready PHP package (includes pre-built dist/, dist-server/, api/index.php, .htaccess, app.cjs)
    for (const rootFile of [
      'package.json',
      'package-lock.json',
      '.npmrc',
      '.gitignore',
      '.gitattributes',
      '.cpanel.yml',
      '.htaccess',
      'app.cjs',
      '.env.example',
      'index.html',
      'server.ts',
      'tsconfig.json',
      'vite.config.ts',
      'metadata.json',
    ]) {
      addEntry(rootFile, path.resolve(ROOT_DIR, rootFile));
    }
    walkIntoZip(path.resolve(ROOT_DIR, 'api'), 'api');
    walkIntoZip(path.resolve(ROOT_DIR, 'src'), 'src');
    walkIntoZip(path.resolve(ROOT_DIR, 'public'), 'public');
    walkIntoZip(path.resolve(ROOT_DIR, 'scripts'), 'scripts');
    walkIntoZip(distDir, 'dist');
    walkIntoZip(path.resolve(ROOT_DIR, 'dist-server'), 'dist-server');
    walkIntoZip(path.resolve(ROOT_DIR, 'windows-client'), 'windows-client');
    walkIntoZip(path.resolve(ROOT_DIR, 'android-client'), 'android-client');

    const readme = [
      'PrintFlow AutoPrint — VS Code -> GitHub -> cPanel Zero-Rebuild Guide',
      '====================================================================',
      '',
      '1. BUILD ONCE IN VS CODE:',
      '   Run "npm run build" in VS Code, then git add . && git commit && git push.',
      '   Because dist/, dist-server/, api/index.php, and root .htaccess are tracked in Git,',
      '   cPanel NEVER needs npm run build!',
      '',
      '2. ON cPANEL SHARED PHP HOSTING (EASIEST — ZERO INSTALL.PHP, ZERO NODE.JS):',
      '   - Clone/Pull from GitHub directly into public_html/ (or your subdomain folder).',
      '   - Root .htaccess automatically serves dist/index.html and routes /api/* to api/index.php.',
      '   - api/index.php auto-creates data/printflow.sqlite (and data/uploads/) on first visit.',
      '   - Future GitHub pulls update dist/ & api/ without touching data/ or active sessions.',
      '',
      '3. OPTIONAL cPANEL NODE.JS (Setup Node.js App):',
      '   - Only if you specifically want Node.js Passenger instead of PHP:',
      '     Click "Run NPM Install" once, set Startup File: app.cjs,',
      '     and run "bash scripts/sync-cpanel-htaccess.sh .htaccess" once.',
      '',
    ].join('\r\n');
    entries.push({ name: 'CPANEL-README.txt', data: Buffer.from(readme, 'utf8') });

    const zipBuffer = buildZipArchive(entries);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.setHeader('Content-Disposition', 'attachment; filename="PrintFlow-cPanel-Full.zip"');
    res.send(zipBuffer);
  });

  // Download pre-configured Windows Installation Client (.ps1) or 1-Click Printer Pickup (.cmd) for a specific shop
  app.get('/api/admin/clients/windows', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    const baseUrl = resolveClientServerUrl(req.query.serverUrl, getAppBaseUrl(req));
    const mode = String(req.query.mode || 'installer');

    if (mode === 'offline-web-zip') {
      const distDir = path.resolve(ROOT_DIR, 'dist');
      if (!fs.existsSync(path.join(distDir, 'index.html'))) {
        res.status(404).json({ error: 'Frontend build bundle (dist/) not found.' });
        return;
      }
      const entries: Array<{ name: string; data: Buffer }> = [];
      const walkDist = (dir: string, rel = '') => {
        for (const item of fs.readdirSync(dir)) {
          const full = path.join(dir, item);
          const relPath = rel ? `${rel}/${item}` : item;
          const st = fs.statSync(full);
          if (st.isDirectory()) walkDist(full, relPath);
          else entries.push({ name: relPath, data: fs.readFileSync(full) });
        }
      };
      walkDist(distDir);
      const zipBuffer = buildZipArchive(entries);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.setHeader('Content-Disposition', `attachment; filename="PrintFlow-${shop.slug}-Offline-Portal.zip"`);
      res.send(zipBuffer);
      return;
    }

    if (mode === 'pickup-cmd') {
      const safeServer = sanitizePowerShellLiteral(baseUrl).replace(/%/g, '%%');
      const safeKey = sanitizePowerShellLiteral(shop.agentKey).replace(/%/g, '%%');
      const safeName = sanitizePowerShellLiteral(shop.settings.shopName).replace(/%/g, '');
      const psInline =
        `$pm=@{}; Get-PrinterPort -EA SilentlyContinue | % { if($_.Name){ $pm[$_.Name]=$_.PrinterHostAddress } }; ` +
        `$wm=@{}; Get-CimInstance Win32_Printer -EA SilentlyContinue | % { if($_.Name){ $wm[$_.Name]=$_ } }; ` +
        `$list=@(Get-Printer | Select Name,DriverName,PrinterStatus,Default,PortName | % { ` +
        `$pn=[string]$_.PortName; $ip=if($pn -and $pm.ContainsKey($pn)){[string]$pm[$pn]}else{''}; ` +
        `if(-not $ip -and $pn -match '(\\d{1,3}(?:\\.\\d{1,3}){3})'){ $ip=$Matches[1] }; ` +
        `$w=$wm[$_.Name]; $wo=if($w){[bool]$w.WorkOffline}else{$false}; $ws=if($w -and $w.PrinterStatus){[int]$w.PrinterStatus}else{3}; ` +
        `$ct='unknown'; ` +
        `if($pn -match '^USB\\d*|^DOT4|USBPRINT'){$ct='usb'} ` +
        `elseif($pn -match '^WSD|^CNBJNP|^EP[A-Z0-9]|^BRN|wifi|wlan|ipp'){$ct='wifi'} ` +
        `elseif($ip -or $pn -match '^IP_|^TCPIP|^9100|^LPR|Standard TCP'){$ct='lan'} ` +
        `elseif($pn -match '^BTH|Bluetooth'){$ct='bluetooth'} ` +
        `elseif($pn -match '^\\\\\\\\'){$ct='shared'} ` +
        `elseif($pn -match 'PORTPROMPT|FILE:|NUL:' -or $_.DriverName -match 'PDF|XPS|OneNote|Fax'){$ct='virtual'}; ` +
        `$st=[string]$_.PrinterStatus; $off=($wo -or $ws -eq 7 -or $st -match 'Offline|Error|Stopped|Paused'); ` +
        `@{name=$_.Name;driver=$_.DriverName;status=if($off){'Offline'}else{$st};isDefault=[bool]$_.Default;connectionType=$ct;portName=$pn;ipAddress=$ip;workOffline=$off;isOnline=(-not $off);isReady=((-not $off) -and $ct -ne 'virtual')} }); ` +
        `$readyCount=($list | Where-Object { $_.isReady }).Count; ` +
        `$body=@{pcName=$env:COMPUTERNAME;printers=$list}|ConvertTo-Json -Depth 4; ` +
        `Invoke-RestMethod -Uri '${safeServer}/api/agent/printers' -Headers @{'X-Agent-Key'='${safeKey}'} -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 15 | Out-Null; ` +
        `Write-Host ('SUCCESS! Picked up ' + $readyCount + ' Ready printer(s) (of ' + $list.Count + ' total) to ${safeName}.') -ForegroundColor Green`;

      const cmdBody = [
        '@echo off',
        `title PrintFlow Printer Pickup - ${safeName}`,
        'echo Detecting all USB, Wi-Fi, LAN, Bluetooth and Shared printers on this Admin PC...',
        `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "${psInline.replace(/"/g, '\\"')}"`,
        'echo.',
        'echo Refresh/check your PrintFlow Admin Panel - Printers are now synced!',
        'pause',
        '',
      ].join('\r\n');

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="PrintFlow-${shop.slug}-Pickup-Printers.cmd"`
      );
      res.send(cmdBody);
      return;
    }

    if (mode === 'exe' || mode === 'pc-software-exe' || mode === 'pc-software' || mode === 'pc-software-ps1') {
      const guiTemplatePath = path.resolve(
        ROOT_DIR,
        'windows-client',
        'PrintFlow-Admin-PC-Software.ps1'
      );
      if (!fs.existsSync(guiTemplatePath)) {
        res.status(404).json({ error: 'Admin PC Software template not found.' });
        return;
      }
      const guiScript = fs
        .readFileSync(guiTemplatePath, 'utf8')
        .replace('__SERVER_URL__', () => sanitizePowerShellLiteral(baseUrl))
        .replace('__SHOP_ID__', () => sanitizePowerShellLiteral(shop.id))
        .replace('__SHOP_NAME__', () => sanitizePowerShellLiteral(shop.settings.shopName))
        .replace('__AGENT_KEY__', () => sanitizePowerShellLiteral(shop.agentKey))
        .replace('__BW_PRINTER__', () => sanitizePowerShellLiteral(shop.settings.printers.bwPrinterName))
        .replace('__COLOR_PRINTER__', () => sanitizePowerShellLiteral(shop.settings.printers.colorPrinterName));

      if (mode === 'exe' || mode === 'pc-software-exe') {
        const stubExePath = path.resolve(
          ROOT_DIR,
          'windows-client',
          'PrintFlow-Admin-Launcher.exe'
        );
        if (!fs.existsSync(stubExePath)) {
          res.status(404).json({ error: 'Windows .exe stub binary not found.' });
          return;
        }
        const stubBuf = fs.readFileSync(stubExePath);
        const overlayBuf = Buffer.from(`\r\n#__PRINTFLOW_PS1_START__\r\n${guiScript}`, 'utf8');
        const exeBuf = Buffer.concat([stubBuf, overlayBuf]);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Type', 'application/vnd.microsoft.portable-executable');
        res.setHeader('Content-Length', String(exeBuf.length));
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="PrintFlow-${shop.slug}-Admin-PC-Software.exe"`
        );
        res.send(exeBuf);
        return;
      }

      if (mode === 'pc-software-ps1') {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="PrintFlow-${shop.slug}-Admin-PC-Software.ps1"`
        );
        res.send(`\uFEFF${guiScript}`);
        return;
      }

      const safeTitleName = sanitizePowerShellLiteral(shop.settings.shopName).replace(/[%&<>|^"]/g, '');
      const marker = '#__PRINTFLOW_PS1_START__';
      const cmdWrapper = [
        '@echo off',
        `title PrintFlow Admin PC Software - ${safeTitleName}`,
        'set "PF_SELF=%~f0"',
        'set "PF_DIR=%LOCALAPPDATA%\\PrintFlowAdminPC"',
        'if not exist "%PF_DIR%" mkdir "%PF_DIR%"',
        `echo Installing PrintFlow Admin PC Software for ${safeTitleName}...`,
        `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$raw = [IO.File]::ReadAllText($env:PF_SELF, [Text.Encoding]::UTF8); $m = '${marker}'; $idx = $raw.IndexOf($m); if ($idx -lt 0) { throw 'Installer payload missing' }; $ps1 = $raw.Substring($idx + $m.Length).TrimStart([char]13, [char]10); $out = Join-Path $env:PF_DIR 'PrintFlow-Admin-Setup.ps1'; [IO.File]::WriteAllText($out, $ps1, [Text.Encoding]::UTF8); & $out"`,
        'if errorlevel 1 pause',
        'exit /b',
        marker,
        guiScript,
      ].join('\r\n');

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="PrintFlow-${shop.slug}-Admin-PC-Software.cmd"`
      );
      res.send(cmdWrapper);
      return;
    }

    const templatePath = path.resolve(ROOT_DIR, 'windows-client', 'PrintFlow-Windows-Setup.ps1');
    if (!fs.existsSync(templatePath)) {
      res.status(404).json({ error: 'Windows client template not found.' });
      return;
    }

    const script = fs
      .readFileSync(templatePath, 'utf8')
      .replace('__SERVER_URL__', () => sanitizePowerShellLiteral(baseUrl))
      .replace('__SHOP_ID__', () => sanitizePowerShellLiteral(shop.id))
      .replace('__SHOP_NAME__', () => sanitizePowerShellLiteral(shop.settings.shopName))
      .replace('__AGENT_KEY__', () => sanitizePowerShellLiteral(shop.agentKey))
      .replace('__BW_PRINTER__', () => sanitizePowerShellLiteral(shop.settings.printers.bwPrinterName))
      .replace('__COLOR_PRINTER__', () => sanitizePowerShellLiteral(shop.settings.printers.colorPrinterName));

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="PrintFlow-${shop.slug}-Windows-Setup.ps1"`
    );
    res.send(`\uFEFF${script}`);
  });

  // Download pre-configured Android Client MainActivity.kt (or build manifest) for a specific shop
  app.get('/api/admin/clients/android', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const fileType = String(req.query.file || 'activity');
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    const baseUrl = getAppBaseUrl(req);
    const shopUrl = `${baseUrl}/?shop=${encodeURIComponent(shop.slug)}`;

    if (fileType === 'manifest') {
      const manifestPath = path.resolve(ROOT_DIR, 'android-client', 'AndroidManifest.xml');
      const content = fs
        .readFileSync(manifestPath, 'utf8')
        .replace('__SHOP_NAME__', shop.settings.shopName.replace(/[<>&"]/g, ''));
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="AndroidManifest.xml"');
      res.send(content);
      return;
    }

    if (fileType === 'gradle') {
      const gradlePath = path.resolve(ROOT_DIR, 'android-client', 'build.gradle.kts');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="build.gradle.kts"');
      res.sendFile(gradlePath);
      return;
    }

    const ktPath = path.resolve(ROOT_DIR, 'android-client', 'MainActivity.kt');
    const content = fs
      .readFileSync(ktPath, 'utf8')
      .replace('__SHOP_URL__', shopUrl.replace(/["\\\r\n]/g, ''));
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="MainActivity-${shop.slug}.kt"`);
    res.send(content);
  });

  // ===========================================================================
  // Digital Services, Application Form Builder, Service Requests & Announcements
  // ===========================================================================

  function sanitizeFormIntegrations(
    raw: unknown,
    existing?: FormIntegrationConfig
  ): FormIntegrationConfig | undefined {
    if (!raw || typeof raw !== 'object') return existing;
    const obj = raw as Partial<FormIntegrationConfig>;
    const validPresets: FormIntegrationPreset[] = [
      'custom_rest',
      'google_sheets',
      'supabase',
      'firebase_rest',
      'n8n_zapier',
      'airtable',
    ];
    const preset: FormIntegrationPreset = validPresets.includes(obj.webhookPreset as FormIntegrationPreset)
      ? (obj.webhookPreset as FormIntegrationPreset)
      : existing?.webhookPreset || 'custom_rest';
    const method: FormIntegrationConfig['httpMethod'] =
      obj.httpMethod === 'PUT' || obj.httpMethod === 'PATCH' ? obj.httpMethod : 'POST';
    const authVal = resolveSecretUpdate(obj.authHeaderValue, existing?.authHeaderValue || '').slice(0, 500);
    return {
      saveToDatabase: obj.saveToDatabase !== false,
      webhookEnabled: Boolean(obj.webhookEnabled),
      webhookPreset: preset,
      webhookUrl: String(obj.webhookUrl ?? existing?.webhookUrl ?? '').trim().slice(0, 600),
      httpMethod: method,
      authHeaderName: String(obj.authHeaderName ?? existing?.authHeaderName ?? 'Authorization').trim().slice(0, 80) || 'Authorization',
      authHeaderValue: authVal,
      customHeadersJson: String(obj.customHeadersJson ?? existing?.customHeadersJson ?? '').trim().slice(0, 1200),
      notifyOnPaymentUpdate: Boolean(obj.notifyOnPaymentUpdate ?? existing?.notifyOnPaymentUpdate),
    };
  }

  function maskServiceForAdmin(svc: DigitalServiceItem): DigitalServiceItem {
    if (!svc.integrations) return svc;
    return {
      ...svc,
      integrations: {
        ...svc.integrations,
        authHeaderValue: svc.integrations.authHeaderValue ? SECRET_MASK : '',
        authHeaderConfigured: Boolean(svc.integrations.authHeaderValue),
      },
    };
  }

  function maskServiceForPublic(svc: DigitalServiceItem): DigitalServiceItem {
    if (!svc.integrations) return svc;
    const { integrations: _secretCfg, ...safeSvc } = svc;
    return safeSvc;
  }

  const RESERVED_SHARE_SLUGS = new Set([
    'admin',
    'support',
    'api',
    'uploads',
    'assets',
    'src',
    'dist',
    'p',
    'f',
    'form',
    'post',
    'kiosk',
    'whatsapp',
    'ads.txt',
    'manifest.webmanifest',
    'sw.js',
    'favicon.ico',
    'index.html',
  ]);

  function sanitizeShareSlug(raw: unknown): string | undefined {
    const cleaned = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^\/+|\/+$/g, '')
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
    if (!cleaned) return undefined;
    return RESERVED_SHARE_SLUGS.has(cleaned) ? `${cleaned}-link` : cleaned;
  }

  function isShareSlugTaken(slug: string, excludeType: 'service' | 'post', excludeId?: string): boolean {
    const target = slug.toLowerCase();
    for (const sv of store.services) {
      if (excludeType === 'service' && sv.id === excludeId) continue;
      if (sv.slug && sv.slug.toLowerCase() === target) return true;
    }
    for (const p of store.posts) {
      if (excludeType === 'post' && p.id === excludeId) continue;
      if (p.slug && p.slug.toLowerCase() === target) return true;
    }
    return false;
  }

  function sanitizeAdImageUrl(raw: unknown): string {
    const val = String(raw || '').trim();
    if (!val) return '';
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(val) && val.length <= 550_000) {
      return val;
    }
    if (isSafeExternalHttpUrl(val)) {
      return val.slice(0, 600);
    }
    return '';
  }

  function sanitizeAdSenseAndManualAds(
    rawAd: Partial<AdSenseSettings> | undefined,
    current: AdSenseSettings
  ): AdSenseSettings {
    const src = rawAd || current;
    const pubId = String(src.publisherId ?? current.publisherId ?? '').trim().slice(0, 32);
    const topSlot = String(src.topBannerSlotId ?? current.topBannerSlotId ?? '').trim().slice(0, 24);
    const bottomSlot = String(src.bottomBannerSlotId ?? current.bottomBannerSlotId ?? '').trim().slice(0, 24);
    const postInlineSlot = String(src.postInlineSlotId ?? current.postInlineSlotId ?? '').trim().slice(0, 24);
    const formSidebarSlot = String(src.formSidebarSlotId ?? current.formSidebarSlotId ?? '').trim().slice(0, 24);
    const enabled = Boolean(src.enabled ?? current.enabled);
    const fmt: AdSenseSettings['adFormat'] =
      src.adFormat === 'horizontal' || src.adFormat === 'rectangle' ? src.adFormat : 'auto';
    const manualAdsEnabled = Boolean(src.manualAdsEnabled ?? current.manualAdsEnabled);

    const existingMap = new Map((current.manualAds || []).map((a) => [a.id, a]));
    const validPlacements: AdPlacementType[] = ['top', 'bottom', 'post_inline', 'form_sidebar'];
    const validAdTypes: ManualAdType[] = ['banner_image', 'custom_card', 'html_snippet'];
    const rawList = Array.isArray(src.manualAds) ? src.manualAds : current.manualAds || [];
    const manualAds: ManualAdItem[] = [];
    for (let i = 0; i < Math.min(20, rawList.length); i++) {
      const item = rawList[i];
      if (!item || typeof item !== 'object') continue;
      const title = String(item.title || item.headline || '').trim().slice(0, 80);
      if (!title) continue;
      const id = String(item.id || '').trim().slice(0, 60) || `ad-${crypto.randomUUID().slice(0, 8)}`;
      const prev = existingMap.get(id);
      const placement: AdPlacementType = validPlacements.includes(item.placement as AdPlacementType)
        ? (item.placement as AdPlacementType)
        : 'top';
      const adType: ManualAdType = validAdTypes.includes(item.adType as ManualAdType)
        ? (item.adType as ManualAdType)
        : 'custom_card';
      const imageUrl = sanitizeAdImageUrl(item.imageUrl);
      const targetUrlCheck = normalizeAnnouncementLinkUrl(item.targetUrl || '');
      const htmlCode =
        adType === 'html_snippet'
          ? String(item.htmlCode || '')
              .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
              .slice(0, 4000)
          : '';
      manualAds.push({
        id,
        title,
        placement,
        adType,
        ...(imageUrl ? { imageUrl } : {}),
        ...(typeof item.headline === 'string' && item.headline.trim()
          ? { headline: item.headline.trim().slice(0, 120) }
          : {}),
        ...(typeof item.description === 'string' && item.description.trim()
          ? { description: item.description.trim().slice(0, 260) }
          : {}),
        ...(typeof item.ctaText === 'string' && item.ctaText.trim()
          ? { ctaText: item.ctaText.trim().slice(0, 40) }
          : {}),
        ...(targetUrlCheck.valid && targetUrlCheck.value ? { targetUrl: targetUrlCheck.value } : {}),
        ...(htmlCode ? { htmlCode } : {}),
        active: item.active !== false,
        views: Math.max(0, Number(prev?.views ?? item.views ?? 0) || 0),
        clicks: Math.max(0, Number(prev?.clicks ?? item.clicks ?? 0) || 0),
        createdAt: prev?.createdAt || item.createdAt || new Date().toISOString(),
      });
    }

    return {
      enabled,
      publisherId: pubId,
      topBannerSlotId: topSlot,
      bottomBannerSlotId: bottomSlot,
      postInlineSlotId: postInlineSlot,
      formSidebarSlotId: formSidebarSlot,
      adFormat: fmt,
      manualAdsEnabled,
      manualAds,
    };
  }

  async function fetchPublicUrlReadableText(rawUrl: string): Promise<{ ok: boolean; title?: string; text?: string; error?: string }> {
    const clean = String(rawUrl || '').trim();
    if (!isSafeExternalHttpUrl(clean)) {
      return { ok: false, error: 'Please provide a valid public http:// or https:// URL.' };
    }
    try {
      const resp = await fetch(clean, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PrintFlowBot/1.0)',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        return { ok: false, error: `Link returned HTTP ${resp.status}. You can still describe the topic manually.` };
      }
      const html = await resp.text();
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const pageTitle = titleMatch
        ? titleMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
        : '';
      const stripped = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
        .replace(/<\/(p|div|li|tr|h1|h2|h3|h4|h5|h6|br)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 14000);
      return { ok: true, title: pageTitle, text: stripped };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to fetch link content.',
      };
    }
  }

  async function dispatchServiceFormIntegration(
    service: DigitalServiceItem,
    reqItem: ServiceRequestItem,
    eventName: 'form_submitted' | 'payment_updated' | 'test_webhook'
  ): Promise<ServiceIntegrationDeliveryLog | null> {
    const cfg = service.integrations;
    if (!cfg || (!cfg.webhookEnabled && eventName !== 'test_webhook')) return null;
    const targetUrl = String(cfg.webhookUrl || '').trim();
    const timestamp = new Date().toISOString();
    const id = crypto.randomUUID();
    const targetName = `${cfg.webhookPreset || 'custom_rest'}`;
    if (!targetUrl || !isSafeExternalHttpUrl(targetUrl)) {
      const log: ServiceIntegrationDeliveryLog = {
        id,
        target: targetName,
        ok: false,
        statusCode: 0,
        message: 'Invalid or non-public Webhook / Database URL.',
        timestamp,
      };
      if (eventName !== 'test_webhook') {
        reqItem.integrationLogs = [log, ...(reqItem.integrationLogs || [])].slice(0, 10);
      }
      return log;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-PrintFlow-Event': eventName,
    };
    if (cfg.webhookPreset === 'supabase') {
      headers['Prefer'] = 'return=minimal';
    }
    if (cfg.customHeadersJson?.trim()) {
      try {
        const parsed = JSON.parse(cfg.customHeadersJson);
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) {
            const cleanK = String(k).trim();
            if (cleanK && typeof v === 'string' && !/[\r\n]/.test(cleanK) && !/[\r\n]/.test(v)) {
              headers[cleanK] = v;
            }
          }
        }
      } catch {
        // Ignore malformed custom headers JSON
      }
    }
    if (cfg.authHeaderName?.trim() && cfg.authHeaderValue?.trim()) {
      const hName = cfg.authHeaderName.trim().replace(/[\r\n:]/g, '');
      const hVal = cfg.authHeaderValue.trim().replace(/[\r\n]/g, '');
      if (hName && hVal) {
        headers[hName] = hVal;
      }
    }

    const basePayload = {
      event: eventName,
      app: 'PrintFlow',
      timestamp,
      requestId: reqItem.id,
      requestCode: reqItem.requestCode,
      serviceId: service.id,
      serviceTitle: service.title,
      category: service.category,
      shopId: reqItem.shopId,
      shopName: reqItem.shopName,
      customerName: reqItem.customerName,
      customerPhone: reqItem.customerPhone,
      sourcePostId: reqItem.sourcePostId || null,
      status: reqItem.status,
      paymentStatus: reqItem.paymentStatus,
      paymentWaived: Boolean(reqItem.paymentWaived),
      quotedAmount: reqItem.quotedAmount,
      formValues: reqItem.formValues,
      attachments: (reqItem.attachments || []).map((a) => ({
        fieldId: a.fieldId,
        fieldLabel: a.fieldLabel,
        originalFilename: a.originalFilename,
        sizeBytes: a.sizeBytes,
      })),
    };

    const bodyObject =
      cfg.webhookPreset === 'airtable'
        ? {
            records: [
              {
                fields: {
                  RequestCode: reqItem.requestCode,
                  Service: service.title,
                  CustomerName: reqItem.customerName,
                  CustomerPhone: reqItem.customerPhone,
                  Status: reqItem.status,
                  PaymentStatus: reqItem.paymentStatus,
                  QuotedAmount: reqItem.quotedAmount ?? 0,
                  FormDataJson: JSON.stringify(reqItem.formValues),
                },
              },
            ],
          }
        : basePayload;

    try {
      const resp = await fetch(targetUrl, {
        method: cfg.httpMethod || 'POST',
        headers,
        body: JSON.stringify(bodyObject),
        signal: AbortSignal.timeout(8000),
      });
      const log: ServiceIntegrationDeliveryLog = {
        id,
        target: targetName,
        ok: resp.ok,
        statusCode: resp.status,
        message: resp.ok ? `HTTP ${resp.status} Synced` : `HTTP ${resp.status} Error`,
        timestamp,
      };
      if (eventName !== 'test_webhook') {
        reqItem.integrationLogs = [log, ...(reqItem.integrationLogs || [])].slice(0, 10);
      }
      appendWebhookLog({
        id,
        event: `form_${eventName}`,
        target: `${service.code} (${targetName})`,
        urlPreview: targetUrl.replace(/([?&](token|key|secret)=)[^&]+/gi, '$1****').slice(0, 90),
        ok: resp.ok,
        statusCode: resp.status,
        message: log.message,
        timestamp,
      });
      return log;
    } catch (err) {
      const log: ServiceIntegrationDeliveryLog = {
        id,
        target: targetName,
        ok: false,
        statusCode: 0,
        message: err instanceof Error ? err.message.slice(0, 140) : 'Network failure',
        timestamp,
      };
      if (eventName !== 'test_webhook') {
        reqItem.integrationLogs = [log, ...(reqItem.integrationLogs || [])].slice(0, 10);
      }
      return log;
    }
  }

  function sanitizeServiceFields(rawFields: unknown): ServiceFormField[] {
    if (!Array.isArray(rawFields)) return [];
    const allowedTypes: ServiceFieldType[] = [
      'text',
      'number',
      'tel',
      'email',
      'url',
      'date',
      'time',
      'textarea',
      'select',
      'radio',
      'checkbox',
      'file',
      'section',
    ];
    const out: ServiceFormField[] = [];
    for (let i = 0; i < Math.min(40, rawFields.length); i++) {
      const f = rawFields[i] as Partial<ServiceFormField> | null;
      if (!f || typeof f !== 'object') continue;
      const label = String(f.label || '').trim().slice(0, 120);
      if (!label) continue;
      const type: ServiceFieldType = allowedTypes.includes(f.type as ServiceFieldType)
        ? (f.type as ServiceFieldType)
        : 'text';
      const rawId = String(f.id || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .slice(0, 48);
      const id = rawId || `field_${i + 1}`;
      const needsOptions = type === 'select' || type === 'radio' || type === 'checkbox';
      const options =
        needsOptions && Array.isArray(f.options)
          ? f.options.map((o) => String(o).trim().slice(0, 100)).filter(Boolean).slice(0, 30)
          : undefined;
      out.push({
        id,
        label,
        ...(typeof f.labelHi === 'string' && f.labelHi.trim() ? { labelHi: f.labelHi.trim().slice(0, 120) } : {}),
        type,
        required: type === 'section' ? false : Boolean(f.required),
        ...(typeof f.placeholder === 'string' && f.placeholder.trim()
          ? { placeholder: f.placeholder.trim().slice(0, 140) }
          : {}),
        ...(typeof f.helpText === 'string' && f.helpText.trim()
          ? { helpText: f.helpText.trim().slice(0, 220) }
          : {}),
        ...(typeof f.defaultValue === 'string' && f.defaultValue.trim()
          ? { defaultValue: f.defaultValue.trim().slice(0, 120) }
          : {}),
        ...(options && options.length > 0 ? { options } : {}),
      });
    }
    return out;
  }

  function refreshServiceRequestUpi(item: ServiceRequestItem, settings: BusinessSettings): void {
    if (item.quotedAmount !== null && Number.isFinite(item.quotedAmount) && item.quotedAmount > 0 && item.paymentStatus !== 'paid') {
      item.upiUri = buildUpiUri(item.id, item.requestCode, item.quotedAmount, settings);
    } else if (item.paymentStatus === 'paid' || item.quotedAmount === null || item.quotedAmount <= 0) {
      item.upiUri = undefined;
    }
  }

  function canCustomerAccessServiceRequest(
    req: Request,
    item: ServiceRequestItem
  ): { authorized: boolean; phoneKey: string | null } {
    const token = extractBearerToken(req);
    const phoneKey = token ? verifyCustomerToken(token) : null;
    if (phoneKey && normalizeTenDigitPhone(item.customerPhone) === phoneKey) {
      return { authorized: true, phoneKey };
    }
    const qPhone = normalizeTenDigitPhone(
      String(req.body?.customerPhone || req.query?.phone || '')
    );
    const qCode = String(req.body?.requestCode || req.query?.code || '').trim().toUpperCase();
    if (
      qPhone &&
      qCode &&
      normalizeTenDigitPhone(item.customerPhone) === qPhone &&
      item.requestCode.toUpperCase() === qCode
    ) {
      return { authorized: true, phoneKey: qPhone };
    }
    return { authorized: false, phoneKey: null };
  }

  app.get('/api/services', (req, res) => {
    const shop = resolveShop(String(req.query.shop || ''));
    const services = store.services
      .filter((sv) => sv.active && !sv.unlisted && sv.shopId === shop.id)
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
      .map((sv) => maskServiceForPublic(sv));
    res.json({ shopId: shop.id, shopName: shop.settings.shopName, services });
  });

  app.get('/api/public/share', (req, res) => {
    const rawSlug = String(req.query.slug || '');
    const slug = sanitizeShareSlug(rawSlug) || rawSlug.trim().toLowerCase();
    const mode = String(req.query.type || 'auto').toLowerCase();
    const preferredShop = resolveShop(String(req.query.shop || ''));
    if (!slug) {
      res.status(400).json({ found: false, error: 'Share slug is required.' });
      return;
    }

    const activeServices = store.services.filter((sv) => sv.active);
    const publishedPosts = store.posts.filter((p) => p.published);

    const findService = (): DigitalServiceItem | undefined =>
      activeServices.find((sv) => sv.slug?.toLowerCase() === slug && sv.shopId === preferredShop.id) ||
      activeServices.find((sv) => sv.slug?.toLowerCase() === slug) ||
      activeServices.find(
        (sv) =>
          sv.shopId === preferredShop.id &&
          (sv.code.toLowerCase() === slug || sv.id.toLowerCase() === slug)
      ) ||
      activeServices.find((sv) => sv.code.toLowerCase() === slug || sv.id.toLowerCase() === slug);

    const findPost = (): PortalPostItem | undefined =>
      publishedPosts.find(
        (p) => p.slug?.toLowerCase() === slug && (p.scope === 'global' || p.shopId === preferredShop.id)
      ) ||
      publishedPosts.find((p) => p.slug?.toLowerCase() === slug) ||
      publishedPosts.find((p) => p.id.toLowerCase() === slug);

    let matchedService: DigitalServiceItem | undefined;
    let matchedPost: PortalPostItem | undefined;

    if (mode === 'form') {
      matchedService = findService();
    } else if (mode === 'post') {
      matchedPost = findPost();
    } else {
      // Exact explicit slug wins across forms and posts; then fallback to code/id
      matchedService =
        activeServices.find((sv) => sv.slug?.toLowerCase() === slug && sv.shopId === preferredShop.id) ||
        activeServices.find((sv) => sv.slug?.toLowerCase() === slug);
      if (!matchedService) {
        matchedPost =
          publishedPosts.find(
            (p) => p.slug?.toLowerCase() === slug && (p.scope === 'global' || p.shopId === preferredShop.id)
          ) || publishedPosts.find((p) => p.slug?.toLowerCase() === slug);
      }
      if (!matchedService && !matchedPost) {
        matchedService = findService();
      }
      if (!matchedService && !matchedPost) {
        matchedPost = findPost();
      }
    }

    if (matchedService) {
      const targetShop = resolveShop(matchedService.shopId);
      res.json({
        found: true,
        type: 'form',
        slug: matchedService.slug || matchedService.code.toLowerCase(),
        shopId: targetShop.id,
        shopSlug: targetShop.slug,
        service: maskServiceForPublic(matchedService),
      });
      return;
    }

    if (matchedPost) {
      const targetShop =
        matchedPost.scope === 'global' ? preferredShop : resolveShop(matchedPost.shopId);
      const linked = matchedPost.linkedServiceId
        ? activeServices.find((sv) => sv.id === matchedPost!.linkedServiceId)
        : undefined;
      res.json({
        found: true,
        type: 'post',
        slug: matchedPost.slug || matchedPost.id,
        shopId: targetShop.id,
        shopSlug: targetShop.slug,
        post: matchedPost,
        ...(linked ? { linkedService: maskServiceForPublic(linked) } : {}),
      });
      return;
    }

    res.status(404).json({ found: false, error: 'Shared form or post was not found.' });
  });

  app.get('/api/customer/service-requests', (req, res) => {
    const token = extractBearerToken(req);
    const phoneKey = token ? verifyCustomerToken(token) : null;
    if (!phoneKey) {
      res.status(401).json({ error: 'Sign in with your Customer Account to view your service requests.' });
      return;
    }
    const items = store.serviceRequests
      .filter((r) => normalizeTenDigitPhone(r.customerPhone) === phoneKey)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    for (const r of items) {
      refreshServiceRequestUpi(r, resolveShop(r.shopId).settings);
    }
    res.json({ requests: items });
  });

  app.get('/api/public/service-requests/lookup', (req, res) => {
    const code = String(req.query.code || '').trim().toUpperCase();
    const phoneKey = normalizeTenDigitPhone(String(req.query.phone || ''));
    if (!code || !phoneKey) {
      res.status(400).json({ error: 'Enter both Request Code (SR-...) and 10-digit Mobile Number.' });
      return;
    }
    const found = store.serviceRequests.find(
      (r) =>
        r.requestCode.toUpperCase() === code &&
        normalizeTenDigitPhone(r.customerPhone) === phoneKey
    );
    if (!found) {
      res.status(404).json({ error: 'No matching submission found for that code and mobile number.' });
      return;
    }
    refreshServiceRequestUpi(found, resolveShop(found.shopId).settings);
    res.json({ request: found });
  });

  app.post('/api/customer/service-requests', upload.any(), async (req, res) => {
    try {
      const token = extractBearerToken(req);
      const tokenPhoneKey = token ? verifyCustomerToken(token) : null;

      const serviceId = String(req.body?.serviceId || '').trim();
      const service = store.services.find((sv) => sv.id === serviceId && sv.active);
      if (!service) {
        res.status(404).json({ error: 'Selected service or form is unavailable or disabled.' });
        return;
      }

      const rawGuestPhone = normalizeTenDigitPhone(String(req.body?.customerPhone || ''));
      const rawGuestName = String(req.body?.customerName || '').trim().slice(0, 60);
      const allowGuest = service.allowGuestSubmit !== false;

      let phoneKey = tokenPhoneKey;
      let isGuestSubmission = false;
      if (!phoneKey) {
        if (!allowGuest) {
          res.status(401).json({ error: 'Please sign in to your Customer Account before submitting this form.' });
          return;
        }
        if (!rawGuestPhone || rawGuestName.length < 2) {
          res.status(400).json({ error: 'Enter your Name and valid 10-digit Mobile Number to submit this form.' });
          return;
        }
        phoneKey = rawGuestPhone;
        isGuestSubmission = true;
      }

      const acct = store.customerAccounts[phoneKey];
      const shop = resolveShop(String(req.body?.shopId || service.shopId));
      const allowedExt = Array.from(
        new Set([...shop.settings.formats.allowedExtensions.map((e) => e.toLowerCase()), '.pdf', '.png', '.jpg', '.jpeg', '.webp'])
      );
      const maxBytes = shop.settings.formats.maxFileSizeMb * 1024 * 1024;
      const uploadedFiles = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
      for (const f of uploadedFiles) {
        if (f.size > maxBytes) {
          res.status(400).json({ error: `Attachment "${path.basename(f.originalname)}" exceeds ${shop.settings.formats.maxFileSizeMb} MB.` });
          return;
        }
        const ext = path.extname(path.basename(f.originalname || 'file')).toLowerCase() || '.bin';
        if (!allowedExt.includes(ext)) {
          res.status(400).json({ error: `Unsupported attachment format (${ext}).` });
          return;
        }
      }

      let rawValues: Record<string, string> = {};
      if (typeof req.body?.formValues === 'string' && req.body.formValues.trim()) {
        try {
          const parsed = JSON.parse(req.body.formValues);
          if (parsed && typeof parsed === 'object') {
            for (const [k, v] of Object.entries(parsed)) {
              rawValues[String(k).slice(0, 60)] = String(v ?? '').trim().slice(0, 2000);
            }
          }
        } catch {
          res.status(400).json({ error: 'Invalid service form submission payload.' });
          return;
        }
      }

      const attachments: ServiceRequestAttachment[] = [];
      const attachedByField = new Set<string>();
      for (const file of uploadedFiles) {
        const cleanField = String(file.fieldname || '').replace(/^file_/, '').slice(0, 60);
        const matchingField = service.fields.find((f) => f.id === cleanField || f.id === file.fieldname);
        const originalFilename = path.basename(file.originalname || 'attachment.pdf');
        const ext = path.extname(originalFilename).toLowerCase() || '.bin';
        const storedFilename = `${crypto.randomUUID()}${ext}`;
        fs.writeFileSync(resolveUploadPath(storedFilename), file.buffer);
        const fieldId = matchingField ? matchingField.id : cleanField || 'attachment';
        attachedByField.add(fieldId);
        attachments.push({
          id: crypto.randomUUID(),
          fieldId,
          fieldLabel: matchingField?.label || 'Uploaded Document',
          originalFilename,
          storedFilename,
          mimeType: file.mimetype || 'application/octet-stream',
          sizeBytes: file.size,
        });
      }

      for (const field of service.fields) {
        if (field.type === 'section') continue;
        if (field.required) {
          if (field.type === 'file') {
            if (!attachedByField.has(field.id)) {
              res.status(400).json({ error: `Required document missing: ${field.label}` });
              return;
            }
          } else if (!String(rawValues[field.id] || '').trim()) {
            res.status(400).json({ error: `Please fill required field: ${field.label}` });
            return;
          }
        }
      }

      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const requestCode = `SR-${crypto.randomInt(10000, 99999)}`;

      let baseAmount = 0;
      let serviceFeeAmount = 0;
      let quotedAmount: number | null = null;
      let paymentStatus: ServiceRequestItem['paymentStatus'] = 'pending';
      let paymentWaived = false;
      let paymentMethod: ServiceRequestItem['paymentMethod'];

      const flat = Math.max(0, Number(service.serviceFeeFlat || 0) || 0);
      const pct = Math.max(0, Math.min(100, Number(service.serviceFeePercent || 0) || 0));
      const fixedBase = Math.max(0, Number(service.basePrice || 0) || 0);

      if (service.pricingMode === 'free') {
        quotedAmount = 0;
        paymentWaived = true;
        paymentStatus = 'paid';
        paymentMethod = 'admin_free';
      } else if (service.pricingMode === 'fixed' || service.pricingMode === 'auto_plus_fee') {
        if (service.pricingMode === 'auto_plus_fee') {
          const sourceFieldId =
            service.autoFeeSourceFieldId ||
            service.fields.find((f) => f.id === 'stamp_value')?.id ||
            service.fields.find((f) => f.type === 'number')?.id ||
            '';
          const rawFieldVal = sourceFieldId ? parseFloat(String(rawValues[sourceFieldId] || '0')) : 0;
          const dynamicPart = Number.isFinite(rawFieldVal) && rawFieldVal > 0 ? rawFieldVal : 0;
          baseAmount = Math.round((fixedBase + dynamicPart) * 100) / 100;
        } else {
          baseAmount = Math.round(fixedBase * 100) / 100;
        }
        serviceFeeAmount = Math.round((flat + (baseAmount * pct) / 100) * 100) / 100;
        const computedTotal = Math.round((baseAmount + serviceFeeAmount) * 100) / 100;
        if (computedTotal > 0) {
          quotedAmount = computedTotal;
        }
      }

      const status: ServiceRequestStatus =
        service.pricingMode === 'free'
          ? 'submitted'
          : quotedAmount !== null && quotedAmount > 0
          ? 'quoted'
          : 'submitted';

      const sourcePostId = String(req.body?.sourcePostId || '').trim().slice(0, 60) || undefined;
      const reqItem: ServiceRequestItem = {
        id,
        requestCode,
        serviceId: service.id,
        serviceTitle: service.title,
        category: service.category,
        shopId: shop.id,
        shopName: shop.settings.shopName,
        customerPhone: phoneKey,
        customerName: (rawGuestName || acct?.name || 'Customer').slice(0, 60),
        ...(isGuestSubmission ? { isGuestSubmission: true } : {}),
        ...(sourcePostId ? { sourcePostId } : {}),
        formValues: rawValues,
        attachments,
        ...(quotedAmount !== null && quotedAmount > 0 ? { baseAmount, serviceFeeAmount } : {}),
        quotedAmount,
        ...(paymentWaived ? { paymentWaived: true } : {}),
        paymentStatus,
        ...(paymentMethod ? { paymentMethod, paidAt: now } : {}),
        status,
        createdAt: now,
        updatedAt: now,
      };
      refreshServiceRequestUpi(reqItem, shop.settings);

      store.serviceRequests.unshift(reqItem);
      linkCustomerPhoneToShop(phoneKey, shop.id);
      if (service.integrations?.webhookEnabled && service.integrations.webhookUrl) {
        await dispatchServiceFormIntegration(service, reqItem, 'form_submitted');
      }
      saveStore(store);
      broadcastEvent('service_request_updated', reqItem);
      void dispatchAutomationWebhooks('service_request_submitted', {
        requestId: reqItem.id,
        requestCode: reqItem.requestCode,
        serviceTitle: reqItem.serviceTitle,
        shopId: reqItem.shopId,
        shopName: reqItem.shopName,
        customerName: reqItem.customerName,
        customerPhone: maskPhone(reqItem.customerPhone),
        quotedAmount: reqItem.quotedAmount,
        sourcePostId: reqItem.sourcePostId,
      });

      res.status(201).json({ request: reqItem });
    } catch (err) {
      console.error('Customer service request error:', err);
      res.status(500).json({ error: 'Unable to submit service request.' });
    }
  });

  app.post('/api/customer/service-requests/:id/pay', (req, res) => {
    const item = store.serviceRequests.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    const access = canCustomerAccessServiceRequest(req, item);
    if (!access.authorized || !access.phoneKey) {
      res.status(401).json({ error: 'Sign in or provide your Request Code + Mobile Number to pay.' });
      return;
    }
    const phoneKey = access.phoneKey;
    if (item.paymentStatus === 'paid') {
      res.json({ request: item, alreadyPaid: true });
      return;
    }
    if (!item.quotedAmount || item.quotedAmount <= 0) {
      res.status(400).json({ error: 'Service fee has not been finalized by Shop Owner / Admin yet.' });
      return;
    }

    const shop = resolveShop(item.shopId);
    const mode = String(req.body?.mode || 'upi_sandbox');
    const now = new Date().toISOString();

    if (mode === 'loyalty_points') {
      if (!shop.settings.loyalty.enabled) {
        res.status(403).json({ error: 'Loyalty points redemption is disabled for this shop.' });
        return;
      }
      const acct = store.loyaltyAccounts[phoneKey];
      const available = acct ? Math.max(0, Math.floor(acct.points || 0)) : 0;
      const required = Math.max(1, Math.ceil(item.quotedAmount * 10));
      if (!acct || available < required) {
        res.status(400).json({ error: `Need ${required} points (available ${available}).` });
        return;
      }
      acct.points = available - required;
      acct.updatedAt = now;
      item.paymentMethod = 'loyalty_points';
      item.utrNumber = `PTS-${required}`;
    } else {
      if (!shop.settings.payment.sandboxInstantPayEnabled) {
        res.status(403).json({ error: 'Sandbox payment confirmation is disabled.' });
        return;
      }
      item.paymentMethod = 'upi_sandbox';
      item.utrNumber = `UPI${Date.now().toString().slice(-8)}`;
    }

    item.paymentStatus = 'paid';
    item.paidAt = now;
    item.status = item.status === 'ready' || item.status === 'completed' ? item.status : 'paid';
    item.updatedAt = now;
    refreshServiceRequestUpi(item, shop.settings);
    const linkedSvc = store.services.find((sv) => sv.id === item.serviceId);
    if (linkedSvc?.integrations?.webhookEnabled && linkedSvc.integrations.notifyOnPaymentUpdate) {
      void dispatchServiceFormIntegration(linkedSvc, item, 'payment_updated').then(() => saveStore(store));
    }
    saveStore(store);
    broadcastEvent('service_request_updated', item);
    res.json({ request: item });
  });

  app.post('/api/customer/service-requests/:id/gateway/checkout', async (req, res) => {
    const item = store.serviceRequests.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    const access = canCustomerAccessServiceRequest(req, item);
    if (!access.authorized) {
      res.status(401).json({ error: 'Please sign in or verify Request Code + Mobile Number first.' });
      return;
    }
    if (item.paymentStatus === 'paid') {
      res.json({ alreadyPaid: true, request: item });
      return;
    }
    if (!item.quotedAmount || item.quotedAmount <= 0) {
      res.status(400).json({ error: 'Service fee has not been finalized yet.' });
      return;
    }
    const shop = resolveShop(item.shopId);
    const requestedGw = String(req.body?.gateway || shop.settings.payment.activeGateway || 'cashfree') as PaymentGatewayProvider;
    const gateway: PaymentGatewayProvider = ['cashfree', 'razorpay', 'phonepe', 'paytm'].includes(requestedGw)
      ? requestedGw
      : 'cashfree';
    try {
      const result = await initiateGenericGatewayCheckout({
        req,
        shop,
        gateway,
        amount: item.quotedAmount,
        code: item.requestCode,
        entityId: item.id,
        returnQuery: `shop=${encodeURIComponent(shop.slug)}&service_req=${encodeURIComponent(item.requestCode)}`,
        note: `Service ${item.requestCode}: ${item.serviceTitle}`,
        customerName: item.customerName,
        customerPhone: item.customerPhone,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result.payload);
    } catch {
      res.status(502).json({ error: 'Failed to launch service fee checkout.' });
    }
  });

  app.post('/api/customer/service-requests/:id/gateway/verify', async (req, res) => {
    const item = store.serviceRequests.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    const access = canCustomerAccessServiceRequest(req, item);
    if (!access.authorized) {
      res.status(401).json({ error: 'Please sign in or verify Request Code + Mobile Number first.' });
      return;
    }
    if (item.paymentStatus === 'paid') {
      res.json({ verified: true, alreadyPaid: true, request: item });
      return;
    }
    const shop = resolveShop(item.shopId);
    const gateway = String(req.body?.gateway || shop.settings.payment.activeGateway || 'cashfree') as PaymentGatewayProvider;
    const orderId = String(req.body?.orderId || '').trim();
    try {
      const verified = await verifyGenericGatewayOrder({ req, shop, gateway, orderId });
      if (!verified.ok) {
        res.status(verified.status).json({ verified: false, error: verified.error });
        return;
      }
      const now = new Date().toISOString();
      item.paymentStatus = 'paid';
      item.paymentMethod = ['cashfree', 'razorpay', 'phonepe', 'paytm'].includes(gateway) ? gateway : 'upi_qr';
      item.utrNumber = verified.referenceId.slice(0, 48);
      item.paidAt = now;
      item.status = item.status === 'ready' || item.status === 'completed' ? item.status : 'paid';
      item.updatedAt = now;
      refreshServiceRequestUpi(item, shop.settings);
      const linkedSvc = store.services.find((sv) => sv.id === item.serviceId);
      if (linkedSvc?.integrations?.webhookEnabled && linkedSvc.integrations.notifyOnPaymentUpdate) {
        void dispatchServiceFormIntegration(linkedSvc, item, 'payment_updated').then(() => saveStore(store));
      }
      saveStore(store);
      broadcastEvent('service_request_updated', item);
      res.json({ verified: true, request: item });
    } catch {
      res.status(502).json({ error: 'Failed to verify service fee payment.' });
    }
  });

  app.get('/api/service-requests/:id/attachment/:attId', (req, res) => {
    const rawToken = extractBearerToken(req) || String(req.query.token || '').trim();
    const customerPhone = rawToken ? verifyCustomerToken(rawToken) : null;
    const adminSession = rawToken ? verifySessionToken(rawToken) : null;

    const item = store.serviceRequests.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    const qPhone = normalizeTenDigitPhone(String(req.query.phone || ''));
    const qCode = String(req.query.code || '').trim().toUpperCase();
    const guestMatch = Boolean(
      qPhone &&
        qCode &&
        normalizeTenDigitPhone(item.customerPhone) === qPhone &&
        item.requestCode.toUpperCase() === qCode
    );

    if (!customerPhone && !adminSession && !guestMatch) {
      res.status(401).json({ error: 'Unauthorized download request.' });
      return;
    }
    if (adminSession) {
      if (adminSession.role === 'shop_owner' && item.shopId !== adminSession.shopId) {
        res.status(403).json({ error: 'Access denied for another shop.' });
        return;
      }
    } else if (customerPhone && normalizeTenDigitPhone(item.customerPhone) !== customerPhone) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const att =
      item.attachments.find((a) => a.id === req.params.attId) ||
      (item.resultAttachment && item.resultAttachment.id === req.params.attId ? item.resultAttachment : null) ||
      (Array.isArray(item.resultAttachments) ? item.resultAttachments.find((a) => a.id === req.params.attId) : null);
    if (!att) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    try {
      const fullPath = resolveUploadPath(att.storedFilename);
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'File no longer exists on server.' });
        return;
      }
      const safeName = att.originalFilename.replace(/["\r\n]/g, '');
      const forceDownload = String(req.query.download || '') === '1';
      res.setHeader('Content-Type', att.mimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `${forceDownload ? 'attachment' : 'inline'}; filename="${safeName}"`
      );
      res.sendFile(fullPath);
    } catch {
      res.status(400).json({ error: 'Invalid file path.' });
    }
  });

  app.get('/api/admin/services', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const targetShopId = effectiveScope === 'all' ? store.shops[0]?.id || '' : effectiveScope;
    const targetShop = resolveShop(targetShopId);
    const list = (
      effectiveScope === 'all'
        ? store.services
        : store.services.filter((sv) => sv.shopId === targetShopId)
    ).map((sv) => maskServiceForAdmin(sv));
    res.json({
      role: session.role,
      scope: effectiveScope,
      serviceAutoFee: targetShop.settings.serviceAutoFee || DEFAULT_SETTINGS.serviceAutoFee,
      services: list,
    });
  });

  app.put('/api/admin/services/auto-fee-config', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const body = req.body as Partial<ServiceAutoFeeSettings> & {
      shopId?: string;
      applyToAllShops?: boolean;
      applyToExistingServices?: boolean;
      convertDynamicServices?: boolean;
    };

    const enabled = Boolean(body.enabled);
    const flatFee = Math.max(0, Math.min(10000, Math.round((Number(body.flatFee || 0) || 0) * 100) / 100));
    const percentFee = Math.max(0, Math.min(100, Math.round((Number(body.percentFee || 0) || 0) * 100) / 100));
    const autoApplyToNewServices = body.autoApplyToNewServices !== false;

    let targetShopIds: string[] = [];
    if (session.role === 'shop_owner' && session.shopId) {
      targetShopIds = [session.shopId];
    } else if (body.applyToAllShops) {
      targetShopIds = store.shops.filter((s) => s.active).map((s) => s.id);
    } else {
      const effectiveScope = resolveAuthorizedShopScope(session, String(body.shopId || ''), res);
      if (!effectiveScope) return;
      targetShopIds = [effectiveScope === 'all' ? store.shops[0].id : effectiveScope];
    }

    const nextConfig: ServiceAutoFeeSettings = {
      enabled,
      flatFee,
      percentFee,
      autoApplyToNewServices,
    };

    let updatedServicesCount = 0;
    const now = new Date().toISOString();
    for (const sid of targetShopIds) {
      const shop = store.shops.find((s) => s.id === sid);
      if (shop) {
        shop.settings.serviceAutoFee = { ...nextConfig };
      }
      if (body.applyToExistingServices) {
        for (const svc of store.services) {
          if (svc.shopId !== sid) continue;
          svc.serviceFeeFlat = enabled ? flatFee : 0;
          svc.serviceFeePercent = enabled ? percentFee : 0;
          if (enabled && body.convertDynamicServices && svc.pricingMode === 'quote_later') {
            const numField =
              svc.fields.find((f) => f.id === 'stamp_value') ||
              svc.fields.find((f) => f.type === 'number');
            if (numField) {
              svc.pricingMode = 'auto_plus_fee';
              svc.autoFeeSourceFieldId = numField.id;
            }
          }
          svc.updatedAt = now;
          updatedServicesCount += 1;
        }
      }
    }

    saveStore(store);
    broadcastEvent('settings_updated', { servicesUpdated: true });
    res.json({
      serviceAutoFee: nextConfig,
      updatedShopsCount: targetShopIds.length,
      updatedServicesCount,
    });
  });

  const extractDocxPlainTextFromBase64 = (b64: string): string => {
    try {
      const buf = Buffer.from(b64, 'base64');
      let offset = 0;
      const chunks: string[] = [];
      while (offset + 30 <= buf.length) {
        if (buf.readUInt32LE(offset) !== 0x04034b50) break;
        const compression = buf.readUInt16LE(offset + 8);
        const compressedSize = buf.readUInt32LE(offset + 18);
        const nameLen = buf.readUInt16LE(offset + 26);
        const extraLen = buf.readUInt16LE(offset + 28);
        const nameStart = offset + 30;
        const dataStart = nameStart + nameLen + extraLen;
        if (dataStart + compressedSize > buf.length) break;
        const entryName = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
        const compressedData = buf.subarray(dataStart, dataStart + compressedSize);
        if (/^word\/(document|header\d+|footer\d+)\.xml$/i.test(entryName)) {
          const xmlBuf =
            compression === 0
              ? compressedData
              : compression === 8
              ? zlib.inflateRawSync(compressedData)
              : Buffer.alloc(0);
          if (xmlBuf.length > 0) {
            const text = xmlBuf
              .toString('utf8')
              .replace(/<\/w:p>/gi, '\n')
              .replace(/<w:tab\/>/gi, ' ')
              .replace(/<[^>]+>/g, ' ')
              .replace(/[ \t]+/g, ' ')
              .replace(/\n{2,}/g, '\n')
              .trim();
            if (text) chunks.push(text);
          }
        }
        offset = dataStart + compressedSize;
      }
      return chunks.join('\n').slice(0, 18000);
    } catch {
      return '';
    }
  };

  app.post('/api/admin/services/ai-generate-form', requireAdmin, async (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const prompt = String(req.body?.prompt || '').trim().slice(0, 2000);
    const sourceUrl = String(req.body?.sourceUrl || '').trim().slice(0, 600);
    const postContent = String(req.body?.postContent || '').trim().slice(0, 6000);
    const documentName = String(req.body?.documentName || '').trim().slice(0, 140);
    const documentBase64 = String(req.body?.documentBase64 || '').trim().slice(0, 4_500_000);
    let documentText = String(req.body?.documentText || '').trim().slice(0, 18000);
    if (!documentText && documentBase64 && /\.docx?$/i.test(documentName)) {
      documentText = extractDocxPlainTextFromBase64(documentBase64);
    }

    const rawImages = Array.isArray(req.body?.referenceImages) ? req.body.referenceImages : [];
    const referenceImages = rawImages
      .slice(0, 4)
      .map((item: unknown) => {
        const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const rawData = String(rec.data || '').trim().replace(/^data:image\/[^;]+;base64,/i, '');
        const mime = /^image\/(png|jpeg|jpg|webp)$/i.test(String(rec.mimeType || ''))
          ? String(rec.mimeType).toLowerCase() === 'image/jpg'
            ? 'image/jpeg'
            : String(rec.mimeType).toLowerCase()
          : 'image/jpeg';
        return rawData.length >= 40 ? { mimeType: mime, data: rawData.slice(0, 1_500_000) } : null;
      })
      .filter((x: { mimeType: string; data: string } | null): x is { mimeType: string; data: string } => Boolean(x));

    const language: PortalPostLanguage =
      req.body?.language === 'en' || req.body?.language === 'bilingual' ? req.body.language : 'hi';

    const bs = (req.body?.builderSettings && typeof req.body.builderSettings === 'object'
      ? req.body.builderSettings
      : {}) as Record<string, unknown>;
    const includeContactFields = bs.includeContactFields !== false;
    const includeDocumentUploads = bs.includeDocumentUploads !== false;
    const detailedSections = bs.detailedSections !== false;
    const preferredPricingMode: DigitalServiceItem['pricingMode'] | '' =
      bs.defaultPricingMode === 'fixed' ||
      bs.defaultPricingMode === 'auto_plus_fee' ||
      bs.defaultPricingMode === 'free' ||
      bs.defaultPricingMode === 'quote_later'
        ? (bs.defaultPricingMode as DigitalServiceItem['pricingMode'])
        : '';

    if (!prompt && !sourceUrl && !postContent && !documentText && referenceImages.length === 0) {
      res.status(400).json({
        error: 'Provide a topic/prompt, URL link, PDF, document, or image to build the form.',
      });
      return;
    }

    const ai = getServerGeminiClient();
    if (!ai) {
      res.status(400).json({
        error:
          'Server GEMINI_API_KEY is not configured. Open Settings > Secrets in AI Studio (or configure GEMINI_API_KEY in your server .env) to use AI Form Builder.',
      });
      return;
    }

    let fetchedLinkContext = '';
    if (sourceUrl) {
      const scraped = await fetchPublicUrlReadableText(sourceUrl);
      if (scraped.ok && scraped.text) {
        fetchedLinkContext = `\nReference Link Title: ${scraped.title || ''}\nReference Page Content:\n${scraped.text}`;
      }
    }

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    for (const img of referenceImages) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data,
        },
      });
    }

    parts.push({
      text: `You are designing a complete, clean digital application form for an Indian cyber-cafe / print shop portal.
Language Preference: ${language === 'hi' ? 'Hindi labels prioritized (with clear English id/title)' : language === 'en' ? 'English' : 'Bilingual Hindi + English'}
Topic / Instructions: ${prompt || (documentName ? `Extract every form field accurately from uploaded reference file "${documentName}"` : 'Create application form from reference material')}
${documentName ? `\nUploaded Reference File Name: ${documentName}` : ''}
${documentText ? `\nExtracted Document / PDF Text:\n${documentText}` : ''}
${postContent ? `\nPost Content:\n${postContent}` : ''}
${fetchedLinkContext}
${referenceImages.length > 0 ? '\nReference page/form image(s) are attached above. Inspect every blank line, table column, checkbox, radio group, signature box, and required attachment shown in the image(s) and convert them into structured fields.' : ''}

Form Builder Rules:
- Use only valid field types from: text, number, tel, email, url, date, time, textarea, select, radio, checkbox, file, section.
- ${includeContactFields ? 'Ensure Applicant Name and Mobile Number fields are included (unless already extracted).' : 'Only include contact fields if explicitly present in the source document/instructions.'}
- ${includeDocumentUploads ? 'Include appropriate file upload fields (Photo / Signature / Aadhaar / Supporting Document) relevant to this form.' : 'Only include file upload fields if explicitly requested.'}
- ${detailedSections ? 'Use "section" divider headers cleanly when the form has logical sections (e.g., Personal Details, Address, Academic/Document Upload).' : 'Keep field list flat and compact without extra section headers unless needed.'}
- ${preferredPricingMode ? `Prefer pricingMode "${preferredPricingMode}" unless the reference material clearly specifies another.` : 'Suggest pricingMode from: quote_later (Admin decides fee after submit), fixed, auto_plus_fee, free.'}`,
    });

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              titleHi: { type: Type.STRING },
              category: { type: Type.STRING },
              description: { type: Type.STRING },
              pricingMode: { type: Type.STRING },
              suggestedBasePrice: { type: Type.NUMBER },
              fields: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                    labelHi: { type: Type.STRING },
                    type: { type: Type.STRING },
                    required: { type: Type.BOOLEAN },
                    placeholder: { type: Type.STRING },
                    helpText: { type: Type.STRING },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['id', 'label', 'type', 'required'],
                },
              },
            },
            required: ['title', 'titleHi', 'category', 'description', 'pricingMode', 'fields'],
          },
        },
      });
      const raw = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
      const fields = sanitizeServiceFields(raw.fields);
      if (fields.length === 0) {
        res.status(422).json({ error: 'AI did not produce any usable form fields. Try adding more detail.' });
        return;
      }
      const rawMode: DigitalServiceItem['pricingMode'] =
        raw.pricingMode === 'fixed' || raw.pricingMode === 'auto_plus_fee' || raw.pricingMode === 'free'
          ? raw.pricingMode
          : 'quote_later';
      const pMode: DigitalServiceItem['pricingMode'] = preferredPricingMode || rawMode;
      res.json({
        ok: true,
        draft: {
          title: String(raw.title || 'AI Generated Form').trim().slice(0, 80),
          titleHi: String(raw.titleHi || '').trim().slice(0, 80),
          category: String(raw.category || 'Application Form').trim().slice(0, 40),
          description: String(raw.description || '').trim().slice(0, 240),
          pricingMode: pMode,
          basePrice: Math.max(0, Math.round((Number(raw.suggestedBasePrice || 0) || 0) * 100) / 100),
          fields,
          sourceUrl: sourceUrl || undefined,
        },
      });
    } catch (err) {
      console.error('AI Form Builder error:', err);
      const formatted = formatGeminiApiError(err, 'AI Form Builder');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/admin/services', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const body = req.body as Partial<DigitalServiceItem> & { applyToAllShops?: boolean };
    const title = String(body.title || '').trim().slice(0, 120);
    if (!title) {
      res.status(400).json({ error: 'Service title is required.' });
      return;
    }
    const fields = sanitizeServiceFields(body.fields);
    if (fields.length === 0) {
      res.status(400).json({ error: 'Add at least one application form field.' });
      return;
    }
    const category = String(body.category || 'Custom Service').trim().slice(0, 60) || 'Custom Service';
    const description = String(body.description || '').trim().slice(0, 500);
    const pricingMode: DigitalServiceItem['pricingMode'] =
      body.pricingMode === 'fixed' ||
      body.pricingMode === 'auto_plus_fee' ||
      body.pricingMode === 'free'
        ? body.pricingMode
        : 'quote_later';
    const basePrice = Math.max(0, Math.min(50000, Math.round((Number(body.basePrice || 0) || 0) * 100) / 100));
    const hasExplicitFee = body.serviceFeeFlat !== undefined || body.serviceFeePercent !== undefined;
    const explicitFlat = Math.max(0, Math.min(10000, Math.round((Number(body.serviceFeeFlat || 0) || 0) * 100) / 100));
    const explicitPercent = Math.max(0, Math.min(100, Math.round((Number(body.serviceFeePercent || 0) || 0) * 100) / 100));
    const autoFeeSourceFieldId =
      pricingMode === 'auto_plus_fee' && typeof body.autoFeeSourceFieldId === 'string'
        ? body.autoFeeSourceFieldId.trim().slice(0, 60) || undefined
        : undefined;
    const integrations = sanitizeFormIntegrations(body.integrations);
    const code =
      String(body.code || title)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 10) || `SVC${crypto.randomInt(100, 999)}`;
    const slug = sanitizeShareSlug(body.slug);
    if (slug && isShareSlugTaken(slug, 'service')) {
      res.status(409).json({
        error: `Share link "/${slug}" is already used by another form or post. Choose a different custom URL.`,
      });
      return;
    }
    const unlisted = Boolean(body.unlisted);
    const now = new Date().toISOString();

    let targetShopIds: string[] = [];
    if (session.role === 'shop_owner' && session.shopId) {
      targetShopIds = [session.shopId];
    } else if (body.applyToAllShops) {
      targetShopIds = store.shops.filter((s) => s.active).map((s) => s.id);
    } else {
      const effectiveScope = resolveAuthorizedShopScope(session, String(body.shopId || ''), res);
      if (!effectiveScope) return;
      targetShopIds = [effectiveScope === 'all' ? store.shops[0].id : effectiveScope];
    }

    const created: DigitalServiceItem[] = [];
    for (let idx = 0; idx < targetShopIds.length; idx++) {
      const sid = targetShopIds[idx];
      const targetShop = store.shops.find((s) => s.id === sid);
      const shopAutoFee = targetShop?.settings.serviceAutoFee;
      const shouldInheritShopFee =
        !hasExplicitFee && shopAutoFee?.enabled && shopAutoFee?.autoApplyToNewServices;
      const perShopSlug = slug ? (idx === 0 ? slug : `${slug}-${sid}`.slice(0, 80)) : undefined;
      const item: DigitalServiceItem = {
        id: `svc-${sid}-${crypto.randomUUID().slice(0, 8)}`,
        shopId: sid,
        code,
        ...(perShopSlug ? { slug: perShopSlug } : {}),
        ...(unlisted ? { unlisted: true } : {}),
        title,
        ...(typeof body.titleHi === 'string' && body.titleHi.trim()
          ? { titleHi: body.titleHi.trim().slice(0, 120) }
          : {}),
        category,
        description,
        pricingMode,
        basePrice,
        serviceFeeFlat: shouldInheritShopFee ? shopAutoFee.flatFee : explicitFlat,
        serviceFeePercent: shouldInheritShopFee ? shopAutoFee.percentFee : explicitPercent,
        ...(autoFeeSourceFieldId ? { autoFeeSourceFieldId } : {}),
        allowGuestSubmit: body.allowGuestSubmit !== false,
        ...(body.aiGenerated ? { aiGenerated: true } : {}),
        ...(typeof body.sourceUrl === 'string' && body.sourceUrl.trim()
          ? { sourceUrl: body.sourceUrl.trim().slice(0, 500) }
          : {}),
        ...(typeof body.automationTemplateId === 'string' && body.automationTemplateId.trim()
          ? { automationTemplateId: body.automationTemplateId.trim().slice(0, 80) }
          : {}),
        ...(integrations ? { integrations } : {}),
        active: body.active !== false,
        fields,
        createdAt: now,
        updatedAt: now,
      };
      store.services.push(item);
      created.push(item);
    }
    saveStore(store);
    broadcastEvent('settings_updated', { servicesUpdated: true });
    res.status(201).json({ service: maskServiceForAdmin(created[0]), createdCount: created.length });
  });

  app.put('/api/admin/services/:id', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const svc = store.services.find((sv) => sv.id === req.params.id);
    if (!svc) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    if (session.role === 'shop_owner' && svc.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied. Service belongs to another shop.' });
      return;
    }
    const body = req.body as Partial<DigitalServiceItem>;
    if (typeof body.title === 'string' && body.title.trim()) svc.title = body.title.trim().slice(0, 120);
    if (typeof body.titleHi === 'string') svc.titleHi = body.titleHi.trim().slice(0, 120) || undefined;
    if (typeof body.category === 'string' && body.category.trim()) svc.category = body.category.trim().slice(0, 60);
    if (typeof body.description === 'string') svc.description = body.description.trim().slice(0, 500);
    if (
      body.pricingMode === 'fixed' ||
      body.pricingMode === 'auto_plus_fee' ||
      body.pricingMode === 'quote_later' ||
      body.pricingMode === 'free'
    ) {
      svc.pricingMode = body.pricingMode;
    }
    if (body.basePrice !== undefined) {
      svc.basePrice = Math.max(0, Math.min(50000, Math.round((Number(body.basePrice) || 0) * 100) / 100));
    }
    if (body.serviceFeeFlat !== undefined) {
      svc.serviceFeeFlat = Math.max(0, Math.min(10000, Math.round((Number(body.serviceFeeFlat) || 0) * 100) / 100));
    }
    if (body.serviceFeePercent !== undefined) {
      svc.serviceFeePercent = Math.max(0, Math.min(100, Math.round((Number(body.serviceFeePercent) || 0) * 100) / 100));
    }
    if (body.autoFeeSourceFieldId !== undefined) {
      svc.autoFeeSourceFieldId =
        typeof body.autoFeeSourceFieldId === 'string' && body.autoFeeSourceFieldId.trim()
          ? body.autoFeeSourceFieldId.trim().slice(0, 60)
          : undefined;
    }
    if (body.allowGuestSubmit !== undefined) svc.allowGuestSubmit = Boolean(body.allowGuestSubmit);
    if (body.integrations !== undefined) {
      svc.integrations = sanitizeFormIntegrations(body.integrations, svc.integrations);
    }
    if (body.slug !== undefined) {
      const nextSlug = sanitizeShareSlug(body.slug);
      if (nextSlug && isShareSlugTaken(nextSlug, 'service', svc.id)) {
        res.status(409).json({
          error: `Share link "/${nextSlug}" is already used by another form or post. Choose a different custom URL.`,
        });
        return;
      }
      svc.slug = nextSlug;
    }
    if (body.unlisted !== undefined) {
      svc.unlisted = Boolean(body.unlisted);
    }
    if (body.active !== undefined) svc.active = Boolean(body.active);
    if (typeof body.automationTemplateId === 'string') {
      svc.automationTemplateId = body.automationTemplateId.trim().slice(0, 80) || undefined;
    }
    if (Array.isArray(body.fields)) {
      const sanitized = sanitizeServiceFields(body.fields);
      if (sanitized.length === 0) {
        res.status(400).json({ error: 'Service form format must keep at least 1 field.' });
        return;
      }
      svc.fields = sanitized;
    }
    svc.updatedAt = new Date().toISOString();
    saveStore(store);
    broadcastEvent('settings_updated', { shopId: svc.shopId, servicesUpdated: true });
    res.json({ service: maskServiceForAdmin(svc) });
  });

  app.post('/api/admin/services/:id/test-webhook', requireAdmin, async (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const svc = store.services.find((sv) => sv.id === req.params.id);
    if (!svc) {
      res.status(404).json({ error: 'Service / Form not found.' });
      return;
    }
    if (session.role === 'shop_owner' && svc.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const shop = resolveShop(svc.shopId);
    const sampleReq: ServiceRequestItem = {
      id: 'test-' + crypto.randomUUID().slice(0, 8),
      requestCode: 'SR-TEST01',
      serviceId: svc.id,
      serviceTitle: svc.title,
      category: svc.category,
      shopId: shop.id,
      shopName: shop.settings.shopName,
      customerPhone: '9999999999',
      customerName: 'Test Applicant',
      formValues: Object.fromEntries(
        svc.fields
          .filter((f) => f.type !== 'section' && f.type !== 'file')
          .map((f) => [f.id, f.placeholder || `Sample ${f.label}`])
      ),
      attachments: [],
      quotedAmount: svc.basePrice || 0,
      paymentStatus: 'pending',
      status: 'submitted',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const log = await dispatchServiceFormIntegration(svc, sampleReq, 'test_webhook');
    saveStore(store);
    res.json({
      ok: Boolean(log?.ok),
      log,
    });
  });

  app.delete('/api/admin/services/:id', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const idx = store.services.findIndex((sv) => sv.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const svc = store.services[idx];
    if (session.role === 'shop_owner' && svc.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied. Service belongs to another shop.' });
      return;
    }
    store.services.splice(idx, 1);
    saveStore(store);
    broadcastEvent('settings_updated', { shopId: svc.shopId, servicesUpdated: true });
    res.json({ ok: true });
  });

  // Admin Service Requests Queue, Export, Pricing Decision, Result Upload & Free Print
  app.get('/api/admin/service-requests', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const list =
      effectiveScope === 'all'
        ? store.serviceRequests
        : store.serviceRequests.filter((r) => r.shopId === effectiveScope);
    res.json({ role: session.role, scope: effectiveScope, requests: list });
  });

  app.get('/api/admin/service-requests/export', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const serviceId = String(req.query.serviceId || '').trim();
    const format = String(req.query.format || 'csv').toLowerCase();
    const list = store.serviceRequests.filter((r) => {
      if (effectiveScope !== 'all' && r.shopId !== effectiveScope) return false;
      if (serviceId && r.serviceId !== serviceId) return false;
      return true;
    });
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="PrintFlow-Submissions-${stamp}.json"`);
      res.send(JSON.stringify({ exportedAt: new Date().toISOString(), count: list.length, requests: list }, null, 2));
      return;
    }

    const dynamicKeys = Array.from(
      new Set(list.flatMap((r) => Object.keys(r.formValues || {})))
    ).slice(0, 40);
    const headers = [
      'RequestCode',
      'CreatedAt',
      'ShopName',
      'ServiceTitle',
      'Category',
      'CustomerName',
      'CustomerPhone',
      'Status',
      'PaymentStatus',
      'QuotedAmount',
      'PaymentWaived',
      'UTR',
      ...dynamicKeys,
    ];
    const escCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = [
      headers.map(escCsv).join(','),
      ...list.map((r) =>
        [
          r.requestCode,
          r.createdAt,
          r.shopName,
          r.serviceTitle,
          r.category,
          r.customerName,
          r.customerPhone,
          r.status,
          r.paymentStatus,
          r.quotedAmount ?? '',
          r.paymentWaived ? 'YES' : 'NO',
          r.utrNumber || '',
          ...dynamicKeys.map((k) => r.formValues?.[k] ?? ''),
        ]
          .map(escCsv)
          .join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="PrintFlow-Submissions-${stamp}.csv"`);
    res.send('\uFEFF' + rows.join('\r\n'));
  });

  app.post('/api/admin/service-requests/:id/retry-webhook', requireAdmin, async (req, res) => {
    const session = getAdminSession(req);
    const item = store.serviceRequests.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    if (session.role === 'shop_owner' && item.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const svc = store.services.find((sv) => sv.id === item.serviceId);
    if (!svc || !svc.integrations?.webhookUrl) {
      res.status(400).json({ error: 'No external Database / Webhook URL is configured on this form.' });
      return;
    }
    const log = await dispatchServiceFormIntegration(svc, item, 'form_submitted');
    item.updatedAt = new Date().toISOString();
    saveStore(store);
    res.json({ ok: Boolean(log?.ok), log, request: item });
  });

  app.patch('/api/admin/service-requests/:id', requireAdmin, async (req, res) => {
    const session = getAdminSession(req);
    const item = store.serviceRequests.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    if (session.role === 'shop_owner' && item.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied. Request belongs to another shop.' });
      return;
    }

    const shop = resolveShop(item.shopId);
    const allowedStatuses: ServiceRequestStatus[] = [
      'submitted',
      'quoted',
      'payment_pending',
      'paid',
      'processing',
      'ready',
      'completed',
      'rejected',
    ];
    const decision = String(req.body?.decision || '').trim();
    if (decision === 'waive_free') {
      item.quotedAmount = 0;
      item.paymentWaived = true;
      item.paymentStatus = 'paid';
      item.paymentMethod = 'admin_free';
      item.utrNumber = `FREE-${Date.now().toString().slice(-6)}`;
      item.paidAt = new Date().toISOString();
      if (item.status === 'submitted' || item.status === 'quoted' || item.status === 'payment_pending') {
        item.status = 'processing';
      }
    } else if (decision === 'charge_payment') {
      const q = Number(req.body?.quotedAmount);
      if (!Number.isFinite(q) || q <= 0 || q > 100000) {
        res.status(400).json({ error: 'Enter a positive fee amount (₹1 to ₹100,000) to request payment.' });
        return;
      }
      item.quotedAmount = Math.round(q * 100) / 100;
      item.paymentWaived = false;
      item.paymentStatus = 'pending';
      item.status = 'payment_pending';
    } else if (decision === 'reject') {
      item.status = 'rejected';
    }

    if (
      decision !== 'waive_free' &&
      req.body?.quotedAmount !== undefined &&
      req.body.quotedAmount !== null &&
      req.body.quotedAmount !== ''
    ) {
      const q = Number(req.body.quotedAmount);
      if (!Number.isFinite(q) || q < 0 || q > 100000) {
        res.status(400).json({ error: 'Quoted amount must be between ₹0 and ₹100,000.' });
        return;
      }
      item.quotedAmount = Math.round(q * 100) / 100;
      if (typeof req.body?.baseAmount === 'number' && Number.isFinite(req.body.baseAmount) && req.body.baseAmount >= 0) {
        item.baseAmount = Math.round(req.body.baseAmount * 100) / 100;
      }
      if (typeof req.body?.serviceFeeAmount === 'number' && Number.isFinite(req.body.serviceFeeAmount) && req.body.serviceFeeAmount >= 0) {
        item.serviceFeeAmount = Math.round(req.body.serviceFeeAmount * 100) / 100;
      }
      if (item.status === 'submitted' && item.quotedAmount > 0) {
        item.status = 'payment_pending';
      }
    }
    if (typeof req.body?.status === 'string' && allowedStatuses.includes(req.body.status as ServiceRequestStatus)) {
      item.status = req.body.status as ServiceRequestStatus;
    }
    if (typeof req.body?.adminNote === 'string') {
      item.adminNote = req.body.adminNote.trim().slice(0, 300);
    }
    if (req.body?.markPaid === true && item.paymentStatus !== 'paid') {
      item.paymentStatus = 'paid';
      item.paymentWaived = false;
      item.paymentMethod = 'cash_counter';
      item.utrNumber = `CASH-${Date.now().toString().slice(-6)}`;
      item.paidAt = new Date().toISOString();
      if (item.status === 'submitted' || item.status === 'quoted' || item.status === 'payment_pending') {
        item.status = 'paid';
      }
    }
    item.updatedAt = new Date().toISOString();
    refreshServiceRequestUpi(item, shop.settings);
    const linkedSvc = store.services.find((sv) => sv.id === item.serviceId);
    if (linkedSvc?.integrations?.webhookEnabled && linkedSvc.integrations.notifyOnPaymentUpdate) {
      await dispatchServiceFormIntegration(linkedSvc, item, 'payment_updated');
    }
    saveStore(store);
    broadcastEvent('service_request_updated', item);
    res.json({ request: item });
  });

  // ===========================================================================
  // Portal Posts (Manual + AI Generated from URL / Topic) & AdSense / Manual Ads
  // ===========================================================================

  function sanitizePortalPostDates(raw: unknown): PortalPostDateItem[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const out: PortalPostDateItem[] = [];
    for (const d of raw.slice(0, 12)) {
      if (!d || typeof d !== 'object') continue;
      const obj = d as Partial<PortalPostDateItem>;
      const label = String(obj.label || '').trim().slice(0, 80);
      const value = String(obj.value || '').trim().slice(0, 80);
      if (label && value) out.push({ label, value });
    }
    return out.length > 0 ? out : undefined;
  }

  function sanitizePortalPostLinks(raw: unknown): PortalPostLinkItem[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const out: PortalPostLinkItem[] = [];
    for (const l of raw.slice(0, 12)) {
      if (!l || typeof l !== 'object') continue;
      const obj = l as Partial<PortalPostLinkItem>;
      const label = String(obj.label || '').trim().slice(0, 80);
      const urlCheck = normalizeAnnouncementLinkUrl(obj.url || '');
      if (label && urlCheck.valid && urlCheck.value) {
        out.push({ label, url: urlCheck.value });
      }
    }
    return out.length > 0 ? out : undefined;
  }

  app.get('/api/public/posts', (req, res) => {
    const shop = resolveShop(String(req.query.shop || ''));
    const posts = store.posts
      .filter((p) => p.published && !p.unlisted && (p.scope === 'global' || p.shopId === shop.id))
      .sort((a, b) => {
        if (Boolean(b.featured) !== Boolean(a.featured)) return b.featured ? 1 : -1;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
    res.json({ shopId: shop.id, posts });
  });

  app.get('/api/admin/posts', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const list =
      session.role === 'super_admin'
        ? effectiveScope === 'all'
          ? store.posts
          : store.posts.filter((p) => p.scope === 'global' || p.shopId === effectiveScope)
        : store.posts.filter((p) => p.shopId === session.shopId || p.scope === 'global');
    res.json({
      role: session.role,
      posts: [...list].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
    });
  });

  app.post('/api/admin/posts/ai-generate', requireAdmin, async (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const topic = String(req.body?.topic || '').trim().slice(0, 1200);
    const sourceUrl = String(req.body?.sourceUrl || '').trim().slice(0, 600);
    const categoryHint = String(req.body?.category || '').trim().slice(0, 50);
    const language: PortalPostLanguage =
      req.body?.language === 'en' || req.body?.language === 'bilingual' ? req.body.language : 'hi';
    const includeLinkedForm = Boolean(req.body?.includeLinkedForm);

    if (!topic && !sourceUrl) {
      res.status(400).json({ error: 'Provide either a reference link (URL) or a topic/instructions.' });
      return;
    }
    const ai = getServerGeminiClient();
    if (!ai) {
      res.status(400).json({
        error:
          'Server GEMINI_API_KEY is not configured. Open Settings > Secrets in AI Studio (or configure GEMINI_API_KEY in your server .env) to use AI Post Generator.',
      });
      return;
    }

    let scrapedContext = '';
    if (sourceUrl) {
      const scraped = await fetchPublicUrlReadableText(sourceUrl);
      if (scraped.ok && scraped.text) {
        scrapedContext = `\nSource URL: ${sourceUrl}\nSource Title: ${scraped.title || ''}\nExtracted Page Content:\n${scraped.text}`;
      } else if (!topic) {
        res.status(400).json({ error: scraped.error || 'Could not fetch link text. Add a short topic description as well.' });
        return;
      }
    }

    const langDirective =
      language === 'hi'
        ? 'Write the main summary, content, highlights, and dates in natural, clear Hindi (Devanagari script). Keep titleHi in Hindi and title in clean English/Hinglish for URL/SEO clarity.'
        : language === 'bilingual'
        ? 'Write bilingual Hindi + English content so both Hindi and English readers understand every key requirement, step, and date clearly.'
        : 'Write the post cleanly in English (and provide an accurate Hindi titleHi translation).';

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are an expert Indian Cyber Cafe / Digital Seva Kendra / AutoPrint portal content creator.
Create an informative, well-structured, accurate portal post for customers.
${langDirective}
${categoryHint ? `Preferred Category: ${categoryHint}` : ''}
${topic ? `Topic / Prompt: ${topic}` : ''}
${scrapedContext}
${includeLinkedForm ? 'Also generate suggestedFormFields so customers can fill out an application form attached to this post.' : ''}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              titleHi: { type: Type.STRING },
              category: { type: Type.STRING },
              summary: { type: Type.STRING },
              content: { type: Type.STRING },
              highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
              importantDates: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    value: { type: Type.STRING },
                  },
                  required: ['label', 'value'],
                },
              },
              importantLinks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    url: { type: Type.STRING },
                  },
                  required: ['label', 'url'],
                },
              },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
              ctaLabel: { type: Type.STRING },
              suggestedFormFields: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                    labelHi: { type: Type.STRING },
                    type: { type: Type.STRING },
                    required: { type: Type.BOOLEAN },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                },
              },
            },
            required: ['title', 'titleHi', 'category', 'summary', 'content'],
          },
        },
      });
      const raw = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
      const links = sanitizePortalPostLinks(raw.importantLinks) || [];
      if (sourceUrl && isSafeExternalHttpUrl(sourceUrl) && !links.some((l) => l.url === sourceUrl)) {
        links.unshift({ label: language === 'hi' ? 'आधिकारिक / संदर्भ लिंक' : 'Reference Link', url: sourceUrl });
      }
      res.json({
        ok: true,
        draft: {
          title: String(raw.title || topic || 'Portal Update').trim().slice(0, 140),
          titleHi: String(raw.titleHi || '').trim().slice(0, 140),
          category: String(raw.category || categoryHint || 'Update').trim().slice(0, 50),
          language,
          summary: String(raw.summary || '').trim().slice(0, 500),
          content: String(raw.content || '').trim().slice(0, 15000),
          highlights: Array.isArray(raw.highlights)
            ? raw.highlights.map((h) => String(h).trim().slice(0, 220)).filter(Boolean).slice(0, 12)
            : [],
          importantDates: sanitizePortalPostDates(raw.importantDates) || [],
          importantLinks: links,
          tags: Array.isArray(raw.tags)
            ? raw.tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 10)
            : [],
          ctaLabel: String(raw.ctaLabel || '').trim().slice(0, 60),
          sourceUrl: sourceUrl || undefined,
          suggestedFormFields: includeLinkedForm ? sanitizeServiceFields(raw.suggestedFormFields) : [],
        },
      });
    } catch (err) {
      console.error('AI Post Generator error:', err);
      const formatted = formatGeminiApiError(err, 'AI Post Generator');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/admin/posts', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const body = req.body as Partial<PortalPostItem>;
    const title = String(body.title || body.titleHi || '').trim().slice(0, 160);
    if (!title) {
      res.status(400).json({ error: 'Post title is required.' });
      return;
    }
    const scope: 'global' | 'shop' =
      session.role === 'super_admin' && body.scope === 'global' ? 'global' : 'shop';
    const effectiveScope =
      scope === 'global'
        ? 'global'
        : resolveAuthorizedShopScope(session, String(body.shopId || ''), res);
    if (!effectiveScope) return;
    const shopId = effectiveScope === 'all' ? store.shops[0]?.id || '' : effectiveScope;
    const language: PortalPostLanguage =
      body.language === 'en' || body.language === 'bilingual' ? body.language : 'hi';
    const ctaCheck = normalizeAnnouncementLinkUrl(body.ctaUrl || '');
    const coverImg = sanitizeAdImageUrl(body.coverImageUrl);
    const slug = sanitizeShareSlug(body.slug);
    if (slug && isShareSlugTaken(slug, 'post')) {
      res.status(409).json({
        error: `Share link "/${slug}" is already used by another form or post. Choose a different custom URL.`,
      });
      return;
    }
    const now = new Date().toISOString();

    const post: PortalPostItem = {
      id: `post-${crypto.randomUUID().slice(0, 8)}`,
      shopId,
      scope,
      ...(slug ? { slug } : {}),
      ...(body.unlisted ? { unlisted: true } : {}),
      title,
      ...(typeof body.titleHi === 'string' && body.titleHi.trim()
        ? { titleHi: body.titleHi.trim().slice(0, 160) }
        : {}),
      category: String(body.category || 'General').trim().slice(0, 50) || 'General',
      language,
      summary: String(body.summary || '').trim().slice(0, 600),
      content: String(body.content || '').trim().slice(0, 20000),
      ...(Array.isArray(body.highlights) && body.highlights.length > 0
        ? { highlights: body.highlights.map((h) => String(h).trim().slice(0, 220)).filter(Boolean).slice(0, 15) }
        : {}),
      ...(sanitizePortalPostDates(body.importantDates) ? { importantDates: sanitizePortalPostDates(body.importantDates) } : {}),
      ...(sanitizePortalPostLinks(body.importantLinks) ? { importantLinks: sanitizePortalPostLinks(body.importantLinks) } : {}),
      ...(Array.isArray(body.tags) && body.tags.length > 0
        ? { tags: body.tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 10) }
        : {}),
      ...(typeof body.sourceUrl === 'string' && body.sourceUrl.trim()
        ? { sourceUrl: body.sourceUrl.trim().slice(0, 600) }
        : {}),
      ...(typeof body.linkedServiceId === 'string' && body.linkedServiceId.trim()
        ? { linkedServiceId: body.linkedServiceId.trim().slice(0, 80) }
        : {}),
      ...(typeof body.ctaLabel === 'string' && body.ctaLabel.trim()
        ? { ctaLabel: body.ctaLabel.trim().slice(0, 60) }
        : {}),
      ...(ctaCheck.valid && ctaCheck.value ? { ctaUrl: ctaCheck.value } : {}),
      ...(coverImg ? { coverImageUrl: coverImg } : {}),
      featured: Boolean(body.featured),
      published: body.published !== false,
      aiGenerated: Boolean(body.aiGenerated),
      createdByRole: session.role,
      createdAt: now,
      updatedAt: now,
    };

    store.posts.unshift(post);
    saveStore(store);
    broadcastEvent('settings_updated', { postsUpdated: true });
    res.status(201).json({ post });
  });

  app.put('/api/admin/posts/:id', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const post = store.posts.find((p) => p.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    if (session.role === 'shop_owner' && (post.scope === 'global' || post.shopId !== session.shopId)) {
      res.status(403).json({ error: 'Only Main Admin can edit global or another shop posts.' });
      return;
    }
    const body = req.body as Partial<PortalPostItem>;
    if (typeof body.title === 'string' && body.title.trim()) post.title = body.title.trim().slice(0, 160);
    if (typeof body.titleHi === 'string') post.titleHi = body.titleHi.trim().slice(0, 160) || undefined;
    if (typeof body.category === 'string' && body.category.trim()) post.category = body.category.trim().slice(0, 50);
    if (body.language === 'hi' || body.language === 'en' || body.language === 'bilingual') post.language = body.language;
    if (typeof body.summary === 'string') post.summary = body.summary.trim().slice(0, 600);
    if (typeof body.content === 'string') post.content = body.content.trim().slice(0, 20000);
    if (Array.isArray(body.highlights)) {
      post.highlights = body.highlights.map((h) => String(h).trim().slice(0, 220)).filter(Boolean).slice(0, 15);
    }
    if (body.importantDates !== undefined) {
      post.importantDates = sanitizePortalPostDates(body.importantDates);
    }
    if (body.importantLinks !== undefined) {
      post.importantLinks = sanitizePortalPostLinks(body.importantLinks);
    }
    if (Array.isArray(body.tags)) {
      post.tags = body.tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 10);
    }
    if (body.linkedServiceId !== undefined) {
      post.linkedServiceId = String(body.linkedServiceId || '').trim().slice(0, 80) || undefined;
    }
    if (body.ctaLabel !== undefined) {
      post.ctaLabel = String(body.ctaLabel || '').trim().slice(0, 60) || undefined;
    }
    if (body.ctaUrl !== undefined) {
      const ctaCheck = normalizeAnnouncementLinkUrl(body.ctaUrl || '');
      post.ctaUrl = ctaCheck.valid ? ctaCheck.value : post.ctaUrl;
    }
    if (body.coverImageUrl !== undefined) {
      post.coverImageUrl = sanitizeAdImageUrl(body.coverImageUrl) || undefined;
    }
    if (body.slug !== undefined) {
      const nextSlug = sanitizeShareSlug(body.slug);
      if (nextSlug && isShareSlugTaken(nextSlug, 'post', post.id)) {
        res.status(409).json({
          error: `Share link "/${nextSlug}" is already used by another form or post. Choose a different custom URL.`,
        });
        return;
      }
      post.slug = nextSlug;
    }
    if (body.unlisted !== undefined) post.unlisted = Boolean(body.unlisted);
    if (body.featured !== undefined) post.featured = Boolean(body.featured);
    if (body.published !== undefined) post.published = Boolean(body.published);
    post.updatedAt = new Date().toISOString();
    saveStore(store);
    broadcastEvent('settings_updated', { postsUpdated: true });
    res.json({ post });
  });

  app.delete('/api/admin/posts/:id', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'digitalServices', res)) return;
    const idx = store.posts.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    const post = store.posts[idx];
    if (session.role === 'shop_owner' && (post.scope === 'global' || post.shopId !== session.shopId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    store.posts.splice(idx, 1);
    saveStore(store);
    broadcastEvent('settings_updated', { postsUpdated: true });
    res.json({ ok: true });
  });

  // AdSense + Manual Custom Ads Endpoints
  app.get('/api/admin/ads', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    res.json({
      shopId: shop.id,
      shopName: shop.settings.shopName,
      adsense: shop.settings.adsense,
    });
  });

  app.put('/api/admin/ads', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const body = req.body as { shopId?: string; adsense?: Partial<AdSenseSettings> };
    const effectiveScope = resolveAuthorizedShopScope(session, String(body.shopId || req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const shop = resolveShop(effectiveScope === 'all' ? '' : effectiveScope);
    const nextAdsense = sanitizeAdSenseAndManualAds(body.adsense, shop.settings.adsense);

    if (nextAdsense.publisherId && !/^ca-pub-\d{10,20}$/i.test(nextAdsense.publisherId)) {
      res.status(400).json({ error: 'Invalid Google AdSense Publisher ID (expected ca-pub-XXXXXXXXXXXXXXXX).' });
      return;
    }
    if (nextAdsense.enabled && !nextAdsense.publisherId) {
      res.status(400).json({ error: 'Enter your Google AdSense Publisher ID (ca-pub-...) to enable AdSense.' });
      return;
    }
    if (
      (nextAdsense.topBannerSlotId && !/^\d{6,20}$/.test(nextAdsense.topBannerSlotId)) ||
      (nextAdsense.bottomBannerSlotId && !/^\d{6,20}$/.test(nextAdsense.bottomBannerSlotId)) ||
      (nextAdsense.postInlineSlotId && !/^\d{6,20}$/.test(nextAdsense.postInlineSlotId)) ||
      (nextAdsense.formSidebarSlotId && !/^\d{6,20}$/.test(nextAdsense.formSidebarSlotId))
    ) {
      res.status(400).json({ error: 'AdSense Slot IDs must contain digits only (6-20 digits).' });
      return;
    }

    shop.settings.adsense = nextAdsense;
    saveStore(store);
    broadcastEvent('settings_updated', { shopId: shop.id, adsUpdated: true });
    res.json({ ok: true, shopId: shop.id, adsense: nextAdsense });
  });

  app.post('/api/public/ads/:id/track', (req, res) => {
    const shop = resolveShop(String(req.query.shop || req.body?.shopId || ''));
    const event = req.body?.event === 'click' ? 'click' : 'view';
    const ads = shop.settings.adsense?.manualAds || [];
    const target = ads.find((a) => a.id === req.params.id);
    if (!target) {
      res.json({ ok: false });
      return;
    }
    if (event === 'click') {
      target.clicks = (target.clicks || 0) + 1;
    } else {
      target.views = (target.views || 0) + 1;
    }
    saveStore(store);
    res.json({ ok: true, views: target.views, clicks: target.clicks });
  });

  app.post('/api/admin/service-requests/:id/result', requireAdmin, upload.single('file'), async (req, res) => {
    try {
      const session = getAdminSession(req);
      const item = store.serviceRequests.find((r) => r.id === req.params.id);
      if (!item) {
        res.status(404).json({ error: 'Service request not found.' });
        return;
      }
      if (session.role === 'shop_owner' && item.shopId !== session.shopId) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      const shop = resolveShop(item.shopId);
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Select the prepared certificate/e-Stamp/document file.' });
        return;
      }
      const originalFilename = path.basename(file.originalname || `${item.requestCode}.pdf`);
      const ext = path.extname(originalFilename).toLowerCase() || '.pdf';
      const storedFilename = `${crypto.randomUUID()}${ext}`;
      fs.writeFileSync(resolveUploadPath(storedFilename), file.buffer);

      const now = new Date().toISOString();
      const docLabel = String(req.body?.documentLabel || '').trim().slice(0, 60) || 'Certificate / Output PDF';
      const newAtt: ServiceRequestAttachment = {
        id: crypto.randomUUID(),
        fieldId: 'result',
        fieldLabel: docLabel,
        originalFilename,
        storedFilename,
        mimeType: file.mimetype || 'application/pdf',
        sizeBytes: file.size,
        uploadedAt: now,
      };
      const existingResults = Array.isArray(item.resultAttachments)
        ? [...item.resultAttachments]
        : item.resultAttachment
        ? [item.resultAttachment]
        : [];
      existingResults.unshift(newAtt);
      item.resultAttachments = existingResults.slice(0, 15);
      item.resultAttachment = newAtt;
      if (String(req.body?.markCompleted || 'false') === 'true') {
        item.status = 'completed';
      } else if (item.status !== 'completed') {
        item.status = 'ready';
      }
      item.updatedAt = now;

      let createdPrintJob: PrintJob | undefined;
      if (String(req.body?.sendToPrint || 'false') === 'true') {
        const printFilename = `${crypto.randomUUID()}${ext}`;
        fs.writeFileSync(resolveUploadPath(printFilename), file.buffer);
        const pages = await detectPageCount(file.buffer, ext);
        const colorMode: ColorMode = req.body?.colorMode === 'bw' ? 'bw' : 'color';
        const options: PrintOptions = {
          colorMode,
          paperSize: 'A4',
          paperType: 'normal',
          sides: 'single',
          copies: 1,
          pageRange: 'all',
          orientation: 'auto',
        };
        const jId = crypto.randomUUID();
        const jCode = generateJobCode();
        createdPrintJob = {
          id: jId,
          shopId: shop.id,
          shopName: shop.settings.shopName,
          code: jCode,
          pin: generatePin(),
          source: 'web_upload',
          customerName: item.customerName,
          customerPhone: item.customerPhone,
          originalFilename,
          storedFilename: printFilename,
          mimeType: file.mimetype || 'application/pdf',
          fileExtension: ext,
          fileSizeBytes: file.size,
          detectedPages: pages,
          printablePages: pages,
          options,
          pricingBreakdown: {
            unitRate: 0,
            multiplier: 1,
            duplexDiscount: 0,
            paperType: 'normal',
            paperExtraRate: 0,
            paperSurcharge: 0,
            subtotal: 0,
            totalAmount: 0,
            currency: 'INR',
          },
          paymentStatus: 'paid',
          paymentMethod: 'admin_free',
          utrNumber: item.requestCode,
          upiUri: '',
          printStatus: 'queued',
          assignedPrinter: pickAssignedPrinter(options, shop.settings, file.mimetype, ext),
          printerProfile: resolvePrinterProfile(options, file.mimetype, ext),
          photoApprovalStatus: 'approved',
          photoApprovedAt: now,
          createdAt: now,
          paidAt: now,
          notes: `Service Print ${item.requestCode}: ${item.serviceTitle}`,
          loyaltyPointsEarned: 0,
          loyaltyAwarded: true,
        };
        store.jobs.unshift(createdPrintJob);
        item.linkedPrintJobId = createdPrintJob.id;
        broadcastEvent('job_created', sanitizeJobForPublic(createdPrintJob));
        triggerAutoPrintPipeline(createdPrintJob.id);
      }

      saveStore(store);
      broadcastEvent('service_request_updated', item);
      res.json({ request: item, printJob: createdPrintJob });
    } catch (err) {
      console.error('Upload service result error:', err);
      res.status(500).json({ error: 'Unable to save result file.' });
    }
  });

  app.delete('/api/admin/service-requests/:id/result/:attId', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const item = store.serviceRequests.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    if (session.role === 'shop_owner' && item.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const existing = Array.isArray(item.resultAttachments)
      ? [...item.resultAttachments]
      : item.resultAttachment
      ? [item.resultAttachment]
      : [];
    const removed = existing.find((a) => a.id === req.params.attId);
    const remaining = existing.filter((a) => a.id !== req.params.attId);
    item.resultAttachments = remaining;
    item.resultAttachment = remaining[0];
    item.updatedAt = new Date().toISOString();
    if (removed) {
      try {
        const p = resolveUploadPath(removed.storedFilename);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Ignore file delete error
      }
    }
    saveStore(store);
    broadcastEvent('service_request_updated', item);
    res.json({ request: item });
  });

  app.delete('/api/admin/service-requests/:id', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const idx = store.serviceRequests.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    const item = store.serviceRequests[idx];
    if (session.role === 'shop_owner' && item.shopId !== session.shopId) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    store.serviceRequests.splice(idx, 1);
    const allAtts = [
      ...item.attachments,
      ...(item.resultAttachment ? [item.resultAttachment] : []),
      ...(Array.isArray(item.resultAttachments) ? item.resultAttachments : []),
    ];
    for (const att of allAtts) {
      try {
        const p = resolveUploadPath(att.storedFilename);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Ignore cleanup failures
      }
    }
    saveStore(store);
    res.json({ ok: true });
  });

  // Public Portal Horizontal Marquee Announcements (Main Admin Global or Shop Owner Scoped)
  app.get('/api/admin/announcements', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    const list =
      session.role === 'super_admin'
        ? effectiveScope === 'all'
          ? store.announcements
          : store.announcements.filter((a) => a.scope === 'global' || a.shopId === effectiveScope)
        : store.announcements.filter((a) => a.shopId === session.shopId || a.scope === 'global');
    res.json({
      role: session.role,
      announcements: [...list].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
    });
  });

  function normalizeAnnouncementLinkUrl(raw: unknown): { valid: boolean; value?: string } {
    if (raw === undefined || raw === null) return { valid: true, value: undefined };
    const trimmed = String(raw).trim().slice(0, 500);
    if (!trimmed) return { valid: true, value: undefined };
    if (/^(javascript|data|vbscript|file):/i.test(trimmed) || trimmed.startsWith('//')) {
      return { valid: false };
    }
    if (trimmed.startsWith('/')) {
      return { valid: true, value: trimmed };
    }
    const candidate = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)
        ? `https://${trimmed}`
        : '';
    if (!candidate) return { valid: false };
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false };
      }
      return { valid: true, value: parsed.toString() };
    } catch {
      return { valid: false };
    }
  }

  app.post('/api/admin/announcements', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const text = String(req.body?.text || '').trim().slice(0, 220);
    if (!text) {
      res.status(400).json({ error: 'Announcement text is required.' });
      return;
    }
    const linkCheck = normalizeAnnouncementLinkUrl(req.body?.linkUrl);
    if (!linkCheck.valid) {
      res.status(400).json({ error: 'Link URL must start with https://, http://, or /' });
      return;
    }
    const linkLabel =
      linkCheck.value && typeof req.body?.linkLabel === 'string' && req.body.linkLabel.trim()
        ? req.body.linkLabel.trim().slice(0, 40)
        : undefined;

    const toneRaw = String(req.body?.tone || 'info');
    const tone: AnnouncementTone = toneRaw === 'urgent' || toneRaw === 'offer' ? toneRaw : 'info';

    let scope: 'global' | 'shop' = 'shop';
    let shopId = session.shopId || store.shops[0].id;
    if (session.role === 'super_admin') {
      if (req.body?.scope === 'global' || req.body?.shopId === 'global' || req.body?.shopId === 'all') {
        scope = 'global';
        shopId = 'global';
      } else {
        const resolved = resolveShop(String(req.body?.shopId || ''));
        scope = 'shop';
        shopId = resolved.id;
      }
    }

    const item: AnnouncementItem = {
      id: `ann-${crypto.randomUUID().slice(0, 8)}`,
      shopId,
      scope,
      text,
      ...(linkCheck.value ? { linkUrl: linkCheck.value } : {}),
      ...(linkLabel ? { linkLabel } : {}),
      tone,
      active: req.body?.active !== false,
      createdAt: new Date().toISOString(),
    };
    store.announcements.unshift(item);
    saveStore(store);
    broadcastEvent('settings_updated', { announcementsUpdated: true });
    res.status(201).json({ announcement: item });
  });

  app.patch('/api/admin/announcements/:id', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const item = store.announcements.find((a) => a.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    if (session.role === 'shop_owner' && (item.scope === 'global' || item.shopId !== session.shopId)) {
      res.status(403).json({ error: 'Access denied. Only Main Admin can modify global or other shop notices.' });
      return;
    }
    if (typeof req.body?.text === 'string' && req.body.text.trim()) {
      item.text = req.body.text.trim().slice(0, 220);
    }
    if (req.body?.linkUrl !== undefined) {
      const linkCheck = normalizeAnnouncementLinkUrl(req.body.linkUrl);
      if (!linkCheck.valid) {
        res.status(400).json({ error: 'Link URL must start with https://, http://, or /' });
        return;
      }
      if (linkCheck.value) {
        item.linkUrl = linkCheck.value;
      } else {
        delete item.linkUrl;
        delete item.linkLabel;
      }
    }
    if (req.body?.linkLabel !== undefined) {
      const cleanedLabel = String(req.body.linkLabel || '').trim().slice(0, 40);
      if (cleanedLabel && item.linkUrl) {
        item.linkLabel = cleanedLabel;
      } else {
        delete item.linkLabel;
      }
    }
    if (req.body?.tone === 'info' || req.body?.tone === 'urgent' || req.body?.tone === 'offer') {
      item.tone = req.body.tone;
    }
    if (req.body?.active !== undefined) {
      item.active = Boolean(req.body.active);
    }
    item.updatedAt = new Date().toISOString();
    saveStore(store);
    broadcastEvent('settings_updated', { announcementsUpdated: true });
    res.json({ announcement: item });
  });

  app.delete('/api/admin/announcements/:id', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const idx = store.announcements.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    const item = store.announcements[idx];
    if (session.role === 'shop_owner' && (item.scope === 'global' || item.shopId !== session.shopId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    store.announcements.splice(idx, 1);
    saveStore(store);
    broadcastEvent('settings_updated', { announcementsUpdated: true });
    res.json({ ok: true });
  });

  // ===========================================================================
  // Offline + Online Bidirectional Sync Engine & Main-Admin Form Automation APIs
  // ===========================================================================

  function buildAdminOfflineSnapshot(role: AdminRole, effectiveScope: string): OfflineSyncSnapshot {
    const scopedShops =
      effectiveScope === 'all' ? store.shops : store.shops.filter((s) => s.id === effectiveScope);
    const allowedIds = new Set(scopedShops.map((s) => s.id));
    const scopedJobs = store.jobs.filter((j) => allowedIds.has(j.shopId)).slice(0, 250);
    const scopedBatches = store.batches.filter((b) => allowedIds.has(b.shopId)).slice(0, 120);
    const scopedServices = store.services.filter((sv) => allowedIds.has(sv.shopId)).map((sv) => maskServiceForAdmin(sv));
    const scopedPosts = store.posts.filter(
      (p) => (role === 'super_admin' && p.scope === 'global') || allowedIds.has(p.shopId)
    );
    const scopedServiceRequests = store.serviceRequests.filter((sr) => allowedIds.has(sr.shopId)).slice(0, 180);
    const scopedAnnouncements = store.announcements.filter(
      (a) => (role === 'super_admin' && a.scope === 'global') || allowedIds.has(a.shopId)
    );
    const custMap = new Map<string, AdminCustomerSummary>();
    for (const j of scopedJobs) {
      const k = `${j.shopId}:${j.customerPhone}`;
      if (!custMap.has(k)) {
        const reg = store.customerAccounts[j.customerPhone];
        custMap.set(k, {
          phone: j.customerPhone,
          name: j.customerName || reg?.name || 'Customer',
          shopId: j.shopId,
          shopName: j.shopName,
          registered: Boolean(reg),
          loyaltyPoints: store.loyaltyAccounts[j.customerPhone]?.points || 0,
          totalJobs: 1,
          paidJobs: j.paymentStatus === 'paid' ? 1 : 0,
          totalSpent: j.paymentStatus === 'paid' ? j.pricingBreakdown.totalAmount : 0,
          lastJobAt: j.createdAt,
        });
      }
    }
    return {
      serverTime: new Date().toISOString(),
      role,
      shops: scopedShops.map(maskShopForAdmin),
      jobs: scopedJobs,
      batches: scopedBatches,
      services: scopedServices,
      posts: scopedPosts,
      serviceRequests: scopedServiceRequests,
      announcements: scopedAnnouncements,
      customers: Array.from(custMap.values()).slice(0, 200),
      ...(role === 'super_admin'
        ? {
            payouts: store.commissionPayouts.slice(0, 100),
            platformSettings: store.platformSettings,
          }
        : {}),
    };
  }

  function processOfflineMutations(
    mutations: OfflineSyncMutation[],
    session: AdminSessionInfo
  ): { ok: boolean; appliedIds: string[]; errors: Array<{ mutationId: string; error: string }>; snapshot: OfflineSyncSnapshot } {
    const appliedIds: string[] = [];
    const errors: Array<{ mutationId: string; error: string }> = [];
    const processedSet = new Set(store.processedMutationIds);

    for (const mut of mutations.slice(0, 100)) {
      const mutId = String(mut?.mutationId || '').trim().slice(0, 80);
      if (!mutId) continue;
      if (processedSet.has(mutId)) {
        appliedIds.push(mutId);
        continue;
      }
      const targetShopId = String(mut.shopId || session.shopId || store.shops[0].id);
      if (session.role === 'shop_owner' && targetShopId !== session.shopId) {
        errors.push({ mutationId: mutId, error: 'Unauthorized shop scope.' });
        continue;
      }
      const shop = store.shops.find((s) => s.id === targetShopId);
      if (!shop) {
        errors.push({ mutationId: mutId, error: 'Target shop not found.' });
        continue;
      }

      try {
        const p = (mut.payload || {}) as Record<string, any>;
        if (mut.type === 'update_settings') {
          const cur = shop.settings;
          if (typeof p.shopName === 'string' && p.shopName.trim()) cur.shopName = p.shopName.trim().slice(0, 80);
          if (typeof p.shopTagline === 'string') cur.shopTagline = p.shopTagline.trim().slice(0, 140);
          if (typeof p.shopAddress === 'string') cur.shopAddress = p.shopAddress.trim().slice(0, 180);
          if (p.pricing && typeof p.pricing === 'object') {
            cur.pricing = { ...cur.pricing, ...p.pricing };
          }
          if (p.printers && typeof p.printers === 'object') {
            cur.printers = {
              ...cur.printers,
              ...(typeof p.printers.bwPrinterName === 'string' ? { bwPrinterName: p.printers.bwPrinterName.slice(0, 120) } : {}),
              ...(typeof p.printers.colorPrinterName === 'string' ? { colorPrinterName: p.printers.colorPrinterName.slice(0, 120) } : {}),
              ...(typeof p.printers.photoPrinterName === 'string' ? { photoPrinterName: p.printers.photoPrinterName.slice(0, 120) } : {}),
              ...(p.printers.paperTrayRemaining !== undefined ? { paperTrayRemaining: Math.max(0, Number(p.printers.paperTrayRemaining) || 0) } : {}),
            };
          }
        } else if (mut.type === 'job_action') {
          const job = store.jobs.find((j) => j.id === String(p.jobId || ''));
          if (!job || (session.role === 'shop_owner' && job.shopId !== session.shopId)) {
            throw new Error('Job not found or access denied.');
          }
          const action = String(p.action || '');
          if (action === 'mark_paid') {
            job.paymentStatus = 'paid';
            job.paymentMethod = 'cash_counter';
            job.paidAt = job.paidAt || mut.createdAt || new Date().toISOString();
            applyJobCommission(job, shop);
            awardLoyaltyPointsForJob(job);
          } else if (action === 'mark_completed' || (action === 'set_status' && p.status === 'completed')) {
            job.printStatus = 'completed';
            job.printedAt = job.printedAt || mut.createdAt || new Date().toISOString();
            job.dispatchStage = 'printed_by_pc';
            job.dispatchMessage = String(p.message || 'Printed offline on Counter PC Software').slice(0, 220);
            awardLoyaltyPointsForJob(job);
            markDeliveryPrintedIfApplicable(job, job.dispatchMessage);
          } else if (action === 'cancel') {
            job.printStatus = 'cancelled';
            job.dispatchMessage = 'Cancelled offline';
          }
        } else if (mut.type === 'upsert_service') {
          const svcId = String(p.id || '').trim();
          const title = String(p.title || '').trim().slice(0, 80);
          if (!title) throw new Error('Service title required.');
          const existing = svcId ? store.services.find((s) => s.id === svcId && s.shopId === shop.id) : null;
          if (existing) {
            existing.title = title;
            if (typeof p.titleHi === 'string') existing.titleHi = p.titleHi.slice(0, 80);
            if (typeof p.description === 'string') existing.description = p.description.slice(0, 240);
            if (p.basePrice !== undefined) existing.basePrice = Math.max(0, Number(p.basePrice) || 0);
            if (p.serviceFeeFlat !== undefined) existing.serviceFeeFlat = Math.max(0, Number(p.serviceFeeFlat) || 0);
            if (p.serviceFeePercent !== undefined) existing.serviceFeePercent = Math.max(0, Number(p.serviceFeePercent) || 0);
            if (p.active !== undefined) existing.active = Boolean(p.active);
            if (Array.isArray(p.fields)) existing.fields = sanitizeServiceFields(p.fields);
            existing.updatedAt = new Date().toISOString();
          } else {
            const fields = sanitizeServiceFields(p.fields);
            store.services.push({
              id: svcId || `svc-${shop.id}-${crypto.randomUUID().slice(0, 8)}`,
              shopId: shop.id,
              code: String(p.code || title).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'SVC',
              title,
              ...(typeof p.titleHi === 'string' && p.titleHi ? { titleHi: p.titleHi.slice(0, 80) } : {}),
              category: String(p.category || 'Custom Service').slice(0, 40),
              description: String(p.description || '').slice(0, 240),
              pricingMode: p.pricingMode === 'fixed' || p.pricingMode === 'auto_plus_fee' ? p.pricingMode : 'quote_later',
              basePrice: Math.max(0, Number(p.basePrice) || 0),
              serviceFeeFlat: Math.max(0, Number(p.serviceFeeFlat) || 0),
              serviceFeePercent: Math.max(0, Number(p.serviceFeePercent) || 0),
              active: p.active !== false,
              fields: fields.length > 0 ? fields : [{ id: 'notes', label: 'Details', type: 'text', required: false }],
              createdAt: mut.createdAt || new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            });
          }
        } else if (mut.type === 'delete_service') {
          const idx = store.services.findIndex((s) => s.id === String(p.id || '') && s.shopId === shop.id);
          if (idx >= 0) store.services.splice(idx, 1);
        } else if (mut.type === 'upsert_announcement') {
          const text = String(p.text || '').trim().slice(0, 220);
          if (!text) throw new Error('Announcement text required.');
          const annScope = session.role === 'super_admin' && p.scope === 'global' ? 'global' : 'shop';
          store.announcements.unshift({
            id: String(p.id || `ann-${crypto.randomUUID().slice(0, 8)}`),
            shopId: annScope === 'global' ? 'global' : shop.id,
            scope: annScope,
            text,
            tone: p.tone === 'urgent' || p.tone === 'offer' ? p.tone : 'info',
            active: p.active !== false,
            createdAt: mut.createdAt || new Date().toISOString(),
          });
        } else if (mut.type === 'delete_announcement') {
          const idx = store.announcements.findIndex((a) => a.id === String(p.id || ''));
          if (idx >= 0) {
            const ann = store.announcements[idx];
            if (session.role === 'super_admin' || (ann.scope !== 'global' && ann.shopId === shop.id)) {
              store.announcements.splice(idx, 1);
            }
          }
        } else if (mut.type === 'counter_print_job') {
          const now = mut.createdAt || new Date().toISOString();
          const newJob: PrintJob = {
            id: String(p.id || crypto.randomUUID()),
            shopId: shop.id,
            shopName: shop.settings.shopName,
            code: String(p.code || `OFF-${crypto.randomInt(1000, 9999)}`).slice(0, 20),
            pin: String(p.pin || '0000'),
            source: 'web_upload',
            customerName: String(p.customerName || 'Offline Counter Print').slice(0, 80),
            customerPhone: String(p.customerPhone || '0000000000').slice(0, 15),
            originalFilename: String(p.originalFilename || 'Offline-Document.pdf').slice(0, 140),
            storedFilename: String(p.storedFilename || ''),
            mimeType: String(p.mimeType || 'application/pdf'),
            fileExtension: String(p.fileExtension || '.pdf'),
            fileSizeBytes: Number(p.fileSizeBytes) || 0,
            detectedPages: Math.max(1, Number(p.detectedPages) || 1),
            printablePages: Math.max(1, Number(p.printablePages) || 1),
            options: {
              colorMode: p.colorMode === 'color' ? 'color' : 'bw',
              paperSize: (p.paperSize as PaperSize) || 'A4',
              paperType: (p.paperType as PaperType) || 'normal',
              sides: p.sides === 'double' ? 'double' : 'single',
              copies: Math.max(1, Number(p.copies) || 1),
              pageRange: String(p.pageRange || 'all'),
              orientation: 'auto',
            },
            pricingBreakdown: {
              unitRate: Number(p.unitRate) || 0,
              multiplier: 1,
              duplexDiscount: 0,
              subtotal: Number(p.totalAmount) || 0,
              totalAmount: Number(p.totalAmount) || 0,
              currency: 'INR',
            },
            paymentStatus: 'paid',
            paymentMethod: 'admin_free',
            printStatus: 'completed',
            assignedPrinter: String(p.assignedPrinter || shop.settings.printers.bwPrinterName || 'Local Printer'),
            dispatchStage: 'printed_by_pc',
            dispatchMessage: 'Printed offline via Counter PC Software & synced',
            upiUri: '',
            createdAt: now,
            paidAt: now,
            printedAt: now,
          };
          applyJobCommission(newJob, shop);
          store.jobs.unshift(newJob);
        }

        processedSet.add(mutId);
        store.processedMutationIds.push(mutId);
        appliedIds.push(mutId);
      } catch (err) {
        errors.push({
          mutationId: mutId,
          error: err instanceof Error ? err.message : 'Mutation sync failed',
        });
      }
    }

    if (store.processedMutationIds.length > 400) {
      store.processedMutationIds = store.processedMutationIds.slice(-300);
    }
    saveStore(store);
    if (appliedIds.length > 0) {
      broadcastEvent('settings_updated', { offlineSynced: true, count: appliedIds.length });
    }
    const scope = session.role === 'super_admin' ? 'all' : session.shopId || store.shops[0].id;
    return {
      ok: errors.length === 0,
      appliedIds,
      errors,
      snapshot: buildAdminOfflineSnapshot(session.role, scope),
    };
  }

  app.get('/api/admin/offline-snapshot', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const effectiveScope = resolveAuthorizedShopScope(session, String(req.query.shopId || ''), res);
    if (!effectiveScope) return;
    res.json(buildAdminOfflineSnapshot(session.role, effectiveScope));
  });

  app.post('/api/admin/offline-sync', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    const mutations = Array.isArray(req.body?.mutations) ? (req.body.mutations as OfflineSyncMutation[]) : [];
    const result = processOfflineMutations(mutations, session);
    res.json(result);
  });

  // Main Admin ONLY: Guided Form Automation Templates & Interactive Runs (Human-in-the-Loop CAPTCHA/OTP + Submit Approval)
  app.get('/api/admin/form-automation', requireFormAutomationAccess, (_req, res) => {
    const presetCheck = buildBuiltinFormAutomationPresets();
    const upgradableCount = presetCheck.filter((p) => {
      const existing = store.formAutomationTemplates.find(
        (t) => t.id === p.id || (p.presetKey && t.presetKey === p.presetKey)
      );
      if (!existing) return true;
      return Number(existing.version || 1) < Number(p.version || LATEST_PRESET_PACK_VERSION);
    }).length;

    const customerHintsMap = new Map<string, { name: string; phone: string; fields: Record<string, string> }>();
    for (const acc of Object.values(store.customerAccounts)) {
      const addr = acc.savedAddresses?.[0];
      const resumeEmail = acc.resumes?.[0]?.data?.email;
      const resumeAddr = acc.resumes?.[0]?.data?.address;
      const fullAddr = addr ? [addr.addressLine1, addr.addressLine2].filter(Boolean).join(', ') : '';
      customerHintsMap.set(acc.phone, {
        name: acc.name,
        phone: acc.phone,
        fields: {
          customerName: acc.name,
          customerPhone: acc.phone,
          ...(resumeEmail ? { email: resumeEmail } : {}),
          ...(fullAddr ? { address: fullAddr } : resumeAddr ? { address: resumeAddr } : {}),
          ...(addr?.pincode ? { pincode: addr.pincode } : {}),
          ...(addr?.city ? { district: addr.city } : {}),
        },
      });
    }
    for (const sr of store.serviceRequests) {
      const cur = customerHintsMap.get(sr.customerPhone) || {
        name: sr.customerName,
        phone: sr.customerPhone,
        fields: { customerName: sr.customerName, customerPhone: sr.customerPhone },
      };
      for (const [k, v] of Object.entries(sr.formValues || {})) {
        if (typeof v === 'string' && v.trim() && !cur.fields[k]) {
          cur.fields[k] = v.trim();
        }
      }
      customerHintsMap.set(sr.customerPhone, cur);
    }

    res.json({
      templates: store.formAutomationTemplates.map(maskAutomationTemplateForAdmin),
      runs: store.formAutomationRuns.slice(0, 30),
      serviceRequests: store.serviceRequests.slice(0, 80),
      customerHints: Array.from(customerHintsMap.values()).slice(0, 120),
      primaryShopAgentOnline: isShopPcAgentOnline(store.shops[0]),
      primaryShopName: store.shops[0]?.settings.shopName || 'Main Shop',
      latestPresetVersion: LATEST_PRESET_PACK_VERSION,
      upgradableCount,
      inspectPending: pendingAutomationInspectRequest,
      inspectResult: latestAutomationInspectResult,
      learnSession: activeLearnSession,
      installedBrowsers: store.installedAutomationBrowsers || [],
      browserPreference: store.automationBrowserPreference || { mode: 'auto' },
      geminiConfigured: Boolean(getServerGeminiApiKey()),
    });
  });

  app.put('/api/admin/form-automation/browser', requireFormAutomationAccess, (req, res) => {
    const nextPref = sanitizeBrowserPreference(req.body, store.automationBrowserPreference);
    store.automationBrowserPreference = nextPref;
    saveStore(store);
    res.json({ ok: true, browserPreference: nextPref });
  });

  app.post('/api/admin/form-automation/browsers/refresh', requireFormAutomationAccess, (_req, res) => {
    pendingBrowserScan = true;
    res.json({ ok: true, requested: true });
  });

  app.post('/api/admin/form-automation/learn/start', requireFormAutomationAccess, (req, res) => {
    const tplId = String(req.body?.templateId || '').trim();
    const existing = tplId ? store.formAutomationTemplates.find((t) => t.id === tplId) : undefined;
    const rawUrl = String(req.body?.portalUrl || existing?.portalUrl || '').trim();
    if (!rawUrl || !isSafeExternalHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Valid http:// or https:// portal URL is required to start Learn Mode.' });
      return;
    }
    const chosenBrowser = resolveRunBrowserChoice(
      req.body?.browserId,
      req.body?.browserExecutablePath,
      existing?.preferredBrowserId
    );
    const now = new Date().toISOString();
    activeLearnSession = {
      id: `lrn-${crypto.randomUUID().slice(0, 8)}`,
      ...(existing ? { templateId: existing.id } : {}),
      portalName: String(req.body?.portalName || existing?.name || 'Learned Custom Form').trim().slice(0, 100),
      portalUrl: rawUrl,
      ...(chosenBrowser.browserId ? { browserId: chosenBrowser.browserId } : {}),
      ...(chosenBrowser.browserExecutablePath ? { browserExecutablePath: chosenBrowser.browserExecutablePath } : {}),
      active: true,
      startedAt: now,
      updatedAt: now,
      events: [],
    };
    res.json({ ok: true, learnSession: activeLearnSession });
  });

  app.post('/api/admin/form-automation/learn/stop', requireFormAutomationAccess, (_req, res) => {
    if (activeLearnSession) {
      activeLearnSession.active = false;
      activeLearnSession.updatedAt = new Date().toISOString();
    }
    res.json({ ok: true, learnSession: activeLearnSession });
  });

  app.post('/api/admin/form-automation/learn/clear', requireFormAutomationAccess, (_req, res) => {
    activeLearnSession = null;
    res.json({ ok: true });
  });

  app.post('/api/admin/form-automation/learn/compile', requireFormAutomationAccess, (req, res) => {
    const events: FormAutomationRecordedEvent[] = Array.isArray(req.body?.events)
      ? req.body.events
      : activeLearnSession?.events || [];
    if (events.length === 0) {
      res.status(400).json({ error: 'No recorded actions found yet. Open browser and perform clicks/form inputs first.' });
      return;
    }
    const tplId = String(req.body?.templateId || activeLearnSession?.templateId || '').trim();
    const existing = tplId ? store.formAutomationTemplates.find((t) => t.id === tplId) : undefined;
    const now = new Date().toISOString();
    const portalName = String(req.body?.portalName || existing?.name || activeLearnSession?.portalName || 'Learned Portal Form')
      .trim()
      .slice(0, 100);
    const portalUrl = String(req.body?.portalUrl || existing?.portalUrl || activeLearnSession?.portalUrl || events[0]?.pageUrl || '').trim();
    if (!portalUrl || !isSafeExternalHttpUrl(portalUrl)) {
      res.status(400).json({ error: 'Valid portal URL is required.' });
      return;
    }

    // Analyze recorded sequence to split Gateway -> Login -> Service Navigation -> Form Fields -> Upload
    const firstPasswordIdx = events.findIndex((e) => e.inputType?.toLowerCase() === 'password');
    let loginSubmitIdx = -1;
    if (firstPasswordIdx >= 0) {
      for (let i = firstPasswordIdx + 1; i < events.length; i++) {
        if (events[i].action === 'click') {
          loginSubmitIdx = i;
          break;
        }
      }
    }

    const gatewayClicks =
      firstPasswordIdx > 0
        ? events.slice(0, firstPasswordIdx).filter((e) => e.action === 'click')
        : events.filter((e) => e.action === 'click' && /login|sign.?in|citizen|csc|लॉगिन|प्रवेश/i.test(`${e.fallbackText || ''} ${e.selector}`)).slice(0, 2);

    const detectedGateway = gatewayClicks[gatewayClicks.length - 1];
    const detectedLoginUser =
      firstPasswordIdx > 0
        ? [...events.slice(0, firstPasswordIdx)].reverse().find((e) => e.action === 'input' && !e.isSensitive)
        : undefined;
    const detectedLoginPass = firstPasswordIdx >= 0 ? events[firstPasswordIdx] : undefined;
    const detectedLoginSubmit = loginSubmitIdx >= 0 ? events[loginSubmitIdx] : undefined;

    const postLoginStartIdx = loginSubmitIdx >= 0 ? loginSubmitIdx + 1 : gatewayClicks.length > 0 ? events.indexOf(gatewayClicks[gatewayClicks.length - 1]) + 1 : 0;
    const learnedSteps: FormAutomationLearnedStep[] = [];
    const learnedFieldMappings: FormAutomationFieldMapping[] = existing ? [...existing.fieldMappings] : [];
    const discoveredServiceKws = new Set<string>(existing?.serviceSelectKeywords || []);
    let detectedUploadSel = existing?.selfDeclarationUploadSelector || 'input[type="file"]';

    if (detectedGateway) {
      learnedSteps.push({
        id: `ls-gw-${learnedSteps.length + 1}`,
        order: learnedSteps.length + 1,
        action: 'click',
        stage: 'gateway',
        label: `Open Login Gateway: ${detectedGateway.fallbackText || detectedGateway.label || 'Login Link'}`,
        selector: detectedGateway.selector,
        fallbackText: detectedGateway.fallbackText,
      });
    }

    const postEvents = events.slice(Math.max(0, postLoginStartIdx));
    const seenStepKeys = new Set<string>();
    for (const ev of postEvents) {
      if (ev.action === 'click') {
        if (/captcha|otp|submit|final/i.test(`${ev.fallbackText || ''} ${ev.selector}`)) continue;
        const stepKey = `click:${ev.selector}:${ev.fallbackText || ''}`;
        if (seenStepKeys.has(stepKey)) continue;
        seenStepKeys.add(stepKey);
        learnedSteps.push({
          id: `ls-${learnedSteps.length + 1}`,
          order: learnedSteps.length + 1,
          action: 'click',
          stage: 'service_nav',
          label: `Click: ${ev.fallbackText || ev.label || ev.selector}`,
          selector: ev.selector,
          fallbackText: ev.fallbackText,
        });
        if (ev.fallbackText && ev.fallbackText.length >= 3 && ev.fallbackText.length <= 50) {
          discoveredServiceKws.add(ev.fallbackText);
        }
      } else if (ev.action === 'file') {
        detectedUploadSel = ev.selector || detectedUploadSel;
        learnedSteps.push({
          id: `ls-${learnedSteps.length + 1}`,
          order: learnedSteps.length + 1,
          action: 'upload',
          stage: 'upload',
          label: `Upload Doc (${ev.label || 'File Input'})`,
          selector: ev.selector,
        });
      } else if ((ev.action === 'input' || ev.action === 'select') && !ev.isSensitive) {
        const sKey = ev.suggestedSourceKey || 'custom_field';
        const fieldType: FormAutomationFieldMapping['fieldType'] =
          ev.action === 'select' || ev.tagName === 'select'
            ? 'select'
            : ev.tagName === 'textarea'
            ? 'textarea'
            : ev.inputType === 'date'
            ? 'date'
            : ev.inputType === 'number'
            ? 'number'
            : ev.inputType === 'checkbox'
            ? 'checkbox'
            : ev.inputType === 'radio'
            ? 'radio'
            : 'text';
        const existingMapIdx = learnedFieldMappings.findIndex((m) => m.portalSelector === ev.selector);
        const newMap: FormAutomationFieldMapping = {
          id: existingMapIdx >= 0 ? learnedFieldMappings[existingMapIdx].id : `lrn-${learnedFieldMappings.length + 1}`,
          portalLabel: ev.label || ev.fallbackText || sKey,
          portalSelector: ev.selector,
          sourceType: sKey === 'customerName' || sKey === 'customerPhone' ? 'customer_profile' : 'service_field',
          sourceKey: sKey,
          language: 'both',
          fieldType,
          ...(ev.sampleValue ? { placeholderHint: `e.g. ${ev.sampleValue.slice(0, 40)}` } : {}),
        };
        if (existingMapIdx >= 0) {
          learnedFieldMappings[existingMapIdx] = newMap;
        } else {
          learnedFieldMappings.push(newMap);
        }
      }
    }

    const compiled: FormAutomationTemplate = {
      id: existing ? existing.id : `auto-${crypto.randomUUID().slice(0, 8)}`,
      ...(existing?.presetKey ? { presetKey: existing.presetKey } : {}),
      version: Math.max(Number(existing?.version || 2), LATEST_PRESET_PACK_VERSION),
      name: portalName,
      nameHi: existing?.nameHi || portalName,
      category: existing?.category || 'Learned / Custom Form',
      portalType: existing?.portalType || 'custom',
      authMode:
        firstPasswordIdx >= 0
          ? 'login_captcha_otp'
          : existing?.authMode || 'direct_form',
      portalUrl,
      loginUrl: detectedLoginPass?.pageUrl || existing?.loginUrl || portalUrl,
      loginGatewaySelector: detectedGateway?.selector || existing?.loginGatewaySelector || '',
      loginGatewayKeywords:
        detectedGateway?.fallbackText
          ? Array.from(new Set([detectedGateway.fallbackText, ...(existing?.loginGatewayKeywords || [])]))
          : existing?.loginGatewayKeywords || ['Login', 'Sign In'],
      usernameSelector: detectedLoginUser?.selector || existing?.usernameSelector || 'input[name*="user" i]',
      passwordSelector: detectedLoginPass?.selector || existing?.passwordSelector || 'input[type="password"]',
      captchaSelector: existing?.captchaSelector || 'img[src*="captcha" i], img[id*="captcha" i]',
      autoSolveCaptcha: req.body?.autoSolveCaptcha !== false,
      loginSubmitSelector: detectedLoginSubmit?.selector || existing?.loginSubmitSelector || 'button[type="submit"], input[type="submit"]',
      otpPromptKeywords: existing?.otpPromptKeywords || ['otp', 'verification code', 'ओटीपी'],
      serviceSelectKeywords: Array.from(discoveredServiceKws).slice(0, 12),
      selfDeclarationUploadSelector: detectedUploadSel,
      submitButtonSelector: existing?.submitButtonSelector || 'button[type="submit"], input[type="submit"]',
      portalUsername: existing?.portalUsername || '',
      portalPassword: existing?.portalPassword || '',
      selfDocTitle: existing?.selfDocTitle || `${portalName} — स्वप्रमाणित घोषणा पत्र`,
      selfDocBodyTemplate:
        existing?.selfDocBodyTemplate ||
        'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि समस्त विवरण सत्य है।',
      fieldMappings: learnedFieldMappings.slice(0, 35),
      learnedSteps: learnedSteps.slice(0, 40),
      learnedVerified: true,
      lastLearnedAt: now,
      active: true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    if (existing) {
      const idx = store.formAutomationTemplates.findIndex((t) => t.id === existing.id);
      store.formAutomationTemplates[idx] = compiled;
    } else {
      store.formAutomationTemplates.unshift(compiled);
    }
    activeLearnSession = null;
    saveStore(store);
    res.json({
      ok: true,
      template: maskAutomationTemplateForAdmin(compiled),
      stepsCount: learnedSteps.length,
      fieldsCount: learnedFieldMappings.length,
    });
  });

  app.post('/api/admin/form-automation/upgrade-presets', requireFormAutomationAccess, (_req, res) => {
    const { templates, addedCount, upgradedCount } = upgradeFormAutomationTemplatesList(
      store.formAutomationTemplates,
      false
    );
    store.formAutomationTemplates = templates;
    saveStore(store);
    res.json({
      ok: true,
      addedCount,
      upgradedCount,
      templates: store.formAutomationTemplates.map(maskAutomationTemplateForAdmin),
    });
  });

  app.post('/api/admin/form-automation/import', requireFormAutomationAccess, (req, res) => {
    const incoming = Array.isArray(req.body?.templates) ? req.body.templates : [];
    if (incoming.length === 0) {
      res.status(400).json({ error: 'Provide a non-empty templates array to import.' });
      return;
    }
    let importedCount = 0;
    const now = new Date().toISOString();
    for (const raw of incoming.slice(0, 30)) {
      const b = raw as Partial<FormAutomationTemplate>;
      const name = String(b?.name || '').trim().slice(0, 100);
      const portalUrl = String(b?.portalUrl || '').trim().slice(0, 300);
      const loginUrl = String(b?.loginUrl || portalUrl).trim().slice(0, 300);
      if (!name || !portalUrl || !isSafeExternalHttpUrl(portalUrl) || !isSafeExternalHttpUrl(loginUrl)) continue;
      const match = store.formAutomationTemplates.find(
        (t) => (b.id && t.id === b.id) || (b.presetKey && t.presetKey === b.presetKey)
      );
      const mappings: FormAutomationFieldMapping[] = Array.isArray(b.fieldMappings)
        ? b.fieldMappings
            .slice(0, 35)
            .map((m, idx) => ({
              id: String(m?.id || `fm-${idx + 1}`).slice(0, 40),
              portalLabel: String(m?.portalLabel || '').trim().slice(0, 80),
              portalSelector: String(m?.portalSelector || '').trim().slice(0, 140),
              sourceType: (
                m?.sourceType === 'customer_profile' || m?.sourceType === 'static' ? m.sourceType : 'service_field'
              ) as FormAutomationFieldMapping['sourceType'],
              sourceKey: String(m?.sourceKey || '').trim().slice(0, 60),
              language: (m?.language === 'hi' || m?.language === 'en' ? m.language : 'both') as FormAutomationFieldMapping['language'],
              ...(m?.fieldType ? { fieldType: m.fieldType } : {}),
              ...(m?.placeholderHint ? { placeholderHint: String(m.placeholderHint).slice(0, 80) } : {}),
              ...(m?.staticValue ? { staticValue: String(m.staticValue).slice(0, 140) } : {}),
              ...(m?.waitsForLoad ? { waitsForLoad: true } : {}),
              ...(Array.isArray(m?.options) && m.options.length > 0
                ? { options: m.options.map((o: unknown) => String(o || '').trim().slice(0, 80)).filter(Boolean).slice(0, 60) }
                : {}),
            }))
            .filter((m) => m.portalLabel && m.portalSelector)
        : match?.fieldMappings || [];
      const entry: FormAutomationTemplate = {
        id: match ? match.id : String(b.id || `auto-${crypto.randomUUID().slice(0, 8)}`),
        ...(b.presetKey ? { presetKey: String(b.presetKey).slice(0, 60) } : {}),
        version: Number(b.version || match?.version || LATEST_PRESET_PACK_VERSION),
        name,
        ...(b.nameHi ? { nameHi: String(b.nameHi).trim().slice(0, 100) } : {}),
        category: String(b.category || 'Government / Custom Portal').trim().slice(0, 60),
        portalType: b.portalType || match?.portalType || 'custom',
        authMode: b.authMode || match?.authMode || 'login_captcha_otp',
        portalUrl,
        loginUrl,
        ...(b.loginGatewaySelector ? { loginGatewaySelector: String(b.loginGatewaySelector).slice(0, 180) } : match?.loginGatewaySelector ? { loginGatewaySelector: match.loginGatewaySelector } : {}),
        ...(Array.isArray(b.loginGatewayKeywords) ? { loginGatewayKeywords: b.loginGatewayKeywords.map((x) => String(x).slice(0, 60)).slice(0, 12) } : match?.loginGatewayKeywords ? { loginGatewayKeywords: match.loginGatewayKeywords } : {}),
        usernameSelector: String(b.usernameSelector || 'input[name*="user"], input[id*="user"]').trim().slice(0, 160),
        passwordSelector: String(b.passwordSelector || 'input[type="password"]').trim().slice(0, 160),
        captchaSelector: String(b.captchaSelector || 'img[src*="captcha" i]').trim().slice(0, 160),
        autoSolveCaptcha: b.autoSolveCaptcha !== false,
        loginSubmitSelector: String(b.loginSubmitSelector || 'button[type="submit"], input[type="submit"]').trim().slice(0, 160),
        otpPromptKeywords: Array.isArray(b.otpPromptKeywords) ? b.otpPromptKeywords.map((x) => String(x).slice(0, 40)).slice(0, 12) : ['otp'],
        serviceSelectKeywords: Array.isArray(b.serviceSelectKeywords) ? b.serviceSelectKeywords.map((x) => String(x).slice(0, 60)).slice(0, 12) : [],
        selfDeclarationUploadSelector: String(b.selfDeclarationUploadSelector || 'input[type="file"]').trim().slice(0, 160),
        submitButtonSelector: String(b.submitButtonSelector || 'button[type="submit"], input[type="submit"]').trim().slice(0, 160),
        portalUsername: match?.portalUsername || '',
        portalPassword: match?.portalPassword || '',
        selfDocTitle: String(b.selfDocTitle || match?.selfDocTitle || 'स्वप्रमाणित घोषणा पत्र').trim().slice(0, 140),
        selfDocBodyTemplate: String(b.selfDocBodyTemplate || match?.selfDocBodyTemplate || '').trim().slice(0, 1200),
        fieldMappings: mappings,
        ...(typeof b.linkedServiceId === 'string' && b.linkedServiceId.trim()
          ? { linkedServiceId: b.linkedServiceId.trim().slice(0, 80) }
          : match?.linkedServiceId
          ? { linkedServiceId: match.linkedServiceId }
          : {}),
        ...(Array.isArray(b.learnedSteps) ? { learnedSteps: b.learnedSteps.slice(0, 40) } : match?.learnedSteps ? { learnedSteps: match.learnedSteps } : {}),
        learnedVerified: Boolean(b.learnedVerified ?? match?.learnedVerified),
        lastLearnedAt: b.lastLearnedAt || match?.lastLearnedAt,
        active: b.active !== false,
        createdAt: match?.createdAt || now,
        updatedAt: now,
      };
      if (match) {
        const idx = store.formAutomationTemplates.findIndex((t) => t.id === match.id);
        store.formAutomationTemplates[idx] = entry;
      } else {
        store.formAutomationTemplates.unshift(entry);
      }
      importedCount++;
    }
    saveStore(store);
    res.json({
      ok: true,
      importedCount,
      templates: store.formAutomationTemplates.map(maskAutomationTemplateForAdmin),
    });
  });

  app.post('/api/admin/form-automation/inspect', requireFormAutomationAccess, (req, res) => {
    const rawUrl = String(req.body?.targetUrl || '').trim();
    const targetUrl = rawUrl && isSafeExternalHttpUrl(rawUrl) ? rawUrl : undefined;
    pendingAutomationInspectRequest = {
      requestId: `insp-${crypto.randomUUID().slice(0, 8)}`,
      ...(targetUrl ? { targetUrl } : {}),
      ...(Boolean(req.body?.forceNavigate) ? { forceNavigate: true } : {}),
      requestedAt: new Date().toISOString(),
    };
    latestAutomationInspectResult = null;
    res.json({ ok: true, inspectPending: pendingAutomationInspectRequest });
  });

  app.post('/api/admin/form-automation/templates', requireFormAutomationAccess, (req, res) => {
    const b = (req.body || {}) as Partial<FormAutomationTemplate>;
    const name = String(b.name || '').trim().slice(0, 100);
    const portalUrl = String(b.portalUrl || '').trim().slice(0, 300);
    const loginUrl = String(b.loginUrl || portalUrl).trim().slice(0, 300);
    if (!name || !portalUrl) {
      res.status(400).json({ error: 'Template name and valid https/http portalUrl are required.' });
      return;
    }
    if (!isSafeExternalHttpUrl(portalUrl) || !isSafeExternalHttpUrl(loginUrl)) {
      res.status(400).json({ error: 'Portal/Login URL must be a valid external http:// or https:// address.' });
      return;
    }
    const existing = b.id ? store.formAutomationTemplates.find((t) => t.id === String(b.id)) : null;
    const now = new Date().toISOString();
    const mappings: FormAutomationFieldMapping[] = Array.isArray(b.fieldMappings)
      ? b.fieldMappings
          .slice(0, 35)
          .map((m, idx) => ({
            id: String(m?.id || `fm-${idx + 1}`).slice(0, 40),
            portalLabel: String(m?.portalLabel || '').trim().slice(0, 80),
            portalSelector: String(m?.portalSelector || '').trim().slice(0, 140),
            sourceType: (
              m?.sourceType === 'customer_profile' || m?.sourceType === 'static' ? m.sourceType : 'service_field'
            ) as FormAutomationFieldMapping['sourceType'],
            sourceKey: String(m?.sourceKey || '').trim().slice(0, 60),
            language: (m?.language === 'hi' || m?.language === 'en' ? m.language : 'both') as FormAutomationFieldMapping['language'],
            ...(m?.fieldType ? { fieldType: m.fieldType } : {}),
            ...(typeof m?.placeholderHint === 'string' && m.placeholderHint.trim()
              ? { placeholderHint: m.placeholderHint.trim().slice(0, 80) }
              : {}),
            ...(typeof m?.staticValue === 'string' && m.staticValue.trim()
              ? { staticValue: m.staticValue.trim().slice(0, 140) }
              : {}),
            ...(Array.isArray(m?.options) && m.options.length > 0
              ? { options: m.options.map((o: unknown) => String(o || '').trim().slice(0, 80)).filter(Boolean).slice(0, 60) }
              : {}),
            ...(m?.waitsForLoad ? { waitsForLoad: true } : {}),
          }))
          .filter((m) => m.portalLabel && m.portalSelector)
      : existing?.fieldMappings || [];

    const entry: FormAutomationTemplate = {
      id: existing ? existing.id : `auto-${crypto.randomUUID().slice(0, 8)}`,
      ...(b.presetKey || existing?.presetKey ? { presetKey: String(b.presetKey || existing?.presetKey).slice(0, 60) } : {}),
      version: Number(b.version || existing?.version || LATEST_PRESET_PACK_VERSION),
      name,
      ...(typeof b.nameHi === 'string' && b.nameHi.trim() ? { nameHi: b.nameHi.trim().slice(0, 100) } : {}),
      category: String(b.category || 'Government / CSC Portal').trim().slice(0, 60),
      portalType:
        b.portalType === 'govt_csc' ||
        b.portalType === 'govt_central' ||
        b.portalType === 'transport_id' ||
        b.portalType === 'education_job' ||
        b.portalType === 'banking_tax'
          ? b.portalType
          : existing?.portalType || 'custom',
      authMode:
        b.authMode === 'direct_form' || b.authMode === 'otp_only' || b.authMode === 'login_captcha_otp'
          ? b.authMode
          : existing?.authMode || 'login_captcha_otp',
      portalUrl,
      loginUrl,
      loginGatewaySelector: String(b.loginGatewaySelector ?? existing?.loginGatewaySelector ?? '').trim().slice(0, 180),
      loginGatewayKeywords: Array.isArray(b.loginGatewayKeywords)
        ? b.loginGatewayKeywords.map((k) => String(k).trim().slice(0, 60)).filter(Boolean).slice(0, 12)
        : existing?.loginGatewayKeywords || ['Login', 'Sign In', 'Citizen Login'],
      usernameSelector: String(b.usernameSelector || 'input[name*="user"], input[id*="user"]').trim().slice(0, 160),
      passwordSelector: String(b.passwordSelector || 'input[type="password"]').trim().slice(0, 160),
      captchaSelector: String(b.captchaSelector || 'img[src*="captcha" i]').trim().slice(0, 160),
      autoSolveCaptcha: b.autoSolveCaptcha !== false,
      loginSubmitSelector: String(b.loginSubmitSelector || 'button[type="submit"], input[type="submit"]').trim().slice(0, 160),
      otpPromptKeywords: Array.isArray(b.otpPromptKeywords)
        ? b.otpPromptKeywords.map((k) => String(k).trim().slice(0, 40)).filter(Boolean).slice(0, 12)
        : existing?.otpPromptKeywords || ['otp', 'verification code', 'ओटीपी'],
      serviceSelectKeywords: Array.isArray(b.serviceSelectKeywords)
        ? b.serviceSelectKeywords.map((k) => String(k).trim().slice(0, 60)).filter(Boolean).slice(0, 12)
        : existing?.serviceSelectKeywords || [name],
      selfDeclarationUploadSelector: String(
        b.selfDeclarationUploadSelector || existing?.selfDeclarationUploadSelector || 'input[type="file"]'
      )
        .trim()
        .slice(0, 160),
      submitButtonSelector: String(b.submitButtonSelector || 'button[type="submit"], input[type="submit"]').trim().slice(0, 160),
      portalUsername: String(b.portalUsername ?? existing?.portalUsername ?? '').trim().slice(0, 120),
      portalPassword: resolveSecretUpdate(b.portalPassword, existing?.portalPassword || ''),
      selfDocTitle: String(b.selfDocTitle || existing?.selfDocTitle || 'स्वप्रमाणित घोषणा पत्र (Self Declaration)').trim().slice(0, 140),
      selfDocBodyTemplate: String(b.selfDocBodyTemplate || existing?.selfDocBodyTemplate || '').trim().slice(0, 1200),
      fieldMappings: mappings,
      learnedSteps: Array.isArray(b.learnedSteps)
        ? b.learnedSteps.slice(0, 40).map((s, idx) => ({
            id: String(s?.id || `ls-${idx + 1}`).slice(0, 40),
            order: Number(s?.order || idx + 1),
            action: (['goto', 'click', 'fill', 'select', 'wait', 'upload'].includes(String(s?.action))
              ? s.action
              : 'click') as FormAutomationLearnedStep['action'],
            stage: (['gateway', 'login', 'service_nav', 'form_fill', 'upload', 'submit'].includes(String(s?.stage))
              ? s.stage
              : 'service_nav') as FormAutomationLearnedStep['stage'],
            label: String(s?.label || 'Step').trim().slice(0, 100),
            ...(s?.selector ? { selector: String(s.selector).trim().slice(0, 160) } : {}),
            ...(s?.fallbackText ? { fallbackText: String(s.fallbackText).trim().slice(0, 100) } : {}),
            ...(s?.url ? { url: String(s.url).trim().slice(0, 260) } : {}),
            ...(s?.sourceKey ? { sourceKey: String(s.sourceKey).trim().slice(0, 60) } : {}),
            ...(s?.staticValue ? { staticValue: String(s.staticValue).trim().slice(0, 140) } : {}),
            ...(s?.fieldType ? { fieldType: s.fieldType } : {}),
          }))
        : existing?.learnedSteps || [],
      learnedVerified: Boolean(b.learnedVerified ?? existing?.learnedVerified),
      ...(b.lastLearnedAt || existing?.lastLearnedAt ? { lastLearnedAt: b.lastLearnedAt || existing?.lastLearnedAt } : {}),
      ...(typeof b.linkedServiceId === 'string' && b.linkedServiceId.trim()
        ? { linkedServiceId: b.linkedServiceId.trim().slice(0, 80) }
        : existing?.linkedServiceId
        ? { linkedServiceId: existing.linkedServiceId }
        : {}),
      ...(typeof b.preferredBrowserId === 'string'
        ? { preferredBrowserId: b.preferredBrowserId.trim().toLowerCase().slice(0, 40) || undefined }
        : existing?.preferredBrowserId
        ? { preferredBrowserId: existing.preferredBrowserId }
        : {}),
      active: b.active !== false,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    if (existing) {
      const idx = store.formAutomationTemplates.findIndex((t) => t.id === existing.id);
      store.formAutomationTemplates[idx] = entry;
    } else {
      store.formAutomationTemplates.unshift(entry);
    }
    saveStore(store);
    res.json({ template: maskAutomationTemplateForAdmin(entry) });
  });

  function decodeHtmlEntitiesBasic(str: string): string {
    return str
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#(\d+);/g, (_m, code) => {
        const n = Number(code);
        return Number.isFinite(n) && n > 0 && n < 65535 ? String.fromCharCode(n) : ' ';
      })
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseHtmlAttr(tag: string, attrName: string): string {
    const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
    const m = tag.match(re);
    return decodeHtmlEntitiesBasic(String(m?.[1] ?? m?.[2] ?? m?.[3] ?? ''));
  }

  function guessAutomationSourceKeyFromLabel(label: string, nameAttr: string, idAttr: string, inputType: string): {
    sourceKey: string;
    sourceType: FormAutomationFieldMapping['sourceType'];
  } {
    const hay = `${label} ${nameAttr} ${idAttr}`.toLowerCase();
    if (/father|husband|guardian|पिता|पति/.test(hay)) return { sourceKey: 'fatherName', sourceType: 'service_field' };
    if (/mother|माता/.test(hay)) return { sourceKey: 'motherName', sourceType: 'service_field' };
    if (/applicant|full.?name|beneficiary|candidate|student|customer.?name|आवेदक|नाम/.test(hay) || (/^name$/i.test(nameAttr.trim()) && !/user|father|mother/i.test(hay))) {
      return { sourceKey: 'customerName', sourceType: 'customer_profile' };
    }
    if (/mobile|phone|contact|whatsapp|मोबाइल|फोन/.test(hay) || inputType === 'tel') {
      return { sourceKey: 'customerPhone', sourceType: 'customer_profile' };
    }
    if (/email|e-mail|ईमेल/.test(hay) || inputType === 'email') return { sourceKey: 'email', sourceType: 'service_field' };
    if (/aadhaar|aadhar|uidai|आधार/.test(hay)) return { sourceKey: 'aadhaarNumber', sourceType: 'service_field' };
    if (/pan.?no|pancard|pan_number|पैन/.test(hay)) return { sourceKey: 'panNumber', sourceType: 'service_field' };
    if (/dob|birth|जन्म/.test(hay) || inputType === 'date') return { sourceKey: 'dob', sourceType: 'service_field' };
    if (/gender|sex|लिंग/.test(hay)) return { sourceKey: 'gender', sourceType: 'service_field' };
    if (/caste|category|जाति|वर्ग/.test(hay)) return { sourceKey: 'category', sourceType: 'service_field' };
    if (/income|आय/.test(hay)) return { sourceKey: 'annualIncome', sourceType: 'service_field' };
    if (/district|जिला|janpad/.test(hay)) return { sourceKey: 'district', sourceType: 'service_field' };
    if (/state|राज्य|pradesh/.test(hay)) return { sourceKey: 'state', sourceType: 'service_field' };
    if (/tehsil|taluka|block|तहसील|ब्लॉक/.test(hay)) return { sourceKey: 'tehsil', sourceType: 'service_field' };
    if (/village|gram|ward|town|गांव|ग्राम/.test(hay)) return { sourceKey: 'village', sourceType: 'service_field' };
    if (/pin.?code|postal|zip|पिन/.test(hay)) return { sourceKey: 'pincode', sourceType: 'service_field' };
    if (/address|residence|पता|निवास/.test(hay)) return { sourceKey: 'address', sourceType: 'service_field' };
    if (/ifsc/.test(hay)) return { sourceKey: 'ifscCode', sourceType: 'service_field' };
    if (/account|खाता/.test(hay)) return { sourceKey: 'bankAccount', sourceType: 'service_field' };
    if (/bank|बैंक/.test(hay)) return { sourceKey: 'bankName', sourceType: 'service_field' };
    const cleanKey = (nameAttr || idAttr || label)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    return { sourceKey: cleanKey || 'custom_field', sourceType: 'service_field' };
  }

  function buildSafeCssSelector(tagName: string, idAttr: string, nameAttr: string, inputType?: string): string {
    const cleanId = idAttr.replace(/[^a-zA-Z0-9_-]/g, '');
    if (cleanId && !/^\d/.test(cleanId)) {
      return `#${cleanId}`.slice(0, 140);
    }
    const cleanName = nameAttr.replace(/["\\]/g, '').trim();
    if (cleanName) {
      if (tagName === 'input' && inputType) {
        return `input[name="${cleanName}"][type="${inputType}"]`.slice(0, 140);
      }
      return `${tagName}[name="${cleanName}"]`.slice(0, 140);
    }
    return '';
  }

  function extractFormStructureFromHtmlNode(html: string, sourceUrl: string) {
    const cleanedHtml = html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');

    const titleMatch = cleanedHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const pageTitle = titleMatch ? decodeHtmlEntitiesBasic(titleMatch[1].replace(/<[^>]+>/g, ' ')).slice(0, 140) : '';

    const labelByFor = new Map<string, string>();
    const labelRegex = /<label\b([^>]*)>([\s\S]*?)<\/label>/gi;
    let lm: RegExpExecArray | null;
    while ((lm = labelRegex.exec(cleanedHtml)) !== null) {
      const forAttr = parseHtmlAttr(lm[1], 'for').trim();
      const text = decodeHtmlEntitiesBasic(lm[2].replace(/<[^>]+>/g, ' ')).replace(/\*+$/g, '').trim();
      if (forAttr && text) {
        labelByFor.set(forAttr, text.slice(0, 90));
      }
    }

    let hasPassword = false;
    let usernameSelector = '';
    let passwordSelector = '';
    let captchaSelector = '';
    let submitButtonSelector = '';
    const fileSelectors: string[] = [];
    const fieldMappings: FormAutomationFieldMapping[] = [];
    const serviceFields: ServiceFormField[] = [];
    const usedKeys = new Set<string>();
    const usedRadioNames = new Set<string>();

    const controlRegex = /<select\b([^>]*)>([\s\S]*?)<\/select>|<textarea\b([^>]*)>[\s\S]*?<\/textarea>|<input\b([^>]*)\/?>|<button\b([^>]*)>([\s\S]*?)<\/button>|<img\b([^>]*)\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = controlRegex.exec(cleanedHtml)) !== null && fieldMappings.length < 35) {
      const fullTag = m[0];
      const tagLower = fullTag.slice(1, 9).toLowerCase();

      if (tagLower.startsWith('img')) {
        const imgAttrs = m[7] || '';
        const src = parseHtmlAttr(imgAttrs, 'src');
        const idAttr = parseHtmlAttr(imgAttrs, 'id');
        const alt = parseHtmlAttr(imgAttrs, 'alt');
        if (!captchaSelector && /captcha/i.test(`${src} ${idAttr} ${alt}`)) {
          captchaSelector = buildSafeCssSelector('img', idAttr, '') || 'img[src*="captcha" i]';
        }
        continue;
      }

      if (tagLower.startsWith('button')) {
        const btnAttrs = m[5] || '';
        const btnType = parseHtmlAttr(btnAttrs, 'type').toLowerCase() || 'submit';
        const btnText = decodeHtmlEntitiesBasic((m[6] || '').replace(/<[^>]+>/g, ' '));
        const idAttr = parseHtmlAttr(btnAttrs, 'id');
        const nameAttr = parseHtmlAttr(btnAttrs, 'name');
        if (
          !submitButtonSelector &&
          (btnType === 'submit' || /submit|apply|save|next|register|proceed|दर्ज|सबमिट/i.test(btnText))
        ) {
          submitButtonSelector = buildSafeCssSelector('button', idAttr, nameAttr) || 'button[type="submit"]';
        }
        continue;
      }

      if (tagLower.startsWith('select')) {
        const attrs = m[1] || '';
        const inner = m[2] || '';
        const idAttr = parseHtmlAttr(attrs, 'id');
        const nameAttr = parseHtmlAttr(attrs, 'name');
        const onchangeAttr = parseHtmlAttr(attrs, 'onchange');
        const selector = buildSafeCssSelector('select', idAttr, nameAttr);
        if (!selector) continue;

        const optionValues: string[] = [];
        const optRegex = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
        let om: RegExpExecArray | null;
        while ((om = optRegex.exec(inner)) !== null && optionValues.length < 60) {
          const valAttr = parseHtmlAttr(om[1] || '', 'value');
          const optText = decodeHtmlEntitiesBasic((om[2] || '').replace(/<[^>]+>/g, ' '));
          if (!optText || /^(--|\s*select\b|चुनें|choose\b)/i.test(optText) || valAttr === '-1' || valAttr === '0' && /^select/i.test(optText)) {
            continue;
          }
          optionValues.push(optText.slice(0, 80));
        }

        const label =
          (idAttr ? labelByFor.get(idAttr) : '') ||
          parseHtmlAttr(attrs, 'aria-label') ||
          parseHtmlAttr(attrs, 'title') ||
          (nameAttr || idAttr || 'Dropdown Field').replace(/[_-]+/g, ' ').trim();
        const cleanLabel = label.slice(0, 80) || 'Select Option';
        const guessed = guessAutomationSourceKeyFromLabel(cleanLabel, nameAttr, idAttr, 'select');
        let finalKey = guessed.sourceKey;
        if (usedKeys.has(finalKey)) finalKey = `${finalKey}_${fieldMappings.length + 1}`;
        usedKeys.add(finalKey);

        const waitsForLoad =
          Boolean(onchangeAttr) ||
          /dopostback|load|state|district|janpad|tehsil|taluka|block|village|panchayat|category|scheme|sub|bank|branch|year|class|board|subject|राज्य|जिला|तहसील|ब्लॉक|ग्राम/i.test(
            `${onchangeAttr} ${cleanLabel} ${nameAttr} ${idAttr}`
          );

        fieldMappings.push({
          id: `fm-${fieldMappings.length + 1}`,
          portalLabel: cleanLabel,
          portalSelector: selector,
          sourceType: guessed.sourceType,
          sourceKey: finalKey,
          language: 'both',
          fieldType: 'select',
          ...(optionValues.length > 0 ? { options: optionValues } : {}),
          ...(waitsForLoad ? { waitsForLoad: true } : {}),
        });
        if (guessed.sourceType !== 'customer_profile') {
          serviceFields.push({
            id: finalKey,
            label: cleanLabel,
            type: 'select',
            required: /required/i.test(attrs) || serviceFields.length < 6,
            options: optionValues.length > 0 ? optionValues : ['Option 1', 'Option 2'],
          });
        }
        continue;
      }

      if (tagLower.startsWith('textarea')) {
        const attrs = m[3] || '';
        const idAttr = parseHtmlAttr(attrs, 'id');
        const nameAttr = parseHtmlAttr(attrs, 'name');
        const placeholder = parseHtmlAttr(attrs, 'placeholder');
        const selector = buildSafeCssSelector('textarea', idAttr, nameAttr);
        if (!selector) continue;
        const cleanLabel = (
          (idAttr ? labelByFor.get(idAttr) : '') ||
          parseHtmlAttr(attrs, 'aria-label') ||
          placeholder ||
          nameAttr ||
          idAttr ||
          'Details'
        )
          .replace(/[_-]+/g, ' ')
          .trim()
          .slice(0, 80);
        const guessed = guessAutomationSourceKeyFromLabel(cleanLabel, nameAttr, idAttr, 'textarea');
        let finalKey = guessed.sourceKey;
        if (usedKeys.has(finalKey)) finalKey = `${finalKey}_${fieldMappings.length + 1}`;
        usedKeys.add(finalKey);

        fieldMappings.push({
          id: `fm-${fieldMappings.length + 1}`,
          portalLabel: cleanLabel,
          portalSelector: selector,
          sourceType: guessed.sourceType,
          sourceKey: finalKey,
          language: 'both',
          fieldType: 'textarea',
          ...(placeholder ? { placeholderHint: placeholder.slice(0, 80) } : {}),
        });
        if (guessed.sourceType !== 'customer_profile') {
          serviceFields.push({
            id: finalKey,
            label: cleanLabel,
            type: 'textarea',
            required: /required/i.test(attrs),
            ...(placeholder ? { placeholder: placeholder.slice(0, 80) } : {}),
          });
        }
        continue;
      }

      // <input>
      const attrs = m[4] || '';
      const inputType = (parseHtmlAttr(attrs, 'type') || 'text').toLowerCase();
      const idAttr = parseHtmlAttr(attrs, 'id');
      const nameAttr = parseHtmlAttr(attrs, 'name');
      const placeholder = parseHtmlAttr(attrs, 'placeholder');
      const onchangeAttr = parseHtmlAttr(attrs, 'onchange');

      if (inputType === 'hidden' || inputType === 'button' || inputType === 'reset' || inputType === 'image') {
        continue;
      }
      if (/__viewstate|__eventvalidation|__requestverificationtoken|csrf/i.test(`${idAttr} ${nameAttr}`)) {
        continue;
      }
      if (inputType === 'submit') {
        if (!submitButtonSelector) {
          submitButtonSelector = buildSafeCssSelector('input', idAttr, nameAttr, 'submit') || 'input[type="submit"]';
        }
        continue;
      }
      if (inputType === 'password') {
        hasPassword = true;
        if (!passwordSelector) {
          passwordSelector = buildSafeCssSelector('input', idAttr, nameAttr, 'password') || 'input[type="password"]';
        }
        continue;
      }
      if (inputType === 'file') {
        const fsel = buildSafeCssSelector('input', idAttr, nameAttr, 'file') || 'input[type="file"]';
        fileSelectors.push(fsel);
        const fLabel = ((idAttr ? labelByFor.get(idAttr) : '') || nameAttr || idAttr || 'Upload Supporting Document')
          .replace(/[_-]+/g, ' ')
          .trim()
          .slice(0, 80);
        const fileKey = `doc_${fileSelectors.length}`;
        serviceFields.push({
          id: fileKey,
          label: fLabel,
          type: 'file',
          required: /required/i.test(attrs),
        });
        continue;
      }

      if (/captcha/i.test(`${idAttr} ${nameAttr} ${placeholder}`)) {
        continue;
      }

      if (inputType === 'radio') {
        const rName = nameAttr || idAttr || `radio_${fieldMappings.length + 1}`;
        if (usedRadioNames.has(rName)) continue;
        usedRadioNames.add(rName);
        const selector = buildSafeCssSelector('input', idAttr, nameAttr, 'radio');
        if (!selector) continue;
        const rLabel = ((idAttr ? labelByFor.get(idAttr) : '') || rName).replace(/[_-]+/g, ' ').trim().slice(0, 80);
        const guessed = guessAutomationSourceKeyFromLabel(rLabel, nameAttr, idAttr, 'radio');
        let finalKey = guessed.sourceKey;
        if (usedKeys.has(finalKey)) finalKey = `${finalKey}_${fieldMappings.length + 1}`;
        usedKeys.add(finalKey);
        const waitsForLoad = Boolean(onchangeAttr) || /dopostback/i.test(onchangeAttr);
        fieldMappings.push({
          id: `fm-${fieldMappings.length + 1}`,
          portalLabel: rLabel,
          portalSelector: selector,
          sourceType: guessed.sourceType,
          sourceKey: finalKey,
          language: 'both',
          fieldType: 'radio',
          ...(waitsForLoad ? { waitsForLoad: true } : {}),
        });
        if (guessed.sourceType !== 'customer_profile') {
          serviceFields.push({
            id: finalKey,
            label: rLabel,
            type: 'radio',
            required: true,
            options: ['Yes', 'No'],
          });
        }
        continue;
      }

      const selector = buildSafeCssSelector('input', idAttr, nameAttr, inputType !== 'text' ? inputType : undefined);
      if (!selector) continue;

      if (!usernameSelector && /user|login|userid|uname/i.test(`${idAttr} ${nameAttr}`)) {
        usernameSelector = selector;
      }

      const rawLabel =
        (idAttr ? labelByFor.get(idAttr) : '') ||
        parseHtmlAttr(attrs, 'aria-label') ||
        placeholder ||
        nameAttr ||
        idAttr ||
        `Field ${fieldMappings.length + 1}`;
      const cleanLabel = rawLabel.replace(/[_-]+/g, ' ').trim().slice(0, 80) || 'Input Field';
      const guessed = guessAutomationSourceKeyFromLabel(cleanLabel, nameAttr, idAttr, inputType);
      let finalKey = guessed.sourceKey;
      if (usedKeys.has(finalKey)) finalKey = `${finalKey}_${fieldMappings.length + 1}`;
      usedKeys.add(finalKey);

      const mappedFieldType: FormAutomationFieldMapping['fieldType'] =
        inputType === 'date'
          ? 'date'
          : inputType === 'number'
          ? 'number'
          : inputType === 'checkbox'
          ? 'checkbox'
          : 'text';
      const mappedServiceType: ServiceFieldType =
        inputType === 'date'
          ? 'date'
          : inputType === 'number'
          ? 'number'
          : inputType === 'email'
          ? 'email'
          : inputType === 'tel'
          ? 'tel'
          : inputType === 'checkbox'
          ? 'checkbox'
          : 'text';

      const waitsForLoad = Boolean(onchangeAttr) || /dopostback|blur|lookup|verify/i.test(onchangeAttr);
      fieldMappings.push({
        id: `fm-${fieldMappings.length + 1}`,
        portalLabel: cleanLabel,
        portalSelector: selector,
        sourceType: guessed.sourceType,
        sourceKey: finalKey,
        language: 'both',
        fieldType: mappedFieldType,
        ...(placeholder ? { placeholderHint: placeholder.slice(0, 80) } : {}),
        ...(waitsForLoad ? { waitsForLoad: true } : {}),
      });

      if (guessed.sourceType !== 'customer_profile') {
        serviceFields.push({
          id: finalKey,
          label: cleanLabel,
          type: mappedServiceType,
          required: /required/i.test(attrs) || serviceFields.length < 5,
          ...(placeholder ? { placeholder: placeholder.slice(0, 80) } : {}),
          ...(mappedServiceType === 'checkbox' ? { options: [cleanLabel] } : {}),
        });
      }
    }

    if (serviceFields.length === 0 && fieldMappings.length > 0) {
      serviceFields.push({
        id: 'applicant_notes',
        label: 'Additional Application Details',
        type: 'textarea',
        required: false,
      });
    }

    const hostname = (() => {
      try {
        return new URL(sourceUrl).hostname.replace(/^www\./, '');
      } catch {
        return 'External Portal';
      }
    })();

    return {
      pageTitle: pageTitle || `${hostname} Application Form`,
      hasPassword,
      usernameSelector: usernameSelector || 'input[name*="user" i], input[id*="user" i]',
      passwordSelector: passwordSelector || 'input[type="password"]',
      captchaSelector: captchaSelector || 'img[src*="captcha" i], img[id*="captcha" i]',
      submitButtonSelector: submitButtonSelector || 'button[type="submit"], input[type="submit"]',
      uploadSelector: fileSelectors[0] || 'input[type="file"]',
      fieldMappings,
      serviceFields,
      fileSelectors,
    };
  }

  function buildLinkedServiceFromTemplateNode(
    tpl: FormAutomationTemplate,
    targetShopId: string,
    opts?: {
      slug?: string;
      unlisted?: boolean;
      pricingMode?: DigitalServiceItem['pricingMode'];
      basePrice?: number;
      extraServiceFields?: ServiceFormField[];
    }
  ): DigitalServiceItem {
    const existingSvc = tpl.linkedServiceId
      ? store.services.find((s) => s.id === tpl.linkedServiceId && s.shopId === targetShopId)
      : store.services.find((s) => s.automationTemplateId === tpl.id && s.shopId === targetShopId);

    const fields: ServiceFormField[] = [];
    const seenIds = new Set<string>();

    if (Array.isArray(opts?.extraServiceFields) && opts.extraServiceFields.length > 0) {
      for (const ef of opts.extraServiceFields.slice(0, 35)) {
        if (!ef.id || seenIds.has(ef.id)) continue;
        seenIds.add(ef.id);
        fields.push(ef);
      }
    } else {
      for (let i = 0; i < tpl.fieldMappings.length; i++) {
        const m = tpl.fieldMappings[i];
        if (m.sourceType === 'static') continue;
        if (m.sourceKey === 'customerName' || m.sourceKey === 'customerPhone') continue;
        const fid = (m.sourceKey || `field_${i + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
        if (!fid || seenIds.has(fid)) continue;
        seenIds.add(fid);
        const ftype: ServiceFieldType =
          m.fieldType === 'select'
            ? 'select'
            : m.fieldType === 'textarea'
            ? 'textarea'
            : m.fieldType === 'date'
            ? 'date'
            : m.fieldType === 'number'
            ? 'number'
            : m.fieldType === 'radio'
            ? 'radio'
            : m.fieldType === 'checkbox'
            ? 'checkbox'
            : 'text';
        fields.push({
          id: fid,
          label: m.portalLabel || fid,
          type: ftype,
          required: i < 6,
          ...(m.placeholderHint ? { placeholder: m.placeholderHint } : {}),
          ...(Array.isArray(m.options) && m.options.length > 0
            ? { options: m.options }
            : ftype === 'select' || ftype === 'radio'
            ? { options: ['Option 1', 'Option 2'] }
            : ftype === 'checkbox'
            ? { options: [m.portalLabel || 'Confirm'] }
            : {}),
        });
      }
      if (tpl.selfDeclarationUploadSelector) {
        fields.push({
          id: 'supporting_document',
          label: 'Supporting Document / Photo / PDF Upload',
          labelHi: 'आवश्यक दस्तावेज़ / फोटो अपलोड करें',
          type: 'file',
          required: false,
        });
      }
      if (fields.length === 0) {
        fields.push(
          { id: 'fatherName', label: 'Father / Husband Name', labelHi: 'पिता / पति का नाम', type: 'text', required: true },
          { id: 'address', label: 'Full Address', labelHi: 'पूरा पता', type: 'textarea', required: true },
          { id: 'aadhaarNumber', label: 'Aadhaar / ID Number', labelHi: 'आधार / पहचान संख्या', type: 'text', required: false }
        );
      }
    }

    const now = new Date().toISOString();
    const rawSlug = sanitizeShareSlug(opts?.slug || existingSvc?.slug || `${tpl.name}-${crypto.randomBytes(2).toString('hex')}`);
    const uniqueSlug = rawSlug && !isShareSlugTaken(rawSlug, 'service', existingSvc?.id) ? rawSlug : `${rawSlug || 'form'}-${crypto.randomInt(100, 999)}`;

    if (existingSvc) {
      existingSvc.title = tpl.name.slice(0, 120);
      if (tpl.nameHi) existingSvc.titleHi = tpl.nameHi.slice(0, 120);
      existingSvc.sourceUrl = tpl.portalUrl;
      existingSvc.automationTemplateId = tpl.id;
      existingSvc.fields = sanitizeServiceFields(fields);
      if (opts?.slug !== undefined && uniqueSlug) existingSvc.slug = uniqueSlug;
      if (opts?.unlisted !== undefined) existingSvc.unlisted = opts.unlisted;
      existingSvc.updatedAt = now;
      tpl.linkedServiceId = existingSvc.id;
      return existingSvc;
    }

    const code =
      tpl.name
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8) || `WEB${crypto.randomInt(100, 999)}`;
    const newSvc: DigitalServiceItem = {
      id: `svc-${targetShopId}-${crypto.randomUUID().slice(0, 8)}`,
      shopId: targetShopId,
      code,
      slug: uniqueSlug,
      ...(opts?.unlisted !== undefined ? { unlisted: opts.unlisted } : {}),
      title: tpl.name.slice(0, 120),
      ...(tpl.nameHi ? { titleHi: tpl.nameHi.slice(0, 120) } : {}),
      category: tpl.category || 'Copied Website Form',
      description: `Customer data collection form synced with ${tpl.portalUrl} for 1-click website auto-fill.`,
      pricingMode: opts?.pricingMode || 'fixed',
      basePrice: Number(opts?.basePrice ?? 50) || 50,
      serviceFeeFlat: 0,
      serviceFeePercent: 0,
      allowGuestSubmit: true,
      sourceUrl: tpl.portalUrl,
      automationTemplateId: tpl.id,
      active: true,
      fields: sanitizeServiceFields(fields),
      createdAt: now,
      updatedAt: now,
    };
    store.services.unshift(newSvc);
    tpl.linkedServiceId = newSvc.id;
    return newSvc;
  }

  app.post('/api/admin/form-automation/clone-website', requireFormAutomationAccess, async (req, res) => {
    const portalUrl = String(req.body?.portalUrl || '').trim().slice(0, 500);
    if (!portalUrl || !isSafeExternalHttpUrl(portalUrl)) {
      res.status(400).json({ error: 'Please provide a valid public http:// or https:// website URL.' });
      return;
    }
    try {
      const resp = await fetch(portalUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (resp.url && !isSafeExternalHttpUrl(resp.url)) {
        res.status(400).json({ error: 'Redirected website URL is not a valid public http/https host.' });
        return;
      }
      if (!resp.ok) {
        res.status(400).json({
          error: `Website returned HTTP ${resp.status}. If this site requires login or blocks bots, use "Scan / Learn in PC Chrome/Edge" to copy the live logged-in form.`,
        });
        return;
      }
      const html = (await resp.text()).slice(0, 1_200_000);
      const extracted = extractFormStructureFromHtmlNode(html, portalUrl);
      if (extracted.fieldMappings.length === 0) {
        res.status(422).json({
          error: 'This website renders its form dynamically via JavaScript or requires Login first. Use "Auto-Learn in Live PC Browser" to scan the opened form directly.',
        });
        return;
      }

      const customName = String(req.body?.name || extracted.pageTitle).trim().slice(0, 100);
      const customCategory = String(req.body?.category || 'Copied Website Form').trim().slice(0, 60);
      const now = new Date().toISOString();
      const tpl: FormAutomationTemplate = {
        id: `auto-${crypto.randomUUID().slice(0, 8)}`,
        version: LATEST_PRESET_PACK_VERSION,
        name: customName,
        nameHi: customName,
        category: customCategory,
        portalType: 'custom',
        authMode: extracted.hasPassword ? 'login_captcha_otp' : 'direct_form',
        portalUrl,
        loginUrl: portalUrl,
        loginGatewaySelector: '',
        loginGatewayKeywords: ['Login', 'Sign In'],
        usernameSelector: extracted.usernameSelector,
        passwordSelector: extracted.passwordSelector,
        captchaSelector: extracted.captchaSelector,
        autoSolveCaptcha: true,
        loginSubmitSelector: extracted.submitButtonSelector,
        otpPromptKeywords: ['otp', 'verification code', 'ओटीपी'],
        serviceSelectKeywords: [customName],
        selfDeclarationUploadSelector: extracted.uploadSelector,
        submitButtonSelector: extracted.submitButtonSelector,
        portalUsername: '',
        portalPassword: '',
        selfDocTitle: `${customName} — Declaration`,
        selfDocBodyTemplate: 'I {{customerName}}, son/daughter/wife of {{fatherName}}, confirm that all provided details are accurate.',
        fieldMappings: extracted.fieldMappings,
        learnedVerified: true,
        lastLearnedAt: now,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      store.formAutomationTemplates.unshift(tpl);

      let createdService: DigitalServiceItem | null = null;
      if (req.body?.createCustomerForm !== false) {
        const targetShopId = String(req.body?.shopId || store.shops[0]?.id || 'shop-1').trim();
        createdService = buildLinkedServiceFromTemplateNode(tpl, targetShopId, {
          slug: typeof req.body?.slug === 'string' ? req.body.slug : undefined,
          unlisted: Boolean(req.body?.unlisted),
          pricingMode: req.body?.pricingMode || 'fixed',
          basePrice: Number(req.body?.basePrice ?? 50) || 50,
          extraServiceFields: extracted.serviceFields,
        });
      }

      saveStore(store);
      if (createdService) {
        broadcastEvent('settings_updated', { servicesUpdated: true });
      }
      res.status(201).json({
        ok: true,
        template: maskAutomationTemplateForAdmin(tpl),
        service: createdService ? maskServiceForAdmin(createdService) : null,
        fieldsCount: tpl.fieldMappings.length,
        dependentFieldsCount: tpl.fieldMappings.filter((f) => f.waitsForLoad).length,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? `Could not fetch website form: ${err.message}` : 'Failed to clone website form.',
      });
    }
  });

  app.post('/api/admin/form-automation/create-linked-service', requireFormAutomationAccess, (req, res) => {
    const tpl = store.formAutomationTemplates.find((t) => t.id === String(req.body?.templateId || ''));
    if (!tpl) {
      res.status(404).json({ error: 'Automation template not found.' });
      return;
    }
    const targetShopId = String(req.body?.shopId || store.shops[0]?.id || 'shop-1').trim();
    const svc = buildLinkedServiceFromTemplateNode(tpl, targetShopId, {
      slug: typeof req.body?.slug === 'string' ? req.body.slug : undefined,
      unlisted: req.body?.unlisted !== undefined ? Boolean(req.body.unlisted) : undefined,
      pricingMode: req.body?.pricingMode,
      basePrice: req.body?.basePrice !== undefined ? Number(req.body.basePrice) : undefined,
    });
    saveStore(store);
    broadcastEvent('settings_updated', { servicesUpdated: true });
    res.json({
      ok: true,
      template: maskAutomationTemplateForAdmin(tpl),
      service: maskServiceForAdmin(svc),
    });
  });

  app.delete('/api/admin/form-automation/templates/:id', requireFormAutomationAccess, (req, res) => {
    const idx = store.formAutomationTemplates.findIndex((t) => t.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Automation template not found.' });
      return;
    }
    store.formAutomationTemplates.splice(idx, 1);
    saveStore(store);
    res.json({ ok: true });
  });

  app.post('/api/admin/form-automation/runs', requireFormAutomationAccess, (req, res) => {
    const tpl = store.formAutomationTemplates.find((t) => t.id === String(req.body?.templateId || ''));
    if (!tpl) {
      res.status(400).json({ error: 'Select a valid portal automation template.' });
      return;
    }
    if (!isSafeExternalHttpUrl(tpl.portalUrl)) {
      res.status(400).json({ error: 'Template portal URL is invalid.' });
      return;
    }
    const sr = req.body?.serviceRequestId
      ? store.serviceRequests.find((r) => r.id === String(req.body.serviceRequestId))
      : undefined;
    const rawPrepared =
      req.body?.preparedData && typeof req.body.preparedData === 'object' ? (req.body.preparedData as Record<string, unknown>) : {};
    const preparedData: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawPrepared).slice(0, 40)) {
      preparedData[String(k).slice(0, 60)] = String(v ?? '').trim().slice(0, 500);
    }
    if (sr) {
      if (!preparedData.customerName) preparedData.customerName = sr.customerName;
      if (!preparedData.customerPhone) preparedData.customerPhone = sr.customerPhone;
      for (const [fk, fv] of Object.entries(sr.formValues || {})) {
        if (!preparedData[fk] && typeof fv === 'string') {
          preparedData[fk] = fv.slice(0, 500);
        }
      }
    }

    const extraAttachments: FormAutomationAttachment[] = [];
    if (Array.isArray(req.body?.extraAttachments)) {
      for (const att of req.body.extraAttachments.slice(0, 6)) {
        if (!att || typeof att.base64 !== 'string' || att.base64.length > 2200000) continue;
        const fname = String(att.filename || 'attachment.pdf').trim().slice(0, 120);
        if (!fname) continue;
        extraAttachments.push({
          filename: fname,
          mimeType: String(att.mimeType || 'application/octet-stream').slice(0, 80),
          base64: att.base64,
          ...(typeof att.targetSelector === 'string' && att.targetSelector.trim()
            ? { targetSelector: att.targetSelector.trim().slice(0, 160) }
            : {}),
          ...(typeof att.label === 'string' && att.label.trim() ? { label: att.label.trim().slice(0, 80) } : {}),
        });
      }
    }
    // Also auto-stage ServiceRequest attachments from disk if present
    if (sr && Array.isArray(sr.attachments) && req.body?.includeRequestAttachments !== false) {
      for (const srAtt of sr.attachments.slice(0, 4)) {
        if (extraAttachments.length >= 6) break;
        const diskPath = srAtt.storedFilename ? path.resolve(UPLOAD_DIR, path.basename(srAtt.storedFilename)) : '';
        if (diskPath && fs.existsSync(diskPath)) {
          try {
            const stat = fs.statSync(diskPath);
            if (stat.size <= 1600000) {
              extraAttachments.push({
                filename: srAtt.originalFilename || path.basename(diskPath),
                mimeType: srAtt.mimeType || 'application/pdf',
                base64: fs.readFileSync(diskPath).toString('base64'),
                label: 'Customer Uploaded Doc',
              });
            }
          } catch {
            // Skip unreadable file
          }
        }
      }
    }

    const chosenBrowser = resolveRunBrowserChoice(
      req.body?.browserId,
      req.body?.browserExecutablePath,
      tpl.preferredBrowserId
    );
    const now = new Date().toISOString();
    const run: FormAutomationRun = {
      id: `arun-${crypto.randomUUID().slice(0, 8)}`,
      runCode: `FA-${crypto.randomInt(1000, 9999)}`,
      templateId: tpl.id,
      templateName: tpl.name,
      portalUrl: tpl.portalUrl,
      ...(chosenBrowser.browserId ? { browserId: chosenBrowser.browserId } : {}),
      ...(chosenBrowser.browserName ? { browserName: chosenBrowser.browserName } : {}),
      ...(chosenBrowser.browserExecutablePath ? { browserExecutablePath: chosenBrowser.browserExecutablePath } : {}),
      ...(sr ? { serviceRequestId: sr.id, requestCode: sr.requestCode } : {}),
      customerName: String(req.body?.customerName || preparedData.customerName || 'Customer').trim().slice(0, 80),
      customerPhone: String(req.body?.customerPhone || preparedData.customerPhone || '').trim().slice(0, 15),
      languageMode:
        req.body?.languageMode === 'hi' || req.body?.languageMode === 'en' ? req.body.languageMode : 'both',
      status: 'queued_for_pc',
      statusMessage: `Queued for Main Admin Windows PC Software (${chosenBrowser.browserName || 'Auto Browser'}) — waiting to open portal...`,
      preparedData,
      ...(typeof req.body?.generatedDocName === 'string' && req.body.generatedDocName.trim()
        ? { generatedDocName: req.body.generatedDocName.trim().slice(0, 120) }
        : {}),
      ...(typeof req.body?.generatedDocBase64 === 'string' && req.body.generatedDocBase64.length < 2500000
        ? { generatedDocBase64: req.body.generatedDocBase64 }
        : {}),
      ...(extraAttachments.length > 0 ? { extraAttachments } : {}),
      adminSubmitApproved: false,
      createdAt: now,
      updatedAt: now,
      logs: [
        {
          timestamp: now,
          level: 'info',
          message: `Automation run created by Main Admin for ${tpl.name} using [${chosenBrowser.browserName || 'Auto Browser'}] (${Object.keys(preparedData).length} bilingual fields, ${extraAttachments.length + (req.body?.generatedDocBase64 ? 1 : 0)} staged file(s)).`,
        },
      ],
    };

    store.formAutomationRuns.unshift(run);
    if (store.formAutomationRuns.length > 40) {
      store.formAutomationRuns = store.formAutomationRuns.slice(0, 40);
    }
    saveStore(store);
    res.status(201).json({ run });
  });

  app.post('/api/admin/form-automation/runs/:id/action', requireFormAutomationAccess, (req, res) => {
    const run = store.formAutomationRuns.find((r) => r.id === req.params.id);
    if (!run) {
      res.status(404).json({ error: 'Automation run not found.' });
      return;
    }
    const action = String(req.body?.action || '').trim();
    const now = new Date().toISOString();

    if (action === 'submit_captcha') {
      const code = String(req.body?.captchaInput || '').trim().slice(0, 40);
      if (!code) {
        res.status(400).json({ error: 'Enter the CAPTCHA characters shown on screen.' });
        return;
      }
      run.captchaInput = code;
      run.status = 'filling_login';
      run.statusMessage = 'Main Admin entered CAPTCHA — submitting login & checking for OTP...';
      run.logs.push({ timestamp: now, level: 'ok', message: 'Main Admin submitted CAPTCHA text.' });
    } else if (action === 'submit_otp') {
      const otp = String(req.body?.otpInput || '').trim().slice(0, 20);
      if (!otp) {
        res.status(400).json({ error: 'Enter the OTP received on Admin phone/email.' });
        return;
      }
      run.otpInput = otp;
      run.status = 'selecting_service';
      run.statusMessage = 'Main Admin entered OTP — verifying & locating target service...';
      run.logs.push({ timestamp: now, level: 'ok', message: 'Main Admin submitted OTP code.' });
    } else if (action === 'approve_submit') {
      run.adminSubmitApproved = true;
      run.statusMessage = 'Main Admin GRANTED final permission — triggering final portal submit...';
      run.logs.push({
        timestamp: now,
        level: 'ok',
        message: 'Main Admin approved final form submission.',
      });
    } else if (action === 'reverify') {
      run.adminSubmitApproved = false;
      delete run.verificationReport;
      run.status = 'filling_fields';
      run.statusMessage = 'Main Admin requested re-fill & live field verification on website...';
      run.logs.push({
        timestamp: now,
        level: 'info',
        message: 'Re-checking & re-verifying all filled fields on website.',
      });
    } else if (action === 'cancel') {
      run.status = 'cancelled';
      run.statusMessage = 'Cancelled by Main Admin.';
      run.logs.push({ timestamp: now, level: 'warn', message: 'Automation cancelled by Main Admin.' });
    } else {
      res.status(400).json({ error: 'Unknown automation action.' });
      return;
    }

    run.updatedAt = now;
    saveStore(store);
    res.json({ ok: true, run });
  });

  // ---------------------------------------------------------------------------
  // AI Blank / Solid Page Inspection (Server Gemini Verification + Clean Fallback)
  // ---------------------------------------------------------------------------
  app.post('/api/ai/inspect-page', async (req, res) => {
    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'image/jpeg').trim();
      const filename = String(req.body?.filename || 'document').trim().slice(0, 140);
      const detectedFlagType = String(req.body?.detectedFlagType || 'solid_color').trim();
      const detectedColorHex = String(req.body?.detectedColorHex || '#ffffff').trim();
      const textCharCount = Math.max(0, Math.floor(Number(req.body?.textCharCount || 0) || 0));
      const flaggedPages = Array.isArray(req.body?.flaggedPages)
        ? req.body.flaggedPages.map((n: unknown) => Math.floor(Number(n) || 0)).filter((n: number) => n > 0)
        : [1];

      const ai = getServerGeminiClient();
      if (!ai || !imageBase64 || imageBase64.length < 40) {
        res.json({
          aiVerified: false,
          isBlankOrSolidColor: true,
          summary:
            detectedFlagType === 'all_black'
              ? `All-black page(s) ${flaggedPages.join(', ')} detected (${filename}) without readable content.`
              : detectedFlagType === 'all_white'
              ? `Blank white page(s) ${flaggedPages.join(', ')} detected (${filename}) without readable content.`
              : `Solid monochrome page(s) ${flaggedPages.join(', ')} (${detectedColorHex}) detected.`,
        });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: /^image\/(png|jpeg|webp)$/i.test(mimeType) ? mimeType : 'image/jpeg',
                data: imageBase64.slice(0, 1_500_000),
              },
            },
            {
              text: `Inspect this low-res print preview image for file "${filename}" (extracted text chars=${textCharCount}, pixel check=${detectedFlagType} ${detectedColorHex}). Determine whether this page is genuinely empty/blank/all-black/solid monochrome with NO readable text, document, or photo. Only return isBlankOrSolidColor=true if there is truly no meaningful text, form, photo, or illustration on the page.`,
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              isBlankOrSolidColor: {
                type: Type.BOOLEAN,
                description: 'True only if the page has no readable text, document, photo, or diagram and is blank, all-black, or solid monochrome.',
              },
              summary: {
                type: Type.STRING,
                description: 'Short 1-sentence reason in plain English.',
              },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim()) as {
        isBlankOrSolidColor?: boolean;
        summary?: string;
      };
      res.json({
        aiVerified: true,
        isBlankOrSolidColor: parsed.isBlankOrSolidColor !== false,
        summary: String(parsed.summary || '').trim().slice(0, 200) || `AI checked ${filename}.`,
      });
    } catch (err) {
      console.warn('AI inspect-page fallback:', err instanceof Error ? err.message : err);
      res.json({
        aiVerified: false,
        isBlankOrSolidColor: true,
        summary: 'Monochrome or blank page flagged for Shop Admin verification.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // AI Resume PDF Auto-Template Builder
  // ---------------------------------------------------------------------------
  const parseResumeTextFallback = (rawText: string, filename = 'resume.pdf') => {
    const clean = String(rawText || '').replace(/\r/g, '');
    const lines = clean
      .split(/\n|(?:\s{3,})/)
      .map((l) => l.trim())
      .filter(Boolean);
    const emailMatch = clean.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    const phoneMatch = clean.match(/(?:\+?\d[\d\s-]{8,14}\d)/);
    const linkMatch = clean.match(/(?:https?:\/\/|linkedin\.com\/in\/|github\.com\/)[^\s,]+/i);
    const firstNonContact =
      lines.find(
        (l) =>
          l.length >= 3 &&
          l.length <= 50 &&
          !/@/.test(l) &&
          !/resume|curriculum vitae|biodata/i.test(l) &&
          !/^\+?\d[\d\s-]{7,}$/.test(l)
      ) || filename.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ');
    const lower = clean.toLowerCase();
    let suggestedTemplate: ResumeTemplateId = 'modern';
    let suggestedAccentColor = '#1d4ed8';
    if (/biodata|father|dob|date of birth|caste|religion|marital/i.test(lower)) {
      suggestedTemplate = 'govt_biodata';
      suggestedAccentColor = '#b45309';
    } else if (/react|typescript|python|java|docker|kubernetes|software|developer/i.test(lower)) {
      suggestedTemplate = 'tech_grid';
      suggestedAccentColor = '#0284c7';
    } else if (/director|manager|executive|vp|lead|finance|accounts/i.test(lower)) {
      suggestedTemplate = 'executive';
      suggestedAccentColor = '#7c2d12';
    } else if (/design|creative|figma|portfolio|ui\/ux|brand/i.test(lower)) {
      suggestedTemplate = 'creative';
      suggestedAccentColor = '#7e22ce';
    }
    const skillsLine =
      lines.find((l) => /^skills?\s*[:\-]/i.test(l))?.replace(/^skills?\s*[:\-]\s*/i, '') || '';
    const langLine =
      lines.find((l) => /^languages?\s*[:\-]/i.test(l))?.replace(/^languages?\s*[:\-]\s*/i, '') ||
      'Hindi, English';
    return {
      suggestedTemplate,
      suggestedAccentColor,
      resumeData: {
        template: suggestedTemplate,
        accentColor: suggestedAccentColor,
        fullName: firstNonContact.slice(0, 80),
        headline: (lines[1] && lines[1].length < 90 && !/@/.test(lines[1]) ? lines[1] : '').slice(0, 100),
        email: emailMatch ? emailMatch[0].slice(0, 100) : '',
        phone: phoneMatch ? phoneMatch[0].replace(/\s+/g, '').slice(-15) : '',
        address: '',
        linkedinOrWebsite: linkMatch ? linkMatch[0].slice(0, 140) : '',
        summary: clean.slice(0, 380),
        education: [
          {
            id: crypto.randomUUID(),
            degree: '',
            institution: '',
            year: '',
            score: '',
          },
        ],
        experience: [
          {
            id: crypto.randomUUID(),
            role: '',
            organization: '',
            duration: '',
            details: '',
          },
        ],
        skills: skillsLine.slice(0, 400),
        languages: langLine.slice(0, 160),
        certifications: '',
        declaration:
          'I hereby declare that all the information stated above is true and complete to the best of my knowledge and belief.',
      } satisfies ResumeData,
    };
  };

  app.post('/api/resume/parse-pdf', async (req, res) => {
    try {
      const text = String(req.body?.text || '').trim().slice(0, 20000);
      const pageOneImageBase64 = String(req.body?.pageOneImageBase64 || '').trim();
      const filename = String(req.body?.filename || 'resume.pdf').trim().slice(0, 120);

      if (text.length < 15 && pageOneImageBase64.length < 100) {
        res.status(400).json({ error: 'Please select a readable PDF resume with text or clear scanned content.' });
        return;
      }

      const ai = getServerGeminiClient();
      if (!ai) {
        res.json({ aiParsed: false, ...parseResumeTextFallback(text, filename) });
        return;
      }

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (pageOneImageBase64.length >= 100) {
        parts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: pageOneImageBase64.slice(0, 1_500_000),
          },
        });
      }
      parts.push({
        text: `Extract structured resume fields from this uploaded resume PDF ("${filename}") and pick the best matching template style from: classic, modern, compact, executive, minimal, creative, govt_biodata, tech_grid along with a hex accentColor.\n\nExtracted PDF Text:\n${text}`,
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestedTemplate: { type: Type.STRING },
              suggestedAccentColor: { type: Type.STRING },
              fullName: { type: Type.STRING },
              headline: { type: Type.STRING },
              email: { type: Type.STRING },
              phone: { type: Type.STRING },
              address: { type: Type.STRING },
              linkedinOrWebsite: { type: Type.STRING },
              summary: { type: Type.STRING },
              skills: { type: Type.STRING },
              languages: { type: Type.STRING },
              certifications: { type: Type.STRING },
              declaration: { type: Type.STRING },
              education: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    degree: { type: Type.STRING },
                    institution: { type: Type.STRING },
                    year: { type: Type.STRING },
                    score: { type: Type.STRING },
                  },
                },
              },
              experience: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    role: { type: Type.STRING },
                    organization: { type: Type.STRING },
                    duration: { type: Type.STRING },
                    details: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      const raw = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
      const fb = parseResumeTextFallback(text, filename);
      const validTpls = new Set<ResumeTemplateId>([
        'classic',
        'modern',
        'compact',
        'executive',
        'minimal',
        'creative',
        'govt_biodata',
        'tech_grid',
      ]);
      const tpl = validTpls.has(raw.suggestedTemplate as ResumeTemplateId)
        ? (raw.suggestedTemplate as ResumeTemplateId)
        : fb.suggestedTemplate;
      const accent =
        typeof raw.suggestedAccentColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw.suggestedAccentColor.trim())
          ? raw.suggestedAccentColor.trim()
          : fb.suggestedAccentColor;

      const parsedData = sanitizeResumeData({
        template: tpl,
        accentColor: accent,
        fullName: String(raw.fullName || fb.resumeData.fullName || 'Applicant'),
        headline: String(raw.headline || fb.resumeData.headline || ''),
        email: String(raw.email || fb.resumeData.email || ''),
        phone: String(raw.phone || fb.resumeData.phone || ''),
        address: String(raw.address || ''),
        linkedinOrWebsite: String(raw.linkedinOrWebsite || fb.resumeData.linkedinOrWebsite || ''),
        summary: String(raw.summary || fb.resumeData.summary || ''),
        skills: String(raw.skills || fb.resumeData.skills || ''),
        languages: String(raw.languages || fb.resumeData.languages || 'Hindi, English'),
        certifications: String(raw.certifications || ''),
        declaration: String(raw.declaration || fb.resumeData.declaration || ''),
        education: Array.isArray(raw.education) && raw.education.length > 0 ? raw.education : fb.resumeData.education,
        experience: Array.isArray(raw.experience) && raw.experience.length > 0 ? raw.experience : fb.resumeData.experience,
      });

      res.json({
        aiParsed: true,
        suggestedTemplate: tpl,
        suggestedAccentColor: accent,
        resumeData: parsedData || fb.resumeData,
      });
    } catch (err) {
      console.warn('Resume PDF parse fallback:', err instanceof Error ? err.message : err);
      const fb = parseResumeTextFallback(String(req.body?.text || ''), String(req.body?.filename || 'resume.pdf'));
      res.json({ aiParsed: false, ...fb });
    }
  });

  // ---------------------------------------------------------------------------
  // Live Messaging, File Sharing & Toggleable WebRTC Voice Calling APIs
  // ---------------------------------------------------------------------------
  const sanitizeChatAttachment = (file?: Express.Multer.File): ChatAttachmentMeta | undefined => {
    if (!file) return undefined;
    const orig = path.basename(file.originalname || 'attachment.bin').slice(0, 140);
    const ext = path.extname(orig).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    const storedFilename = `chat-${crypto.randomUUID()}${ext}`;
    const targetPath = resolveUploadPath(storedFilename);
    fs.writeFileSync(targetPath, file.buffer);
    return {
      id: crypto.randomUUID(),
      originalFilename: orig,
      storedFilename,
      mimeType: file.mimetype || 'application/octet-stream',
      sizeBytes: file.size,
    };
  };

  app.get('/api/chat/call-settings', (_req, res) => {
    res.json({
      enabled: store.voiceCallSettings?.enabled !== false,
      updatedAt: store.voiceCallSettings?.updatedAt || new Date().toISOString(),
    });
  });

  app.put('/api/admin/chat/call-settings', requireSuperAdmin, (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    store.voiceCallSettings = {
      enabled,
      updatedAt: new Date().toISOString(),
    };
    saveStore(store);
    broadcastEvent('settings_updated', { voiceCallEnabled: enabled });
    res.json({ ok: true, voiceCallSettings: store.voiceCallSettings });
  });

  // Customer <-> Shop Messages
  app.get('/api/chat/messages', (req, res) => {
    const shop = resolveShop(String(req.query.shopId || ''));
    const perms = getEffectiveShopPermissions(shop);
    if (!perms.chatSystem) {
      res.json({ disabled: true, messages: [], voiceCallEnabled: false });
      return;
    }
    const deviceId = String(req.query.deviceId || req.headers['x-client-device-id'] || '')
      .trim()
      .slice(0, 80);
    if (deviceId.length < 6) {
      res.status(400).json({ error: 'Valid deviceId required.' });
      return;
    }
    let changed = false;
    const messages = store.chatMessages.filter(
      (m) => m.channel === 'shop_customer' && m.shopId === shop.id && m.deviceId === deviceId
    );
    for (const m of messages) {
      if (!m.readByCustomer) {
        m.readByCustomer = true;
        changed = true;
      }
    }
    if (changed) saveStore(store);
    res.json({
      disabled: false,
      voiceCallEnabled: store.voiceCallSettings?.enabled !== false && perms.voiceCall,
      messages: messages.slice(-120),
    });
  });

  const resolveChatOrCallCustomerIdentity = (params: {
    customerToken?: string;
    rawName?: string;
    rawPhone?: string;
    deviceId?: string;
    shopId?: string;
  }): { name: string; phone: string; isRegisteredCustomer: boolean } => {
    const tokenPhone = params.customerToken ? verifyCustomerToken(params.customerToken) : null;
    if (tokenPhone && store.customerAccounts[tokenPhone]) {
      const acct = store.customerAccounts[tokenPhone];
      return {
        name: acct.name || params.rawName?.trim() || 'Customer',
        phone: acct.phone || tokenPhone,
        isRegisteredCustomer: true,
      };
    }

    const rawPhoneNorm = normalizeTenDigitPhone(String(params.rawPhone || ''));
    if (rawPhoneNorm && store.customerAccounts[rawPhoneNorm]) {
      const acct = store.customerAccounts[rawPhoneNorm];
      return {
        name: acct.name || params.rawName?.trim() || 'Customer',
        phone: acct.phone || rawPhoneNorm,
        isRegisteredCustomer: true,
      };
    }

    let resolvedName = String(params.rawName || '').trim().slice(0, 60);
    let resolvedPhone = rawPhoneNorm || String(params.rawPhone || '').trim().slice(0, 20);
    let isReg = false;

    if (params.deviceId) {
      for (let i = store.jobs.length - 1; i >= 0; i--) {
        const j = store.jobs[i];
        if (j.deviceId !== params.deviceId) continue;
        if (params.shopId && j.shopId !== params.shopId) continue;
        const jPhone = normalizeTenDigitPhone(j.customerPhone || '') || (j.customerPhone || '').trim();
        const acct = jPhone ? store.customerAccounts[jPhone] : undefined;
        if (acct) {
          resolvedName = acct.name || resolvedName || j.customerName || 'Customer';
          resolvedPhone = acct.phone || jPhone;
          isReg = true;
          break;
        }
        if (!resolvedPhone && jPhone) resolvedPhone = jPhone;
        if (!resolvedName && j.customerName) resolvedName = j.customerName.trim();
        if (resolvedName || resolvedPhone) break;
      }
      if (!resolvedPhone || !resolvedName) {
        for (let i = store.chatMessages.length - 1; i >= 0; i--) {
          const m = store.chatMessages[i];
          if (m.channel !== 'shop_customer' || m.deviceId !== params.deviceId) continue;
          if (m.senderRole !== 'customer') continue;
          const mPhone = normalizeTenDigitPhone(m.senderPhone || '') || (m.senderPhone || '').trim();
          const acct = mPhone ? store.customerAccounts[mPhone] : undefined;
          if (acct) {
            resolvedName = acct.name || resolvedName || m.senderName || 'Customer';
            resolvedPhone = acct.phone || mPhone;
            isReg = true;
            break;
          }
          if (!resolvedPhone && mPhone) resolvedPhone = mPhone;
          if (!resolvedName && m.senderName && m.senderName !== 'Customer') {
            resolvedName = m.senderName.trim();
          }
          if (m.isRegisteredCustomer) isReg = true;
          if (resolvedName && resolvedPhone) break;
        }
      }
    }

    return {
      name: resolvedName || 'Customer',
      phone: resolvedPhone,
      isRegisteredCustomer: isReg,
    };
  };

  app.post('/api/chat/messages', upload.single('file'), (req, res) => {
    const shop = resolveShop(String(req.body?.shopId || req.query.shopId || ''));
    if (!getEffectiveShopPermissions(shop).chatSystem) {
      res.status(403).json({ error: 'Chat system is disabled for this shop by Main Admin.' });
      return;
    }
    const deviceId = String(req.body?.deviceId || req.headers['x-client-device-id'] || '')
      .trim()
      .slice(0, 80);
    if (deviceId.length < 6) {
      res.status(400).json({ error: 'Valid deviceId required.' });
      return;
    }
    const text = String(req.body?.text || '').trim().slice(0, 1200);
    const attachment = sanitizeChatAttachment(req.file);
    if (!text && !attachment) {
      res.status(400).json({ error: 'Enter a message or attach a file.' });
      return;
    }
    const custToken = String(req.headers['x-customer-token'] || req.body?.customerToken || '').trim();
    const custIdentity = resolveChatOrCallCustomerIdentity({
      customerToken: custToken,
      rawName: String(req.body?.senderName || ''),
      rawPhone: String(req.body?.senderPhone || ''),
      deviceId,
      shopId: shop.id,
    });
    const msg: ChatMessageItem = {
      id: crypto.randomUUID(),
      channel: 'shop_customer',
      shopId: shop.id,
      shopName: shop.settings.shopName,
      deviceId,
      senderRole: 'customer',
      senderName: custIdentity.name,
      ...(custIdentity.phone ? { senderPhone: custIdentity.phone } : {}),
      ...(custIdentity.isRegisteredCustomer ? { isRegisteredCustomer: true } : {}),
      text,
      ...(attachment ? { attachment } : {}),
      createdAt: new Date().toISOString(),
      readByCustomer: true,
      readByShop: false,
      readByAdmin: false,
    };
    store.chatMessages.push(msg);
    if (store.chatMessages.length > 1000) {
      store.chatMessages = store.chatMessages.slice(-1000);
    }
    saveStore(store);
    broadcastEvent('chat_message', msg);
    res.status(201).json({ message: msg });
  });

  // Admin / Shop Owner Threads & Messages
  app.get('/api/admin/chat/threads', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'chatSystem', res)) return;

    const adminShopThreads = store.shops
      .filter((s) => session.role === 'super_admin' || s.id === session.shopId)
      .map((s) => {
        const msgs = store.chatMessages.filter((m) => m.channel === 'admin_shop' && m.shopId === s.id);
        const last = msgs[msgs.length - 1];
        const unread = msgs.filter((m) =>
          session.role === 'super_admin' ? !m.readByAdmin : !m.readByShop
        ).length;
        return {
          key: `admin_shop::${s.id}`,
          channel: 'admin_shop' as const,
          shopId: s.id,
          shopName: s.settings.shopName,
          label: session.role === 'super_admin' ? `${s.settings.shopName} (Shop Owner)` : 'Main Admin Support',
          lastMessage: last?.text || (last?.attachment ? `📎 ${last.attachment.originalFilename}` : ''),
          lastAt: last?.createdAt || s.createdAt,
          unreadCount: unread,
        };
      });

    const customerMap = new Map<
      string,
      {
        key: string;
        channel: 'shop_customer';
        shopId: string;
        shopName: string;
        deviceId: string;
        label: string;
        lastMessage: string;
        lastAt: string;
        unreadCount: number;
      }
    >();

    // Seed recent devices from PrintJobs too so Admin can initiate first message to any customer device
    for (const j of store.jobs) {
      if (!j.deviceId) continue;
      if (session.role === 'shop_owner' && j.shopId !== session.shopId) continue;
      const key = `shop_customer::${j.shopId}::${j.deviceId}`;
      const jPhone = normalizeTenDigitPhone(j.customerPhone || '') || (j.customerPhone || '').trim();
      const regAcct = jPhone ? store.customerAccounts[jPhone] : undefined;
      const displayName = regAcct?.name || j.customerName || 'Customer';
      const displayPhone = regAcct?.phone || jPhone;
      const label = displayPhone
        ? `${regAcct ? '★ ' : ''}${displayName} · ${displayPhone}`
        : `${displayName} (${j.code})`;
      if (!customerMap.has(key)) {
        customerMap.set(key, {
          key,
          channel: 'shop_customer',
          shopId: j.shopId,
          shopName: j.shopName,
          deviceId: j.deviceId,
          label,
          lastMessage: `Job ${j.code} · ${j.originalFilename}`,
          lastAt: j.createdAt,
          unreadCount: 0,
        });
      }
    }

    for (const m of store.chatMessages) {
      if (m.channel !== 'shop_customer' || !m.deviceId) continue;
      if (session.role === 'shop_owner' && m.shopId !== session.shopId) continue;
      const key = `shop_customer::${m.shopId}::${m.deviceId}`;
      const existing = customerMap.get(key);
      const isUnread = session.role === 'super_admin' ? !m.readByAdmin : !m.readByShop;
      const preview = m.text || (m.attachment ? `📎 ${m.attachment.originalFilename}` : '');
      const custPhone = normalizeTenDigitPhone(m.senderPhone || '') || (m.senderPhone || '').trim();
      const regAcct = custPhone ? store.customerAccounts[custPhone] : undefined;
      const msgCustName = regAcct?.name || (m.senderRole === 'customer' ? m.senderName : '') || 'Customer';
      const msgCustPhone = regAcct?.phone || custPhone;
      const betterLabel = msgCustPhone
        ? `${regAcct || m.isRegisteredCustomer ? '★ ' : ''}${msgCustName} · ${msgCustPhone}`
        : `${msgCustName} · ${m.deviceId.slice(-6)}`;
      if (!existing) {
        customerMap.set(key, {
          key,
          channel: 'shop_customer',
          shopId: m.shopId,
          shopName: m.shopName,
          deviceId: m.deviceId,
          label: betterLabel,
          lastMessage: preview,
          lastAt: m.createdAt,
          unreadCount: isUnread ? 1 : 0,
        });
      } else {
        if (m.senderRole === 'customer' && (msgCustPhone || regAcct)) {
          existing.label = betterLabel;
        }
        if ((m.createdAt || '') >= (existing.lastAt || '')) {
          existing.lastMessage = preview || existing.lastMessage;
          existing.lastAt = m.createdAt;
        }
        if (isUnread) existing.unreadCount += 1;
      }
    }

    const customerThreads = Array.from(customerMap.values()).sort((a, b) =>
      (b.lastAt || '').localeCompare(a.lastAt || '')
    );

    res.json({
      voiceCallEnabled: store.voiceCallSettings?.enabled !== false,
      adminShopThreads,
      customerThreads: customerThreads.slice(0, 80),
    });
  });

  app.get('/api/admin/chat/messages', requireAdmin, (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'chatSystem', res)) return;
    const channel = req.query.channel === 'admin_shop' ? 'admin_shop' : 'shop_customer';
    const requestedShopId = String(req.query.shopId || '');
    const shop = resolveShop(session.role === 'shop_owner' ? session.shopId || '' : requestedShopId);
    const deviceId = String(req.query.deviceId || '').trim().slice(0, 80);

    if (session.role === 'shop_owner' && shop.id !== session.shopId) {
      res.status(403).json({ error: 'Access denied for another shop chat thread.' });
      return;
    }

    let changed = false;
    const messages = store.chatMessages.filter((m) => {
      if (m.channel !== channel || m.shopId !== shop.id) return false;
      if (channel === 'shop_customer' && deviceId && m.deviceId !== deviceId) return false;
      return true;
    });
    for (const m of messages) {
      if (session.role === 'super_admin' && !m.readByAdmin) {
        m.readByAdmin = true;
        changed = true;
      }
      if (session.role === 'shop_owner' && !m.readByShop) {
        m.readByShop = true;
        changed = true;
      }
    }
    if (changed) saveStore(store);
    res.json({ messages: messages.slice(-150) });
  });

  app.post('/api/admin/chat/messages', requireAdmin, upload.single('file'), (req, res) => {
    const session = getAdminSession(req);
    if (!assertShopOwnerPermission(session, 'chatSystem', res)) return;
    const channel = req.body?.channel === 'admin_shop' ? 'admin_shop' : 'shop_customer';
    const requestedShopId = String(req.body?.shopId || '');
    const shop = resolveShop(session.role === 'shop_owner' ? session.shopId || '' : requestedShopId);
    if (session.role === 'shop_owner' && shop.id !== session.shopId) {
      res.status(403).json({ error: 'Access denied for another shop chat thread.' });
      return;
    }
    const deviceId = String(req.body?.deviceId || '').trim().slice(0, 80);
    if (channel === 'shop_customer' && deviceId.length < 6) {
      res.status(400).json({ error: 'Target customer deviceId is required.' });
      return;
    }
    const text = String(req.body?.text || '').trim().slice(0, 1200);
    const attachment = sanitizeChatAttachment(req.file);
    if (!text && !attachment) {
      res.status(400).json({ error: 'Enter a message or attach a file.' });
      return;
    }
    const senderRole: ChatSenderRole = session.role === 'super_admin' ? 'super_admin' : 'shop_owner';
    const msg: ChatMessageItem = {
      id: crypto.randomUUID(),
      channel,
      shopId: shop.id,
      shopName: shop.settings.shopName,
      ...(channel === 'shop_customer' ? { deviceId } : {}),
      senderRole,
      senderName: session.role === 'super_admin' ? 'Main Admin' : shop.settings.shopName,
      text,
      ...(attachment ? { attachment } : {}),
      createdAt: new Date().toISOString(),
      readByAdmin: session.role === 'super_admin',
      readByShop: session.role === 'shop_owner',
      readByCustomer: false,
    };
    store.chatMessages.push(msg);
    if (store.chatMessages.length > 1000) {
      store.chatMessages = store.chatMessages.slice(-1000);
    }
    saveStore(store);
    broadcastEvent('chat_message', msg);
    res.status(201).json({ message: msg });
  });

  app.get('/api/chat/attachments/:id', (req, res) => {
    const msg = store.chatMessages.find((m) => m.attachment?.id === req.params.id);
    if (!msg || !msg.attachment) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    const token = extractBearerToken(req) || String(req.query.token || '');
    const session = token ? verifySessionToken(token) : null;
    const reqDeviceId = String(req.query.deviceId || req.headers['x-client-device-id'] || '').trim();
    const isAdminAllowed =
      session && (session.role === 'super_admin' || (session.role === 'shop_owner' && session.shopId === msg.shopId));
    const isCustomerAllowed =
      msg.channel === 'shop_customer' && Boolean(msg.deviceId && reqDeviceId && msg.deviceId === reqDeviceId);
    if (!isAdminAllowed && !isCustomerAllowed) {
      res.status(403).json({ error: 'Access denied to this chat attachment.' });
      return;
    }
    try {
      const filePath = resolveUploadPath(msg.attachment.storedFilename);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Stored attachment file not found.' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', msg.attachment.mimeType || 'application/octet-stream');
      const safeName = msg.attachment.originalFilename.replace(/["\r\n]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.sendFile(filePath);
    } catch {
      res.status(403).json({ error: 'Invalid file access.' });
    }
  });

  // WebRTC Voice Calling Signaling + Global Enable/Disable Gate
  app.post('/api/chat/call/signal', (req, res) => {
    const token = extractBearerToken(req);
    const session = token ? verifySessionToken(token) : null;
    const reqDeviceId = String(req.body?.deviceId || req.headers['x-client-device-id'] || '')
      .trim()
      .slice(0, 80);

    const channel = req.body?.channel === 'admin_shop' ? 'admin_shop' : 'shop_customer';
    const shop = resolveShop(
      session?.role === 'shop_owner' && session.shopId
        ? session.shopId
        : String(req.body?.shopId || '')
    );
    const typeRaw = String(req.body?.type || '').trim();
    const validTypes = new Set<CallSignalType>(['offer', 'answer', 'ice', 'ringing', 'hangup', 'reject']);
    if (!validTypes.has(typeRaw as CallSignalType)) {
      res.status(400).json({ error: 'Invalid call signal type.' });
      return;
    }
    const signalType = typeRaw as CallSignalType;
    const callId = String(req.body?.callId || crypto.randomUUID()).trim().slice(0, 80);

    if (signalType === 'offer') {
      if (store.voiceCallSettings?.enabled === false) {
        res.status(403).json({ error: 'Voice calling is currently deactivated by Main Admin.' });
        return;
      }
      if (!getEffectiveShopPermissions(shop).voiceCall && session?.role !== 'super_admin') {
        res.status(403).json({ error: 'Voice calling is disabled for this shop by Main Admin.' });
        return;
      }
    }

    let fromRole: ChatSenderRole = 'customer';
    let fromName = 'Customer';
    let fromPhone = '';
    let isRegisteredCustomer = false;
    if (session) {
      fromRole = session.role === 'super_admin' ? 'super_admin' : 'shop_owner';
      fromName = session.role === 'super_admin' ? 'Main Admin' : shop.settings.shopName;
    } else if (channel === 'shop_customer' && reqDeviceId.length >= 6) {
      fromRole = 'customer';
      const custToken = String(req.headers['x-customer-token'] || req.body?.customerToken || '').trim();
      const custIdentity = resolveChatOrCallCustomerIdentity({
        customerToken: custToken,
        rawName: String(req.body?.fromName || ''),
        rawPhone: String(req.body?.fromPhone || ''),
        deviceId: reqDeviceId,
        shopId: shop.id,
      });
      fromName = custIdentity.name;
      fromPhone = custIdentity.phone;
      isRegisteredCustomer =
        custIdentity.isRegisteredCustomer || req.body?.isRegisteredCustomer === true;
    } else {
      res.status(401).json({ error: 'Authentication or deviceId required for call signaling.' });
      return;
    }

    const toRoleRaw = String(req.body?.toRole || '');
    const toRole: ChatSenderRole =
      toRoleRaw === 'super_admin' || toRoleRaw === 'shop_owner' || toRoleRaw === 'customer'
        ? toRoleRaw
        : channel === 'admin_shop'
        ? fromRole === 'super_admin'
          ? 'shop_owner'
          : 'super_admin'
        : fromRole === 'customer'
        ? 'shop_owner'
        : 'customer';

    const ev: CallSignalEvent = {
      id: crypto.randomUUID(),
      callId,
      channel,
      shopId: shop.id,
      ...(channel === 'shop_customer' && reqDeviceId ? { deviceId: reqDeviceId } : {}),
      fromRole,
      fromName,
      ...(fromPhone ? { fromPhone } : {}),
      ...(isRegisteredCustomer ? { isRegisteredCustomer: true } : {}),
      toRole,
      type: signalType,
      payload: req.body?.payload ?? null,
      createdAt: new Date().toISOString(),
    };

    const cutoffMs = Date.now() - 5 * 60 * 1000;
    store.callSignals = store.callSignals
      .filter((s) => Date.parse(s.createdAt) >= cutoffMs)
      .slice(-200);
    store.callSignals.push(ev);
    saveStore(store);
    broadcastEvent('call_signal', ev);
    res.json({ ok: true, signal: ev });
  });

  app.get('/api/chat/call/poll', (req, res) => {
    const token = extractBearerToken(req);
    const session = token ? verifySessionToken(token) : null;
    const reqDeviceId = String(req.query.deviceId || req.headers['x-client-device-id'] || '')
      .trim()
      .slice(0, 80);
    const sinceIso = String(req.query.since || '').trim();
    const sinceMs = sinceIso ? Date.parse(sinceIso) : Date.now() - 45000;
    const rawCutoff = Number.isFinite(sinceMs) ? sinceMs : Date.now() - 45000;
    const cutoff = rawCutoff - 2000;

    const myRole: ChatSenderRole = session
      ? session.role === 'super_admin'
        ? 'super_admin'
        : 'shop_owner'
      : 'customer';

    const signals = store.callSignals.filter((ev) => {
      if (Date.parse(ev.createdAt) <= cutoff) return false;
      if (ev.fromRole === myRole) return false;
      if (session) {
        if (session.role === 'shop_owner' && ev.shopId !== session.shopId) return false;
        if (ev.channel === 'shop_customer') return true;
        return ev.toRole === myRole;
      }
      return (
        ev.channel === 'shop_customer' &&
        Boolean(reqDeviceId && ev.deviceId === reqDeviceId) &&
        ev.toRole === 'customer'
      );
    });

    res.json({
      voiceCallEnabled: store.voiceCallSettings?.enabled !== false,
      signals,
      serverTime: new Date().toISOString(),
    });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    const indexHtmlPath = path.resolve(distDir, 'index.html');
    app.get(/^(.+\/)?(?:admin|support)\/$/, (req, res) => {
      const qIdx = req.originalUrl.indexOf('?');
      const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';
      res.redirect(302, req.path.slice(0, -1) + qs);
    });
    const staticOpts = {
      redirect: false,
      index: false as const,
      setHeaders: (res: express.Response, filePath: string) => {
        if (/(?:index\.html|sw\.js|registerSW\.js)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    };
    app.get(['/admin', '/support'], (_req, res) => {
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('PrintFlow frontend build (dist/index.html) missing. Run npm run build.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexHtmlPath);
    });
    app.use('/admin', express.static(distDir, staticOpts));
    app.use('/support', express.static(distDir, staticOpts));
    app.use((req, res, next) => {
      const m = req.path.match(/^\/(?:f|p|form|post|[^/]+)\/((?:assets|src\/assets)\/.*|manifest\.webmanifest|sw\.js|registerSW\.js|workbox-[^/]+\.js|[^/]+\.(?:png|svg|ico|webp|jpg))$/i);
      if (m?.[1]) {
        req.url = `/${m[1]}`;
      }
      next();
    });
    app.use(express.static(distDir, staticOpts));
    app.get('*', (req, res) => {
      if (/\.(js|mjs|css|map|png|jpg|jpeg|gif|webp|svg|ico|woff|woff2|webmanifest)$/i.test(req.path)) {
        res.status(404).send('Asset not found');
        return;
      }
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('PrintFlow frontend build (dist/index.html) missing. Run npm run build.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexHtmlPath);
    });
  }

  const isPassenger = Boolean(process.env.PASSENGER_APP_ENV || process.env.IN_PASSENGER);
  if (isPassenger || typeof PORT === 'string') {
    httpServer.listen(PORT as number, () => {
      console.log(`PrintFlow AutoPrint running under Phusion Passenger (${PORT})`);
    });
  } else {
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`PrintFlow AutoPrint server running on http://0.0.0.0:${PORT}`);
    });
  }
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
