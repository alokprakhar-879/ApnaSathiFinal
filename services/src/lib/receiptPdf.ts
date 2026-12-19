import { formatInrFromPaise, type BillItem, type BookingRecord, type VisitFinalBreakdown } from '@saathi/shared';

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Generates a valid single-page PDF (%PDF-1.4) receipt buffer with zero native dependencies.
 * Formats Indian Rupees cleanly from integer paise.
 */
export function generateReceiptPdfBuffer(params: {
  booking: BookingRecord;
  breakdown: VisitFinalBreakdown;
  bills: BillItem[];
  paymentMethod: 'cash' | 'upi';
  issuedAtIso: string;
}): Buffer {
  const { booking, breakdown, bills, paymentMethod, issuedAtIso } = params;
  const lines = [
    'SAATHI (APNO SAATH) - OFFICIAL VISIT RECEIPT',
    `Receipt Date: ${issuedAtIso}`,
    `Booking ID: ${booking.id}`,
    `Helper: ${breakdown.helperName}`,
    `Service: ${booking.serviceType.toUpperCase()} (${breakdown.actualDurationMinutes} min)`,
    `Payment Method: ${paymentMethod.toUpperCase()} (PAID)`,
    '------------------------------------------------------------',
    `Base Service Fee: ${formatInrFromPaise(breakdown.serviceEstimate.basePaise, 'en')}`,
    `Extra Hours Fee: ${formatInrFromPaise(breakdown.serviceEstimate.extraHoursPaise, 'en')}`,
    `Platform Fee: ${formatInrFromPaise(breakdown.serviceEstimate.commissionPaise, 'en')}`,
  ];

  for (const bill of bills.filter((b) => !b.disputed)) {
    lines.push(`Bill (${bill.label}): ${formatInrFromPaise(bill.amountPaise, 'en')}`);
  }

  lines.push('------------------------------------------------------------');
  lines.push(`TOTAL PAID: ${formatInrFromPaise(breakdown.finalTotalPaise, 'en')}`);
  lines.push('Note: Saathi is not an emergency service. Helplines: 112 / 108.');

  const textOps = [
    'BT',
    '/F1 12 Tf',
    '50 760 Td',
    '16 TL',
    ...lines.map((line, i) => `${i === 0 ? '' : 'T* '}(${escapePdfText(line)}) Tj`),
    'ET',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n',
    `4 0 obj << /Length ${Buffer.byteLength(textOps, 'utf8')} >> stream\n${textOps}\nendstream endobj\n`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
  ];

  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }

  const xrefOffset = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(body, 'utf8');
}
