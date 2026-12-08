import React, { useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Crosshair, ExternalLink, Loader2, MapPin, Navigation, Search } from 'lucide-react';
import type { DeliveryLocationPoint, Language } from '../types';
import { apiUrl } from '../utils/api';

export interface PickedLocationResult {
  lat: number;
  lng: number;
  formattedAddress?: string;
  city?: string;
  pincode?: string;
  landmark?: string;
}

export interface DeliveryLiveMapProps {
  mode: 'picker' | 'tracker';
  lang?: Language;
  shopLocation?: DeliveryLocationPoint | null;
  customerLocation?: DeliveryLocationPoint | null;
  riderLocation?: DeliveryLocationPoint | null;
  pickerLocation?: { lat: number; lng: number } | null;
  onPickLocation?: (loc: PickedLocationResult) => void;
  heightClass?: string;
  showSearch?: boolean;
}

interface RouteMetrics {
  distanceMeters: number;
  durationMillis: number;
}

interface PolylineLike {
  setMap: (map: unknown) => void;
  setOptions: (opts: Record<string, unknown>) => void;
  getMap: () => unknown;
}

interface ComputedRouteLike {
  distanceMeters?: number;
  durationMillis?: number;
  viewport?: unknown;
  createPolylines?: () => PolylineLike[];
}

const INDIA_DEFAULT_CENTER = { lat: 26.8467, lng: 80.9462 };

