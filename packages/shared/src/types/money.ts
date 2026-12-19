/** Money is ALWAYS stored as integer minor units (paise: 1 INR = 100 paise). */
export type Paise = number & { readonly __brand: 'Paise' };

export type PaymentMethod = 'cash' | 'upi';

export interface PriceBreakdown {
  baseFeePaise: Paise;
  platformFeePaise: Paise;
  estimatedTotalPaise: Paise;
  currency: 'INR';
  acceptedMethods: PaymentMethod[];
}
