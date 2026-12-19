import { addPaise, toPaise } from '../money/paise.js';
import type {
  BookingServiceType,
  PriceBreakdownResult,
  PricingConfig,
} from '../types/domain.js';

export interface PriceCalculationInput {
  serviceType: BookingServiceType;
  /** Duration in minutes. Defaults: errand=60, hospital=120, fullday=480. */
  durationMinutes?: number;
  /** Distance in kilometres (optional; ignored when config.distanceEnabled is false). */
  distanceKm?: number;
  /** Waiting time in minutes (optional; ignored when config.waitingEnabled is false). */
  waitingMinutes?: number;
}

export function defaultDurationMinutesForService(serviceType: BookingServiceType): number {
  switch (serviceType) {
    case 'errand':
      return 60;
    case 'hospital':
      return 120;
    case 'fullday':
      return 480;
  }
}

/**
 * Pure, config-driven pricing engine. All money is calculated and returned in integer paise.
 * Never hard-codes prices; reads every rate and feature toggle from PricingConfig.
 * Medicines, vegetables, transport, and hospital fees are NOT included in the estimate.
 */
export function calculatePriceEstimate(
  config: PricingConfig,
  input: PriceCalculationInput,
): PriceBreakdownResult {
  const durationMinutes = Math.max(
    1,
    Math.floor(input.durationMinutes ?? defaultDurationMinutesForService(input.serviceType)),
  );
  const distanceKm = Math.max(0, Number.isFinite(input.distanceKm) ? (input.distanceKm ?? 0) : 0);
  const waitingMinutes = Math.max(
    0,
    Math.floor(Number.isFinite(input.waitingMinutes) ? (input.waitingMinutes ?? 0) : 0),
  );

  let basePaise = toPaise(0);
  let extraHoursCount = 0;
  let extraHoursPaise = toPaise(0);

  if (input.serviceType === 'errand') {
    basePaise = toPaise(config.errandFlatPaise);
  } else if (input.serviceType === 'hospital') {
    basePaise = toPaise(config.hospitalBasePaise);
    const baseMinutes = config.hospitalBaseHours * 60;
    if (durationMinutes > baseMinutes) {
      extraHoursCount = Math.ceil((durationMinutes - baseMinutes) / 60);
      extraHoursPaise = toPaise(extraHoursCount * config.hospitalExtraHourPaise);
    }
  } else if (input.serviceType === 'fullday') {
    basePaise = toPaise(config.fullDayFlatPaise);
    const maxMinutes = config.fullDayMaxHours * 60;
    if (durationMinutes > maxMinutes) {
      extraHoursCount = Math.ceil((durationMinutes - maxMinutes) / 60);
      extraHoursPaise = toPaise(extraHoursCount * config.hospitalExtraHourPaise);
    }
  }

  const distancePaise =
    config.distanceEnabled && distanceKm > 0
      ? toPaise(Math.round(distanceKm * config.distancePerKmPaise))
      : toPaise(0);

  const waitingPaise =
    config.waitingEnabled && waitingMinutes > 0
      ? toPaise(Math.round((waitingMinutes / 60) * config.waitingPerHourPaise))
      : toPaise(0);

  const preSurchargePaise = addPaise(basePaise, extraHoursPaise, distancePaise, waitingPaise);

  const surchargePaise = config.surchargeEnabled
    ? toPaise(
        Math.round((preSurchargePaise * config.surchargeBasisPoints) / 10000) +
          config.surchargeFlatPaise,
      )
    : toPaise(0);

  const subtotalPaise = addPaise(preSurchargePaise, surchargePaise);

  const commissionPaise =
    config.commissionBasisPoints > 0
      ? toPaise(Math.round((subtotalPaise * config.commissionBasisPoints) / 10000))
      : toPaise(0);

  const totalPaise = addPaise(subtotalPaise, commissionPaise);

  return {
    currency: config.currency,
    serviceType: input.serviceType,
    estimatedDurationMinutes: durationMinutes,
    basePaise,
    extraHoursCount,
    extraHoursPaise,
    distanceKm,
    distancePaise,
    waitingMinutes,
    waitingPaise,
    surchargePaise,
    subtotalPaise,
    commissionBasisPoints: config.commissionBasisPoints,
    commissionPaise,
    totalPaise,
    receiptsExtraNoteKey: 'pricing.receiptsExtraNote',
  };
}
