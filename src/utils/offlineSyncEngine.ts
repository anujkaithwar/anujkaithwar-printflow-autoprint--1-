import type {
  AnnouncementItem,
  DigitalServiceItem,
  OfflineSyncMutation,
  OfflineSyncMutationType,
  OfflineSyncResult,
  OfflineSyncSnapshot,
  PrintJob,
  SystemPrinterInfo,
} from '../types';

const SNAPSHOT_STORAGE_KEY = 'pf_offline_snapshot_v1';
const OUTBOX_STORAGE_KEY = 'pf_offline_outbox_v1';
const AUTH_CACHE_KEY = 'pf_offline_admin_role_v1';

export const LOCAL_PC_RUNTIME_URL = 'http://127.0.0.1:4310';

export function loadOfflineSnapshot(): OfflineSyncSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineSyncSnapshot;
    if (!parsed || !Array.isArray(parsed.shops)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveOfflineSnapshot(snapshot: OfflineSyncSnapshot): void {
  try {
    const trimmed: OfflineSyncSnapshot = {
      ...snapshot,
      jobs: Array.isArray(snapshot.jobs) ? snapshot.jobs.slice(0, 150) : [],
      batches: Array.isArray(snapshot.batches) ? snapshot.batches.slice(0, 60) : [],
      serviceRequests: Array.isArray(snapshot.serviceRequests) ? snapshot.serviceRequests.slice(0, 80) : [],
      customers: Array.isArray(snapshot.customers) ? snapshot.customers.slice(0, 120) : [],
    };
    localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function cacheOfflineAdminRole(meta: { role: string; shopId?: string | null; shopName?: string | null }): void {
  try {
    localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify({ ...meta, cachedAt: new Date().toISOString() }));
  } catch {
    // ignore
  }
}

export function loadCachedOfflineAdminRole(): { role: string; shopId?: string | null; shopName?: string | null } | null {
  try {
    const raw = localStorage.getItem(AUTH_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function getOfflineOutbox(): OfflineSyncMutation[] {
  try {
    const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineOutbox(list: OfflineSyncMutation[]): void {
  try {
    localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(list.slice(-120)));
  } catch {
    // ignore
  }
}

export function queueOfflineMutation(
  type: OfflineSyncMutationType,
  shopId: string,
  payload: Record<string, unknown>
): OfflineSyncMutation {
  const mut: OfflineSyncMutation = {
    mutationId: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    shopId,
    payload,
    createdAt: new Date().toISOString(),
  };
  const current = getOfflineOutbox();
  current.push(mut);
  saveOfflineOutbox(current);

  // Optimistically reflect mutation inside cached local snapshot so offline UI stays consistent
  const snap = loadOfflineSnapshot();
  if (snap) {
    applyMutationToLocalSnapshot(snap, mut);
    saveOfflineSnapshot(snap);
  }
  return mut;
}

function applyMutationToLocalSnapshot(snap: OfflineSyncSnapshot, mut: OfflineSyncMutation): void {
  const p = mut.payload || {};
  if (mut.type === 'update_settings') {
    const idx = snap.shops.findIndex((s) => s.id === mut.shopId);
    if (idx >= 0) {
      const cur = snap.shops[idx].settings;
      snap.shops[idx] = {
        ...snap.shops[idx],
        settings: {
          ...cur,
          ...(typeof p.shopName === 'string' && p.shopName ? { shopName: p.shopName } : {}),
          ...(typeof p.shopTagline === 'string' ? { shopTagline: p.shopTagline } : {}),
          ...(typeof p.shopAddress === 'string' ? { shopAddress: p.shopAddress } : {}),
          ...(p.pricing && typeof p.pricing === 'object' ? { pricing: { ...cur.pricing, ...(p.pricing as any) } } : {}),
          ...(p.printers && typeof p.printers === 'object' ? { printers: { ...cur.printers, ...(p.printers as any) } } : {}),
        },
      };
    }
  } else if (mut.type === 'job_action') {
    const jIdx = snap.jobs.findIndex((j) => j.id === String(p.jobId || ''));
    if (jIdx >= 0) {
      const act = String(p.action || '');
      if (act === 'mark_paid') {
        snap.jobs[jIdx] = { ...snap.jobs[jIdx], paymentStatus: 'paid', paymentMethod: 'cash_counter', paidAt: mut.createdAt };
      } else if (act === 'mark_completed' || (act === 'set_status' && p.status === 'completed')) {
        snap.jobs[jIdx] = {
          ...snap.jobs[jIdx],
          printStatus: 'completed',
          printedAt: mut.createdAt,
          dispatchStage: 'printed_by_pc',
          dispatchMessage: 'Printed offline (pending cloud sync)',
        };
      } else if (act === 'cancel') {
        snap.jobs[jIdx] = { ...snap.jobs[jIdx], printStatus: 'cancelled' };
      }
    }
  } else if (mut.type === 'upsert_service') {
    const svc = p as unknown as Partial<DigitalServiceItem>;
    const idx = svc.id ? snap.services.findIndex((s) => s.id === svc.id) : -1;
    if (idx >= 0) {
      snap.services[idx] = { ...snap.services[idx], ...svc, updatedAt: mut.createdAt } as DigitalServiceItem;
    } else if (svc.title) {
      snap.services.unshift({
        id: (svc.id as string) || `svc-off-${Date.now()}`,
        shopId: mut.shopId,
        code: String(svc.code || 'SVC'),
        title: String(svc.title),
        category: String(svc.category || 'Custom Service'),
        description: String(svc.description || ''),
        pricingMode: (svc.pricingMode as any) || 'quote_later',
        basePrice: Number(svc.basePrice) || 0,
        serviceFeeFlat: Number(svc.serviceFeeFlat) || 0,
        serviceFeePercent: Number(svc.serviceFeePercent) || 0,
        active: svc.active !== false,
        fields: Array.isArray(svc.fields) ? svc.fields : [],
        createdAt: mut.createdAt,
        updatedAt: mut.createdAt,
      });
    }
  } else if (mut.type === 'delete_service') {
    snap.services = snap.services.filter((s) => s.id !== String(p.id || ''));
  } else if (mut.type === 'upsert_announcement' && typeof p.text === 'string') {
    snap.announcements.unshift({
      id: String(p.id || `ann-off-${Date.now()}`),
      shopId: p.scope === 'global' ? 'global' : mut.shopId,
      scope: p.scope === 'global' ? 'global' : 'shop',
      text: p.text,
      tone: (p.tone as AnnouncementItem['tone']) || 'info',
      active: p.active !== false,
      createdAt: mut.createdAt,
    });
  } else if (mut.type === 'delete_announcement') {
    snap.announcements = snap.announcements.filter((a) => a.id !== String(p.id || ''));
  } else if (mut.type === 'counter_print_job') {
    const offlineJob: PrintJob = {
      id: String(p.id || `offjob-${Date.now()}`),
      shopId: mut.shopId,
      shopName: snap.shops.find((s) => s.id === mut.shopId)?.settings.shopName || 'Shop Counter',
      code: String(p.code || `OFF-${Date.now().toString().slice(-4)}`),
      pin: '0000',
      source: 'web_upload',
      customerName: String(p.customerName || 'Offline Counter Print'),
      customerPhone: String(p.customerPhone || '0000000000'),
      originalFilename: String(p.originalFilename || 'Offline-Document.pdf'),
      storedFilename: '',
      mimeType: String(p.mimeType || 'application/pdf'),
      fileExtension: String(p.fileExtension || '.pdf'),
      fileSizeBytes: Number(p.fileSizeBytes) || 0,
      detectedPages: Math.max(1, Number(p.detectedPages) || 1),
      printablePages: Math.max(1, Number(p.printablePages) || 1),
      options: {
        colorMode: p.colorMode === 'color' ? 'color' : 'bw',
        paperSize: (p.paperSize as any) || 'A4',
        paperType: (p.paperType as any) || 'normal',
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
      assignedPrinter: String(p.assignedPrinter || 'Local Printer'),
      dispatchStage: 'printed_by_pc',
      dispatchMessage: 'Printed offline via Counter PC Software (waiting cloud sync)',
      upiUri: '',
      createdAt: mut.createdAt,
      paidAt: mut.createdAt,
      printedAt: mut.createdAt,
    };
    snap.jobs.unshift(offlineJob);
  }
}

export async function fetchOfflineSnapshot(
  apiUrl: (path: string) => string,
  authHeaders: Record<string, string>,
  shopId?: string
): Promise<OfflineSyncSnapshot | null> {
  const qs = shopId && shopId !== 'all' ? `?shopId=${encodeURIComponent(shopId)}` : '';
  const res = await fetch(apiUrl(`/api/admin/offline-snapshot${qs}`), { headers: authHeaders });
  if (!res.ok) return null;
  const snap = (await res.json()) as OfflineSyncSnapshot;
  saveOfflineSnapshot(snap);
  return snap;
}

export async function flushOfflineOutbox(
  apiUrl: (path: string) => string,
  authHeaders: Record<string, string>
): Promise<{ syncedCount: number; remainingCount: number; snapshot?: OfflineSyncSnapshot }> {
  const outbox = getOfflineOutbox();
  if (outbox.length === 0) {
    const snap = await fetchOfflineSnapshot(apiUrl, authHeaders).catch(() => null);
    return { syncedCount: 0, remainingCount: 0, snapshot: snap || undefined };
  }

  const res = await fetch(apiUrl('/api/admin/offline-sync'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ mutations: outbox }),
  });
  if (!res.ok) {
    throw new Error(`Sync failed (${res.status})`);
  }
  const data = (await res.json()) as OfflineSyncResult;
  const appliedSet = new Set(data.appliedIds || []);
  const remaining = outbox.filter((m) => !appliedSet.has(m.mutationId));
  saveOfflineOutbox(remaining);
  if (data.snapshot) {
    saveOfflineSnapshot(data.snapshot);
  }
  return {
    syncedCount: appliedSet.size,
    remainingCount: remaining.length,
    snapshot: data.snapshot,
  };
}

export async function detectLocalPcRuntimePrinters(): Promise<SystemPrinterInfo[] | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    const res = await fetch(`${LOCAL_PC_RUNTIME_URL}/api/local/printers`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    if (Array.isArray(data?.printers)) {
      return data.printers as SystemPrinterInfo[];
    }
    return null;
  } catch {
    return null;
  }
}

export async function sendOfflineDirectPrintToLocalPc(payload: {
  printerName: string;
  printerProfile: string;
  copies: number;
  duplex: boolean;
  paperSize: string;
  filename: string;
  fileBase64: string;
}): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`${LOCAL_PC_RUNTIME_URL}/api/local/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, message: String(data?.error || 'Local PC print error') };
    return { ok: true, message: String(data?.message || 'Printed directly on Shop PC printer!') };
  } catch {
    return { ok: false, message: 'Local PrintFlow PC Runtime not reachable on port 4310.' };
  }
}
