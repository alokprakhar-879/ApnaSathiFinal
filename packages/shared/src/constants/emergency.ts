export interface EmergencyHelpline {
  id: string;
  countryCode: 'IN';
  number: string;
  telHref: string;
  labelKey: string;
  descriptionKey: string;
}

/**
 * Config table of official Indian emergency helplines + configurable local hospital helpline.
 * Saathi (Apno Saath) is NOT an emergency service; these numbers let elders and families
 * dial public responders directly in one tap.
 */
export const EMERGENCY_HELPLINES_CONFIG: readonly EmergencyHelpline[] = [
  {
    id: 'india_national_emergency',
    countryCode: 'IN',
    number: '112',
    telHref: 'tel:112',
    labelKey: 'emergency.numbers.national.label',
    descriptionKey: 'emergency.numbers.national.description',
  },
  {
    id: 'india_ambulance',
    countryCode: 'IN',
    number: '108',
    telHref: 'tel:108',
    labelKey: 'emergency.numbers.ambulance.label',
    descriptionKey: 'emergency.numbers.ambulance.description',
  },
  {
    id: 'local_hospital_helpline',
    countryCode: 'IN',
    number: '0612-2300088',
    telHref: 'tel:06122300088',
    labelKey: 'emergency.numbers.localHospital.label',
    descriptionKey: 'emergency.numbers.localHospital.description',
  },
] as const;
