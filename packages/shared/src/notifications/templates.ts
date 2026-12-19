export type NotificationTemplateId =
  | 'HELPER_ACCEPTED'
  | 'ON_THE_WAY'
  | 'ARRIVED'
  | 'OTP_VERIFIED_STARTED'
  | 'BILL_ADDED'
  | 'VISIT_COMPLETED'
  | 'PAYMENT_RECEIVED'
  | 'RECEIPT_READY'
  | 'VOLUNTEER_SCHEDULED_REMINDER'
  | 'VOLUNTEER_PAYMENT_RECORDED';

export interface NotificationTemplateVars {
  helperName?: string;
  bookingId: string;
  amountFormatted?: string;
  billLabel?: string;
  scheduledTimeText?: string;
}

/**
 * Bilingual notification templates (Hindi & English).
 * Privacy rule: NEVER include real phone numbers in any template output.
 */
export function renderNotificationMessage(
  templateId: NotificationTemplateId,
  lang: 'en' | 'hi',
  vars: NotificationTemplateVars,
): { subject: string; body: string } {
  const helper = vars.helperName ?? (lang === 'hi' ? 'आपके सहयोगी' : 'Your helper');

  const templates: Record<NotificationTemplateId, { en: [string, string]; hi: [string, string] }> = {
    HELPER_ACCEPTED: {
      en: [
        `Saathi: ${helper} accepted your visit`,
        `${helper} has accepted booking ${vars.bookingId}. Track live updates in the Saathi app.`,
      ],
      hi: [
        `साथी: ${helper} ने आपकी विज़िट स्वीकार की`,
        `${helper} ने बुकिंग ${vars.bookingId} स्वीकार कर ली है। ऐप में लाइव स्थिति देखें।`,
      ],
    },
    ON_THE_WAY: {
      en: [
        `Saathi: ${helper} is on the way`,
        `${helper} has started travelling toward the pickup address for booking ${vars.bookingId}.`,
      ],
      hi: [
        `साथी: ${helper} रास्ते में हैं`,
        `${helper} बुकिंग ${vars.bookingId} के पिकअप पते की ओर निकल चुके हैं।`,
      ],
    },
    ARRIVED: {
      en: [
        `Saathi: ${helper} has arrived at the door`,
        `${helper} has arrived. Confirm their identity in the app to generate your 4-digit door OTP.`,
      ],
      hi: [
        `साथी: ${helper} दरवाज़े पर पहुँच गए हैं`,
        `${helper} दरवाज़े पर हैं। अपना 4 अंकों का ओटीपी पाने के लिए ऐप में पहचान की पुष्टि करें।`,
      ],
    },
    OTP_VERIFIED_STARTED: {
      en: [
        `Saathi: Visit started`,
        `Door OTP verified for booking ${vars.bookingId}. Your visit is now in progress.`,
      ],
      hi: [
        `साथी: विज़िट शुरू हो गई है`,
        `बुकिंग ${vars.bookingId} के लिए ओटीपी सत्यापित हो गया है। सेवा शुरू हो गई है।`,
      ],
    },
    BILL_ADDED: {
      en: [
        `Saathi: Bill added (${vars.billLabel ?? 'Item'})`,
        `${helper} added a bill (${vars.billLabel ?? 'Item'}: ${vars.amountFormatted ?? ''}) with receipt photo to booking ${vars.bookingId}.`,
      ],
      hi: [
        `साथी: बिल जोड़ा गया (${vars.billLabel ?? 'खर्च'})`,
        `${helper} ने बुकिंग ${vars.bookingId} में रसीद फोटो के साथ बिल (${vars.billLabel ?? 'खर्च'}: ${vars.amountFormatted ?? ''}) जोड़ा है।`,
      ],
    },
    VISIT_COMPLETED: {
      en: [
        `Saathi: Visit completed`,
        `Booking ${vars.bookingId} is complete. Total payable: ${vars.amountFormatted ?? ''}.`,
      ],
      hi: [
        `साथी: विज़िट पूरी हुई`,
        `बुकिंग ${vars.bookingId} पूरी हो गई है। कुल राशि: ${vars.amountFormatted ?? ''}।`,
      ],
    },
    PAYMENT_RECEIVED: {
      en: [
        `Saathi: Payment recorded`,
        `Payment of ${vars.amountFormatted ?? ''} has been recorded for booking ${vars.bookingId}.`,
      ],
      hi: [
        `साथी: भुगतान दर्ज हो गया`,
        `बुकिंग ${vars.bookingId} के लिए ${vars.amountFormatted ?? ''} का भुगतान सफलतापूर्वक दर्ज हो गया है।`,
      ],
    },
    RECEIPT_READY: {
      en: [
        `Saathi: Your PDF receipt & visit summary are ready`,
        `Your official PDF receipt and plain-language visit summary for booking ${vars.bookingId} are ready in the app.`,
      ],
      hi: [
        `साथी: आपकी पीडीएफ रसीद और विज़िट सारांश तैयार है`,
        `बुकिंग ${vars.bookingId} की आधिकारिक रसीद और विज़िट सारांश ऐप में उपलब्ध है।`,
      ],
    },
    VOLUNTEER_SCHEDULED_REMINDER: {
      en: [
        `Saathi reminder: Upcoming visit`,
        `Reminder for your scheduled Saathi visit (${vars.bookingId}) at ${vars.scheduledTimeText ?? 'upcoming time'}.`,
      ],
      hi: [
        `साथी अनुस्मारक: आगामी विज़िट`,
        `आपकी निर्धारित साथी विज़िट (${vars.bookingId}) का समय ${vars.scheduledTimeText ?? 'जल्द'} है।`,
      ],
    },
    VOLUNTEER_PAYMENT_RECORDED: {
      en: [
        `Saathi: Earnings recorded`,
        `Payment of ${vars.amountFormatted ?? ''} has been recorded for booking ${vars.bookingId}.`,
      ],
      hi: [
        `साथी: कमाई दर्ज हुई`,
        `बुकिंग ${vars.bookingId} के लिए ${vars.amountFormatted ?? ''} का भुगतान दर्ज कर लिया गया है।`,
      ],
    },
  };

  const [subject, body] = templates[templateId][lang];
  return { subject, body };
}
