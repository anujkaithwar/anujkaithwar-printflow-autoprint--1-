import React, { useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  CreditCard,
  Crop,
  Eye,
  FileText,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Minus,
  Navigation,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Trash2,
  Truck,
  Wallet,
} from 'lucide-react';
import { getPaperTypeLabel, getPrinterProfileLabel, getStatusLabel } from '../i18n';
import type {
  ColorMode,
  CustomerProfile,
  FulfillmentMode,
  Language,
  PaperSize,
  PaperType,
  PaymentGatewayProvider,
  PrintBatch,
  PrintJob,
  PrintSides,
  PublicConfig,
} from '../types';
import { apiUrl } from '../utils/api';
import { DeliveryLiveMap } from './DeliveryLiveMap';
import { PrintPreviewModal, type PreviewFileTarget } from './PrintPreviewModal';
import { PrintStatus } from './PrintStatus';

interface BatchPrintWorkspaceProps {
  lang: Language;
  config: PublicConfig;
  batch: PrintBatch;
  jobs: PrintJob[];
  qrDataUrl: string;
  customerToken: string;
  customerProfile: CustomerProfile | null;
  customerPhone: string;
  loyaltyBalance: { phone: string; points: number; totalJobsCompleted: number } | null;
  uploading: boolean;
  updatingJobId: string | null;
  paying: boolean;
  payingCod: boolean;
  payingWithLoyalty: boolean;
  verifyingGateway: boolean;
  launchingCheckout: boolean;
  gatewaySession: {
    gateway: PaymentGatewayProvider;
    orderId: string;
    environment?: 'sandbox' | 'production';
    checkoutUrl?: string;
    paymentSessionId?: string;
    keyId?: string;
    amountPaise?: number;
  } | null;
  onAddMoreFiles: (files: FileList | File[]) => void;
  onUpdateJobOption: (
    jobId: string,
    patch: {
      colorMode?: ColorMode;
      paperSize?: PaperSize;
      paperType?: PaperType;
      sides?: PrintSides;
      copies?: number;
      pageRange?: string;
    }
  ) => void;
  onRemoveJob: (jobId: string) => void;
  onEditJobInStudio: (job: PrintJob) => void;
  onResetBatch: () => void;
  onPaySandbox: () => void;
  onPayCod: () => void;
  onPayLoyalty: (phoneToSend: string) => void;
  onGatewayCheckout: (gateway: PaymentGatewayProvider) => void;
  onLaunchCashfree: (
    paymentSessionId: string,
    environment: 'sandbox' | 'production',
    orderId: string,
    target: '_modal' | '_self' | '_top' | '_blank'
  ) => void;
  onLaunchRazorpay: (orderId: string, keyId: string, amountPaise: number) => void;
  onVerifyGateway: (gateway: PaymentGatewayProvider, orderId: string) => void;
  onSetDeliveryMode: (mode: FulfillmentMode) => void;
  onRequireCustomerLogin: () => void;
  deliveryForm: {
    expanded: boolean;
    setExpanded: (v: boolean) => void;
    fullName: string;
    setFullName: (v: string) => void;
    phone: string;
    setPhone: (v: string) => void;
    line1: string;
    setLine1: (v: string) => void;
    landmark: string;
    setLandmark: (v: string) => void;
    city: string;
    setCity: (v: string) => void;
    pincode: string;
    setPincode: (v: string) => void;
    lat: number | null;
    lng: number | null;
    setCoords: (lat: number, lng: number) => void;
    showMapPicker: boolean;
    setShowMapPicker: (v: boolean) => void;
    savingDelivery: boolean;
    locatingGps: boolean;
    onFillGps: () => void;
    onApplySavedAddress: (addr: NonNullable<CustomerProfile['savedAddresses']>[number]) => void;
  };
  onJobLiveUpdate: (updated: PrintJob) => void;
}

