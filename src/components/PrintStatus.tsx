import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Monitor,
  PackageCheck,
  Printer,
  RefreshCw,
  Truck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  getDeliveryStatusLabel,
  getDispatchStageLabel,
  getPaperTypeLabel,
  getPrinterProfileLabel,
} from '../i18n';
import { DeliveryLiveMap } from './DeliveryLiveMap';
import type {
  BlankPageApprovalStatus,
  DeliveryLocationPoint,
  DeliveryStatus,
  Language,
  PaperType,
  PhotoApprovalStatus,
  PrintJob,
  PrinterPropertyProfile,
  PrintStatus as PrintStatusType,
  PrintStatusLabel,
  PrintStatusSnapshot,
} from '../types';
import { apiUrl } from '../utils/api';

interface PrintStatusProps {
  jobId: string;
  lang?: Language;
  initialJob?: PrintJob;
  pollIntervalMs?: number;
  compact?: boolean;
  pcAgentOnlineFallback?: boolean;
  agentDeviceNameFallback?: string | null;
  ippEndpointConfigured?: boolean;
  ippEndpointPreview?: string;
  onStatusUpdate?: (job: PrintJob) => void;
  onClose?: () => void;
}

function deriveLabelFromJob(job?: PrintJob): PrintStatusLabel {
  if (!job) return 'Pending';
  if (job.printStatus === 'completed') return 'Completed';
  if (job.printStatus === 'printing') return 'Printing';
  if (job.printStatus === 'error') return 'Error';
  if (job.printStatus === 'cancelled') return 'Cancelled';
  if (job.dispatchStage === 'sent_to_pc' || job.dispatchStage === 'printing_on_network') {
    return 'Printing';
  }
  return 'Pending';
}

function deriveProgressFromJob(job?: PrintJob): number {
  if (!job) return 25;
  if (
    job.printStatus === 'completed' ||
    job.printStatus === 'error' ||
    job.printStatus === 'cancelled'
  ) {
    return 100;
  }
  if (job.printStatus === 'printing') return 75;
  if (job.paymentStatus !== 'paid') return 15;
  if (job.dispatchStage === 'sent_to_pc' || job.dispatchStage === 'printing_on_network') return 65;
  if (job.dispatchStage === 'not_sent_pc_offline' || job.dispatchStage === 'dispatch_failed') {
    return 30;
  }
  return 40;
}

