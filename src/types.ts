export type Language = 'hi' | 'en';

export type AppTab = 'print' | 'whatsapp' | 'kiosk' | 'admin' | 'support';
export type AdminRole = 'super_admin' | 'shop_owner';

export type ColorMode = 'bw' | 'color';
export type PaperSize = 'A4' | 'A3' | 'Letter' | 'Legal' | 'Photo_4x6';
export type PaperType = 'normal' | 'gsm_80' | 'gsm_100' | 'glossy';
export type PhotoApprovalStatus = 'not_required' | 'pending_approval' | 'approved' | 'rejected';
export type PrinterPropertyProfile = 'standard_bw' | 'standard_color' | 'high_photo_glossy';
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

export interface AdSenseSettings {
  enabled: boolean;
  publisherId: string;
  topBannerSlotId: string;
  bottomBannerSlotId: string;
  adFormat: 'auto' | 'horizontal' | 'rectangle';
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
  adsense?: AdSenseSettings;
  announcements?: AnnouncementItem[];
  services?: DigitalServiceItem[];
  shops: PublicShopSummary[];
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

export type ServiceFieldType = 'text' | 'number' | 'tel' | 'date' | 'textarea' | 'select' | 'file';

export interface ServiceFormField {
  id: string;
  label: string;
  labelHi?: string;
  type: ServiceFieldType;
  required: boolean;
  placeholder?: string;
  options?: string[];
}

export interface DigitalServiceItem {
  id: string;
  shopId: string;
  code: string;
  title: string;
  titleHi?: string;
  category: string;
  description: string;
  pricingMode: 'fixed' | 'auto_plus_fee' | 'quote_later';
  basePrice: number;
  serviceFeeFlat?: number;
  serviceFeePercent?: number;
  autoFeeSourceFieldId?: string;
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
  formValues: Record<string, string>;
  attachments: ServiceRequestAttachment[];
  baseAmount?: number;
  serviceFeeAmount?: number;
  quotedAmount: number | null;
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
  template: 'classic' | 'modern' | 'compact';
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
