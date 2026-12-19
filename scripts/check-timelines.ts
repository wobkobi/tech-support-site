// scripts/check-timelines.ts
// Booking and invoice timelines: what each change records, and the steps that come out.
// Run with: npm test -- timelines

import { bookingEditEntries, bookingMoveEntries } from "@/features/booking/lib/booking-history";
import {
  bookingTimelineSteps,
  type BookingTimelineSource,
} from "@/features/booking/lib/booking-timeline-steps";
import {
  invoiceTimelineSteps,
  type InvoiceTimelineSource,
} from "@/features/business/lib/invoice-timeline-steps";
import { expect, expectEqual, finish } from "./lib/harness.js";

/**
 * An instant in December 2026.
 * @param day - UTC day of the month.
 * @param hour - UTC hour.
 * @returns The instant.
 */
const dec = (day: number, hour = 0): Date => new Date(Date.UTC(2026, 11, day, hour));

const CUSTOMER = { by: "customer", at: dec(10) } as const;
const TIMES = { startAt: dec(19, 1), endAt: dec(19, 2) };
const DETAILS = {
  name: "Jane Test",
  email: "jane@example.com",
  phone: "+64211234567",
  address: "160 Kepa Road, Orakei",
  unit: "12",
  meetingType: "in_person" as const,
  accessNotes: null,
  notes:
    "Slow laptop\n\n[2pm - Standard (60 min)]\nMeeting type: In-person\nAddress: 12/160 Kepa Road, Orakei\n",
};
const BOOKING: BookingTimelineSource = {
  status: "confirmed",
  createdAt: dec(1),
  emailReminderSentAt: null,
  reviewSentAt: null,
  reviewSubmittedAt: null,
  cancelledAt: null,
  cancelledBy: null,
  lateCancellation: false,
  travelChargeApplies: false,
  noShow: false,
  rescheduleCount: 0,
  history: [],
};
const INVOICE: InvoiceTimelineSource = {
  status: "SENT",
  createdAt: dec(1, 3),
  sentAt: dec(1, 4),
  resentAt: null,
  clientEmail: "jane@example.com",
  resentFromEmail: null,
  reviewLinkSentAt: null,
  reviewAskOutcome: null,
  reviewAskNote: null,
  reviewAskDecidedAt: null,
  paidAt: null,
  paymentMethod: null,
  paymentReference: null,
  voidedAt: null,
  reminderLastSentAt: null,
  reminderCount: null,
  apologySentAt: null,
  history: [],
};

/**
 * Step labels of a booking timeline.
 * @param over - Columns to change on the base booking.
 * @returns The labels in order.
 */
const bookingLabels = (over: Partial<BookingTimelineSource>): string[] =>
  bookingTimelineSteps({ ...BOOKING, ...over }).map((s) => s.label);

/**
 * Step labels of an invoice timeline.
 * @param over - Columns to change on the base invoice.
 * @returns The labels in order.
 */
const invoiceLabels = (over: Partial<InvoiceTimelineSource>): string[] =>
  invoiceTimelineSteps({ ...INVOICE, ...over }, null).map((s) => s.label);

