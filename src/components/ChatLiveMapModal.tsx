import { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  ExternalLink,
  LifeBuoy,
  LocateFixed,
  Lock,
  MapPin,
  Navigation,
  ShieldCheck,
  X,
} from 'lucide-react';
import { TESTING_UNLOCK_ALL } from '../shared/testingMode';
import type { MatchView } from '../types';
import { SUPPORT_EMAIL } from './SupportModal';

interface LatLng {
  lat: number;
  lng: number;
}

interface ChatLiveMapModalProps {
  match: MatchView;
  myArea: string | null;
  initialMyLat: number | null;
  initialMyLng: number | null;
  initialLocationDenied?: boolean;
  onUpdateMyLocation: (lat: number, lng: number) => Promise<void>;
  onOpenSupport: () => void;
  onClose: () => void;
}

function roundToAreaCoord(val: number): number {
  return Number((Math.round(val / 0.015) * 0.015).toFixed(3));
}

function resolveDefaultAreaCoords(area: string | null | undefined): LatLng {
  const normalized = (area || '').toLowerCase();
  if (normalized.includes('lagos') || normalized.includes('lekki') || normalized.includes('ikeja')) {
    return { lat: 6.525, lng: 3.39 };
  }
  if (normalized.includes('abuja') || normalized.includes('wuse')) {
    return { lat: 9.075, lng: 7.41 };
  }
  if (normalized.includes('port harcourt')) {
    return { lat: 4.815, lng: 7.05 };
  }
  return { lat: 10.495, lng: 7.42 };
}

function haversineDistanceKm(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function formatDistanceLabel(km: number): string {
  if (km < 2) {
    return 'Same area (~1-2 km)';
  }
  if (km < 100) {
    return `~${km.toFixed(1)} km between areas`;
  }
  return `~${Math.round(km).toLocaleString()} km between areas`;
}

function MapBoundsController({
  myPos,
  partnerPos,
}: {
  myPos: LatLng | null;
  partnerPos: LatLng | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    const gMaps = (
      window as unknown as {
        google?: {
          maps?: {
            LatLngBounds?: new () => {
              extend: (point: LatLng) => void;
            };
          };
        };
      }
    ).google?.maps;

    if (myPos && partnerPos && gMaps?.LatLngBounds) {
      const bounds = new gMaps.LatLngBounds();
      bounds.extend(myPos);
      bounds.extend(partnerPos);
      map.fitBounds(bounds as never, { top: 80, right: 60, bottom: 130, left: 60 });
      return;
    }
    if (myPos) {
      map.panTo(myPos);
      map.setZoom(12);
    } else if (partnerPos) {
      map.panTo(partnerPos);
      map.setZoom(12);
    }
  }, [map, myPos?.lat, myPos?.lng, partnerPos?.lat, partnerPos?.lng]);

  return null;
}

