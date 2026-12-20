import { createHash } from 'node:crypto';
import {
  CalculateRouteCommand,
  LocationClient,
  SearchPlaceIndexForPositionCommand,
  SearchPlaceIndexForSuggestionsCommand,
  SearchPlaceIndexForTextCommand,
} from '@aws-sdk/client-location';
import { encodeGeohash, PATNA_SAMPLE_PLACES } from '@saathi/shared';
import type { SaathiDataRepository } from './saathiRepository.js';

export interface LocationSuggestion {
  text: string;
  lat: number;
  lng: number;
  geohash: string;
  source: 'amazon_location' | 'cache' | 'local_fallback';
}

export interface RouteEstimate {
  distanceKm: number;
  durationMinutes: number;
  source: 'amazon_location' | 'cache' | 'local_estimate';
}

function hashKey(raw: string): string {
  return createHash('sha256').update(raw.trim().toLowerCase()).digest('hex').slice(0, 24);
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Number((2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export class LocationServiceAdapter {
  private readonly client: LocationClient;

  constructor(
    private readonly repo: SaathiDataRepository,
    private readonly placeIndexName: string,
    private readonly routeCalculatorName: string,
    client?: LocationClient,
  ) {
    this.client = client ?? new LocationClient({});
  }

  async suggestPlaces(query: string, biasLat?: number, biasLng?: number): Promise<LocationSuggestion[]> {
    const cacheKey = `suggest#${hashKey(`${query}|${biasLat ?? ''}|${biasLng ?? ''}`)}`;
    const cached = await this.repo.getCachedLocation<LocationSuggestion[]>(cacheKey);
    if (cached) {
      return cached.map((item) => ({ ...item, source: 'cache' }));
    }

    if (!this.placeIndexName) {
      const q = query.trim().toLowerCase();
      const matches = PATNA_SAMPLE_PLACES.filter((p) => p.text.toLowerCase().includes(q));
      const fallback = (matches.length > 0 ? matches : PATNA_SAMPLE_PLACES.slice(0, 4)).map((p) => ({
        text: p.text,
        lat: p.lat,
        lng: p.lng,
        geohash: encodeGeohash(p.lat, p.lng, 7),
        source: 'local_fallback' as const,
      }));
      await this.repo.setCachedLocation(cacheKey, fallback, 3600);
      return fallback;
    }

    const res = await this.client.send(
      new SearchPlaceIndexForSuggestionsCommand({
        IndexName: this.placeIndexName,
        Text: query,
        FilterCountries: ['IND'],
        MaxResults: 5,
        ...(biasLat !== undefined && biasLng !== undefined
          ? { BiasPosition: [biasLng, biasLat] }
          : {}),
      }),
    );

    const suggestions: LocationSuggestion[] = [];
    for (const r of res.Results ?? []) {
      const text = r.Text ?? '';
      if (!text) continue;
      // Geocode first suggestion or resolve coordinates via SearchPlaceIndexForText on selection
      const lat = biasLat ?? 25.5941;
      const lng = biasLng ?? 85.1376;
      suggestions.push({
        text,
        lat,
        lng,
        geohash: encodeGeohash(lat, lng, 7),
        source: 'amazon_location',
      });
    }

    // Cache suggestions for 24 hours to minimize Amazon Location charges
    await this.repo.setCachedLocation(cacheKey, suggestions, 24 * 60 * 60);
    return suggestions;
  }

  async geocodeText(text: string): Promise<LocationSuggestion | null> {
    const cacheKey = `geocode#${hashKey(text)}`;
    const cached = await this.repo.getCachedLocation<LocationSuggestion>(cacheKey);
    if (cached) {
      return { ...cached, source: 'cache' };
    }

    if (!this.placeIndexName) {
      const q = text.trim().toLowerCase();
      const hit =
        PATNA_SAMPLE_PLACES.find((p) => p.text.toLowerCase().includes(q)) ?? PATNA_SAMPLE_PLACES[0]!;
      const result: LocationSuggestion = {
        text: text.trim() || hit.text,
        lat: hit.lat,
        lng: hit.lng,
        geohash: encodeGeohash(hit.lat, hit.lng, 7),
        source: 'local_fallback',
      };
      await this.repo.setCachedLocation(cacheKey, result, 24 * 60 * 60);
      return result;
    }

    const res = await this.client.send(
      new SearchPlaceIndexForTextCommand({
        IndexName: this.placeIndexName,
        Text: text,
        FilterCountries: ['IND'],
        MaxResults: 1,
      }),
    );

    const point = res.Results?.[0]?.Place?.Geometry?.Point;
    if (!point || point.length < 2) {
      return null;
    }
    const lng = Number(point[0]);
    const lat = Number(point[1]);
    const result: LocationSuggestion = {
      text: res.Results?.[0]?.Place?.Label ?? text,
      lat,
      lng,
      geohash: encodeGeohash(lat, lng, 7),
      source: 'amazon_location',
    };
    // Cache geocoding results for 7 days
    await this.repo.setCachedLocation(cacheKey, result, 7 * 24 * 60 * 60);
    return result;
  }

  /**
   * Reverse-geocodes coordinates to a readable address via Amazon Location Service
   * SearchPlaceIndexForPosition, computes geohash, and caches repeated lookups (7 days).
   */
  async reverseGeocode(lat: number, lng: number): Promise<LocationSuggestion> {
    const cacheKey = `revgeo#${hashKey(`${lat.toFixed(4)},${lng.toFixed(4)}`)}`;
    const cached = await this.repo.getCachedLocation<LocationSuggestion>(cacheKey);
    if (cached) {
      return { ...cached, source: 'cache' };
    }

    const geohash = encodeGeohash(lat, lng, 7);

    if (!this.placeIndexName) {
      // Try real reverse geocoding via OpenStreetMap Nominatim (no API key needed, cached 7 days)
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        try {
          const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&zoom=16&addressdetails=1`;
          const resp = await fetch(url, {
            headers: {
              'User-Agent': 'SaathiApp/1.0 (elder companion platform)',
              'Accept-Language': 'en',
            },
            signal: controller.signal,
          });
          if (resp.ok) {
            const data = (await resp.json()) as {
              display_name?: string;
              address?: Record<string, string | undefined>;
            };
            const addr = data.address ?? {};
            const shortParts = [
              addr.road || addr.neighbourhood || addr.suburb || addr.hamlet,
              addr.city_district || addr.town || addr.city || addr.county,
              addr.state,
            ].filter(Boolean);
            const cleanText =
              shortParts.length > 0
                ? shortParts.join(', ')
                : data.display_name?.split(',').slice(0, 3).join(',').trim();

            if (cleanText) {
              const osmResult: LocationSuggestion = {
                text: cleanText,
                lat,
                lng,
                geohash,
                source: 'local_fallback',
              };
              await this.repo.setCachedLocation(cacheKey, osmResult, 7 * 24 * 60 * 60);
              return osmResult;
            }
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Fall through cleanly to local fallback below
      }

      let nearest: (typeof PATNA_SAMPLE_PLACES)[number] = PATNA_SAMPLE_PLACES[0];
      let bestDist = Infinity;
      for (const p of PATNA_SAMPLE_PLACES) {
        const d = haversineKm(lat, lng, p.lat, p.lng);
        if (d < bestDist) {
          bestDist = d;
          nearest = p;
        }
      }
      const readableText =
        bestDist <= 5
          ? `Near ${nearest.text}`
          : `Pinned location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

      const fallbackResult: LocationSuggestion = {
        text: readableText,
        lat,
        lng,
        geohash,
        source: 'local_fallback',
      };
      await this.repo.setCachedLocation(cacheKey, fallbackResult, 7 * 24 * 60 * 60);
      return fallbackResult;
    }

    const res = await this.client.send(
      new SearchPlaceIndexForPositionCommand({
        IndexName: this.placeIndexName,
        Position: [lng, lat],
        MaxResults: 1,
      }),
    );

    const place = res.Results?.[0]?.Place;
    const text = place?.Label ?? `Pinned location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    const result: LocationSuggestion = {
      text,
      lat,
      lng,
      geohash,
      source: 'amazon_location',
    };
    await this.repo.setCachedLocation(cacheKey, result, 7 * 24 * 60 * 60);
    return result;
  }

  async calculateRoute(
    originLat: number,
    originLng: number,
    destLat: number,
    destLng: number,
  ): Promise<RouteEstimate> {
    const key = `route#${hashKey(`${originLat.toFixed(4)},${originLng.toFixed(4)}->${destLat.toFixed(4)},${destLng.toFixed(4)}`)}`;
    const cached = await this.repo.getCachedLocation<RouteEstimate>(key);
    if (cached) {
      return { ...cached, source: 'cache' };
    }

    if (!this.routeCalculatorName) {
      const dist = haversineKm(originLat, originLng, destLat, destLng);
      const result: RouteEstimate = {
        distanceKm: dist,
        durationMinutes: Math.max(10, Math.round(dist * 3.5)),
        source: 'local_estimate',
      };
      await this.repo.setCachedLocation(key, result, 3600);
      return result;
    }

    const res = await this.client.send(
      new CalculateRouteCommand({
        CalculatorName: this.routeCalculatorName,
        DeparturePosition: [originLng, originLat],
        DestinationPosition: [destLng, destLat],
        TravelMode: 'Car',
        DistanceUnit: 'Kilometers',
      }),
    );

    const result: RouteEstimate = {
      distanceKm: Number((res.Summary?.Distance ?? 0).toFixed(2)),
      durationMinutes: Math.max(1, Math.round((res.Summary?.DurationSeconds ?? 60) / 60)),
      source: 'amazon_location',
    };
    await this.repo.setCachedLocation(key, result, 24 * 60 * 60);
    return result;
  }
}