/** Runs every timeline fixture and reports the tally. */
function main(): void {
  console.log("recorded changes\n");
  const moved = { startAt: dec(21, 1), endAt: dec(21, 2) };
  const move = bookingMoveEntries("rescheduled", TIMES, moved, CUSTOMER);
  expect(
    "a move names the old and new start",
    /19 Dec.* > .*21 Dec/.test(move[0]?.detail ?? ""),
    JSON.stringify(move),
  );
  expectEqual(
    "a correction that moves nothing records nothing",
    bookingMoveEntries("time_corrected", TIMES, TIMES, CUSTOMER),
    [],
  );
  expectEqual(
    "a length-only reschedule still records, to match rescheduleCount",
    bookingMoveEntries("rescheduled", TIMES, TIMES, CUSTOMER).length,
    1,
  );
  expectEqual(
    "generated notes lines are not an edit",
    bookingEditEntries(
      DETAILS,
      { ...DETAILS, notes: DETAILS.notes.replace("2pm", "10am") + "Phone: +64211234567\n" },
      CUSTOMER,
    ),
    [],
  );
  expectEqual(
    "an edit names the fields, not their values",
    bookingEditEntries(
      DETAILS,
      {
        ...DETAILS,
        phone: null,
        accessNotes: "Park out front",
        notes: DETAILS.notes.replace("Slow", "Dead"),
      },
      CUSTOMER,
    )[0]?.detail,
    "Phone, notes, access notes",
  );
  expectEqual(
    "an address appended to bare notes is only an address edit",
    bookingEditEntries(
      { ...DETAILS, address: null, unit: null, notes: "Slow laptop" },
      { ...DETAILS, unit: null, notes: "Slow laptop\nAddress: 160 Kepa Road, Orakei" },
      CUSTOMER,
    )[0]?.detail,
    "Address",
  );

  console.log("\nbooking timeline\n");
  expectEqual("untouched booking", bookingLabels({}), ["Created"]);
  expectEqual(
    "a reschedule that covers the reminder doesn't claim one was sent",
    bookingLabels({ rescheduleCount: 1, emailReminderSentAt: dec(10), history: move }),
    ["Created", "Rescheduled by customer"],
  );
  expectEqual(
    "moves without a history entry show undated",
    bookingLabels({ rescheduleCount: 3, history: move }),
    ["Created", "Rescheduled (x2)", "Rescheduled by customer"],
  );
  expectEqual(
    "steps run oldest first and a review send shows once",
    bookingLabels({
      status: "completed",
      rescheduleCount: 1,
      emailReminderSentAt: dec(18),
      reviewSentAt: dec(22),
      history: [
        ...move,
        { kind: "completed", by: "system", at: dec(21), detail: "Invoice raised" },
        { kind: "review_sent", by: "operator", at: dec(22), detail: null },
      ],
    }),
    ["Created", "Rescheduled by customer", "Reminder sent", "Completed", "Review email sent"],
  );
  expectEqual(
    "a completed booking without history still shows it",
    bookingLabels({ status: "completed" }),
    ["Created", "Completed"],
  );

  expectEqual(
    "an unrecorded completion stays ahead of recorded changes",
    bookingLabels({
      status: "completed",
      reviewSentAt: dec(22),
      history: [{ kind: "review_sent", by: "operator", at: dec(22), detail: null }],
    }),
    ["Created", "Completed", "Review email sent"],
  );

  console.log("\ninvoice timeline\n");
  expectEqual(
    "the first send shows once, a repeat gets its own step",
    invoiceLabels({
      history: [
        { kind: "emailed", at: dec(1, 4), detail: "jane@example.com" },
        { kind: "texted", at: dec(3), detail: null },
      ],
    }),
    ["Created", "Sent to client", "Texted to client"],
  );
  expectEqual(
    "a quote's send stays ahead of a same-day conversion",
    invoiceLabels({
      sentAt: dec(2, 6),
      history: [
        { kind: "emailed", at: dec(2, 3), detail: null },
        { kind: "converted", at: dec(2, 5), detail: "Was quote Q-1" },
        { kind: "emailed", at: dec(2, 6), detail: null },
      ],
    }),
    ["Created", "Emailed to client", "Converted to invoice", "Sent to client"],
  );
  expectEqual(
    "same-day steps follow the clock",
    invoiceLabels({
      history: [
        { kind: "emailed", at: dec(1, 4), detail: null },
        { kind: "edited", at: dec(1, 5), detail: "Name" },
        { kind: "emailed", at: dec(1, 6), detail: null },
      ],
    }),
    ["Created", "Sent to client", "Details updated", "Emailed to client"],
  );
  expectEqual(
    "a midnight payment date doesn't sort ahead of that day's send",
    // 11:00 UTC on 30 Nov is midnight on 1 Dec in NZ.
    invoiceLabels({ status: "PAID", paidAt: new Date(Date.UTC(2026, 10, 30, 11)) }),
    ["Created", "Sent to client", "Paid"],
  );
  expectEqual(
    "reminders are summarised unless all are recorded",
    invoiceLabels({
      reminderLastSentAt: dec(9),
      reminderCount: 2,
      history: [{ kind: "reminded", at: dec(9), detail: null }],
    }),
    ["Created", "Sent to client", "Reminder sent (x2)"],
  );
  expectEqual(
    "recorded reminders each get a step",
    invoiceLabels({
      reminderLastSentAt: dec(9),
      reminderCount: 2,
      history: [
        { kind: "reminded", at: dec(5), detail: null },
        { kind: "reminded", at: dec(9), detail: null },
      ],
    }),
    ["Created", "Sent to client", "Reminder sent", "Reminder sent"],
  );

  finish();
}

main();