export function ChatLiveMapModal({
  match,
  myArea,
  initialMyLat,
  initialMyLng,
  initialLocationDenied = false,
  onUpdateMyLocation,
  onOpenSupport,
  onClose,
}: ChatLiveMapModalProps) {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
  const partnerName = match.partner_full_name || `@${match.partner_username}`;
  const partnerAreaLabel = match.partner_area || 'Area Only';
  const myAreaLabel = myArea || 'Your Area';
  const isMapOpen = TESTING_UNLOCK_ALL || match.map_unlocked;

  const [myPos, setMyPos] = useState<LatLng | null>(() => {
    if (!isMapOpen || initialLocationDenied) return null;
    if (initialMyLat !== null && initialMyLng !== null) {
      return { lat: roundToAreaCoord(initialMyLat), lng: roundToAreaCoord(initialMyLng) };
    }
    return TESTING_UNLOCK_ALL ? resolveDefaultAreaCoords(myArea) : null;
  });
  const [gpsStatus, setGpsStatus] = useState<'requesting' | 'active' | 'denied' | 'unsupported'>(
    initialLocationDenied ? 'denied' : 'requesting',
  );
  const [gpsError, setGpsError] = useState<string | null>(
    initialLocationDenied
      ? 'Location permission denied. Viewing the map without your location.'
      : null,
  );
  const [watchEnabled, setWatchEnabled] = useState(!initialLocationDenied);
  const [retryTick, setRetryTick] = useState(0);
  const lastSyncRef = useRef<{ lat: number; lng: number; at: number } | null>(null);

  const partnerPos: LatLng | null = useMemo(() => {
    if (!isMapOpen) return null;
    if (match.partner_latitude !== null && match.partner_longitude !== null) {
      return { lat: match.partner_latitude, lng: match.partner_longitude };
    }
    return TESTING_UNLOCK_ALL ? { lat: 10.48, lng: 7.435 } : null;
  }, [isMapOpen, match.partner_latitude, match.partner_longitude]);

  // Only watch GPS while the unlocked Map screen is open and user allowed location
  useEffect(() => {
    if (!isMapOpen || !watchEnabled) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('unsupported');
      setGpsError('Location services are not available in this browser. Viewing map without your location.');
      return;
    }

    setGpsStatus('requesting');
    setGpsError(null);

    const handleCoords = (pos: GeolocationPosition) => {
      const snapped: LatLng = {
        lat: roundToAreaCoord(pos.coords.latitude),
        lng: roundToAreaCoord(pos.coords.longitude),
      };
      setMyPos(snapped);
      setGpsStatus('active');
      setGpsError(null);

      const now = Date.now();
      const prev = lastSyncRef.current;
      const movedKm = prev ? haversineDistanceKm(prev, snapped) : Infinity;
      if (!prev || movedKm >= 0.05 || now - prev.at >= 10000) {
        lastSyncRef.current = { ...snapped, at: now };
        void onUpdateMyLocation(snapped.lat, snapped.lng).catch(() => {});
      }
    };

    const handleErr = (err: GeolocationPositionError) => {
      setGpsStatus('denied');
      setWatchEnabled(false);
      if (err.code === err.PERMISSION_DENIED) {
        setGpsError('Location permission denied. Viewing the map without your location.');
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        setGpsError('Unable to detect your location right now. Viewing the map without your location.');
      } else {
        setGpsError('Location request timed out. Viewing the map without your location.');
      }
    };

    const watchId = navigator.geolocation.watchPosition(handleCoords, handleErr, {
      enableHighAccuracy: false,
      timeout: 15000,
      maximumAge: 10000,
    });

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [isMapOpen, watchEnabled, retryTick]);

  const distanceLabel = useMemo(() => {
    if (!myPos || !partnerPos) return null;
    return formatDistanceLabel(haversineDistanceKm(myPos, partnerPos));
  }, [myPos, partnerPos]);

  const defaultCenter: LatLng = myPos || partnerPos || resolveDefaultAreaCoords(match.partner_area || myArea);

  const openInMapsHref = useMemo(() => {
    if (myPos && partnerPos) {
      return `https://www.google.com/maps/dir/?api=1&origin=${myPos.lat},${myPos.lng}&destination=${partnerPos.lat},${partnerPos.lng}`;
    }
    if (partnerPos) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        partnerAreaLabel,
      )}`;
    }
    return 'https://www.google.com/maps';
  }, [myPos, partnerPos, partnerAreaLabel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SWAP Area Map"
      className="fixed inset-0 z-50 bg-[#07070A] flex flex-col"
    >
      {/* Top Floating Header */}
      <header className="px-4 sm:px-6 py-3.5 bg-[#0B0A10]/95 border-b border-white/[0.1] flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-violet-400 shrink-0" />
            <h2 className="font-display text-base sm:text-lg font-bold text-white truncate flex items-center gap-1.5">
              <span>{partnerName}</span>
            </h2>
          </div>
          <p className="text-xs text-zinc-400 mt-0.5 truncate">
            {!isMapOpen
              ? 'Map locked · Pay the $5 SWAP fee via Paystack to unlock'
              : distanceLabel
                ? `${partnerAreaLabel} · ${distanceLabel}`
                : `${partnerAreaLabel} · Area only (exact house hidden)`}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close full screen map"
          className="min-h-[40px] px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
          <span>Close</span>
        </button>
      </header>

      {/* LOCKED VIEW: Before Both Users Pay the $5 Paystack Fee */}
      {!isMapOpen ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#09080E] via-[#130A22] to-[#07070A]">
          <div className="max-w-md w-full rounded-3xl bg-[#111018] border border-violet-500/35 p-7 space-y-5 shadow-2xl">
            <div className="w-16 h-16 rounded-2xl bg-violet-600/20 border border-violet-400/40 text-violet-300 flex items-center justify-center mx-auto">
              <Lock className="w-8 h-8" />
            </div>
            <div className="space-y-2">
              <h3 className="font-display text-xl font-bold text-white">
                Map is LOCKED Before Payment
              </h3>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                Before payment, you cannot see yourself or the other user on the map. Both User One and User Two must pay the{' '}
                <strong className="text-white">$5 SWAP fee ($10 total)</strong> via Paystack to unlock the{' '}
                <strong className="text-white">Area-Only Map</strong>.
              </p>
            </div>

            <div className="rounded-2xl bg-[#09080E] border border-white/[0.08] p-3.5 text-xs text-zinc-400 space-y-1 text-left">
              <div>
                Your $5 fee: <strong className={match.i_paid ? 'text-emerald-300' : 'text-amber-300'}>{match.i_paid ? 'Paid ✓' : 'Not paid yet'}</strong>
              </div>
              <div>
                {partnerName} $5 fee: <strong className={match.partner_paid ? 'text-emerald-300' : 'text-amber-300'}>{match.partner_paid ? 'Paid ✓' : 'Waiting'}</strong>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[48px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-bold cursor-pointer"
            >
              {match.i_paid ? 'Back to Swap Chat' : 'Pay $5 SWAP Fee to Unlock Map'}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Safety & Area-Only Banner */}
          <div className="px-4 py-2.5 bg-[#190B2E] border-b border-violet-500/35 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex items-center gap-2 text-violet-100">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>
                <strong>Area only for safety</strong> ({partnerAreaLabel}) — exact house address is always hidden.
              </span>
            </div>
          </div>

          {/* Non-blocking notice if location was denied or unavailable */}
          {gpsError && (
            <div className="px-4 py-2 bg-amber-950/90 border-b border-amber-500/40 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100 shrink-0">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-300 shrink-0" />
                <span>{gpsError}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setWatchEnabled(true);
                  setRetryTick((t) => t + 1);
                }}
                className="px-3 py-1 rounded-lg bg-amber-400 text-[#1A1203] font-bold flex items-center gap-1 cursor-pointer"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                <span>Retry Area</span>
              </button>
            </div>
          )}

          {/* Area-Only Map Canvas */}
          <div className="relative flex-1 w-full min-h-[280px]">
            {!apiKey ? (
              <div className="h-full w-full flex flex-col items-center justify-center p-6 bg-gradient-to-br from-[#0B0A10] via-[#180C2D] to-[#0B0A10] text-center space-y-6">
                <div className="text-xs font-semibold text-violet-200 bg-violet-600/20 border border-violet-400/40 px-4 py-1.5 rounded-full">
                  Area-Only Meetup Map · Exact House Hidden
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-6 sm:gap-12">
                  {/* Pin 1: You (only shown if location is available) */}
                  {myPos && (
                    <div className="flex flex-col items-center gap-2">
                      <div className="w-16 h-16 rounded-full bg-violet-600 border-4 border-violet-200 text-white flex items-center justify-center shadow-xl">
                        <MapPin className="w-7 h-7" />
                      </div>
                      <div className="px-3 py-1 rounded-full bg-[#2E1065] border border-violet-400/50 text-xs font-bold text-white">
                        You · {myAreaLabel}
                      </div>
                    </div>
                  )}

                  {/* Pin 2: Partner Area */}
                  <div className="flex flex-col items-center gap-2">
                    <div className="w-16 h-16 rounded-full bg-amber-400 border-4 border-amber-100 text-[#1F1600] flex items-center justify-center shadow-xl">
                      <MapPin className="w-7 h-7" />
                    </div>
                    <div className="px-3 py-1 rounded-full bg-amber-400 text-[#1F1600] text-xs font-extrabold flex items-center gap-1 shadow">
                      <span>{partnerName} · {partnerAreaLabel}</span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <APIProvider apiKey={apiKey} libraries={['marker']}>
                <GoogleMap
                  mapId="DEMO_MAP_ID"
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  defaultCenter={defaultCenter}
                  defaultZoom={12}
                  gestureHandling="greedy"
                  className="w-full h-full"
                >
                  <MapBoundsController myPos={myPos} partnerPos={partnerPos} />

                  {/* Pin 1: My Area Only (hidden if user denied location) */}
                  {myPos && (
                    <AdvancedMarker position={myPos} title={`You · ${myAreaLabel}`}>
                      <div className="flex flex-col items-center">
                        <span className="mb-1 px-2.5 py-0.5 rounded-full bg-[#2E1065] border border-violet-300 text-white text-[11px] font-bold shadow-md whitespace-nowrap">
                          You · {myAreaLabel}
                        </span>
                        <Pin
                          background="#7C3AED"
                          borderColor="#DDD6FE"
                          glyphColor="#FFFFFF"
                        />
                      </div>
                    </AdvancedMarker>
                  )}

                  {/* Pin 2: Other User Area Only */}
                  {partnerPos && (
                    <AdvancedMarker
                      position={partnerPos}
                      title={`${partnerName} · ${partnerAreaLabel}`}
                    >
                      <div className="flex flex-col items-center">
                        <span className="mb-1 px-2.5 py-0.5 rounded-full bg-[#F59E0B] border border-amber-100 text-[#1A1203] text-[11px] font-extrabold shadow-md whitespace-nowrap">
                          {partnerName} · {partnerAreaLabel}
                        </span>
                        <Pin
                          background="#F59E0B"
                          borderColor="#FEF3C7"
                          glyphColor="#1F1600"
                        />
                      </div>
                    </AdvancedMarker>
                  )}
                </GoogleMap>
              </APIProvider>
            )}
          </div>
        </>
      )}

      {/* Bottom Bar: Scam Support Notice + Open Public Area in Maps */}
      <footer className="px-4 sm:px-6 py-3.5 bg-[#0B0A10]/95 border-t border-white/[0.1] shrink-0 space-y-2.5">
        <div className="max-w-3xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {isMapOpen && (
              <>
                {myPos && (
                  <div className="flex items-center gap-1.5 text-white font-semibold">
                    <span className="w-3 h-3 rounded-full bg-[#7C3AED] border border-violet-300 inline-block" />
                    <span>You ({myAreaLabel})</span>
                  </div>
                )}
                <div className="flex items-center gap-1.5 text-amber-300 font-semibold">
                  <span className="w-3 h-3 rounded-full bg-[#F59E0B] border border-amber-100 inline-block" />
                  <span>{partnerName} ({partnerAreaLabel})</span>
                </div>
              </>
            )}
            {gpsStatus === 'requesting' && isMapOpen && !myPos && (
              <span className="text-zinc-400">Locating your area...</span>
            )}
            {distanceLabel && (
              <span className="px-3 py-1 rounded-full bg-violet-600/25 border border-violet-400/40 text-violet-200 font-mono-tabular font-bold">
                {distanceLabel}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenSupport}
              className="min-h-[42px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/45 text-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <LifeBuoy className="w-4 h-4 shrink-0" />
              <span>Scammed? Email {SUPPORT_EMAIL}</span>
            </button>

            {isMapOpen && (
              <a
                href={openInMapsHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-lg shadow-violet-950/50 whitespace-nowrap"
              >
                <Navigation className="w-4 h-4 shrink-0" />
                <span>Open Area in Maps</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-80" />
              </a>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