export const BatchPrintWorkspace: React.FC<BatchPrintWorkspaceProps> = ({
  lang,
  config,
  batch,
  jobs,
  qrDataUrl,
  customerToken,
  customerProfile,
  customerPhone,
  loyaltyBalance,
  uploading,
  updatingJobId,
  paying,
  payingCod,
  payingWithLoyalty,
  verifyingGateway,
  launchingCheckout,
  gatewaySession,
  onAddMoreFiles,
  onUpdateJobOption,
  onRemoveJob,
  onEditJobInStudio,
  onResetBatch,
  onPaySandbox,
  onPayCod,
  onPayLoyalty,
  onGatewayCheckout,
  onLaunchCashfree,
  onLaunchRazorpay,
  onVerifyGateway,
  onSetDeliveryMode,
  onRequireCustomerLogin,
  deliveryForm,
  onJobLiveUpdate,
}) => {
  const addMoreRef = useRef<HTMLInputElement | null>(null);
  const [rangeDrafts, setRangeDrafts] = useState<Record<string, string>>({});
  const [loyaltyPhoneConfirm, setLoyaltyPhoneConfirm] = useState('');
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);

  const isPaid = batch.paymentStatus === 'paid';
  const isCodConfirmed = Boolean(
    batch.paymentMethod === 'cod' && jobs.some((j) => j.printStatus !== 'awaiting_payment')
  );
  const isOrderConfirmed = isPaid || isCodConfirmed;

  // Group jobs by routed printer so user clearly sees Photo vs Color vs B&W routing
  const routeGroups = jobs.reduce<Record<string, number>>((acc, j) => {
    const p = j.assignedPrinter || config.printers.bwPrinterName;
    acc[p] = (acc[p] || 0) + 1;
    return acc;
  }, {});

  const totalDetectedPages = jobs.reduce((sum, j) => sum + Math.max(1, j.detectedPages || 1), 0);
  const totalOrderedPages = jobs.reduce(
    (sum, j) => sum + j.printablePages * Math.max(1, j.options.copies),
    0
  );
  const bwOrderedPages = jobs.reduce(
    (sum, j) =>
      sum + (j.options.colorMode === 'bw' ? j.printablePages * Math.max(1, j.options.copies) : 0),
    0
  );
  const colorOrderedPages = jobs.reduce(
    (sum, j) =>
      sum + (j.options.colorMode === 'color' ? j.printablePages * Math.max(1, j.options.copies) : 0),
    0
  );

  const previewItems: PreviewFileTarget[] = jobs.map((j) => ({
    id: j.id,
    filename: j.originalFilename,
    url: apiUrl(`/api/jobs/${j.id}/file?forPrint=1`),
    mimeType: j.mimeType,
    detectedPages: j.detectedPages,
    pageRange: rangeDrafts[j.id] ?? j.options.pageRange ?? 'all',
    colorMode: j.options.colorMode,
    paperSize: j.options.paperSize,
    copies: j.options.copies,
  }));

  const gateways = config.payment.gateways;
  const enabledGateways: Array<{ id: PaymentGatewayProvider; label: string }> = [];
  if (gateways?.cashfree?.enabled || config.payment.activeGateway === 'cashfree') {
    enabledGateways.push({ id: 'cashfree', label: 'Cashfree (UPI / Card / NetBanking)' });
  }
  if (gateways?.razorpay?.enabled || config.payment.activeGateway === 'razorpay') {
    enabledGateways.push({ id: 'razorpay', label: 'Razorpay Checkout' });
  }
  if (gateways?.phonepe?.enabled || config.payment.activeGateway === 'phonepe') {
    enabledGateways.push({ id: 'phonepe', label: 'PhonePe Business PG' });
  }
  if (gateways?.paytm?.enabled || config.payment.activeGateway === 'paytm') {
    enabledGateways.push({ id: 'paytm', label: 'Paytm Payment Gateway' });
  }
  enabledGateways.sort((a, b) =>
    a.id === config.payment.activeGateway ? -1 : b.id === config.payment.activeGateway ? 1 : 0
  );

  const minPages = Math.max(1, config.delivery?.minPages || 100);
  const deliveryEligible = totalOrderedPages >= minPages;
  const isDeliverySelected = batch.fulfillmentMode === 'delivery';
  const deliveryFee = Number(config.delivery?.deliveryCharge || 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Multi-File Queue & Per-File Controls */}
      <div className="lg:col-span-7 space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <p className="text-xs font-mono font-semibold text-blue-700">
                {batch.batchCode} · {jobs.length} {lang === 'hi' ? 'फाइलें' : 'files'} ·{' '}
                {totalOrderedPages} {lang === 'hi' ? 'कुल पेज' : 'total pages'}
              </p>
              <h2 className="mt-1 text-base sm:text-lg font-bold text-slate-900">
                {lang === 'hi'
                  ? 'मल्टी-फाइल प्रिंट बैच (ऑटो प्रिंटर रूटिंग)'
                  : 'Multi-File Print Batch (Auto Printer Routing)'}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPreviewIdx(0)}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'प्रिंट प्रीव्यू' : 'Print Preview'}</span>
              </button>

              {!isOrderConfirmed && (
                <>
                  <input
                    ref={addMoreRef}
                    type="file"
                    multiple
                    className="hidden"
                    accept={config.formats.allowedExtensions.join(',')}
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        onAddMoreFiles(e.target.files);
                      }
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => addMoreRef.current?.click()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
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
                onClick={onResetBatch}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'नया प्रिंट' : 'New Print'}</span>
              </button>
            </div>
          </div>

          {/* Grand Total Page Count Banner Across Multiple PDFs & Images */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-bold text-blue-950">
              {lang === 'hi'
                ? `सभी ${jobs.length} फाइलों में कुल पेज: ${totalDetectedPages} मूल पेज · ${totalOrderedPages} पेज प्रिंट होंगे`
                : `Total across all ${jobs.length} files: ${totalDetectedPages} detected pages · ${totalOrderedPages} pages to print`}
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] font-semibold text-slate-700">
              <span>B&amp;W: {bwOrderedPages}p</span>
              <span>Color: {colorOrderedPages}p</span>
            </div>
          </div>

          {/* Live Printer Routing Breakdown Strip */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs space-y-1">
            <p className="font-semibold text-slate-800 flex items-center gap-1.5">
              <Printer className="w-3.5 h-3.5 text-blue-600" />
              <span>
                {lang === 'hi'
                  ? 'प्रत्येक फाइल अपने सही प्रिंटर पर ऑटो-रूट होगी:'
                  : 'Automatic per-file printer routing active:'}
              </span>
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600">
              {Object.entries(routeGroups).map(([printerName, count]) => (
                <span key={printerName}>
                  <strong className="text-slate-900">{printerName}</strong> · {count}{' '}
                  {count === 1 ? 'file' : 'files'}
                </span>
              ))}
            </div>
          </div>

          {/* Individual File Rows */}
          <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
            {jobs.map((job, jobIndex) => {
              const isImg = job.mimeType.startsWith('image/');
              const isPdf = job.fileExtension === '.pdf';
              const isUpdating = updatingJobId === job.id;
              const currentRange = rangeDrafts[job.id] ?? (job.options.pageRange || 'all');

              return (
                <div key={job.id} className="py-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0 overflow-hidden">
                        {isImg ? (
                          <img
                            src={apiUrl(`/api/jobs/${job.id}/file`)}
                            alt={job.originalFilename}
                            className="w-full h-full object-cover"
                          />
                        ) : isPdf ? (
                          <FileText className="w-4 h-4 text-blue-600" />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-slate-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate max-w-[260px] sm:max-w-[340px]">
                          {job.originalFilename}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {job.code} · {job.fileExtension.replace('.', '').toUpperCase()} ·{' '}
                          {job.options.isPhotoSheet && job.options.photoCount
                            ? `${job.options.photoCount} photos (${job.printablePages} sheet) · `
                            : `${job.printablePages}/${job.detectedPages}p · `}
                          <span className="text-blue-700 font-semibold">{job.assignedPrinter}</span>
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                          {job.printerProfile && (
                            <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">
                              {getPrinterProfileLabel(job.printerProfile, lang)}
                            </span>
                          )}
                          {job.photoApprovalStatus === 'pending_approval' && (
                            <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-900">
                              {lang === 'hi' ? 'एडमिन अप्रूवल बाकी' : 'Needs Admin Approval'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-sm font-bold tabular-nums text-slate-900">
                        ₹{job.pricingBreakdown.totalAmount.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPreviewIdx(jobIndex)}
                        className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        title={lang === 'hi' ? 'प्रिंट प्रीव्यू' : 'Print Preview'}
                      >
                        <Eye className="w-3 h-3 text-blue-600" />
                        <span>{lang === 'hi' ? 'प्रीव्यू' : 'Preview'}</span>
                      </button>
                      {!isOrderConfirmed && (isImg || isPdf) && (
                        <button
                          type="button"
                          onClick={() => onEditJobInStudio(job)}
                          className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          title={lang === 'hi' ? 'एडिट / क्रॉप करें' : 'Edit / Crop'}
                        >
                          <Crop className="w-3 h-3 text-blue-600" />
                          <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                        </button>
                      )}
                      {!isOrderConfirmed && (
                        <button
                          type="button"
                          onClick={() => onRemoveJob(job.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          aria-label="Remove file from batch"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Per-File Print Settings */}
                  {!isOrderConfirmed ? (
                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                      <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => onUpdateJobOption(job.id, { colorMode: 'bw' })}
                          className={`flex-1 py-1.5 rounded-md font-semibold cursor-pointer ${
                            job.options.colorMode === 'bw'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600'
                          }`}
                        >
                          B&amp;W
                        </button>
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => onUpdateJobOption(job.id, { colorMode: 'color' })}
                          className={`flex-1 py-1.5 rounded-md font-semibold cursor-pointer ${
                            job.options.colorMode === 'color'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          Color
                        </button>
                      </div>

                      <select
                        disabled={isUpdating}
                        value={job.options.paperSize}
                        onChange={(e) =>
                          onUpdateJobOption(job.id, { paperSize: e.target.value as PaperSize })
                        }
                        className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 font-medium text-slate-800"
                      >
                        <option value="A4">A4</option>
                        <option value="A3">A3</option>
                        <option value="Letter">Letter</option>
                        <option value="Legal">Legal</option>
                        <option value="Photo_4x6">Photo 4×6</option>
                      </select>

                      <select
                        disabled={isUpdating}
                        value={job.options.paperType || 'normal'}
                        onChange={(e) =>
                          onUpdateJobOption(job.id, { paperType: e.target.value as PaperType })
                        }
                        className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 font-medium text-slate-800"
                        title={lang === 'hi' ? 'पेपर क्वालिटी' : 'Paper Quality'}
                      >
                        <option value="normal">Normal (₹0)</option>
                        <option value="gsm_80">
                          80 GSM (+₹{config.pricing.paper80GsmExtra ?? 1})
                        </option>
                        <option value="gsm_100">
                          100 GSM (+₹{config.pricing.paper100GsmExtra ?? 3})
                        </option>
                        <option value="glossy">
                          Glossy (+₹{config.pricing.paperGlossyExtra ?? 15})
                        </option>
                      </select>

                      <select
                        disabled={isUpdating}
                        value={job.options.sides}
                        onChange={(e) =>
                          onUpdateJobOption(job.id, { sides: e.target.value as PrintSides })
                        }
                        className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 font-medium text-slate-800"
                      >
                        <option value="single">{lang === 'hi' ? 'सिंगल' : '1-Side'}</option>
                        <option value="double">{lang === 'hi' ? 'दोनों तरफ' : '2-Side'}</option>
                      </select>

                      <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-1.5">
                        <button
                          type="button"
                          disabled={isUpdating || job.options.copies <= 1}
                          onClick={() =>
                            onUpdateJobOption(job.id, {
                              copies: Math.max(1, job.options.copies - 1),
                            })
                          }
                          className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono font-bold text-slate-900">
                          {job.options.copies}×
                        </span>
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() =>
                            onUpdateJobOption(job.id, { copies: job.options.copies + 1 })
                          }
                          className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <input
                        type="text"
                        disabled={isUpdating || job.detectedPages <= 1}
                        value={currentRange}
                        onChange={(e) =>
                          setRangeDrafts((prev) => ({ ...prev, [job.id]: e.target.value }))
                        }
                        onBlur={() => {
                          const cleaned = (rangeDrafts[job.id] ?? job.options.pageRange).trim() || 'all';
                          if (cleaned !== job.options.pageRange) {
                            onUpdateJobOption(job.id, { pageRange: cleaned });
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const cleaned =
                              (rangeDrafts[job.id] ?? job.options.pageRange).trim() || 'all';
                            onUpdateJobOption(job.id, { pageRange: cleaned });
                          }
                        }}
                        placeholder="all / 1-3"
                        className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 font-mono text-slate-800 disabled:bg-slate-100"
                        title={lang === 'hi' ? 'पेज रेंज (जैसे 1-3)' : 'Page range e.g. 1-3'}
                      />
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <span className="font-mono">
                        {job.options.colorMode === 'color' ? 'Color' : 'B&W'} ·{' '}
                        {job.options.paperSize.replace('_', ' ')} ·{' '}
                        {getPaperTypeLabel(job.options.paperType, lang)} · {job.options.copies}× ·{' '}
                        {job.options.sides}
                      </span>
                      <span className="font-semibold text-blue-700">
                        {getStatusLabel(job.printStatus, lang)}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right: Combined Checkout & Live Batch Tracking */}
      <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-semibold text-slate-900">
            {lang === 'hi' ? 'संयुक्त बिल व पेमेंट' : 'Combined Batch Bill & Pay'}
          </h3>
          <span className="font-mono text-xs font-semibold text-blue-700">{batch.batchCode}</span>
        </div>

        <div className="space-y-2 text-sm">
          <div className="flex justify-between text-slate-600">
            <span>{lang === 'hi' ? 'कुल फाइलें / पेज' : 'Total Files / Pages'}</span>
            <span className="font-mono tabular-nums text-slate-900">
              {jobs.length} files · {totalOrderedPages} pages
            </span>
          </div>
          {(batch.deliveryCharge ?? 0) > 0 && (
            <div className="flex justify-between text-blue-700">
              <span>{lang === 'hi' ? 'होम डिलीवरी शुल्क' : 'Delivery Charge'}</span>
              <span className="font-mono tabular-nums font-semibold">
                +₹{(batch.deliveryCharge ?? 0).toFixed(2)}
              </span>
            </div>
          )}
          <div className="pt-3 border-t border-slate-200 flex items-baseline justify-between">
            <span className="font-semibold text-slate-900">
              {lang === 'hi' ? 'कुल देय राशि' : 'Total Payable'}
            </span>
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
              ₹{batch.totalAmount.toFixed(2)}
            </span>
          </div>
        </div>

        {!isOrderConfirmed ? (
          <div className="space-y-4 pt-3 border-t border-slate-100">
            {/* 100+ Page Home Delivery Option */}
            {config.delivery?.enabled && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                    <Truck className="w-4 h-4 text-blue-600" />
                    <span>{lang === 'hi' ? 'पिकअप या होम डिलीवरी' : 'Pickup or Delivery'}</span>
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                      deliveryEligible
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {deliveryEligible
                      ? `${totalOrderedPages}p ✓`
                      : `${totalOrderedPages}/${minPages}p`}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={deliveryForm.savingDelivery}
                    onClick={() => onSetDeliveryMode('pickup')}
                    className={`min-h-[40px] rounded-xl border p-2 text-left text-xs cursor-pointer ${
                      !isDeliverySelected && !deliveryForm.expanded
                        ? 'border-blue-600 bg-white text-blue-900'
                        : 'border-slate-200 bg-white/70 text-slate-700'
                    }`}
                  >
                    <span className="block font-bold">
                      {lang === 'hi' ? 'शॉप पिकअप' : 'Shop Pickup'}
                    </span>
                    <span className="block text-[10px] text-slate-500">Free</span>
                  </button>

                  <button
                    type="button"
                    disabled={deliveryForm.savingDelivery || !deliveryEligible}
                    onClick={() => {
                      if (!customerToken) {
                        onRequireCustomerLogin();
                        return;
                      }
                      deliveryForm.setExpanded(true);
                    }}
                    className={`min-h-[40px] rounded-xl border p-2 text-left text-xs cursor-pointer disabled:opacity-50 ${
                      isDeliverySelected || deliveryForm.expanded
                        ? 'border-blue-600 bg-blue-50/70 text-blue-900'
                        : 'border-slate-200 bg-white/70 text-slate-700'
                    }`}
                  >
                    <span className="block font-bold">
                      {lang === 'hi' ? 'होम डिलीवरी' : 'Home Delivery'}
                    </span>
                    <span className="block text-[10px] font-mono text-slate-600">
                      {deliveryFee > 0 ? `+₹${deliveryFee}` : 'Free'}
                    </span>
                  </button>
                </div>

                {deliveryEligible &&
                  customerToken &&
                  (deliveryForm.expanded || isDeliverySelected) && (
                    <div className="pt-2 border-t border-slate-200 space-y-2">
                      {customerProfile?.savedAddresses &&
                        customerProfile.savedAddresses.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {customerProfile.savedAddresses.map((sa, idx) => (
                              <button
                                key={sa.id || idx}
                                type="button"
                                onClick={() => deliveryForm.onApplySavedAddress(sa)}
                                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 cursor-pointer"
                              >
                                {sa.city || sa.pincode}: {sa.addressLine1.slice(0, 18)}...
                              </button>
                            ))}
                          </div>
                        )}
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={deliveryForm.locatingGps}
                          onClick={deliveryForm.onFillGps}
                          className="min-h-[30px] inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-semibold text-blue-800 cursor-pointer"
                        >
                          <Navigation className="w-3 h-3" />
                          <span>{lang === 'hi' ? 'लाइव GPS' : 'Live GPS'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            deliveryForm.setShowMapPicker(!deliveryForm.showMapPicker)
                          }
                          className="min-h-[30px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-800 cursor-pointer"
                        >
                          <MapPin className="w-3 h-3 text-red-600" />
                          <span>{lang === 'hi' ? 'मैप चुनें' : 'Map'}</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <input
                          type="text"
                          value={deliveryForm.fullName}
                          onChange={(e) => deliveryForm.setFullName(e.target.value)}
                          placeholder={lang === 'hi' ? 'नाम *' : 'Full Name *'}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5"
                        />
                        <input
                          type="tel"
                          value={deliveryForm.phone}
                          onChange={(e) => deliveryForm.setPhone(e.target.value)}
                          placeholder={lang === 'hi' ? 'फोन *' : 'Phone *'}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono"
                        />
                        <input
                          type="text"
                          value={deliveryForm.line1}
                          onChange={(e) => deliveryForm.setLine1(e.target.value)}
                          placeholder={lang === 'hi' ? 'पूरा पता *' : 'Street Address *'}
                          className="col-span-2 min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5"
                        />
                        <input
                          type="text"
                          value={deliveryForm.city}
                          onChange={(e) => deliveryForm.setCity(e.target.value)}
                          placeholder={lang === 'hi' ? 'शहर *' : 'City *'}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5"
                        />
                        <input
                          type="text"
                          value={deliveryForm.pincode}
                          onChange={(e) =>
                            deliveryForm.setPincode(e.target.value.replace(/\D/g, '').slice(0, 8))
                          }
                          placeholder={lang === 'hi' ? 'पिनकोड *' : 'Pincode *'}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono"
                        />
                      </div>
                      {deliveryForm.showMapPicker && (
                        <div className="rounded-xl border border-slate-200 bg-white p-1.5">
                          <DeliveryLiveMap
                            mode="picker"
                            lang={lang}
                            shopLocation={config.delivery.shopLocation || null}
                            pickerLocation={
                              typeof deliveryForm.lat === 'number' &&
                              typeof deliveryForm.lng === 'number'
                                ? { lat: deliveryForm.lat, lng: deliveryForm.lng }
                                : null
                            }
                            onPickLocation={(loc) => {
                              deliveryForm.setCoords(loc.lat, loc.lng);
                              if (loc.formattedAddress) deliveryForm.setLine1(loc.formattedAddress);
                              if (loc.city) deliveryForm.setCity(loc.city);
                              if (loc.pincode) deliveryForm.setPincode(loc.pincode);
                            }}
                            heightClass="h-[190px]"
                          />
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={deliveryForm.savingDelivery}
                        onClick={() => onSetDeliveryMode('delivery')}
                        className="w-full min-h-[38px] rounded-xl bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                      >
                        {lang === 'hi' ? 'पता सेव व डिलीवरी कन्फर्म करें' : 'Save & Confirm Delivery'}
                      </button>
                    </div>
                  )}
              </div>
            )}

            {/* Gateways */}
            {enabledGateways.length > 0 && (
              <div className="space-y-2">
                {enabledGateways.map((gw, idx) => (
                  <button
                    key={gw.id}
                    type="button"
                    disabled={paying || verifyingGateway}
                    onClick={() => onGatewayCheckout(gw.id)}
                    className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold cursor-pointer disabled:opacity-50 ${
                      idx === 0
                        ? 'bg-slate-900 text-white hover:bg-slate-800'
                        : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>
                      Pay ₹{batch.totalAmount.toFixed(2)} via {gw.label}
                    </span>
                  </button>
                ))}
                {gatewaySession && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 space-y-2 text-xs">
                    <p className="font-mono font-semibold text-slate-800">
                      Order: {gatewaySession.orderId}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {gatewaySession.gateway === 'cashfree' && gatewaySession.paymentSessionId && (
                        <button
                          type="button"
                          disabled={launchingCheckout}
                          onClick={() =>
                            onLaunchCashfree(
                              gatewaySession.paymentSessionId!,
                              gatewaySession.environment ||
                                config.payment.gatewayEnvironment ||
                                'sandbox',
                              gatewaySession.orderId,
                              '_modal'
                            )
                          }
                          className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white cursor-pointer"
                        >
                          Open Cashfree
                        </button>
                      )}
                      {gatewaySession.gateway === 'razorpay' &&
                        gatewaySession.keyId &&
                        gatewaySession.amountPaise && (
                          <button
                            type="button"
                            disabled={launchingCheckout}
                            onClick={() =>
                              onLaunchRazorpay(
                                gatewaySession.orderId,
                                gatewaySession.keyId!,
                                gatewaySession.amountPaise!
                              )
                            }
                            className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white cursor-pointer"
                          >
                            Open Razorpay
                          </button>
                        )}
                      {gatewaySession.checkoutUrl && (
                        <a
                          href={gatewaySession.checkoutUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white"
                        >
                          Open Payment Link
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={verifyingGateway}
                        onClick={() =>
                          onVerifyGateway(gatewaySession.gateway, gatewaySession.orderId)
                        }
                        className="rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-800 cursor-pointer"
                      >
                        Verify Payment
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Combined UPI QR */}
            {config.payment.upiQrEnabled !== false && (
              <div className="text-center space-y-2">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="Combined Batch UPI QR"
                    className="w-48 h-48 mx-auto rounded-xl border border-slate-200 p-2 bg-white"
                  />
                ) : (
                  <div className="w-48 h-48 mx-auto rounded-xl border border-slate-200 flex items-center justify-center bg-slate-50">
                    <QrCode className="w-8 h-8 text-slate-400" />
                  </div>
                )}
                <p className="text-xs font-mono text-slate-500">UPI: {config.payment.upiId}</p>
                {batch.upiUri && (
                  <a
                    href={batch.upiUri}
                    className="inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl border border-blue-600 bg-blue-50 px-4 text-sm font-semibold text-blue-700 hover:bg-blue-100"
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>
                      {lang === 'hi'
                        ? `UPI ऐप से ₹${batch.totalAmount.toFixed(2)} पे करें`
                        : `Open UPI App (₹${batch.totalAmount.toFixed(2)})`}
                    </span>
                  </a>
                )}
              </div>
            )}

            {/* Loyalty Points Batch Payment */}
            {config.loyalty?.enabled && batch.totalAmount > 0 && (() => {
              const reqPts = Math.max(1, Math.ceil(batch.totalAmount * 10));
              const availPts =
                loyaltyBalance?.points ?? customerProfile?.loyaltyPoints ?? 0;
              const phoneCandidate = (
                customerProfile?.phone ||
                customerPhone ||
                loyaltyPhoneConfirm
              ).trim();
              const canAfford = availPts >= reqPts;
              return (
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between font-semibold text-amber-950">
                    <span className="inline-flex items-center gap-1.5">
                      <Award className="w-4 h-4 text-amber-700" />
                      <span>
                        {lang === 'hi' ? 'पॉइंट्स से पे करें (10 pts = ₹1)' : 'Redeem Loyalty Points'}
                      </span>
                    </span>
                    <span className="font-mono">
                      {availPts} / {reqPts} pts
                    </span>
                  </div>
                  {!customerToken && !customerPhone && (
                    <input
                      type="tel"
                      value={loyaltyPhoneConfirm}
                      onChange={(e) => setLoyaltyPhoneConfirm(e.target.value)}
                      placeholder="+91 98XXXXXXXX"
                      className="w-full min-h-[36px] rounded-lg border border-amber-300 bg-white px-2.5 font-mono"
                    />
                  )}
                  <button
                    type="button"
                    disabled={payingWithLoyalty || !canAfford}
                    onClick={() => onPayLoyalty(phoneCandidate)}
                    className="w-full min-h-[40px] rounded-xl bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer disabled:opacity-50"
                  >
                    {canAfford
                      ? lang === 'hi'
                        ? `${reqPts} पॉइंट्स से बैच प्रिंट करें`
                        : `Pay ${reqPts} Points & Print All`
                      : lang === 'hi'
                      ? `${reqPts - availPts} और पॉइंट्स चाहिए`
                      : `Need ${reqPts - availPts} more points`}
                  </button>
                </div>
              );
            })()}

            {/* COD */}
            {batch.fulfillmentMode === 'delivery' &&
              batch.deliveryAddress &&
              config.delivery?.enabled &&
              config.delivery.cashOnDeliveryEnabled && (
                <button
                  type="button"
                  disabled={payingCod}
                  onClick={onPayCod}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                >
                  <Wallet className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? `Cash on Delivery कन्फर्म करें (₹${batch.totalAmount.toFixed(2)})`
                      : `Confirm Cash on Delivery (₹${batch.totalAmount.toFixed(2)})`}
                  </span>
                </button>
              )}

            {/* Instant Demo Pay */}
            {config.payment.sandboxInstantPayEnabled && (
              <button
                type="button"
                disabled={paying}
                onClick={onPaySandbox}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
              >
                {paying ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>
                  {lang === 'hi'
                    ? `डेमो पे व सभी ${jobs.length} फाइलें ऑटो-प्रिंट करें`
                    : `Instant Demo Pay & Auto-Print All (${jobs.length} files)`}
                </span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4 pt-3 border-t border-slate-100">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900">
              {isCodConfirmed && !isPaid
                ? lang === 'hi'
                  ? `COD बैच कन्फर्म! सभी ${jobs.length} फाइलें प्रिंटर पर भेजी जा रही हैं।`
                  : `COD Batch confirmed! Dispatching all ${jobs.length} files to their printers.`
                : lang === 'hi'
                ? `पेमेंट पूर्ण (${batch.utrNumber || 'PAID'})! सभी ${jobs.length} फाइलें अपने प्रिंटर पर चल रही हैं।`
                : `Paid (${batch.utrNumber || 'PAID'})! Dispatching all ${jobs.length} files to their assigned printers.`}
            </div>

            {jobs[0] && (
              <PrintStatus
                jobId={jobs[0].id}
                lang={lang}
                initialJob={jobs[0]}
                pcAgentOnlineFallback={config.printers.pcAgentOnline}
                agentDeviceNameFallback={config.printers.agentDeviceName}
                ippEndpointConfigured={config.printers.ippEndpointConfigured}
                ippEndpointPreview={config.printers.ippEndpointPreview}
                onStatusUpdate={onJobLiveUpdate}
              />
            )}
          </div>
        )}
      </div>

      {previewIdx !== null && previewItems.length > 0 && (
        <PrintPreviewModal
          lang={lang}
          items={previewItems}
          initialIndex={previewIdx}
          title={
            lang === 'hi'
              ? `बैच प्रिंट प्रीव्यू (${jobs.length} फाइलें · कुल ${totalOrderedPages} पेज)`
              : `Batch Print Preview (${jobs.length} files · ${totalOrderedPages} total pages)`
          }
          onClose={() => setPreviewIdx(null)}
        />
      )}
    </div>
  );
};
