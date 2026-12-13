import React, { useEffect, useMemo, useRef } from 'react';
import { ExternalLink } from 'lucide-react';
import type {
  AdPlacementType,
  AdSenseSettings,
  Language,
  ManualAdItem,
} from '../types';
import { apiUrl, sanitizeAnnouncementLinkUrl } from '../utils/api';

function isValidAdSensePublisher(pubId?: string): pubId is string {
  return Boolean(pubId && /^ca-pub-\d{10,20}$/i.test(pubId.trim()));
}

function isValidAdSenseSlot(slotId?: string): slotId is string {
  return Boolean(slotId && /^\d{6,20}$/.test(slotId.trim()));
}

export const AdSenseScriptLoader: React.FC<{ adsense?: AdSenseSettings }> = ({ adsense }) => {
  const pubId = adsense?.publisherId?.trim() || '';
  const enabled = Boolean(adsense?.enabled && isValidAdSensePublisher(pubId));

  useEffect(() => {
    if (!enabled) return;

    let meta = document.querySelector('meta[name="google-adsense-account"]') as HTMLMetaElement | null;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'google-adsense-account';
      document.head.appendChild(meta);
    }
    meta.content = pubId;

    const src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(
      pubId
    )}`;
    if (!document.querySelector(`script[src="${src}"]`)) {
      const s = document.createElement('script');
      s.async = true;
      s.src = src;
      s.crossOrigin = 'anonymous';
      document.head.appendChild(s);
    }
  }, [enabled, pubId]);

  return null;
};

interface PortalAdBannerProps {
  shopId: string;
  adsense?: AdSenseSettings;
  placement: AdPlacementType;
  lang?: Language;
}

export const PortalAdBanner: React.FC<PortalAdBannerProps> = ({
  shopId,
  adsense,
  placement,
  lang = 'en',
}) => {
  const pushedKeyRef = useRef<string>('');
  const trackedViewsRef = useRef<Set<string>>(new Set());

  const slotId = useMemo(() => {
    if (!adsense) return '';
    if (placement === 'top') return adsense.topBannerSlotId || '';
    if (placement === 'bottom') return adsense.bottomBannerSlotId || '';
    if (placement === 'post_inline') return adsense.postInlineSlotId || '';
    return adsense.formSidebarSlotId || '';
  }, [adsense, placement]);

  const pubId = adsense?.publisherId?.trim() || '';
  const cleanSlot = slotId.trim();
  const canRenderAdSense = Boolean(
    adsense?.enabled && isValidAdSensePublisher(pubId) && isValidAdSenseSlot(cleanSlot)
  );

  const matchingManualAds: ManualAdItem[] = useMemo(() => {
    if (!adsense?.manualAdsEnabled || !Array.isArray(adsense.manualAds)) return [];
    return adsense.manualAds.filter((a) => a.active && a.placement === placement);
  }, [adsense, placement]);

  useEffect(() => {
    if (!canRenderAdSense) return;
    const renderKey = `${pubId}:${cleanSlot}:${placement}`;
    if (pushedKeyRef.current === renderKey) return;
    pushedKeyRef.current = renderKey;

    const timer = window.setTimeout(() => {
      try {
        window.adsbygoogle = window.adsbygoogle || [];
        window.adsbygoogle.push({});
      } catch {
        // Ignore ad blocker or duplicate push errors
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [canRenderAdSense, pubId, cleanSlot, placement]);

  useEffect(() => {
    if (!shopId || matchingManualAds.length === 0) return;
    for (const ad of matchingManualAds) {
      if (trackedViewsRef.current.has(ad.id)) continue;
      trackedViewsRef.current.add(ad.id);
      void fetch(apiUrl(`/api/public/ads/${ad.id}/track?shop=${encodeURIComponent(shopId)}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'view', shopId }),
      }).catch(() => {});
    }
  }, [shopId, matchingManualAds]);

  function trackClick(adId: string) {
    if (!shopId) return;
    void fetch(apiUrl(`/api/public/ads/${adId}/track?shop=${encodeURIComponent(shopId)}`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'click', shopId }),
    }).catch(() => {});
  }

  if (!canRenderAdSense && matchingManualAds.length === 0) return null;

  return (
    <div className="space-y-2.5 no-print">
      {canRenderAdSense && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 text-center overflow-hidden">
          <p className="text-[10px] font-medium uppercase tracking-wider text-slate-400 mb-1.5">
            {lang === 'hi' ? 'विज्ञापन (Sponsored)' : 'Sponsored'}
          </p>
          <ins
            key={`${pubId}-${cleanSlot}-${placement}`}
            className="adsbygoogle block"
            style={{ display: 'block' }}
            data-ad-client={pubId}
            data-ad-slot={cleanSlot}
            data-ad-format={adsense?.adFormat || 'auto'}
            data-full-width-responsive="true"
          />
        </div>
      )}

      {matchingManualAds.map((ad) => {
        const safeHref = ad.targetUrl ? sanitizeAnnouncementLinkUrl(ad.targetUrl) : { valid: false, value: '' };
        const href = safeHref.valid && safeHref.value ? safeHref.value : '';

        if (ad.adType === 'html_snippet' && ad.htmlCode) {
          const srcDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>body{margin:0;padding:8px;font-family:system-ui,sans-serif;overflow:hidden;}</style></head><body>${ad.htmlCode}</body></html>`;
          return (
            <div
              key={ad.id}
              className="rounded-xl border border-slate-200 bg-white overflow-hidden"
            >
              <div className="flex items-center justify-between px-3 py-1 bg-slate-50 border-b border-slate-100 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                <span>{lang === 'hi' ? 'प्रायोजित (Sponsored)' : 'Sponsored'}</span>
                <span>{ad.title}</span>
              </div>
              <iframe
                title={ad.title}
                srcDoc={srcDoc}
                sandbox="allow-popups allow-popups-to-escape-sandbox"
                className="w-full min-h-[110px] border-0 bg-white"
              />
            </div>
          );
        }

        if (ad.adType === 'banner_image' && ad.imageUrl) {
          const content = (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1 bg-slate-50 border-b border-slate-100 text-[10px] font-medium uppercase tracking-wider text-slate-500">
                <span>{lang === 'hi' ? 'प्रायोजित (Sponsored)' : 'Sponsored'}</span>
                <span>{ad.headline || ad.title}</span>
              </div>
              <img
                src={ad.imageUrl}
                alt={ad.headline || ad.title}
                className="w-full max-h-44 object-cover"
              />
            </div>
          );
          return href ? (
            <a
              key={ad.id}
              href={href}
              target={href.startsWith('http') ? '_blank' : undefined}
              rel={href.startsWith('http') ? 'noopener noreferrer' : undefined}
              onClick={() => trackClick(ad.id)}
              className="block hover:opacity-95 transition-opacity"
            >
              {content}
            </a>
          ) : (
            <div key={ad.id}>{content}</div>
          );
        }

        return (
          <div
            key={ad.id}
            className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              {ad.imageUrl && (
                <img
                  src={ad.imageUrl}
                  alt={ad.title}
                  className="w-14 h-14 rounded-lg object-cover border border-slate-200 shrink-0"
                />
              )}
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {lang === 'hi' ? 'प्रायोजित (Sponsored)' : 'Sponsored'}
                </p>
                <h4 className="text-sm font-bold text-slate-900 truncate">
                  {ad.headline || ad.title}
                </h4>
                {ad.description && (
                  <p className="text-xs text-slate-600 line-clamp-2">{ad.description}</p>
                )}
              </div>
            </div>
            {href && (
              <a
                href={href}
                target={href.startsWith('http') ? '_blank' : undefined}
                rel={href.startsWith('http') ? 'noopener noreferrer' : undefined}
                onClick={() => trackClick(ad.id)}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <span>{ad.ctaText || (lang === 'hi' ? 'देखें' : 'Visit')}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        );
      })}
    </div>
  );
};
