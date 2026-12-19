const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/**
 * Pure TypeScript geohash encoder (works identically in browser and AWS Lambda).
 * Precision 7 (~150m) is stored on locations; prefix 5 (~4.9km) is used for GSI nearby volunteer queries.
 */
export function encodeGeohash(lat: number, lng: number, precision = 7): string {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new RangeError(`Invalid latitude: ${lat}`);
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new RangeError(`Invalid longitude: ${lng}`);
  }
  const safePrecision = Math.max(1, Math.min(12, Math.floor(precision)));

  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let isEven = true;
  let bit = 0;
  let ch = 0;
  let hash = '';

  while (hash.length < safePrecision) {
    if (isEven) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        ch |= 1 << (4 - bit);
        lngMin = mid;
      } else {
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        ch |= 1 << (4 - bit);
        latMin = mid;
      } else {
        latMax = mid;
      }
    }

    isEven = !isEven;
    if (bit < 4) {
      bit += 1;
    } else {
      hash += BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }

  return hash;
}

export function geohashPrefix(geohash: string, length = 5): string {
  return geohash.slice(0, Math.max(1, length));
}
