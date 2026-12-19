export type ServiceCategory = 'errands' | 'hospital_visit' | 'full_day';

export type BookingStepId =
  | 'request'
  | 'price'
  | 'match'
  | 'confirm_otp'
  | 'home_safe';

export interface ServiceDefinition {
  id: ServiceCategory;
  titleKey: string;
  descriptionKey: string;
  durationHintKey: string;
  startingPricePaise: number;
  iconName: 'shopping-bag' | 'hospital' | 'sun';
}
