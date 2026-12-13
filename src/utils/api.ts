export function getAppBasePath(): string {
  if (typeof window === 'undefined') return '';
  let path = window.location.pathname || '/';
  path = path.replace(/\/index\.html$/i, '');
  path = path.replace(/\/(?:admin|support)\/?$/i, '');
  if (path === '/' || path === '') return '';
  return path.endsWith('/') ? path.slice(0, -1) : path;
}

export function isSupportUrlEntry(): boolean {
  if (typeof window === 'undefined') return false;
  const pathname = (window.location.pathname || '/')
    .replace(/\/index\.html$/i, '')
    .replace(/\/+$/, '') || '/';
  if (pathname === '/support' || pathname.endsWith('/support')) {
    return true;
  }
  const hash = window.location.hash || '';
  if (/^#\/?support(\b|\/|\?|$)/i.test(hash)) {
    return true;
  }
  const params = new URLSearchParams(window.location.search);
  return params.get('support') === '1' || params.get('tab') === 'support';
}

export function isAdminUrlEntry(): boolean {
  if (typeof window === 'undefined') return false;
  const pathname = (window.location.pathname || '/')
    .replace(/\/index\.html$/i, '')
    .replace(/\/+$/, '') || '/';
  if (pathname === '/admin' || pathname.endsWith('/admin')) {
    return true;
  }
  const hash = window.location.hash || '';
  if (/^#\/?admin(\b|\/|\?|$)/i.test(hash)) {
    return true;
  }
  const params = new URLSearchParams(window.location.search);
  if (params.get('windows_app') === '1' || params.get('app') === 'windows') {
    return true;
  }
  const win = window as Window & { PrintFlowWindowsApp?: unknown; electronAPI?: unknown };
  if (
    typeof win.PrintFlowWindowsApp !== 'undefined' ||
    typeof win.electronAPI !== 'undefined' ||
    /PrintFlowWindowsApp/i.test(navigator.userAgent || '')
  ) {
    return true;
  }
  return false;
}

let phpDirectRouteMode = false;

export function setPhpDirectRouteMode(enabled: boolean): void {
  phpDirectRouteMode = enabled;
}

export function isPhpDirectRouteMode(): boolean {
  return phpDirectRouteMode;
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const base = getAppBasePath();
  if (phpDirectRouteMode && normalized.startsWith('/api') && !normalized.startsWith('/api/index.php')) {
    const qIdx = normalized.indexOf('?');
    const routePart = qIdx >= 0 ? normalized.slice(0, qIdx) : normalized;
    const qsPart = qIdx >= 0 ? normalized.slice(qIdx + 1) : '';
    return `${base}/api/index.php?_route=${routePart}${qsPart ? `&${qsPart}` : ''}`;
  }
  return `${base}${normalized}`;
}

export function appPath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getAppBasePath()}${normalized}`;
}

export function sanitizeAnnouncementLinkUrl(raw: string): { valid: boolean; value?: string } {
  const trimmed = raw.trim().slice(0, 500);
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

export function resolveSafeAnnouncementHref(
  linkUrl?: string
): { href: string; external: boolean } | null {
  if (!linkUrl) return null;
  const check = sanitizeAnnouncementLinkUrl(linkUrl);
  if (!check.valid || !check.value) return null;
  if (check.value.startsWith('/')) {
    return { href: appPath(check.value), external: false };
  }
  return { href: check.value, external: true };
}

export interface ServiceFeeBreakdown {
  isAutomatic: boolean;
  baseAmount: number;
  serviceFeeAmount: number;
  totalAmount: number | null;
}

export function computeServiceAutoQuote(
  service: {
    pricingMode: 'fixed' | 'auto_plus_fee' | 'quote_later' | 'free';
    basePrice: number;
    serviceFeeFlat?: number;
    serviceFeePercent?: number;
    autoFeeSourceFieldId?: string;
    fields?: Array<{ id: string; type: string }>;
  },
  formValues: Record<string, string> = {}
): ServiceFeeBreakdown {
  const flat = Math.max(0, Number(service.serviceFeeFlat || 0) || 0);
  const pct = Math.max(0, Math.min(100, Number(service.serviceFeePercent || 0) || 0));
  const baseFixed = Math.max(0, Number(service.basePrice || 0) || 0);

  if (service.pricingMode === 'quote_later' || service.pricingMode === 'free') {
    return { isAutomatic: false, baseAmount: 0, serviceFeeAmount: 0, totalAmount: null };
  }

  let baseAmount = baseFixed;
  if (service.pricingMode === 'auto_plus_fee') {
    const sourceFieldId =
      service.autoFeeSourceFieldId ||
      service.fields?.find((f) => f.id === 'stamp_value')?.id ||
      service.fields?.find((f) => f.type === 'number')?.id ||
      '';
    const rawNum = sourceFieldId ? parseFloat(String(formValues[sourceFieldId] || '0')) : 0;
    const dynamicPart = Number.isFinite(rawNum) && rawNum > 0 ? rawNum : 0;
    baseAmount = Math.round((baseFixed + dynamicPart) * 100) / 100;
  }

  const serviceFeeAmount = Math.round((flat + (baseAmount * pct) / 100) * 100) / 100;
  const totalAmount = Math.round((baseAmount + serviceFeeAmount) * 100) / 100;
  return {
    isAutomatic: true,
    baseAmount,
    serviceFeeAmount,
    totalAmount: totalAmount > 0 ? totalAmount : null,
  };
}

export function getOrCreateClientDeviceId(): string {
  if (typeof window === 'undefined') return 'server-device';
  const STORAGE_KEY = 'pf_device_id_v1';
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY);
    if (existing && existing.trim().length >= 8) {
      return existing.trim();
    }
    const generated =
      typeof window.crypto?.randomUUID === 'function'
        ? `dev-${window.crypto.randomUUID()}`
        : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(STORAGE_KEY, generated);
    return generated;
  } catch {
    return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}



