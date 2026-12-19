// src/features/business/lib/invoice-timeline-steps.ts
// Turns an invoice's stamps and change history into ordered timeline steps.

import {
  orderSteps,
  sameMoment,
  type TimelineStep,
} from "@/features/admin/components/ui/timeline-steps";
import { reviewAskNoteLabel } from "@/features/reviews/lib/review-ask-rules";
import { nzDateKey } from "@/shared/lib/timezone-utils";
import type { Invoice } from "@prisma/client";

/** The invoice columns the timeline reads. */
export type InvoiceTimelineSource = Pick<
  Invoice,
  | "status"
  | "createdAt"
  | "sentAt"
  | "resentAt"
  | "clientEmail"
  | "resentFromEmail"
  | "reviewLinkSentAt"
  | "reviewAskOutcome"
  | "reviewAskNote"
  | "reviewAskDecidedAt"
  | "paidAt"
  | "paymentMethod"
  | "paymentReference"
  | "voidedAt"
  | "reminderLastSentAt"
  | "reminderCount"
  | "apologySentAt"
  | "history"
>;

/**
 * Step for the automatic review ask while it hasn't sent.
 * @param invoice - The invoice.
 * @param dueAt - Due date of an undecided ask; null when none is coming.
 * @returns The step, or null when there is nothing to say.
 */
function reviewAskStep(invoice: InvoiceTimelineSource, dueAt: Date | null): TimelineStep | null {
  const { reviewAskOutcome: outcome, reviewAskNote: note, reviewAskDecidedAt: date } = invoice;
  const detail = reviewAskNoteLabel(note);
  switch (outcome) {
    case null:
      return dueAt ? { label: "Review ask due", date: dueAt, tone: "neutral" } : null;
    case "sending":
      return { label: "Review ask sending", date, tone: "neutral" };
    case "skipped":
      // Launch-backfill skips stay quiet: every older invoice carries one and it says
      // nothing about this job.
      return note === "before_auto"
        ? null
        : { label: "Review ask skipped", date, detail, tone: "neutral" };
    case "cancelled":
      return { label: "Review ask cancelled", date, detail, tone: "neutral" };
    case "failed":
      return { label: "Review ask failed", date, detail, tone: "critical" };
    default:
      return null;
  }
}

/**
 * Where the payment sorts. Its date is picked as a day, so its time means nothing: keep it
 * after the invoice being raised and first sent that same NZ day.
 * @param invoice - The invoice.
 * @param paidAt - The payment date.
 * @returns The moment to sort the payment at.
 */
function paidSortAt(invoice: InvoiceTimelineSource, paidAt: Date): Date {
  const day = nzDateKey(paidAt);
  const sameDay = [invoice.createdAt, invoice.sentAt].filter(
    (date) => date !== null && nzDateKey(date) === day,
  );
  return new Date(Math.max(paidAt.getTime(), ...sameDay.map((date) => date!.getTime())));
}

/**
 * Builds an invoice's timeline, oldest first.
 * @param invoice - The invoice.
 * @param reviewAskDueAt - Due date of an undecided review ask; null when none is coming.
 * @returns The ordered steps.
 */
export function invoiceTimelineSteps(
  invoice: InvoiceTimelineSource,
  reviewAskDueAt: Date | null,
): TimelineStep[] {
  const { status, history, sentAt, resentAt } = invoice;
  const steps: TimelineStep[] = [{ label: "Created", date: invoice.createdAt, tone: "neutral" }];

  for (const c of history.filter((h) => h.kind === "converted")) {
    steps.push({ label: "Converted to invoice", date: c.at, detail: c.detail, tone: "info" });
  }

  // Sent once out of DRAFT; a VOIDED invoice needs a real sentAt to show it.
  const sends = history.filter((h) => h.kind === "emailed" || h.kind === "texted");
  if (sentAt || status === "SENT" || status === "PAID") {
    const first = sends.find((c) => sameMoment(c.at, sentAt));
    steps.push({
      label: "Sent to client",
      date: sentAt,
      detail: first ? (first.kind === "texted" ? "by text" : "by email") : null,
      tone: "info",
    });
  }
  if (resentAt) {
    const detail = [
      invoice.clientEmail,
      invoice.resentFromEmail && `was ${invoice.resentFromEmail}`,
    ]
      .filter(Boolean)
      .join(" · ");
    steps.push({ label: "Re-sent to new email", date: resentAt, detail, tone: "info" });
  }
  for (const c of sends) {
    // Already shown by one of the two steps above.
    if (sameMoment(c.at, sentAt) || sameMoment(c.at, resentAt)) continue;
    steps.push({
      label: c.kind === "texted" ? "Texted to client" : "Emailed to client",
      date: c.at,
      detail: c.detail,
      tone: "info",
    });
  }
  for (const c of history.filter((h) => h.kind === "edited")) {
    steps.push({ label: "Details updated", date: c.at, detail: c.detail, tone: "neutral" });
  }

  if (invoice.reviewLinkSentAt) {
    steps.push({ label: "Review link sent", date: invoice.reviewLinkSentAt, tone: "violet" });
  }
  const ask = reviewAskStep(invoice, reviewAskDueAt);
  if (ask) steps.push(ask);

  // One step per reminder when history has them all, else one step summarising them.
  if (invoice.reminderLastSentAt) {
    const count = invoice.reminderCount ?? 1;
    const reminders = history.filter((h) => h.kind === "reminded");
    if (reminders.length >= count) {
      for (const c of reminders) {
        steps.push({ label: "Reminder sent", date: c.at, detail: c.detail, tone: "critical" });
      }
    } else {
      steps.push({
        label: count > 1 ? `Reminder sent (x${count})` : "Reminder sent",
        date: invoice.reminderLastSentAt,
        tone: "critical",
      });
    }
  }

  if (status === "PAID" || invoice.paidAt) {
    const detail = [invoice.paymentMethod, invoice.paymentReference].filter(Boolean).join(" · ");
    steps.push({
      label: "Paid",
      date: invoice.paidAt,
      sortAt: invoice.paidAt ? paidSortAt(invoice, invoice.paidAt) : undefined,
      detail,
      tone: "success",
    });
  }
  // Sent at pay time, so it sits after Paid.
  if (invoice.apologySentAt) {
    steps.push({ label: "Apology sent", date: invoice.apologySentAt, tone: "info" });
  }
  if (status === "VOIDED" || invoice.voidedAt) {
    steps.push({ label: "Voided", date: invoice.voidedAt, tone: "critical" });
  }

  return orderSteps(steps);
}