export const PrintStatus: React.FC<PrintStatusProps> = ({
  jobId,
  lang = 'en',
  initialJob,
  pollIntervalMs = 2000,
  compact = false,
  pcAgentOnlineFallback = false,
  agentDeviceNameFallback = null,
  ippEndpointConfigured = false,
  ippEndpointPreview = '',
  onStatusUpdate,
  onClose,
}) => {
  const [snapshot, setSnapshot] = useState<PrintStatusSnapshot | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [lastPolledAt, setLastPolledAt] = useState<string>('');

  const onStatusUpdateRef = useRef(onStatusUpdate);
  onStatusUpdateRef.current = onStatusUpdate;

  const lastSignatureRef = useRef<string>('');

  const fetchStatus = useCallback(async () => {
    if (!jobId) return;
    setFetching(true);
    try {
      const res = await fetch(apiUrl(`/api/print-status/${encodeURIComponent(jobId)}`), {
        cache: 'no-store',
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        setFetchError(errData.error || `HTTP ${res.status}`);
        return;
      }
      const data = (await res.json()) as PrintStatusSnapshot;
      setSnapshot(data);
      setFetchError('');
      setLastPolledAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));

      if (data.job) {
        const sig = [
          data.job.id,
          data.job.paymentStatus,
          data.job.printStatus,
          data.job.dispatchStage || '',
          data.job.dispatchMessage || '',
          data.job.lastPrinterError || '',
          data.job.printedAt || '',
          data.job.dispatchedToPcAt || '',
          data.job.utrNumber || '',
          data.job.loyaltyAwarded ? '1' : '0',
          data.job.photoApprovalStatus || '',
          data.job.photoApprovalNote || '',
          data.job.blankApprovalStatus || '',
          data.job.blankApprovalNote || '',
          data.job.printerProfile || '',
          data.job.options?.paperType || '',
          data.job.fulfillmentMode || '',
          data.job.deliveryStatus || '',
          String(data.job.deliveryHistory?.length || 0),
          data.job.liveRiderLocation?.updatedAt || '',
        ].join('|');
        if (sig !== lastSignatureRef.current) {
          lastSignatureRef.current = sig;
          onStatusUpdateRef.current?.(data.job);
        }
      }
    } catch {
      setFetchError(
        lang === 'hi' ? 'प्रिंट स्टेटस सर्वर से सिंक नहीं हो सका।' : 'Unable to reach status server.'
      );
    } finally {
      setFetching(false);
    }
  }, [jobId, lang]);

  const effectiveJob = snapshot?.job ?? initialJob;
  const effectiveStatus: PrintStatusType = snapshot?.printStatus ?? effectiveJob?.printStatus ?? 'queued';
  const effectiveFulfillment = snapshot?.fulfillmentMode ?? effectiveJob?.fulfillmentMode;
  const effectiveDeliveryStatus: DeliveryStatus =
    snapshot?.deliveryStatus ?? effectiveJob?.deliveryStatus ?? 'pending';
  const isTerminal =
    effectiveFulfillment === 'delivery'
      ? effectiveStatus === 'cancelled' || effectiveDeliveryStatus === 'delivered' || effectiveDeliveryStatus === 'cancelled'
      : effectiveStatus === 'completed' || effectiveStatus === 'cancelled';

  useEffect(() => {
    lastSignatureRef.current = '';
    setSnapshot(null);
    setFetchError('');
    void fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    if (!jobId || isTerminal) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchStatus();
      }
    }, pollIntervalMs);

    const handleVisible = () => {
      if (document.visibilityState === 'visible') {
        void fetchStatus();
      }
    };
    document.addEventListener('visibilitychange', handleVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, [jobId, isTerminal, pollIntervalMs, fetchStatus]);

  const statusLabel: PrintStatusLabel = snapshot?.statusLabel ?? deriveLabelFromJob(effectiveJob);
  const progressPercent = snapshot?.progressPercent ?? deriveProgressFromJob(effectiveJob);
  const dispatchStage = snapshot?.dispatchStage ?? effectiveJob?.dispatchStage;
  const dispatchMessage = snapshot?.dispatchMessage ?? effectiveJob?.dispatchMessage;
  const lastPrinterError = snapshot?.lastPrinterError ?? effectiveJob?.lastPrinterError;
  const assignedPrinter = snapshot?.assignedPrinter ?? effectiveJob?.assignedPrinter ?? '';
  const networkEndpoint = snapshot?.networkEndpoint ?? effectiveJob?.networkEndpoint;
  const pcOnline = snapshot ? snapshot.pcAgentOnline : pcAgentOnlineFallback;
  const agentName = snapshot ? snapshot.agentDeviceName : agentDeviceNameFallback;
  const paymentStatus = snapshot?.paymentStatus ?? effectiveJob?.paymentStatus ?? 'pending';
  const jobCode = snapshot?.code ?? effectiveJob?.code ?? jobId;
  const photoApprovalStatus: PhotoApprovalStatus | undefined = effectiveJob?.photoApprovalStatus;
  const photoApprovalNote = effectiveJob?.photoApprovalNote;
  const blankApprovalStatus: BlankPageApprovalStatus | undefined = effectiveJob?.blankApprovalStatus;
  const blankApprovalNote = effectiveJob?.blankApprovalNote;
  const blankPageCheck = effectiveJob?.blankPageCheck;
  const printerProfile: PrinterPropertyProfile | undefined = effectiveJob?.printerProfile;
  const paperType: PaperType | undefined = effectiveJob?.options?.paperType;

  const isAwaitingPhotoApproval = photoApprovalStatus === 'pending_approval';
  const isPhotoRejected = photoApprovalStatus === 'rejected';
  const isAwaitingBlankApproval = blankApprovalStatus === 'pending_approval';
  const isBlankRejected = blankApprovalStatus === 'rejected';
  const isError =
    isPhotoRejected ||
    isBlankRejected ||
    statusLabel === 'Error' ||
    effectiveStatus === 'error' ||
    dispatchStage === 'dispatch_failed' ||
    dispatchStage === 'not_sent_pc_offline';
  const isCompleted = statusLabel === 'Completed' || effectiveStatus === 'completed';
  const isCancelled = statusLabel === 'Cancelled' || effectiveStatus === 'cancelled';
  const isPrinting = statusLabel === 'Printing' || effectiveStatus === 'printing';

  const stageText = getDispatchStageLabel(dispatchStage, lang);

  const containerStyle = isError
    ? 'border-red-200 bg-red-50/90'
    : isCompleted
    ? 'border-emerald-200 bg-emerald-50/90'
    : isCancelled
    ? 'border-slate-200 bg-slate-50'
    : isPrinting
    ? 'border-blue-200 bg-blue-50/90'
    : 'border-amber-200 bg-amber-50/90';

  const badgeStyle = isError
    ? 'bg-red-100 text-red-800 border-red-200'
    : isCompleted
    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
    : isCancelled
    ? 'bg-slate-200 text-slate-700 border-slate-300'
    : isPrinting
    ? 'bg-blue-100 text-blue-800 border-blue-200'
    : 'bg-amber-100 text-amber-800 border-amber-200';

  const barStyle = isError
    ? 'bg-red-600'
    : isCompleted
    ? 'bg-emerald-600'
    : isCancelled
    ? 'bg-slate-400'
    : isPrinting
    ? 'bg-blue-600 animate-pulse'
    : 'bg-amber-500';

  const localizedStatusSubtitle =
    lang === 'hi'
      ? statusLabel === 'Completed'
        ? 'प्रिंट पूर्ण'
        : statusLabel === 'Printing'
        ? 'प्रिंटिंग हो रही है'
        : statusLabel === 'Error'
        ? 'प्रिंट त्रुटि'
        : statusLabel === 'Cancelled'
        ? 'रद्द किया गया'
        : 'प्रतीक्षारत (Pending)'
      : stageText || statusLabel;

  return (
    <div
      className={`rounded-xl border p-4 space-y-3 transition-colors ${containerStyle}`}
      role="status"
      aria-live="polite"
    >
      {/* Header Row */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          {isError ? (
            <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          ) : isCompleted ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          ) : isCancelled ? (
            <XCircle className="w-5 h-5 text-slate-600 shrink-0 mt-0.5" />
          ) : isPrinting ? (
            <Loader2 className="w-5 h-5 text-blue-700 animate-spin shrink-0 mt-0.5" />
          ) : (
            <Clock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-slate-900">
                {lang === 'hi' ? 'प्रिंट स्थिति:' : 'Print Status:'}{' '}
                <span className="uppercase tracking-wide">{statusLabel}</span>
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeStyle}`}
              >
                {!isTerminal && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isError ? 'bg-red-600' : isPrinting ? 'bg-blue-600 animate-ping' : 'bg-amber-600 animate-pulse'
                    }`}
                  />
                )}
                <span>{localizedStatusSubtitle}</span>
              </span>
              <span className="text-[11px] font-mono text-slate-500">#{jobCode}</span>
            </div>

            <p className="mt-1 text-xs text-slate-700 break-words">
              {dispatchMessage ||
                (isCompleted
                  ? lang === 'hi'
                    ? 'काउंटर से अपना प्रिंट प्राप्त करें।'
                    : 'Print job finished — collect your pages at the counter.'
                  : paymentStatus !== 'paid'
                  ? lang === 'hi'
                    ? 'प्रिंट शुरू करने के लिए पेमेंट पूरा करें।'
                    : 'Pending payment verification before printing.'
                  : lang === 'hi'
                  ? 'प्रिंटर व काउंटर PC के साथ लाइव स्थिति सिंक हो रही है...'
                  : 'Syncing live with counter PC & printer...')}
            </p>

            {isAwaitingPhotoApproval && (
              <div className="mt-2 rounded-lg border border-amber-300 bg-amber-100/80 px-2.5 py-1.5 text-[11px] font-semibold text-amber-950">
                {lang === 'hi'
                  ? 'फोटो प्रिंट के लिए शॉप एडमिन की मंज़ूरी (Approval) बाकी है — मंज़ूरी मिलते ही ऑटो-प्रिंट शुरू होगा।'
                  : 'Waiting for Shop Admin approval — auto-print will start immediately once approved.'}
              </div>
            )}

            {isPhotoRejected && (
              <div className="mt-2 rounded-lg border border-red-300 bg-red-100/80 px-2.5 py-1.5 text-[11px] font-semibold text-red-900">
                {lang === 'hi'
                  ? `फोटो प्रिंट अस्वीकृत (Rejected)${photoApprovalNote ? `: ${photoApprovalNote}` : ''}`
                  : `Photo print rejected by Shop Admin${photoApprovalNote ? `: ${photoApprovalNote}` : ''}`}
              </div>
            )}

            {isAwaitingBlankApproval && (
              <div className="mt-2 rounded-lg border border-amber-300 bg-amber-100/90 px-2.5 py-1.5 text-[11px] font-semibold text-amber-950">
                {lang === 'hi'
                  ? `AI चेतावनी: पेज पूरी तरह काला/सफ़ेद या खाली लग रहा है — शॉप एडमिन की मंज़ूरी के बाद ही प्रिंट होगा। ${
                      blankPageCheck?.summary ? `(${blankPageCheck.summary})` : ''
                    }`
                  : `AI Alert: Blank/all-black/solid monochrome page detected — waiting for Shop Admin approval before printing. ${
                      blankPageCheck?.summary ? `(${blankPageCheck.summary})` : ''
                    }`}
              </div>
            )}

            {isBlankRejected && (
              <div className="mt-2 rounded-lg border border-red-300 bg-red-100/80 px-2.5 py-1.5 text-[11px] font-semibold text-red-900">
                {lang === 'hi'
                  ? `खाली/एक-रंग पेज अस्वीकृत (Rejected)${blankApprovalNote ? `: ${blankApprovalNote}` : ''}`
                  : `Blank/solid page rejected by Shop Admin${blankApprovalNote ? `: ${blankApprovalNote}` : ''}`}
              </div>
            )}

            {blankApprovalStatus === 'approved' && (
              <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-100/70 px-2.5 py-1 text-[11px] font-semibold text-emerald-900">
                {lang === 'hi'
                  ? '✓ शॉप एडमिन द्वारा खाली/काला पेज प्रिंट मंज़ूर किया गया'
                  : '✓ Monochrome/blank page print approved by Shop Admin'}
              </div>
            )}

            {lastPrinterError && !isPhotoRejected && !isBlankRejected && (
              <p className="mt-1.5 rounded-md bg-white/80 border border-red-200 px-2.5 py-1 text-[11px] font-mono text-red-700">
                {lastPrinterError}
              </p>
            )}

            {fetchError && (
              <p className="mt-1 text-[11px] text-red-700">{fetchError}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isTerminal && (
            <span
              className="hidden sm:inline-flex items-center gap-1 rounded-md bg-white/80 border border-slate-200 px-2 py-1 text-[10px] font-mono text-slate-600"
              title="Polling /api/print-status every 2 seconds"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>Live · 2s</span>
            </span>
          )}
          <button
            type="button"
            disabled={fetching}
            onClick={() => void fetchStatus()}
            title={lang === 'hi' ? 'लाइव स्थिति रिफ्रेश करें' : 'Refresh Print Status'}
            aria-label="Refresh Print Status"
            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${fetching ? 'animate-spin' : ''}`} />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close Live Monitor"
              aria-label="Close Live Monitor"
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="space-y-1">
        <div className="h-2 w-full rounded-full bg-white/90 border border-black/5 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-500 ${barStyle}`}
            style={{ width: `${Math.max(5, Math.min(100, progressPercent))}%` }}
          />
        </div>
      </div>

      {/* 3-Step Live PC / Network Printer Progress */}
      {!compact && (
        <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-black/10 text-[11px] font-medium">
          <div className={paymentStatus === 'paid' ? 'text-emerald-800' : 'text-amber-800'}>
            {paymentStatus === 'paid'
              ? lang === 'hi'
                ? '✓ 1. पेमेंट पूर्ण'
                : '✓ 1. Paid'
              : lang === 'hi'
              ? '○ 1. पेमेंट शेष'
              : '○ 1. Pending Pay'}
          </div>
          <div
            className={
              isError
                ? 'text-red-800 font-semibold'
                : isCompleted || isPrinting || dispatchStage === 'waiting_for_pc'
                ? 'text-blue-800 font-semibold'
                : 'text-slate-600'
            }
          >
            {isError
              ? lang === 'hi'
                ? '✕ 2. PC ऑफलाइन/फेल'
                : '✕ 2. Not Sent'
              : isCompleted || isPrinting
              ? lang === 'hi'
                ? '✓ 2. PC/प्रिंटर को मिला'
                : '✓ 2. Sent to Printer'
              : lang === 'hi'
              ? '● 2. PC प्रतीक्षारत'
              : '● 2. Queued for PC'}
          </div>
          <div
            className={
              isCompleted
                ? 'text-emerald-800 font-semibold'
                : isError
                ? 'text-red-800 font-semibold'
                : isPrinting
                ? 'text-blue-800 font-semibold'
                : 'text-slate-500'
            }
          >
            {isCompleted
              ? lang === 'hi'
                ? '✓ 3. प्रिंट पूर्ण'
                : '✓ 3. Completed'
              : isError
              ? lang === 'hi'
                ? '✕ 3. त्रुटि'
                : '✕ 3. Error'
              : isPrinting
              ? lang === 'hi'
                ? '● 3. प्रिंटिंग...'
                : '● 3. Printing...'
              : lang === 'hi'
              ? '○ 3. पेंडिंग'
              : '○ 3. Pending'}
          </div>
        </div>
      )}

      {/* Printer + Live Counter PC Connection Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <Monitor className="w-3.5 h-3.5 shrink-0" />
          <span>
            {pcOnline
              ? lang === 'hi'
                ? `काउंटर PC (${agentName || 'PC'}) ऑनलाइन है`
                : `Counter PC (${agentName || 'PC'}) is ONLINE`
              : lang === 'hi'
              ? 'काउंटर Windows PC एजेंट ऑफलाइन है'
              : 'Counter Windows PC Agent is OFFLINE'}
          </span>
        </span>
        <div className="flex flex-wrap items-center gap-2 font-mono">
          {printerProfile && (
            <span className="rounded bg-white/90 border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800">
              {getPrinterProfileLabel(printerProfile, lang)}
            </span>
          )}
          {paperType && (
            <span className="rounded bg-white/90 border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-700">
              {getPaperTypeLabel(paperType, lang)}
            </span>
          )}
          {assignedPrinter && (
            <span className="inline-flex items-center gap-1 text-slate-700">
              <Printer className="w-3 h-3" />
              <span>{assignedPrinter}</span>
            </span>
          )}
          {(networkEndpoint || (ippEndpointConfigured && ippEndpointPreview)) && (
            <span className="text-blue-700">
              IPP: {networkEndpoint || ippEndpointPreview}
            </span>
          )}
          {lastPolledAt && <span className="text-slate-400">@{lastPolledAt}</span>}
        </div>
      </div>

      {/* Live Home Delivery Stepper + Map Tracker */}
      {effectiveFulfillment === 'delivery' && (() => {
        const deliveryAddr = snapshot?.deliveryAddress ?? effectiveJob?.deliveryAddress;
        const deliveryHist = snapshot?.deliveryHistory ?? effectiveJob?.deliveryHistory ?? [];
        const riderLoc = snapshot?.liveRiderLocation ?? effectiveJob?.liveRiderLocation ?? null;
        const shopLoc = snapshot?.shopLocation ?? null;
        const customerPin: DeliveryLocationPoint | null =
          deliveryAddr &&
          typeof deliveryAddr.lat === 'number' &&
          typeof deliveryAddr.lng === 'number' &&
          Number.isFinite(deliveryAddr.lat) &&
          Number.isFinite(deliveryAddr.lng)
            ? {
                lat: deliveryAddr.lat,
                lng: deliveryAddr.lng,
                address: `${deliveryAddr.addressLine1}${deliveryAddr.city ? `, ${deliveryAddr.city}` : ''}`,
              }
            : null;
        const paymentMethod = effectiveJob?.paymentMethod;
        const stages: Array<'printed' | 'packed' | 'shipped' | 'delivered'> = [
          'printed',
          'packed',
          'shipped',
          'delivered',
        ];
        const stageOrder: Record<DeliveryStatus, number> = {
          pending: 0,
          printed: 1,
          packed: 2,
          shipped: 3,
          delivered: 4,
          cancelled: -1,
        };
        const curStep = stageOrder[effectiveDeliveryStatus] ?? 0;

        return (
          <div className="mt-3 pt-3 border-t border-black/10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <Truck className="w-4 h-4 text-blue-600" />
                <span>
                  {lang === 'hi' ? 'होम डिलीवरी लाइव ट्रैकिंग' : 'Home Delivery Live Tracking'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-md border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                  {getDeliveryStatusLabel(effectiveDeliveryStatus, lang)}
                </span>
                {paymentMethod === 'cod' && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      paymentStatus === 'paid'
                        ? 'border-emerald-200 bg-emerald-100 text-emerald-800'
                        : 'border-amber-300 bg-amber-100 text-amber-900'
                    }`}
                  >
                    <Wallet className="w-3 h-3" />
                    <span>
                      {paymentStatus === 'paid'
                        ? lang === 'hi'
                          ? 'COD कैश प्राप्त'
                          : 'COD Cash Collected'
                        : lang === 'hi'
                        ? `COD डिलीवरी पर देय ₹${effectiveJob?.pricingBreakdown.totalAmount.toFixed(2) || ''}`
                        : `COD Cash Due ₹${effectiveJob?.pricingBreakdown.totalAmount.toFixed(2) || ''}`}
                    </span>
                  </span>
                )}
              </div>
            </div>

            {effectiveDeliveryStatus === 'cancelled' ? (
              <div className="rounded-lg border border-red-200 bg-red-100/70 px-3 py-2 text-xs font-semibold text-red-800">
                {lang === 'hi' ? 'यह डिलीवरी ऑर्डर रद्द किया गया है।' : 'This delivery order was cancelled.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {stages.map((st, idx) => {
                  const targetIdx = idx + 1;
                  const done = curStep >= targetIdx;
                  const histItem = deliveryHist.find((h) => h.status === st);
                  return (
                    <div
                      key={st}
                      className={`rounded-lg border p-2 text-[11px] transition-colors ${
                        done
                          ? 'border-emerald-300 bg-white text-emerald-900'
                          : 'border-slate-200 bg-white/60 text-slate-500'
                      }`}
                    >
                      <div className="flex items-center gap-1 font-semibold">
                        {done ? (
                          <PackageCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span className="truncate">{getDeliveryStatusLabel(st, lang)}</span>
                      </div>
                      {histItem?.timestamp && (
                        <span className="mt-0.5 block text-[10px] font-mono text-slate-400">
                          {new Date(histItem.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {!compact && deliveryAddr && (
              <div className="rounded-lg border border-slate-200 bg-white/90 px-3 py-2 text-[11px] text-slate-700 flex items-start gap-2">
                <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900">
                    {deliveryAddr.fullName} ({deliveryAddr.phone})
                  </span>
                  <p className="text-slate-600 break-words">
                    {deliveryAddr.addressLine1}
                    {deliveryAddr.addressLine2 ? `, ${deliveryAddr.addressLine2}` : ''}
                    {deliveryAddr.landmark ? ` (${deliveryAddr.landmark})` : ''} — {deliveryAddr.city},{' '}
                    {deliveryAddr.pincode}
                  </p>
                </div>
              </div>
            )}

            {!compact && (shopLoc || customerPin || riderLoc) && (
              <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                <DeliveryLiveMap
                  mode="tracker"
                  lang={lang}
                  shopLocation={shopLoc}
                  customerLocation={customerPin}
                  riderLocation={riderLoc}
                  heightClass="h-[240px]"
                  showSearch={false}
                />
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
};
