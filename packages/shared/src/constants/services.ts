import type { BookingStepId, ServiceDefinition } from '../types/booking.js';

export const SAATHI_SERVICES: readonly ServiceDefinition[] = [
  {
    id: 'errands',
    titleKey: 'services.errands.title',
    descriptionKey: 'services.errands.description',
    durationHintKey: 'services.errands.durationHint',
    startingPricePaise: 19900,
    iconName: 'shopping-bag',
  },
  {
    id: 'hospital_visit',
    titleKey: 'services.hospital.title',
    descriptionKey: 'services.hospital.description',
    durationHintKey: 'services.hospital.durationHint',
    startingPricePaise: 34900,
    iconName: 'hospital',
  },
  {
    id: 'full_day',
    titleKey: 'services.fullDay.title',
    descriptionKey: 'services.fullDay.description',
    durationHintKey: 'services.fullDay.durationHint',
    startingPricePaise: 69900,
    iconName: 'sun',
  },
] as const;

export const BOOKING_STEPS: readonly { id: BookingStepId; labelKey: string }[] = [
  { id: 'request', labelKey: 'steps.request.title' },
  { id: 'price', labelKey: 'steps.price.title' },
  { id: 'match', labelKey: 'steps.match.title' },
  { id: 'confirm_otp', labelKey: 'steps.confirmOtp.title' },
  { id: 'home_safe', labelKey: 'steps.homeSafe.title' },
] as const;
