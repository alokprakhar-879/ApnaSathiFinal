export type GeoLocateErrorReason =
  | 'unsupported'
  | 'insecure_context'
  | 'denied'
  | 'timeout'
  | 'unavailable';

export interface GeoLocateResult {
  ok: true;
  lat: number;
  lng: number;
  accuracyMeters: number;
}

export interface GeoLocateError {
  ok: false;
  reason: GeoLocateErrorReason;
}

/**
 * Reliable browser geolocation helper for both mobile GPS and desktop Wi-Fi/IP:
 * 1. Tries high-accuracy GPS/Wi-Fi first (6s timeout, 1 min cache).
 * 2. On timeout or position unavailable, automatically retries with low-accuracy
 *    network positioning (12s timeout, 5 min cache).
 * 3. Returns explicit failure reason so UI shows accurate guidance.
 */
export function getCurrentPositionReliable(): Promise<GeoLocateResult | GeoLocateError> {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return Promise.resolve({ ok: false, reason: 'insecure_context' });
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({ ok: false, reason: 'unsupported' });
  }

  const requestOnce = (options: PositionOptions) =>
    new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, options);
    });

  return requestOnce({
    enableHighAccuracy: true,
    timeout: 6000,
    maximumAge: 60_000,
  })
    .catch((err: GeolocationPositionError) => {
      if (err && err.code === 1) {
        // PERMISSION_DENIED — do not retry
        throw err;
      }
      // Desktop laptops & indoor phones often time out with enableHighAccuracy: true
      return requestOnce({
        enableHighAccuracy: false,
        timeout: 12_000,
        maximumAge: 300_000,
      });
    })
    .then(
      (pos): GeoLocateResult => ({
        ok: true,
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracyMeters: Math.round(pos.coords.accuracy ?? 0),
      }),
      (err: GeolocationPositionError): GeoLocateError => {
        if (err && err.code === 1) return { ok: false, reason: 'denied' };
        if (err && err.code === 3) return { ok: false, reason: 'timeout' };
        return { ok: false, reason: 'unavailable' };
      },
    );
}
