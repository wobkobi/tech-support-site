// src/features/booking/lib/booking-timeline-steps.ts
// Turns a booking's stamps and change history into ordered timeline steps.

import {
  orderSteps,
  sameMoment,
  type TimelineStep,
} from "@/features/admin/components/ui/timeline-steps";
import type { Booking, BookingChange } from "@prisma/client";

/** The booking columns the timeline reads. */
export type BookingTimelineSource = Pick<
  Booking,
  | "status"
  | "createdAt"
  | "emailReminderSentAt"
  | "reviewSentAt"
  | "reviewSubmittedAt"
  | "cancelledAt"
  | "cancelledBy"
  | "lateCancellation"
  | "travelChargeApplies"
  | "noShow"
  | "rescheduleCount"
  | "history"
>;

/**
 * Builds the cancellation detail line from the fee flags.
 * @param b - The booking.
 * @returns A " · "-joined summary.
 */
function cancellationDetail(b: BookingTimelineSource): string {
  const parts: string[] = [];
  if (b.noShow) parts.push("no-show");
  parts.push(b.cancelledBy === "customer" ? "by customer" : "by operator");
  if (b.lateCancellation) parts.push("late cancellation");
  if (b.travelChargeApplies) parts.push("travel charged");
  return parts.join(" · ");
}

/**
 * Step for one recorded change.
 * @param change - The history entry.
 * @returns The step.
 */
function changeStep(change: BookingChange): TimelineStep {
  const { at: date, detail } = change;
  const who = change.by === "customer" ? "by customer" : "by operator";
  switch (change.kind) {
    case "rescheduled":
      return { label: `Rescheduled ${who}`, date, detail, tone: "info" };
    case "time_corrected":
      return {
        label: change.by === "calendar" ? "Time changed in Google Calendar" : `Time changed ${who}`,
        date,
        detail,
        tone: "neutral",
      };
    case "edited":
      return { label: `Details updated ${who}`, date, detail, tone: "info" };
    case "completed":
      return { label: "Completed", date, detail, tone: "success" };
    case "reopened":
      return { label: "Reopened", date, detail, tone: "neutral" };
    case "review_sent":
      return { label: "Review email sent", date, detail, tone: "violet" };
  }
}

/**
 * Builds a booking's timeline, oldest first.
 * @param b - The booking.
 * @returns The ordered steps.
 */
export function bookingTimelineSteps(b: BookingTimelineSource): TimelineStep[] {
  const { history } = b;
  const steps: TimelineStep[] = [{ label: "Created", date: b.createdAt, tone: "neutral" }];

  // Moves with no history entry only left a count.
  const moves = history.filter((c) => c.kind === "rescheduled");
  const undated = b.rescheduleCount - moves.length;
  if (undated > 0) {
    steps.push({
      label: undated > 1 ? `Rescheduled (x${undated})` : "Rescheduled",
      date: null,
      tone: "info",
    });
  }

  // A reschedule whose notice doubles as the reminder stamps both with one Date, to stop the
  // cron sending another. No reminder email went out then.
  if (b.emailReminderSentAt && !moves.some((c) => sameMoment(c.at, b.emailReminderSentAt))) {
    steps.push({ label: "Reminder sent", date: b.emailReminderSentAt, tone: "info" });
  }

  // Every completion writer records an entry, so one without came before all of history.
  if (b.status === "completed" && !history.some((c) => c.kind === "completed")) {
    steps.push({ label: "Completed", date: null, dateless: true, tone: "success" });
  }

  steps.push(...history.map(changeStep));

  if (b.status === "cancelled" || b.cancelledAt) {
    steps.push({
      label: b.noShow ? "No-show" : "Cancelled",
      date: b.cancelledAt,
      detail: cancellationDetail(b),
      tone: "critical",
    });
  }
  if (
    b.reviewSentAt &&
    !history.some((c) => c.kind === "review_sent" && sameMoment(c.at, b.reviewSentAt))
  ) {
    steps.push({ label: "Review email sent", date: b.reviewSentAt, tone: "violet" });
  }
  if (b.reviewSubmittedAt) {
    steps.push({ label: "Review submitted", date: b.reviewSubmittedAt, tone: "success" });
  }

  return orderSteps(steps);
}
