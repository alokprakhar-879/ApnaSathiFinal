import type { Paise } from '../types/money.js';

export function toPaise(amountInPaise: number): Paise {
  if (!Number.isSafeInteger(amountInPaise) || amountInPaise < 0) {
    throw new RangeError(`Money in paise must be a non-negative safe integer. Received: ${amountInPaise}`);
  }
  return amountInPaise as Paise;
}

export function addPaise(...amounts: Paise[]): Paise {
  let sum = 0;
  for (const amount of amounts) {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new RangeError(`Invalid paise amount: ${amount}`);
    }
    sum += amount;
  }
  return toPaise(sum);
}

/**
 * Formats integer paise into Indian Rupee display without floating-point arithmetic.
 */
export function formatInrFromPaise(amountInPaise: number, locale: 'en' | 'hi' = 'en'): string {
  const safePaise = toPaise(amountInPaise);
  const rupees = Math.floor(safePaise / 100);
  const paiseRemainder = safePaise % 100;
  const intlLocale = locale === 'hi' ? 'hi-IN' : 'en-IN';
  const formattedRupees = new Intl.NumberFormat(intlLocale).format(rupees);

  if (paiseRemainder === 0) {
    return `₹${formattedRupees}`;
  }
  const paddedPaise = String(paiseRemainder).padStart(2, '0');
  return `₹${formattedRupees}.${paddedPaise}`;
}
