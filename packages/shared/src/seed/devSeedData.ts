import { encodeGeohash, geohashPrefix } from '../geo/geohash.js';
import type {
  ElderProfile,
  PricingConfig,
  VolunteerProfile,
} from '../types/domain.js';

/**
 * Default seeded PricingConfig for India (INR, stored in paise).
 * - Errand: Rs 80 (8000 paise) per trip
 * - Hospital visit: Rs 200 (20000 paise) for first 2 hours, then Rs 60 (6000 paise) per extra hour
 * - Full day: Rs 600 (60000 paise) for up to 8 hours
 * - Optional distance, waiting, surcharge: OFF by default
 * - Platform commission: 0% by default
 */
export const INDIA_DEFAULT_PRICING_CONFIG: PricingConfig = {
  countryCode: 'IN',
  zone: 'default',
  currency: 'INR',
  errandFlatPaise: 8000,
  hospitalBasePaise: 20000,
  hospitalBaseHours: 2,
  hospitalExtraHourPaise: 6000,
  fullDayFlatPaise: 60000,
  fullDayMaxHours: 8,
  distanceEnabled: false,
  distancePerKmPaise: 0,
  waitingEnabled: false,
  waitingPerHourPaise: 0,
  surchargeEnabled: false,
  surchargeBasisPoints: 0,
  surchargeFlatPaise: 0,
  commissionBasisPoints: 0,
  updatedAtIso: '2026-01-01T00:00:00.000Z',
};

/**
 * Sample elders around Patna, Bihar (fake data for dev seeding).
 */
export function createDevSeedElders(ownerUserId: string, nowIso = new Date().toISOString()): ElderProfile[] {
  const kankarbaghHash = encodeGeohash(25.5941, 85.1376, 7);
  const boringRoadHash = encodeGeohash(25.6152, 85.1189, 7);
  return [
    {
      elderId: 'elder-maa-01',
      ownerUserId,
      displayName: 'Maa (Savitri Devi)',
      age: 72,
      preferredLanguage: 'hi',
      notes: 'Uses walking stick; prefers morning visits.',
      defaultPickup: {
        text: 'Kankarbagh Main Road, Patna, Bihar',
        lat: 25.5941,
        lng: 85.1376,
        geohash: kankarbaghHash,
      },
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    },
    {
      elderId: 'elder-papa-02',
      ownerUserId,
      displayName: 'Papa (Harish Chandra)',
      age: 76,
      preferredLanguage: 'hi',
      notes: 'Needs help with hospital registration desk.',
      defaultPickup: {
        text: 'Boring Road Crossing, Patna, Bihar',
        lat: 25.6152,
        lng: 85.1189,
        geohash: boringRoadHash,
      },
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    },
  ];
}

/**
 * 5 fake volunteers around Patna, Bihar with varied languages & services.
 */
export function createDevSeedVolunteers(nowIso = new Date().toISOString()): VolunteerProfile[] {
  const raw: Array<{
    id: string;
    name: string;
    phoneMasked: string;
    status: VolunteerProfile['status'];
    servicesOffered: VolunteerProfile['servicesOffered'];
    languages: VolunteerProfile['languages'];
    online: boolean;
    text: string;
    lat: number;
    lng: number;
  }> = [
    {
      id: 'vol-patna-01',
      name: 'Ramesh Kumar',
      phoneMasked: '+91-XXXXX-11201',
      status: 'verified',
      servicesOffered: ['errand', 'hospital', 'fullday'],
      languages: ['hi', 'en'],
      online: true,
      text: 'Kankarbagh, Patna',
      lat: 25.5955,
      lng: 85.1412,
    },
    {
      id: 'vol-patna-02',
      name: 'Sunita Kumari',
      phoneMasked: '+91-XXXXX-11202',
      status: 'verified',
      servicesOffered: ['hospital', 'fullday'],
      languages: ['hi', 'bho'],
      online: true,
      text: 'Rajendra Nagar, Patna',
      lat: 25.6021,
      lng: 85.1618,
    },
    {
      id: 'vol-patna-03',
      name: 'Ajay Prasad',
      phoneMasked: '+91-XXXXX-11203',
      status: 'verified',
      servicesOffered: ['errand', 'hospital'],
      languages: ['hi', 'mai'],
      online: false,
      text: 'Boring Road, Patna',
      lat: 25.6164,
      lng: 85.1155,
    },
    {
      id: 'vol-patna-04',
      name: 'Kavita Sinha',
      phoneMasked: '+91-XXXXX-11204',
      status: 'pending',
      servicesOffered: ['errand'],
      languages: ['hi', 'en'],
      online: false,
      text: 'Bailey Road, Patna',
      lat: 25.6098,
      lng: 85.0987,
    },
    {
      id: 'vol-patna-05',
      name: 'Manoj Verma',
      phoneMasked: '+91-XXXXX-11205',
      status: 'verified',
      servicesOffered: ['errand', 'fullday'],
      languages: ['hi', 'en', 'bho'],
      online: true,
      text: 'Patliputra Colony, Patna',
      lat: 25.6295,
      lng: 85.1072,
    },
  ];

  return raw.map((v) => {
    const geohash = encodeGeohash(v.lat, v.lng, 7);
    return {
      volunteerId: v.id,
      name: v.name,
      phoneMasked: v.phoneMasked,
      status: v.status,
      servicesOffered: v.servicesOffered,
      languages: v.languages,
      online: v.online,
      lastLocation: { text: v.text, lat: v.lat, lng: v.lng, geohash },
      geohashPrefix5: geohashPrefix(geohash, 5),
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
  });
}

/**
 * Sample Patna place suggestions for offline local dev autocomplete fallback.
 */
export const PATNA_SAMPLE_PLACES = [
  { text: 'Kankarbagh Main Road, Patna, Bihar', lat: 25.5941, lng: 85.1376 },
  { text: 'PMCH Hospital, Ashok Rajpath, Patna, Bihar', lat: 25.6209, lng: 85.1617 },
  { text: 'AIIMS Patna, Phulwari Sharif, Bihar', lat: 25.5621, lng: 85.0422 },
  { text: 'Boring Road Crossing, Patna, Bihar', lat: 25.6152, lng: 85.1189 },
  { text: 'Patliputra Colony, Patna, Bihar', lat: 25.6295, lng: 85.1072 },
  { text: 'Rajendra Nagar Terminal, Patna, Bihar', lat: 25.6021, lng: 85.1618 },
] as const;
