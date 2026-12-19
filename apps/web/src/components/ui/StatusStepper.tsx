import { CheckCircle2, Circle, Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BOOKING_STEPS, type BookingStepId } from '@saathi/shared';

export interface StatusStepperProps {
  currentStep: BookingStepId;
  compact?: boolean;
}

export function StatusStepper({ currentStep, compact = false }: StatusStepperProps) {
  const { t } = useTranslation();
  const activeIndex = BOOKING_STEPS.findIndex((s) => s.id === currentStep);

  return (
    <ol
      className={`status-stepper ${compact ? 'status-stepper--compact' : ''}`}
      aria-label={t('steps.sectionTitle')}
    >
      {BOOKING_STEPS.map((step, index) => {
        const isDone = index < activeIndex;
        const isActive = index === activeIndex;
        const itemClass = [
          'status-stepper__item',
          isDone ? 'status-stepper__item--done' : '',
          isActive ? 'status-stepper__item--active' : '',
        ]
          .filter(Boolean)
          .join(' ');

        return (
          <li
            key={step.id}
            className={itemClass}
            aria-current={isActive ? 'step' : undefined}
          >
            {isDone ? (
              <CheckCircle2 size={20} aria-hidden="true" />
            ) : isActive ? (
              <Clock size={20} aria-hidden="true" />
            ) : (
              <Circle size={20} aria-hidden="true" />
            )}
            <span>{t(step.labelKey)}</span>
          </li>
        );
      })}
    </ol>
  );
}
