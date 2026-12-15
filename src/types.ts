export type Language = 'hi' | 'en';

export type AppTab = 'print' | 'whatsapp' | 'kiosk' | 'admin' | 'support';
export type AdminRole = 'super_admin' | 'shop_owner';

export type ColorMode = 'bw' | 'color';
export type PaperSize = 'A4' | 'A3' | 'Letter' | 'Legal' | 'Photo_4x6';
export type PaperType = 'normal' | 'gsm_80' | 'gsm_100' | 'glossy';
export type PhotoApprovalStatus = 'not_required' | 'pending_approval' | 'approved' | 'rejected';
export type BlankPageApprovalStatus = 'not_required' | 'pending_approval' | 'approved' | 'rejected';
export type BlankPageFlagType = 'none' | 'all_white' | 'all_black' | 'solid_color';
export type PrinterPropertyProfile = 'standard_bw' | 'standard_color' | 'high_photo_glossy';

export interface BlankPageInspection {
  inspectedAt: string;
  isBlankOrSolidColor: boolean;
  flagType: BlankPageFlagType;
  flaggedPages: number[];
  totalPagesScanned: number;
  dominantColorHex?: string;
  textCharCount?: number;
  aiVerified?: boolean;
  summary: string;
}

export type WebsiteTemplateId =
  | 'modern_glass'
  | 'classic_ledger'
  | 'vibrant_kiosk'
  | 'minimal_mono'
  | 'emerald_print';

export type WebsiteHeaderStyle = 'light' | 'dark' | 'brand';

export type MotionGraphicsTemplateId =
  | 'none'
  | 'ae_kinetic_prism'
  | 'ae_aurora_waves'
  | 'ae_cyber_blueprint'
  | 'ae_spotlight_reel'
  | 'ae_minimal_flip';

export type MotionIntensityLevel = 'subtle' | 'balanced' | 'dynamic';

export interface ShopWebsiteTheme {
  templateId: WebsiteTemplateId;
  headerStyle: WebsiteHeaderStyle;
  primaryColor: string;
  accentColor: string;
  surfaceColor: string;
  bannerText?: string;
  motionEnabled?: boolean;
  motionTemplateId?: MotionGraphicsTemplateId;
  motionIntensity?: MotionIntensityLevel;
  motionParticles?: boolean;
  motionShowInteractiveCards?: boolean;
  motionShowcaseHeadline?: string;
  motionShowcaseSubtext?: string;
}

export interface ShopAccessPermissions {
  apiSettings: boolean;
  formAutomation: boolean;
  resumeBuilder: boolean;
  digitalServices: boolean;
  whatsapp: boolean;
  analytics: boolean;
  websiteTheme: boolean;
  printerSettings: boolean;
  chatSystem: boolean;
  voiceCall: boolean;
}

export type ResumeTemplateId =
  | 'classic'
  | 'modern'
  | 'compact'
  | 'executive'
  | 'minimal'
  | 'creative'
  | 'govt_biodata'
  | 'tech_grid';

export type MessageToneId = 'chime' | 'bell' | 'soft' | 'mute';
export type ChatChannelType = 'admin_shop' | 'shop_customer';
export type ChatSenderRole = 'super_admin' | 'shop_owner' | 'customer';

