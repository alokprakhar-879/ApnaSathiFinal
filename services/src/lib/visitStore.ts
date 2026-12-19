import {
  DEFAULT_HOSPITAL_CHECKLIST,
  type BillItem,
  type ChatMessageRecord,
  type PaymentRecord,
  type PdfReceiptRecord,
  type ProblemReport,
  type VisitFinalBreakdown,
  type VisitStateRecord,
  type VisitSummaryRecord,
  type VolunteerRatingRecord,
} from '@saathi/shared';

export interface NotificationRecord {
  id: string;
  recipientUserId: string;
  channel: 'sns' | 'ses' | 'in_app';
  language: 'en' | 'hi';
  subject: string;
  body: string;
  sentAtIso: string;
}

export class InMemoryVisitStore {
  readonly visits = new Map<string, VisitStateRecord>();
  /** Stored ONLY in memory for family/elder UI display during the 10-minute door window */
  readonly activeDoorOtpDisplay = new Map<string, { otpId: string; code: string; expiresAtMs: number }>();
  readonly billsByBooking = new Map<string, BillItem[]>();
  readonly finalBreakdowns = new Map<string, VisitFinalBreakdown>();
  readonly paymentsByBooking = new Map<string, PaymentRecord>();
  readonly processedWebhookEvents = new Set<string>();
  readonly receiptsByBooking = new Map<string, PdfReceiptRecord>();
  readonly summariesByBooking = new Map<string, VisitSummaryRecord>();
  readonly problemReports: ProblemReport[] = [];
  readonly ratingsByBooking = new Map<string, VolunteerRatingRecord>();
  readonly favouriteVolunteersByUser = new Map<string, Set<string>>();
  readonly chatByBooking = new Map<string, ChatMessageRecord[]>();
  readonly notifications: NotificationRecord[] = [];
  readonly presignedUploads = new Map<
    string,
    { bookingId: string; contentType: string; sizeBytes: number; expiresAtMs: number }
  >();

  getOrInitVisit(bookingId: string): VisitStateRecord {
    let v = this.visits.get(bookingId);
    if (!v) {
      v = {
        bookingId,
        checklist: DEFAULT_HOSPITAL_CHECKLIST.map((item) => ({ ...item })),
        flaggedForReview: false,
      };
      this.visits.set(bookingId, v);
    }
    return {
      ...v,
      checklist: v.checklist.map((c) => ({ ...c })),
    };
  }

  saveVisit(visit: VisitStateRecord): void {
    this.visits.set(visit.bookingId, {
      ...visit,
      checklist: visit.checklist.map((c) => ({ ...c })),
    });
  }

  listBills(bookingId: string): BillItem[] {
    return (this.billsByBooking.get(bookingId) ?? []).map((b) => ({ ...b }));
  }

  addBill(bill: BillItem): void {
    const list = this.billsByBooking.get(bill.bookingId) ?? [];
    list.push({ ...bill });
    this.billsByBooking.set(bill.bookingId, list);
  }

  disputeBill(bookingId: string, billId: string, reason: string): BillItem | null {
    const list = this.billsByBooking.get(bookingId) ?? [];
    const idx = list.findIndex((b) => b.billId === billId);
    if (idx === -1) return null;
    const updated: BillItem = { ...list[idx]!, disputed: true, disputeReason: reason };
    list[idx] = updated;
    this.billsByBooking.set(bookingId, list);
    return { ...updated };
  }

  listPaymentsByVolunteer(volunteerId: string): PaymentRecord[] {
    return Array.from(this.paymentsByBooking.values()).filter((p) => p.volunteerId === volunteerId);
  }

  listChat(bookingId: string): ChatMessageRecord[] {
    return [...(this.chatByBooking.get(bookingId) ?? [])];
  }

  appendChat(msg: ChatMessageRecord): void {
    const list = this.chatByBooking.get(msg.bookingId) ?? [];
    list.push({ ...msg });
    this.chatByBooking.set(msg.bookingId, list);
  }
}
