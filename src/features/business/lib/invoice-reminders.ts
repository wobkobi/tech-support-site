// src/features/business/lib/invoice-reminders.ts
// Overdue-reminder send-and-stamp shared by the daily cron and the manual action, plus
// the apology for a reminder that chased an already-paid invoice.

import { toInvoiceEmailPayload } from "@/features/business/lib/invoice-email-request";
import { balanceDue } from "@/features/business/lib/invoice-maths";
import { generateInvoicePdf, serialiseInvoice } from "@/features/business/lib/invoice-pdf";
import {
  sendInvoiceReminderEmail,
  sendPaymentApologyEmail,
} from "@/features/email/lib/email-invoice";
import { prisma } from "@/shared/lib/prisma";
import type { Invoice as PrismaInvoice } from "@prisma/client";

/** Outcome of one reminder attempt. */
export interface ReminderSendResult {
  ok: boolean;
  /** Which reminder this was (1 or 2) when sent; unset on failure. */
  reminderNumber?: number;
  error?: string;
  /** Another run claimed this reminder first, so nothing was sent. */
  alreadyClaimed?: boolean;
}

/**
 * Emails the overdue nudge with its PDF. The reminder fields are claimed before the send, so
 * the cron and the manual button can't both send the same nudge, and put back if it fails so
 * the next run retries.
 * @param invoice - The full invoice row (must be SENT and past due; callers gate).
 * @returns Whether the send happened and which reminder number it was.
 */
export async function sendOverdueReminder(invoice: PrismaInvoice): Promise<ReminderSendResult> {
  // Already-paid money can cover the whole total before the invoice is marked paid.
  if (balanceDue(invoice) <= 0) return { ok: false, error: "Nothing left owing - mark it paid" };

  // Null reads as 0 (Mongo optional-field rule).
  const reminderNumber = (invoice.reminderCount ?? 0) + 1;

  let pdfBytes: Buffer;
  try {
    pdfBytes = await generateInvoicePdf(serialiseInvoice(invoice));
  } catch (err) {
    console.error("[invoice-reminders] PDF generation failed for %s:", invoice.number, err);
    return { ok: false, error: "PDF generation failed" };
  }

  // Compare-and-set on the count this run read; an unset count matches null or a missing key.
  const claimed = await prisma.invoice.updateMany({
    where: {
      id: invoice.id,
      status: "SENT",
      ...(invoice.reminderCount === null
        ? { OR: [{ reminderCount: null }, { reminderCount: { isSet: false } }] }
        : { reminderCount: invoice.reminderCount }),
    },
    data: { reminderLastSentAt: new Date(), reminderCount: reminderNumber },
  });
  if (claimed.count === 0) {
    return { ok: false, error: "This invoice was just chased or paid", alreadyClaimed: true };
  }

  let accepted = false;
  try {
    accepted = await sendInvoiceReminderEmail({
      invoice: await toInvoiceEmailPayload(invoice),
      pdfBytes,
      reminderNumber,
    });
  } catch (err) {
    console.error("[invoice-reminders] Reminder send threw for %s:", invoice.number, err);
  }
  if (!accepted) {
    await prisma.invoice
      .updateMany({
        where: { id: invoice.id, reminderCount: reminderNumber },
        data: {
          reminderCount: invoice.reminderCount,
          reminderLastSentAt: invoice.reminderLastSentAt,
        },
      })
      .catch((err: unknown) =>
        console.error("[invoice-reminders] Couldn't release the claim on %s:", invoice.number, err),
      );
    return { ok: false, error: "Email send failed" };
  }

  // The email has gone, so a failed history write must not report the send as failed.
  await prisma.invoice
    .update({
      where: { id: invoice.id },
      data: {
        history: { push: { kind: "reminded", at: new Date(), detail: invoice.clientEmail } },
      },
    })
    .catch((err: unknown) =>
      console.error("[invoice-reminders] Couldn't record %s's reminder:", invoice.number, err),
    );

  return { ok: true, reminderNumber };
}

/**
 * Emails the "sorry, you'd already paid" note, stamping `apologySentAt` only once Resend
 * accepts. Callers gate on reminderChasedPaidInvoice and the comms setting.
 * @param invoice - The invoice row that was wrongly chased.
 * @param paidAt - The recorded payment date (earlier than the last reminder).
 * @returns True when the apology was sent and stamped.
 */
export async function sendReminderApology(invoice: PrismaInvoice, paidAt: Date): Promise<boolean> {
  if (!invoice.reminderLastSentAt) return false;

  const accepted = await sendPaymentApologyEmail({
    invoice: await toInvoiceEmailPayload(invoice),
    reminderSentAt: invoice.reminderLastSentAt,
    paidAt,
  });
  if (!accepted) return false;

  await prisma.invoice.update({
    where: { id: invoice.id },
    data: { apologySentAt: new Date() },
  });

  return true;
}