export interface ChatAttachmentMeta {
  id: string;
  originalFilename: string;
  storedFilename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ChatMessageItem {
  id: string;
  channel: ChatChannelType;
  shopId: string;
  shopName: string;
  deviceId?: string;
  senderRole: ChatSenderRole;
  senderName: string;
  senderPhone?: string;
  isRegisteredCustomer?: boolean;
  text: string;
  attachment?: ChatAttachmentMeta;
  createdAt: string;
  readByAdmin?: boolean;
  readByShop?: boolean;
  readByCustomer?: boolean;
}

export type CallSignalType = 'offer' | 'answer' | 'ice' | 'ringing' | 'hangup' | 'reject';

export interface CallSignalEvent {
  id: string;
  callId: string;
  channel: ChatChannelType;
  shopId: string;
  deviceId?: string;
  fromRole: ChatSenderRole;
  fromName: string;
  fromPhone?: string;
  isRegisteredCustomer?: boolean;
  toRole: ChatSenderRole;
  type: CallSignalType;
  payload: unknown;
  createdAt: string;
}

export interface VoiceCallSettings {
  enabled: boolean;
  updatedAt?: string;
}
export type PrintSides = 'single' | 'double';
export type PrintOrientation = 'auto' | 'portrait' | 'landscape';
export type JobSource = 'kiosk_qr' | 'web_upload' | 'whatsapp';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';
export type PrintStatus = 'awaiting_payment' | 'queued' | 'printing' | 'completed' | 'cancelled' | 'error';
export type LoyaltyEarnMode = 'per_rupee' | 'per_page' | 'per_job';
export type PaymentGatewayProvider = 'upi_qr' | 'cashfree' | 'razorpay' | 'phonepe' | 'paytm';
export type GatewayEnvironment = 'sandbox' | 'production';
export type PaymentMethodType =
  | 'upi_qr'
  | 'upi_sandbox'
  | 'cash_counter'
  | 'cod'
  | 'webhook'
  | 'cashfree'
  | 'razorpay'
  | 'phonepe'
  | 'paytm'
  | 'loyalty_points'
  | 'admin_free';

export type FulfillmentMode = 'pickup' | 'delivery';
export type DeliveryStatus =
  | 'pending'
  | 'printed'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled';

export interface DeliveryLocationPoint {
  lat: number;
  lng: number;
  address?: string;
  accuracy?: number;
  note?: string;
  updatedAt?: string;
}

export interface DeliveryAddress {
  id?: string;
  label?: string;
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  landmark?: string;
  city: string;
  pincode: string;
  lat?: number;
  lng?: number;
  updatedAt?: string;
}

export interface DeliveryHistoryEvent {
  status: DeliveryStatus;
  timestamp: string;
  note?: string;
}

export interface DeliverySettings {
  enabled: boolean;
  minPages: number;
  deliveryCharge: number;
  cashOnDeliveryEnabled: boolean;
  shopLocation?: DeliveryLocationPoint;
}

export type PrinterConnectionType = 'usb' | 'wifi' | 'lan' | 'bluetooth' | 'shared' | 'virtual' | 'unknown';

export interface SystemPrinterInfo {
  name: string;
  driver: string;
  status: string;
  isDefault: boolean;
  source:
    | 'system_cups'
    | 'system_windows'
    | 'windows_agent'
    | 'admin_pc_usb'
    | 'admin_pc_network'
    | 'admin_pc_manual';
  connectionType?: PrinterConnectionType;
  portName?: string;
  ipAddress?: string;
  lastSeenAt?: string;
  isOnline?: boolean;
  isReady?: boolean;
  workOffline?: boolean;
}

export interface LoyaltyAccount {
  phone: string;
  customerName: string;
  points: number;
  totalJobsCompleted: number;
  totalEarned: number;
  updatedAt: string;
}

export interface CustomerProfile {
  phone: string;
  name: string;
  loyaltyPoints: number;
  totalJobsCompleted: number;
  createdAt: string;
  savedAddresses?: DeliveryAddress[];
  resumes?: SavedResumeRecord[];
  serviceRequests?: ServiceRequestItem[];
}

export type AdPlacementType = 'top' | 'bottom' | 'post_inline' | 'form_sidebar';
export type ManualAdType = 'banner_image' | 'custom_card' | 'html_snippet';

export interface ManualAdItem {
  id: string;
  title: string;
  placement: AdPlacementType;
  adType: ManualAdType;
  imageUrl?: string;
  headline?: string;
  description?: string;
  ctaText?: string;
  targetUrl?: string;
  htmlCode?: string;
  active: boolean;
  views?: number;
  clicks?: number;
  createdAt?: string;
}

export interface AdSenseSettings {
  enabled: boolean;
  publisherId: string;
  topBannerSlotId: string;
  bottomBannerSlotId: string;
  postInlineSlotId?: string;
  formSidebarSlotId?: string;
  adFormat: 'auto' | 'horizontal' | 'rectangle';
  manualAdsEnabled?: boolean;
  manualAds?: ManualAdItem[];
}

export type PortalPostLanguage = 'hi' | 'en' | 'bilingual';

export interface PortalPostDateItem {
  label: string;
  value: string;
}

export interface PortalPostLinkItem {
  label: string;
  url: string;
}

export interface PortalPostItem {
  id: string;
  shopId: string;
  scope: 'global' | 'shop';
  slug?: string;
  unlisted?: boolean;
  title: string;
  titleHi?: string;
  category: string;
  language: PortalPostLanguage;
  summary: string;
  content: string;
  highlights?: string[];
  importantDates?: PortalPostDateItem[];
  importantLinks?: PortalPostLinkItem[];
  tags?: string[];
  sourceUrl?: string;
  linkedServiceId?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  coverImageUrl?: string;
  featured?: boolean;
  published: boolean;
  aiGenerated?: boolean;
  createdByRole?: AdminRole;
  createdAt: string;
  updatedAt: string;
}

export interface PrintOptions {
  colorMode: ColorMode;
  paperSize: PaperSize;
  paperType?: PaperType;
  sides: PrintSides;
  copies: number;
  pageRange: string;
  orientation: PrintOrientation;
  isPhotoSheet?: boolean;
  photoCount?: number;
  photoSheetSummary?: string;
}

export interface PricingBreakdown {
  unitRate: number;
  multiplier: number;
  duplexDiscount: number;
  paperType?: PaperType;
  paperExtraRate?: number;
  paperSurcharge?: number;
  photoCount?: number;
  photoUnitRate?: number;
  photoCharge?: number;
  deliveryCharge?: number;
  subtotal: number;
  totalAmount: number;
  currency: string;
}

export type PrintDispatchStage =
  | 'awaiting_payment'
  | 'awaiting_admin_approval'
  | 'awaiting_blank_approval'
  | 'waiting_for_pc'
  | 'sent_to_pc'
  | 'printing_on_network'
  | 'printed_by_pc'
  | 'printed_by_network'
  | 'printed_by_browser'
  | 'not_sent_pc_offline'
  | 'dispatch_failed';

export interface PrintJob {
  id: string;
  shopId: string;
  shopName: string;
  code: string;
  pin: string;
  source: JobSource;
  customerName: string;
  customerPhone: string;
  originalFilename: string;
  storedFilename: string;
  printSubsetFilename?: string;
  printSubsetPageRange?: string;
  mimeType: string;
  fileExtension: string;
  fileSizeBytes: number;
  detectedPages: number;
  printablePages: number;
  options: PrintOptions;
  pricingBreakdown: PricingBreakdown;
  paymentStatus: PaymentStatus;
  paymentMethod?: PaymentMethodType;
  utrNumber?: string;
  gatewayOrderId?: string;
  gatewayPaymentSessionId?: string;
  gatewayPaymentUrl?: string;
  upiUri: string;
  printStatus: PrintStatus;
  assignedPrinter: string;
  networkEndpoint?: string;
  dispatchStage?: PrintDispatchStage;
  dispatchMessage?: string;
  dispatchedToPcAt?: string;
  lastPrinterError?: string;
  createdAt: string;
  paidAt?: string;
  printedAt?: string;
  notes?: string;
  loyaltyPointsEarned?: number;
  loyaltyAwarded?: boolean;
  loyaltyCustomerBalance?: number;
  loyaltyPointsRedeemed?: number;
  commissionPercent?: number;
  commissionAmount?: number;
  shopNetAmount?: number;
  photoApprovalStatus?: PhotoApprovalStatus;
  photoApprovedAt?: string;
  photoApprovalNote?: string;
  blankPageCheck?: BlankPageInspection;
  blankApprovalStatus?: BlankPageApprovalStatus;
  blankApprovedAt?: string;
  blankApprovalNote?: string;
  deviceId?: string;
  printerProfile?: PrinterPropertyProfile;
  fulfillmentMode?: FulfillmentMode;
  deliveryAddress?: DeliveryAddress;
  deliveryStatus?: DeliveryStatus;
  deliveryHistory?: DeliveryHistoryEvent[];
  liveRiderLocation?: DeliveryLocationPoint;
  shopLocation?: DeliveryLocationPoint;
  batchId?: string;
  batchCode?: string;
}

export interface PrintBatch {
  id: string;
  batchCode: string;
  shopId: string;
  shopName: string;
  source: JobSource;
  customerName: string;
  customerPhone: string;
  jobIds: string[];
  totalJobs: number;
  totalPages: number;
  totalAmount: number;
  deliveryCharge?: number;
  fulfillmentMode?: FulfillmentMode;
  deliveryAddress?: DeliveryAddress;
  deliveryStatus?: DeliveryStatus;
  paymentStatus: PaymentStatus;
  paymentMethod?: PaymentMethodType;
  utrNumber?: string;
  upiUri: string;
  gatewayOrderId?: string;
  createdAt: string;
  paidAt?: string;
}

export type PrintStatusLabel = 'Pending' | 'Printing' | 'Completed' | 'Error' | 'Cancelled';

export interface PrintStatusSnapshot {
  jobId: string;
  code: string;
  shopId: string;
  shopName: string;
  paymentStatus: PaymentStatus;
  printStatus: PrintStatus;
  statusLabel: PrintStatusLabel;
  progressPercent: number;
  dispatchStage?: PrintDispatchStage;
  dispatchMessage?: string;
  lastPrinterError?: string;
  assignedPrinter: string;
  printerProfile?: PrinterPropertyProfile;
  photoApprovalStatus?: PhotoApprovalStatus;
  photoApprovalNote?: string;
  blankPageCheck?: BlankPageInspection;
  blankApprovalStatus?: BlankPageApprovalStatus;
  blankApprovalNote?: string;
  networkEndpoint?: string;
  pcAgentOnline: boolean;
  agentDeviceName: string | null;
  printedAt: string | null;
  dispatchedToPcAt: string | null;
  updatedAt: string;
  fulfillmentMode?: FulfillmentMode;
  deliveryStatus?: DeliveryStatus;
  deliveryHistory?: DeliveryHistoryEvent[];
  liveRiderLocation?: DeliveryLocationPoint;
  deliveryAddress?: DeliveryAddress;
  shopLocation?: DeliveryLocationPoint;
  job: PrintJob;
}

export interface WhatsAppMessageLog {
  id: string;
  shopId: string;
  shopName: string;
  direction: 'inbound' | 'outbound';
  phone: string;
  senderName: string;
  text: string;
  attachmentName?: string;
  jobId?: string;
  jobCode?: string;
  timestamp: string;
}

export interface CashfreeGatewaySettings {
  enabled: boolean;
  appId: string;
  secretKey: string;
  secretKeyConfigured?: boolean;
}

export interface RazorpayGatewaySettings {
  enabled: boolean;
  keyId: string;
  keySecret: string;
  keySecretConfigured?: boolean;
}

export interface PhonePeGatewaySettings {
  enabled: boolean;
  merchantId: string;
  saltKey: string;
  saltIndex: string;
  saltKeyConfigured?: boolean;
}

export interface PaytmGatewaySettings {
  enabled: boolean;
  merchantId: string;
  merchantKey: string;
  websiteName: string;
  merchantKeyConfigured?: boolean;
}

export interface BusinessSettings {
  shopName: string;
  shopTagline: string;
  shopAddress: string;
  gstNumber: string;
  pricing: {
    bwPerPage: number;
    colorPerPage: number;
    duplexDiscountPercent: number;
    a3Multiplier: number;
    photo4x6Rate: number;
    photoPerUnitRate?: number;
    paper80GsmExtra?: number;
    paper100GsmExtra?: number;
    paperGlossyExtra?: number;
    minOrderAmount: number;
  };
  payment: {
    upiId: string;
    upiPayeeName: string;
    upiQrEnabled: boolean;
    commissionPercent: number;
    autoPrintOnPayment: boolean;
    requirePhotoAdminApproval?: boolean;
    requireBlankPageAdminApproval?: boolean;
    requireCustomerPhone?: boolean;
    sandboxInstantPayEnabled: boolean;
    activeGateway: PaymentGatewayProvider;
    gatewayEnvironment: GatewayEnvironment;
    cashfree: CashfreeGatewaySettings;
    razorpay: RazorpayGatewaySettings;
    phonepe: PhonePeGatewaySettings;
    paytm: PaytmGatewaySettings;
  };
  printers: {
    bwPrinterName: string;
    colorPrinterName: string;
    photoPrinterName: string;
    bridgeMode: 'browser_auto' | 'ipp_network' | 'local_agent';
    ippEndpoint: string;
    paperTrayRemaining: number;
  };
  whatsapp: {
    enabled: boolean;
    businessNumber: string;
    welcomeMessage: string;
    autoReplyOnUpload: boolean;
    defaultColorMode: ColorMode;
  };
  formats: {
    allowedExtensions: string[];
    maxFileSizeMb: number;
    autoDeleteHours: number;
  };
  loyalty: {
    enabled: boolean;
    earnMode: LoyaltyEarnMode;
    earnRate: number;
  };
  delivery?: DeliverySettings;
  serviceAutoFee?: ServiceAutoFeeSettings;
  websiteTheme?: ShopWebsiteTheme;
  adsense: AdSenseSettings;
}

export interface ServiceAutoFeeSettings {
  enabled: boolean;
  flatFee: number;
  percentFee: number;
  autoApplyToNewServices: boolean;
}

export interface ShopConfig {
  id: string;
  slug: string;
  active: boolean;
  createdAt: string;
  agentKey: string;
  ownerPasswordConfigured?: boolean;
  accessPermissions?: ShopAccessPermissions;
  settings: BusinessSettings;
  reportedPrinters?: SystemPrinterInfo[];
  registeredPrinters?: SystemPrinterInfo[];
  printersSyncedAt?: string;
  agentLastSeenAt?: string;
  agentDeviceName?: string;
  pcAgentOnline?: boolean;
}

export interface PublicShopSummary {
  id: string;
  slug: string;
  shopName: string;
  shopAddress: string;
  upiId: string;
  whatsappNumber: string;
  whatsappEnabled: boolean;
}

export interface PublicConfig {
  shopId: string;
  shopSlug: string;
  shopName: string;
  shopTagline: string;
  shopAddress: string;
  pricing: BusinessSettings['pricing'];
  payment: {
    upiId: string;
    upiPayeeName: string;
    upiQrEnabled: boolean;
    autoPrintOnPayment: boolean;
    requirePhotoAdminApproval?: boolean;
    requireBlankPageAdminApproval?: boolean;
    requireCustomerPhone?: boolean;
    sandboxInstantPayEnabled: boolean;
    activeGateway: PaymentGatewayProvider;
    gatewayEnvironment: GatewayEnvironment;
    gateways: {
      cashfree: { enabled: boolean };
      razorpay: { enabled: boolean; keyId?: string };
      phonepe: { enabled: boolean };
      paytm: { enabled: boolean };
    };
  };
  printers: {
    bwPrinterName: string;
    colorPrinterName: string;
    photoPrinterName: string;
    bridgeMode: BusinessSettings['printers']['bridgeMode'];
    ippEndpointConfigured?: boolean;
    ippEndpointPreview?: string;
    pcAgentOnline?: boolean;
    agentDeviceName?: string;
    agentLastSeenAt?: string;
    paperTrayRemaining: number;
  };
  whatsapp: {
    enabled: boolean;
    businessNumber: string;
    defaultColorMode: ColorMode;
  };
  formats: BusinessSettings['formats'];
  loyalty: BusinessSettings['loyalty'];
  delivery?: DeliverySettings;
  websiteTheme?: ShopWebsiteTheme;
  accessPermissions?: ShopAccessPermissions;
  voiceCallEnabled?: boolean;
  adsense?: AdSenseSettings;
  announcements?: AnnouncementItem[];
  services?: DigitalServiceItem[];
  posts?: PortalPostItem[];
  shops: PublicShopSummary[];
  platformPublic?: PlatformPublicIntegrations;
}

export interface PlatformIntegrationsConfig {
  payments: {
    stripe: {
      enabled: boolean;
      publishableKey: string;
      secretKey: string;
      secretKeyConfigured?: boolean;
      webhookSecret: string;
      webhookSecretConfigured?: boolean;
    };
    paypal: {
      enabled: boolean;
      clientId: string;
      clientSecret: string;
      clientSecretConfigured?: boolean;
      mode: 'sandbox' | 'live';
    };
    square: {
      enabled: boolean;
      applicationId: string;
      accessToken: string;
      accessTokenConfigured?: boolean;
      locationId: string;
    };
    fraudGuard: {
      enabled: boolean;
      maxSingleOrderAmount: number;
      blockSuspiciousVelocity: boolean;
      autoRefundEnabled: boolean;
    };
  };
  auth: {
    enableCustomerSso: boolean;
    requireAdminMfa: boolean;
    googleOAuth: {
      enabled: boolean;
      clientId: string;
      clientSecret: string;
      clientSecretConfigured?: boolean;
    };
    auth0: {
      enabled: boolean;
      domain: string;
      clientId: string;
      clientSecret: string;
      clientSecretConfigured?: boolean;
    };
    okta: {
      enabled: boolean;
      issuerUrl: string;
      clientId: string;
      clientSecret: string;
      clientSecretConfigured?: boolean;
    };
    firebaseAuth: {
      enabled: boolean;
      projectId: string;
      webApiKey: string;
      authDomain: string;
    };
  };
  messaging: {
    twilio: {
      enabled: boolean;
      accountSid: string;
      authToken: string;
      authTokenConfigured?: boolean;
      fromNumber: string;
      whatsappFromNumber: string;
    };
    fcm: {
      enabled: boolean;
      vapidKey: string;
      serverKeyOrJson: string;
      serverKeyConfigured?: boolean;
    };
    whatsappCloudOverride: {
      enabled: boolean;
      phoneNumberId: string;
      verifyToken: string;
      verifyTokenConfigured?: boolean;
      accessToken: string;
      accessTokenConfigured?: boolean;
    };
    smtp: {
      enabled: boolean;
      host: string;
      port: number;
      secure: boolean;
      username: string;
      password: string;
      passwordConfigured?: boolean;
      fromEmail: string;
      fromName: string;
    };
  };
  crm: {
    hubspot: {
      enabled: boolean;
      portalId: string;
      accessToken: string;
      accessTokenConfigured?: boolean;
      syncNewCustomers: boolean;
      syncServiceRequests: boolean;
    };
    zoho: {
      enabled: boolean;
      region: 'in' | 'com' | 'eu';
      clientId: string;
      refreshToken: string;
      refreshTokenConfigured?: boolean;
      syncNewCustomers: boolean;
    };
    salesforce: {
      enabled: boolean;
      instanceUrl: string;
      clientId: string;
      accessToken: string;
      accessTokenConfigured?: boolean;
    };
    supportWidget: {
      provider: 'none' | 'tawk' | 'crisp' | 'freshdesk' | 'whatsapp';
      widgetIdOrLink: string;
      autoCreateTickets: boolean;
    };
  };
  maps: {
    googleMaps: {
      enabled: boolean;
      browserApiKey: string;
      serverGeocodingKey: string;
      serverGeocodingKeyConfigured?: boolean;
      defaultLat: number;
      defaultLng: number;
      maxDeliveryRadiusKm: number;
      fallbackOnQuotaExceeded: boolean;
    };
  };
  analytics: {
    ga4Enabled: boolean;
    ga4MeasurementId: string;
    firebaseAppId: string;
    sentryDsn: string;
    crashlyticsEnabled: boolean;
    crashMonitoringEnabled: boolean;
  };
  automation: {
    zapierWebhookUrl: string;
    makeWebhookUrl: string;
    n8nWebhookUrl: string;
    customWebhookUrl: string;
    webhookSecret: string;
    webhookSecretConfigured?: boolean;
    enabledEvents: {
      job_created: boolean;
      payment_paid: boolean;
      print_completed: boolean;
      service_request_submitted: boolean;
      customer_registered: boolean;
      crash_reported: boolean;
    };
  };
  extras: {
    storageBackup: {
      provider: 'none' | 's3' | 'r2' | 'gdrive';
      endpointOrBucket: string;
      accessKey: string;
      secretKey: string;
      secretKeyConfigured?: boolean;
      autoArchiveDays: number;
    };
    accountingGst: {
      enabled: boolean;
      gstin: string;
      legalName: string;
      hsnSacCode: string;
      gstRatePercent: number;
      tallyOrZohoSyncUrl: string;
    };
    system: {
      websiteBrandName?: string;
      googleSiteVerification: string;
      facebookDomainVerification: string;
      maintenanceMode: boolean;
      maintenanceMessage: string;
    };
  };
  updatedAt?: string;
}

export interface PlatformPublicIntegrations {
  ga4Enabled: boolean;
  ga4MeasurementId: string;
  crashMonitoringEnabled: boolean;
  mapsBrowserKey: string;
  defaultLat: number;
  defaultLng: number;
  supportWidget: {
    provider: 'none' | 'tawk' | 'crisp' | 'freshdesk' | 'whatsapp';
    widgetIdOrLink: string;
  };
  websiteBrandName?: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  googleSiteVerification: string;
  facebookDomainVerification: string;
  gstEnabled: boolean;
  gstRatePercent: number;
  gstin: string;
  authProviders: {
    customerSso: boolean;
    googleEnabled: boolean;
    auth0Enabled: boolean;
    oktaEnabled: boolean;
    firebaseEnabled: boolean;
  };
}

export interface CrashTelemetryEvent {
  id: string;
  message: string;
  source: string;
  stack?: string;
  url?: string;
  userAgent?: string;
  timestamp: string;
}

export interface WebhookDeliveryLog {
  id: string;
  event: string;
  target: string;
  urlPreview: string;
  ok: boolean;
  statusCode: number;
  message: string;
  timestamp: string;
}

export interface AuthStatus {
  configured: boolean;
  envControlled: boolean;
  authenticated: boolean;
  role?: AdminRole;
  shopId?: string | null;
  shopName?: string | null;
  shops?: Array<{
    id: string;
    slug: string;
    shopName: string;
    ownerPasswordConfigured: boolean;
  }>;
}

export interface AdminCustomerSummary {
  phone: string;
  name: string;
  shopId: string;
  shopName: string;
  registered: boolean;
  loyaltyPoints: number;
  totalJobs: number;
  paidJobs: number;
  totalSpent: number;
  lastJobAt: string;
}

export interface PlatformCommissionSettings {
  adminCommissionUpiId: string;
  adminCommissionPayeeName: string;
  commissionNote: string;
}

export type CommissionPayoutStatus = 'pending_verification' | 'verified' | 'rejected';

export interface CommissionPayoutRecord {
  id: string;
  shopId: string;
  shopName: string;
  amount: number;
  utrNumber: string;
  note?: string;
  status: CommissionPayoutStatus;
  submittedByRole: AdminRole;
  createdAt: string;
  verifiedAt?: string;
  rejectionReason?: string;
}

export interface ShopCommissionLedger {
  shopId: string;
  shopName: string;
  shopSlug: string;
  commissionPercent: number;
  grossRevenue: number;
  commissionEarned: number;
  commissionSettled: number;
  pendingCommissionSubmission: number;
  pendingDue: number;
  shopNetAmount: number;
}

export interface CommissionOverviewResponse {
  role: AdminRole;
  platformSettings: PlatformCommissionSettings;
  shops: ShopCommissionLedger[];
  payouts: CommissionPayoutRecord[];
  totals: {
    grossRevenue: number;
    commissionEarned: number;
    commissionSettled: number;
    pendingDue: number;
  };
}

export interface IntegrationStatus {
  whatsappTokenSet: boolean;
  whatsappVerifySet: boolean;
  whatsappPhoneIdSet: boolean;
  paymentSecretSet: boolean;
  adminEnvOverride: boolean;
  webhookUrl: string;
  paymentWebhookUrl: string;
}

export interface DailyVolumePoint {
  dateKey: string;
  label: string;
  bwPages: number;
  colorPages: number;
  totalPages: number;
  jobsCount: number;
  revenue: number;
}

export interface ShopTrendMeta {
  id: string;
  name: string;
  slug: string;
  totalRevenue: number;
  commissionPercent?: number;
  totalCommission?: number;
  shopNetAmount?: number;
  totalJobs: number;
  totalPages: number;
  whatsappJobs: number;
  sharePercent: number;
  color: string;
}

export type ShopRevenueTrendPoint = {
  dateKey: string;
  label: string;
} & Record<string, number | string>;

export interface PeakHourPoint {
  hour: number;
  hourLabel: string;
  shortHour: string;
  jobsCount: number;
  pagesCount: number;
  revenue: number;
  bwJobs: number;
  colorJobs: number;
}

export interface AdminAnalyticsResponse {
  days: number;
  shopFilter: string;
  summary: {
    totalRevenue: number;
    totalCommission?: number;
    totalShopNet?: number;
    totalJobs: number;
    paidJobs: number;
    totalPages: number;
    bwPages: number;
    colorPages: number;
    avgOrderValue: number;
    peakHourLabel: string;
    peakHourJobs: number;
    topShopName: string;
    topShopRevenue: number;
  };
  dailyVolume: DailyVolumePoint[];
  shopsMeta: ShopTrendMeta[];
  revenueTrendsPerShop: ShopRevenueTrendPoint[];
  peakHours: PeakHourPoint[];
}

export type ServiceFieldType =
  | 'text'
  | 'number'
  | 'tel'
  | 'email'
  | 'url'
  | 'date'
  | 'time'
  | 'textarea'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'file'
  | 'section';

export interface ServiceFormField {
  id: string;
  label: string;
  labelHi?: string;
  type: ServiceFieldType;
  required: boolean;
  placeholder?: string;
  helpText?: string;
  defaultValue?: string;
  options?: string[];
}

export type FormIntegrationPreset =
  | 'custom_rest'
  | 'google_sheets'
  | 'supabase'
  | 'firebase_rest'
  | 'n8n_zapier'
  | 'airtable';

export interface FormIntegrationConfig {
  saveToDatabase: boolean;
  webhookEnabled: boolean;
  webhookPreset: FormIntegrationPreset;
  webhookUrl: string;
  httpMethod: 'POST' | 'PUT' | 'PATCH';
  authHeaderName?: string;
  authHeaderValue?: string;
  authHeaderConfigured?: boolean;
  customHeadersJson?: string;
  notifyOnPaymentUpdate?: boolean;
}

export interface DigitalServiceItem {
  id: string;
  shopId: string;
  code: string;
  slug?: string;
  unlisted?: boolean;
  title: string;
  titleHi?: string;
  category: string;
  description: string;
  pricingMode: 'fixed' | 'auto_plus_fee' | 'quote_later' | 'free';
  basePrice: number;
  serviceFeeFlat?: number;
  serviceFeePercent?: number;
  autoFeeSourceFieldId?: string;
  allowGuestSubmit?: boolean;
  aiGenerated?: boolean;
  sourceUrl?: string;
  automationTemplateId?: string;
  integrations?: FormIntegrationConfig;
  active: boolean;
  isDefault?: boolean;
  fields: ServiceFormField[];
  createdAt: string;
  updatedAt: string;
}

export type ServiceRequestStatus =
  | 'submitted'
  | 'quoted'
  | 'payment_pending'
  | 'paid'
  | 'processing'
  | 'ready'
  | 'completed'
  | 'rejected';

export interface ServiceRequestAttachment {
  id: string;
  fieldId: string;
  fieldLabel: string;
  originalFilename: string;
  storedFilename: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt?: string;
}

export interface ServiceIntegrationDeliveryLog {
  id: string;
  target: string;
  ok: boolean;
  statusCode: number;
  message: string;
  timestamp: string;
}

export interface ServiceRequestItem {
  id: string;
  requestCode: string;
  serviceId: string;
  serviceTitle: string;
  category: string;
  shopId: string;
  shopName: string;
  customerPhone: string;
  customerName: string;
  isGuestSubmission?: boolean;
  sourcePostId?: string;
  formValues: Record<string, string>;
  attachments: ServiceRequestAttachment[];
  baseAmount?: number;
  serviceFeeAmount?: number;
  quotedAmount: number | null;
  paymentWaived?: boolean;
  paymentStatus: PaymentStatus;
  paymentMethod?: PaymentMethodType;
  utrNumber?: string;
  paidAt?: string;
  status: ServiceRequestStatus;
  adminNote?: string;
  resultAttachment?: ServiceRequestAttachment;
  resultAttachments?: ServiceRequestAttachment[];
  linkedPrintJobId?: string;
  upiUri?: string;
  integrationLogs?: ServiceIntegrationDeliveryLog[];
  createdAt: string;
  updatedAt: string;
}

export type AnnouncementTone = 'info' | 'urgent' | 'offer';

export interface AnnouncementItem {
  id: string;
  shopId: string;
  scope: 'global' | 'shop';
  text: string;
  linkUrl?: string;
  linkLabel?: string;
  tone: AnnouncementTone;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface ResumeEducationEntry {
  id: string;
  degree: string;
  institution: string;
  year: string;
  score?: string;
}

export interface ResumeExperienceEntry {
  id: string;
  role: string;
  organization: string;
  duration: string;
  details: string;
}

export interface ResumeData {
  template: ResumeTemplateId;
  accentColor?: string;
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  address: string;
  linkedinOrWebsite?: string;
  photoDataUrl?: string;
  summary: string;
  education: ResumeEducationEntry[];
  experience: ResumeExperienceEntry[];
  skills: string;
  languages: string;
  certifications: string;
  declaration?: string;
}

export interface SavedResumeRecord {
  id: string;
  title: string;
  data: ResumeData;
  createdAt: string;
  updatedAt: string;
}

export type OfflineSyncMutationType =
  | 'update_settings'
  | 'job_action'
  | 'upsert_service'
  | 'delete_service'
  | 'upsert_announcement'
  | 'delete_announcement'
  | 'service_request_action'
  | 'counter_print_job';

export interface OfflineSyncMutation {
  mutationId: string;
  type: OfflineSyncMutationType;
  shopId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface OfflineSyncSnapshot {
  serverTime: string;
  role: AdminRole;
  shops: ShopConfig[];
  jobs: PrintJob[];
  batches: PrintBatch[];
  services: DigitalServiceItem[];
  posts?: PortalPostItem[];
  serviceRequests: ServiceRequestItem[];
  announcements: AnnouncementItem[];
  customers: AdminCustomerSummary[];
  payouts?: CommissionPayoutRecord[];
  platformSettings?: PlatformCommissionSettings;
}

export interface OfflineSyncResult {
  ok: boolean;
  appliedIds: string[];
  errors: Array<{ mutationId: string; error: string }>;
  snapshot: OfflineSyncSnapshot;
}

export interface FormAutomationFieldMapping {
  id: string;
  portalLabel: string;
  portalSelector: string;
  sourceType: 'service_field' | 'customer_profile' | 'static';
  sourceKey: string;
  language: 'en' | 'hi' | 'both';
  fieldType?: 'text' | 'textarea' | 'select' | 'date' | 'number' | 'checkbox' | 'radio';
  placeholderHint?: string;
  staticValue?: string;
  options?: string[];
  waitsForLoad?: boolean;
}

export interface FormAutomationLearnedStep {
  id: string;
  order: number;
  action: 'goto' | 'click' | 'fill' | 'select' | 'wait' | 'upload';
  stage: 'gateway' | 'login' | 'service_nav' | 'form_fill' | 'upload' | 'submit';
  label: string;
  selector?: string;
  fallbackText?: string;
  url?: string;
  sourceKey?: string;
  staticValue?: string;
  fieldType?: FormAutomationFieldMapping['fieldType'];
}

export interface FormAutomationRecordedEvent {
  id: string;
  timestamp: string;
  action: 'goto' | 'click' | 'input' | 'select' | 'file';
  pageUrl: string;
  pageTitle?: string;
  selector: string;
  fallbackText?: string;
  tagName?: string;
  inputType?: string;
  label?: string;
  sampleValue?: string;
  suggestedSourceKey?: string;
  isSensitive?: boolean;
}

export interface InstalledBrowserInfo {
  id: string;
  name: string;
  engine: 'edge' | 'chrome' | 'brave' | 'vivaldi' | 'opera' | 'chromium' | 'firefox' | 'custom';
  executablePath: string;
  version?: string;
  cdpSupported: boolean;
  isDefault?: boolean;
  source?: 'system' | 'registry' | 'custom';
}

export interface AutomationBrowserPreference {
  mode: 'auto' | 'browser_id' | 'custom_path';
  browserId?: string;
  browserName?: string;
  executablePath?: string;
  updatedAt?: string;
}

export interface FormAutomationLearnSession {
  id: string;
  templateId?: string;
  portalName: string;
  portalUrl: string;
  browserId?: string;
  browserExecutablePath?: string;
  active: boolean;
  startedAt: string;
  updatedAt: string;
  events: FormAutomationRecordedEvent[];
}

export interface FormAutomationTemplate {
  id: string;
  presetKey?: string;
  version?: number;
  name: string;
  nameHi?: string;
  category: string;
  portalType?: 'govt_csc' | 'govt_central' | 'transport_id' | 'education_job' | 'banking_tax' | 'custom';
  authMode?: 'login_captcha_otp' | 'otp_only' | 'direct_form';
  portalUrl: string;
  loginUrl: string;
  loginGatewaySelector?: string;
  loginGatewayKeywords?: string[];
  usernameSelector: string;
  passwordSelector: string;
  captchaSelector: string;
  autoSolveCaptcha?: boolean;
  loginSubmitSelector: string;
  otpPromptKeywords: string[];
  serviceSelectKeywords: string[];
  selfDeclarationUploadSelector?: string;
  submitButtonSelector: string;
  portalUsername: string;
  portalPassword: string;
  portalPasswordConfigured?: boolean;
  selfDocTitle: string;
  selfDocBodyTemplate: string;
  fieldMappings: FormAutomationFieldMapping[];
  learnedSteps?: FormAutomationLearnedStep[];
  learnedVerified?: boolean;
  lastLearnedAt?: string;
  preferredBrowserId?: string;
  linkedServiceId?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type FormAutomationRunStatus =
  | 'idle'
  | 'queued_for_pc'
  | 'opening_portal'
  | 'analyzing_page'
  | 'filling_login'
  | 'solving_captcha'
  | 'waiting_captcha'
  | 'waiting_otp'
  | 'selecting_service'
  | 'playing_learned_steps'
  | 'filling_fields'
  | 'waiting_load'
  | 'staging_documents'
  | 'verifying_fields'
  | 'awaiting_admin_submit_permission'
  | 'submitted'
  | 'cancelled'
  | 'error';

export interface FormAutomationLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'ok';
  message: string;
}

export interface FormAutomationAttachment {
  filename: string;
  mimeType: string;
  base64: string;
  targetSelector?: string;
  label?: string;
}

export interface FormAutomationScannedField {
  tagName: string;
  inputType: string;
  label: string;
  selector: string;
  nameAttr?: string;
  idAttr?: string;
  placeholder?: string;
  options?: string[];
  suggestedSourceKey: string;
  waitsForLoad?: boolean;
}

export interface FormAutomationVerificationField {
  label: string;
  sourceKey: string;
  expected: string;
  actual: string;
  matched: boolean;
  status: 'matched' | 'mismatch' | 'missing' | 'skipped';
}

export interface FormAutomationVerificationReport {
  verifiedAt: string;
  totalChecked: number;
  matchedCount: number;
  mismatchCount: number;
  missingCount: number;
  allVerified: boolean;
  fields: FormAutomationVerificationField[];
}

export interface FormAutomationInspectResult {
  requestId: string;
  pageTitle: string;
  pageUrl: string;
  scannedAt: string;
  fields: FormAutomationScannedField[];
  detectedGatewaySelector?: string;
  detectedGatewayLabel?: string;
  detectedLoginPage?: boolean;
  detectedCaptchaSelector?: string;
  detectedSubmitSelector?: string;
  detectedFileSelectors?: string[];
  aiSummary?: string;
}

export interface FormAutomationRun {
  id: string;
  runCode: string;
  templateId: string;
  templateName: string;
  portalUrl: string;
  browserId?: string;
  browserName?: string;
  browserExecutablePath?: string;
  serviceRequestId?: string;
  requestCode?: string;
  customerName: string;
  customerPhone: string;
  languageMode: 'en' | 'hi' | 'both';
  status: FormAutomationRunStatus;
  statusMessage: string;
  captchaInput?: string;
  otpInput?: string;
  captchaPreviewBase64?: string;
  autoCaptchaAttempts?: number;
  aiSolvedCaptchaText?: string;
  analyzedGatewayInfo?: string;
  preparedData: Record<string, string>;
  generatedDocName?: string;
  generatedDocBase64?: string;
  extraAttachments?: FormAutomationAttachment[];
  stagingFolderPath?: string;
  verificationReport?: FormAutomationVerificationReport;
  adminSubmitApproved: boolean;
  createdAt: string;
  updatedAt: string;
  logs: FormAutomationLogEntry[];
}