export function toValidLatLng(
  pt?: { lat?: unknown; lng?: unknown } | null
): { lat: number; lng: number } | null {
  if (!pt || pt.lat === null || pt.lat === undefined || pt.lng === null || pt.lng === undefined) {
    return null;
  }
  if (typeof pt.lat === 'string' && pt.lat.trim() === '') return null;
  if (typeof pt.lng === 'string' && pt.lng.trim() === '') return null;
  const lat = typeof pt.lat === 'number' ? pt.lat : Number(pt.lat);
  const lng = typeof pt.lng === 'number' ? pt.lng : Number(pt.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export function computeHaversineKm(
  a?: { lat?: unknown; lng?: unknown } | null,
  b?: { lat?: unknown; lng?: unknown } | null
): number | null {
  const va = toValidLatLng(a);
  const vb = toValidLatLng(b);
  if (!va || !vb) return null;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(vb.lat - va.lat);
  const dLng = toRad(vb.lng - va.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(toRad(va.lat)) * Math.cos(toRad(vb.lat)) * sinDLng * sinDLng;
  return r * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function serializeLatLngKey(pt?: { lat?: unknown; lng?: unknown } | null): string {
  const v = toValidLatLng(pt);
  if (!v) return '';
  return `${v.lat.toFixed(5)},${v.lng.toFixed(5)}`;
}

function isQuotaErrorLike(err: unknown): boolean {
  const msg = String(
    (err as { message?: string; status?: string; code?: string | number })?.message || err || ''
  );
  const status = String((err as { status?: string })?.status || '');
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OverQuota') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('429') ||
    status === 'RESOURCE_EXHAUSTED'
  );
}

const RoutePolylineOverlay: React.FC<{
  origin?: { lat: number; lng: number } | null;
  destination?: { lat: number; lng: number } | null;
  onMetricsChange: (metrics: RouteMetrics | null) => void;
}> = ({ origin, destination, onMetricsChange }) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes') as unknown as {
    Route?: {
      computeRoutes: (req: Record<string, unknown>) => Promise<{ routes?: ComputedRouteLike[] }>;
    };
  } | null;

  const polylinesRef = useRef<PolylineLike[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: Promise<{ routes?: ComputedRouteLike[] }>;
  } | null>(null);
  const originRef = useRef(origin);
  const destinationRef = useRef(destination);
  const onMetricsRef = useRef(onMetricsChange);

  useEffect(() => {
    originRef.current = origin;
    destinationRef.current = destination;
    onMetricsRef.current = onMetricsChange;
  });

  const originKey = serializeLatLngKey(origin);
  const destinationKey = serializeLatLngKey(destination);

  useEffect(() => {
    if (!originKey || !destinationKey || originKey === destinationKey) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;
      inFlightRef.current = null;
      onMetricsRef.current(null);
      return;
    }

    if (!routesLib?.Route || !map) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      return;
    }

    const requestKey = `${originKey}->${destinationKey}:DRIVING`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    let activePromise: Promise<{ routes?: ComputedRouteLike[] }>;
    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      activePromise = routesLib.Route.computeRoutes({
        origin: originRef.current,
        destination: destinationRef.current,
        travelMode: 'DRIVING',
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      });
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        const primaryRoute = routes?.[0];
        if (!primaryRoute) {
          onMetricsRef.current(null);
          return;
        }

        if (typeof primaryRoute.createPolylines === 'function') {
          const created = primaryRoute.createPolylines();
          created.forEach((pl) => {
            pl.setOptions({
              strokeColor: '#2563eb',
              strokeWeight: 5,
              strokeOpacity: 0.9,
            });
            pl.setMap(map);
          });
          polylinesRef.current = created;
        }

        if (primaryRoute.viewport && typeof (map as unknown as { fitBounds?: (b: unknown) => void }).fitBounds === 'function') {
          (map as unknown as { fitBounds: (b: unknown) => void }).fitBounds(primaryRoute.viewport);
        }

        onMetricsRef.current({
          distanceMeters: primaryRoute.distanceMeters ?? 0,
          durationMillis: primaryRoute.durationMillis ?? 0,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        // Latch failed key so we never auto-retry failed/rate-limited requests
        lastFetchedKeyRef.current = requestKey;
        onMetricsRef.current(null);
        if (isQuotaErrorLike(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, originKey, destinationKey]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
};

const ViewportRecenter: React.FC<{
  target?: { lat: number; lng: number } | null;
}> = ({ target }) => {
  const map = useMap();
  const lastKeyRef = useRef<string>('');
  const key = serializeLatLngKey(target);

  useEffect(() => {
    if (!map || !key || !target || key === lastKeyRef.current) return;
    lastKeyRef.current = key;
    if (typeof (map as unknown as { panTo?: (p: { lat: number; lng: number }) => void }).panTo === 'function') {
      (map as unknown as { panTo: (p: { lat: number; lng: number }) => void }).panTo({
        lat: target.lat,
        lng: target.lng,
      });
    }
  }, [map, key, target]);

  return null;
};

const MarkerWithTooltip: React.FC<{
  position: { lat: number; lng: number };
  title: string;
  infoText: string;
  background: string;
  borderColor: string;
  glyphText: string;
  glyphColor?: string;
  scale?: number;
  draggable?: boolean;
  onDragEndCoords?: (lat: number, lng: number) => void;
}> = ({
  position,
  title,
  infoText,
  background,
  borderColor,
  glyphText,
  glyphColor = '#ffffff',
  scale = 1.05,
  draggable = false,
  onDragEndCoords,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [open, setOpen] = useState(false);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        title={title}
        draggable={draggable}
        onClick={() => setOpen((v) => !v)}
        onDragEnd={(e: { latLng?: { lat: number | (() => number); lng: number | (() => number) } | null }) => {
          if (!onDragEndCoords || !e.latLng) return;
          const lat = typeof e.latLng.lat === 'function' ? e.latLng.lat() : Number(e.latLng.lat);
          const lng = typeof e.latLng.lng === 'function' ? e.latLng.lng() : Number(e.latLng.lng);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            onDragEndCoords(lat, lng);
          }
        }}
      >
        <Pin
          background={background}
          borderColor={borderColor}
          glyphColor={glyphColor}
          glyphText={glyphText}
          scale={scale}
        />
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow anchor={marker} maxWidth={220} onCloseClick={() => setOpen(false)}>
          <div className="text-xs text-slate-800 space-y-0.5">
            <p className="font-bold text-slate-900">{title}</p>
            <p className="text-slate-600">{infoText}</p>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const DeliveryLiveMap: React.FC<DeliveryLiveMapProps> = ({
  mode,
  lang = 'en',
  shopLocation,
  customerLocation,
  riderLocation,
  pickerLocation,
  onPickLocation,
  heightClass = 'h-[280px]',
  showSearch = true,
}) => {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [quotaBlocked, setQuotaBlocked] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searching, setSearching] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [mapNotice, setMapNotice] = useState('');
  const [routeMetrics, setRouteMetrics] = useState<RouteMetrics | null>(null);
  const onPickRef = useRef(onPickLocation);
  onPickRef.current = onPickLocation;

  useEffect(() => {
    const onQuota = () => setQuotaBlocked(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const shopCoords = toValidLatLng(shopLocation);
  const customerCoords = toValidLatLng(customerLocation);
  const riderCoords = toValidLatLng(riderLocation);
  const pickerCoords = toValidLatLng(pickerLocation);

  const validShopLoc = shopCoords ? { ...shopLocation, ...shopCoords } : null;
  const validCustomerLoc = customerCoords ? { ...customerLocation, ...customerCoords } : null;
  const validRiderLoc = riderCoords ? { ...riderLocation, ...riderCoords } : null;

  const activePickerPoint = pickerCoords || customerCoords || shopCoords || null;
  const validFallbackPin = pickerCoords || customerCoords || null;
  const routeOrigin = riderCoords || shopCoords || null;
  const routeDest = customerCoords || null;
  const haversineKm = computeHaversineKm(routeOrigin, routeDest);

  const initialCenter =
    (mode === 'picker'
      ? activePickerPoint
      : riderCoords || customerCoords || shopCoords) || INDIA_DEFAULT_CENTER;

  async function reverseGeocodeAndEmit(lat: number, lng: number) {
    setMapNotice('');
    try {
      const res = await fetch(
        apiUrl(`/api/maps/geocode?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`)
      );
      if (res.status === 429) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        quotaExceeded?: boolean;
        top?: {
          formattedAddress?: string;
          city?: string;
          pincode?: string;
          landmark?: string;
        };
      };
      if (data.quotaExceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (res.ok && data.ok && data.top) {
        onPickRef.current?.({
          lat,
          lng,
          formattedAddress: data.top.formattedAddress,
          city: data.top.city,
          pincode: data.top.pincode,
          landmark: data.top.landmark,
        });
        return;
      }
    } catch {
      // Fallback to raw coordinates if offline or geocoder unavailable
    }
    onPickRef.current?.({ lat, lng });
  }

  async function handleAddressSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;
    setSearching(true);
    setMapNotice('');
    try {
      const res = await fetch(apiUrl(`/api/maps/geocode?address=${encodeURIComponent(q)}`));
      if (res.status === 429) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        quotaExceeded?: boolean;
        error?: string;
        top?: {
          lat: number;
          lng: number;
          formattedAddress?: string;
          city?: string;
          pincode?: string;
          landmark?: string;
        };
      };
      if (data.quotaExceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (!res.ok || !data.ok || !data.top) {
        setMapNotice(
          data.error ||
            (lang === 'hi'
              ? 'यह पता मैप पर नहीं मिला, कृपया पिन या GPS का उपयोग करें।'
              : 'Address not found on map. Try GPS or tap on the map.')
        );
        return;
      }
      onPickRef.current?.({
        lat: data.top.lat,
        lng: data.top.lng,
        formattedAddress: data.top.formattedAddress,
        city: data.top.city,
        pincode: data.top.pincode,
        landmark: data.top.landmark,
      });
    } catch {
      setMapNotice(
        lang === 'hi' ? 'मैप खोज सेवा उपलब्ध नहीं है।' : 'Map search service temporarily unavailable.'
      );
    } finally {
      setSearching(false);
    }
  }

  function handleUseMyGps() {
    if (!navigator.geolocation) {
      setMapNotice(
        lang === 'hi'
          ? 'इस डिवाइस/ब्राउज़र में GPS उपलब्ध नहीं है।'
          : 'GPS geolocation is not supported on this device.'
      );
      return;
    }
    setLocatingGps(true);
    setMapNotice('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        void reverseGeocodeAndEmit(pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        setLocatingGps(false);
        setMapNotice(
          err.message ||
            (lang === 'hi' ? 'GPS लोकेशन की अनुमति नहीं मिली।' : 'Location permission denied or unavailable.')
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
    );
  }

  const externalDirectionsUrl =
    routeOrigin && routeDest
      ? `https://www.google.com/maps/dir/?api=1&origin=${routeOrigin.lat},${routeOrigin.lng}&destination=${routeDest.lat},${routeDest.lng}`
      : activePickerPoint
      ? `https://www.google.com/maps/search/?api=1&query=${activePickerPoint.lat},${activePickerPoint.lng}`
      : null;

  const canRenderInteractiveMap = Boolean(apiKey) && !quotaBlocked;

  return (
    <div className="space-y-2.5">
      {mode === 'picker' && (showSearch || onPickLocation) && (
        <div className="flex flex-wrap items-center gap-2">
          {showSearch && !quotaBlocked && (
            <form onSubmit={(e) => void handleAddressSearch(e)} className="flex-1 min-w-[200px] flex gap-1.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={
                    lang === 'hi' ? 'एरिया, पिनकोड या पता खोजें...' : 'Search street, area or pincode...'
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="min-h-[38px] rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : lang === 'hi' ? 'खोजें' : 'Find'}
              </button>
            </form>
          )}
          <button
            type="button"
            disabled={locatingGps}
            onClick={handleUseMyGps}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {locatingGps ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Crosshair className="w-3.5 h-3.5" />
            )}
            <span>{lang === 'hi' ? 'लाइव GPS लें' : 'Use My Live GPS'}</span>
          </button>
        </div>
      )}

      {mapNotice && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-900">
          {mapNotice}
        </p>
      )}

      {canRenderInteractiveMap ? (
        <div className={`w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 relative bg-slate-100`}>
          <APIProvider apiKey={apiKey} libraries={['marker', 'routes']} region="IN">
            <GoogleMap
              mapId="DEMO_MAP_ID"
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              defaultCenter={initialCenter}
              defaultZoom={mode === 'picker' ? (activePickerPoint ? 15 : 12) : 13}
              gestureHandling="greedy"
              style={{ width: '100%', height: '100%' }}
              onClick={(e: { detail?: { latLng?: { lat: number; lng: number } | null } }) => {
                if (mode !== 'picker' || !e.detail?.latLng) return;
                const { lat, lng } = e.detail.latLng;
                void reverseGeocodeAndEmit(lat, lng);
              }}
            >
              {mode === 'picker' && activePickerPoint && (
                <>
                  <ViewportRecenter target={activePickerPoint} />
                  <MarkerWithTooltip
                    position={{ lat: activePickerPoint.lat, lng: activePickerPoint.lng }}
                    title={lang === 'hi' ? 'चुनी गई लोकेशन' : 'Selected Pin'}
                    infoText={`${activePickerPoint.lat.toFixed(5)}, ${activePickerPoint.lng.toFixed(5)}`}
                    background="#dc2626"
                    borderColor="#991b1b"
                    glyphText="P"
                    scale={1.15}
                    draggable
                    onDragEndCoords={(lat, lng) => {
                      void reverseGeocodeAndEmit(lat, lng);
                    }}
                  />
                </>
              )}

              {mode === 'tracker' && (
                <>
                  {validShopLoc && (
                    <MarkerWithTooltip
                      position={{ lat: validShopLoc.lat, lng: validShopLoc.lng }}
                      title={lang === 'hi' ? 'प्रिंट शॉप' : 'Print Shop'}
                      infoText={validShopLoc.address || 'Dispatch Origin'}
                      background="#2563eb"
                      borderColor="#1d4ed8"
                      glyphText="S"
                      scale={1.0}
                    />
                  )}
                  {validCustomerLoc && (
                    <MarkerWithTooltip
                      position={{ lat: validCustomerLoc.lat, lng: validCustomerLoc.lng }}
                      title={lang === 'hi' ? 'डिलीवरी पता' : 'Customer Delivery Pin'}
                      infoText={
                        validCustomerLoc.address ||
                        `${validCustomerLoc.lat.toFixed(4)}, ${validCustomerLoc.lng.toFixed(4)}`
                      }
                      background="#059669"
                      borderColor="#047857"
                      glyphText="H"
                      scale={1.1}
                    />
                  )}
                  {validRiderLoc && (
                    <>
                      <ViewportRecenter target={validRiderLoc} />
                      <MarkerWithTooltip
                        position={{ lat: validRiderLoc.lat, lng: validRiderLoc.lng }}
                        title={lang === 'hi' ? 'लाइव डिलीवरी राइडर' : 'Live Delivery Rider'}
                        infoText={
                          validRiderLoc.updatedAt
                            ? `Updated ${new Date(validRiderLoc.updatedAt).toLocaleTimeString()}`
                            : 'Live GPS'
                        }
                        background="#d97706"
                        borderColor="#b45309"
                        glyphText="R"
                        scale={1.2}
                      />
                    </>
                  )}
                  <RoutePolylineOverlay
                    origin={routeOrigin}
                    destination={routeDest}
                    onMetricsChange={setRouteMetrics}
                  />
                </>
              )}
            </GoogleMap>
          </APIProvider>

          {mode === 'tracker' && (routeMetrics || haversineKm !== null) && (
            <div className="absolute bottom-2.5 left-2.5 z-10 rounded-lg border border-slate-200 bg-white/95 backdrop-blur-xs px-3 py-1.5 shadow-sm flex items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                <Navigation className="w-3.5 h-3.5 text-blue-600" />
                <span className="font-mono tabular-nums">
                  {routeMetrics && routeMetrics.distanceMeters > 0
                    ? `${(routeMetrics.distanceMeters / 1000).toFixed(1)} km`
                    : `${(haversineKm ?? 0).toFixed(1)} km`}
                </span>
              </span>
              {routeMetrics && routeMetrics.durationMillis > 0 && (
                <span className="font-mono text-emerald-700 font-semibold border-l border-slate-200 pl-2.5">
                  ~{Math.max(1, Math.round(routeMetrics.durationMillis / 60000))} min
                </span>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs text-slate-700">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <MapPin className="w-4 h-4 text-blue-600 shrink-0" />
              <span>
                {mode === 'picker'
                  ? lang === 'hi'
                    ? 'लोकेशन पिन (GPS / निर्देशांक)'
                    : 'Location Pin (GPS / Coordinates)'
                  : lang === 'hi'
                  ? 'लाइव डिलीवरी रूट सारांश'
                  : 'Delivery Route Summary'}
              </span>
            </div>
            {haversineKm !== null && (
              <span className="font-mono font-semibold text-blue-700">
                ~{haversineKm.toFixed(1)} km
              </span>
            )}
          </div>
          {(validShopLoc || shopLocation?.address) && (
            <p className="text-[11px] text-slate-600">
              <strong>{lang === 'hi' ? 'शॉप:' : 'Shop:'}</strong>{' '}
              {validShopLoc
                ? validShopLoc.address || `${validShopLoc.lat.toFixed(4)}, ${validShopLoc.lng.toFixed(4)}`
                : shopLocation?.address}
            </p>
          )}
          {validFallbackPin && (
            <p className="text-[11px] text-slate-600 font-mono">
              <strong>{lang === 'hi' ? 'पिन:' : 'Pin:'}</strong>{' '}
              {validFallbackPin.lat.toFixed(5)}, {validFallbackPin.lng.toFixed(5)}
            </p>
          )}
          {validRiderLoc && (
            <p className="text-[11px] text-amber-800 font-mono">
              <strong>{lang === 'hi' ? 'राइडर GPS:' : 'Rider GPS:'}</strong>{' '}
              {validRiderLoc.lat.toFixed(5)}, {validRiderLoc.lng.toFixed(5)}
              {validRiderLoc.updatedAt
                ? ` · ${new Date(validRiderLoc.updatedAt).toLocaleTimeString()}`
                : ''}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <div className="flex flex-wrap items-center gap-3">
          {mode === 'tracker' ? (
            <>
              {validShopLoc && <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-600" />Shop</span>}
              {validCustomerLoc && <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-600" />Customer</span>}
              {validRiderLoc && <span className="inline-flex items-center gap-1 font-semibold text-amber-700"><span className="w-2 h-2 rounded-full bg-amber-600 animate-pulse" />Rider Live</span>}
            </>
          ) : (
            <span>
              {lang === 'hi'
                ? 'मैप पर क्लिक करें या पिन को खींचकर सही लोकेशन चुनें।'
                : 'Tap on map or drag marker to set exact location.'}
            </span>
          )}
        </div>
        {externalDirectionsUrl && (
          <a
            href={externalDirectionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
          >
            <span>{lang === 'hi' ? 'Google Maps में खोलें' : 'Open in Google Maps'}</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </div>
  );
};
