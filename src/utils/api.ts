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

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getAppBasePath()}${normalized}`;
}

export function appPath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getAppBasePath()}${normalized}`;
}
