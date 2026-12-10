// src/features/admin/lib/schedule-types.tsx
// Shared types, styles and formatters for the week grid and day agenda.

import { cn } from "@/shared/lib/cn";
import { NZ_TZ, dateKeyParts } from "@/shared/lib/timezone-utils";
import type React from "react";

export type WeekViewKind = "booking" | "work" | "personal" | "travel";

export type BookingStatus = "confirmed" | "cancelled" | "completed";

/** Booking-row fields joined to a booking event by `calendarEventId`, when a row exists. */
export interface WeekEventBooking {
  id: string;
  cancelToken: string;
  name: string;
  email: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  status: BookingStatus;
  /** When the review email last went out (ISO), or null if never. */
  reviewSentAt: string | null;
}

export interface WeekEvent {
  id: string;
  kind: WeekViewKind;
  title: string;
  startAt: string;
  endAt: string;
  location: string | null;
  /** Google Calendar URL for booking-calendar events without an in-app record; else null. */
  htmlLink?: string | null;
  isAllDay: boolean;
  /** Populated for `kind === "booking"` events. Optional otherwise. */
  booking?: WeekEventBooking;
}

/** Id prefix for a placeholder block shown while an optimistic block syncs. */
export const OPTIMISTIC_BUSY_PREFIX = "optimistic-busy-";

/**
 * Placeholder all-day "Busy" event for a just-blocked day; its id carries
 * {@link OPTIMISTIC_BUSY_PREFIX} so real-event lookups can exclude it.
 * @param dayKey - NZ YYYY-MM-DD for the blocked day.
 * @returns A synthetic all-day booking-kind event covering that day.
 */
export function optimisticBusyEvent(dayKey: string): WeekEvent {
  return {
    id: `${OPTIMISTIC_BUSY_PREFIX}${dayKey}`,
    kind: "booking",
    title: "Busy",
    startAt: `${dayKey}T00:00:00.000Z`,
    endAt: `${dayKey}T23:59:59.999Z`,
    location: null,
    isAllDay: true,
  };
}

/**
 * Monday's NZ date key for the week containing `dayKey`. Pure UTC date maths, so DST
 * can't shift it.
 * @param dayKey - Any NZ YYYY-MM-DD.
 * @returns Monday-of-week NZ date key.
 */
export function mondayOf(dayKey: string): string {
  const [y, m, d] = dateKeyParts(dayKey);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const back = (utc.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(y, m - 1, d - back));
  const my = monday.getUTCFullYear();
  const mm = String(monday.getUTCMonth() + 1).padStart(2, "0");
  const md = String(monday.getUTCDate()).padStart(2, "0");
  return `${my}-${mm}-${md}`;
}

/** Tailwind classes per event kind. Keep colours in sync with the legend. */
export const KIND_STYLES: Record<WeekViewKind, string> = {
  booking: "bg-russian-violet/90 text-white border-russian-violet ring-1 ring-white/10",
  work: "bg-sky-100 text-sky-900 border-sky-300",
  personal: "bg-admin-border text-admin-text-secondary border-admin-border-strong",
  travel: "bg-amber-100 text-amber-900 border-amber-300",
};

/** Solid background colour for the left accent bar on agenda cards. */
export const KIND_BAR_BG: Record<WeekViewKind, string> = {
  booking: "bg-russian-violet",
  work: "bg-sky-400",
  personal: "bg-admin-border-strong",
  travel: "bg-amber-400",
};

interface LegendDotProps {
  kind: WeekViewKind;
  label: string;
}

/**
 * Small coloured swatch + label for the schedule legend.
 * @param props - Component props.
 * @param props.kind - Calendar kind controlling the swatch colour.
 * @param props.label - Visible legend text.
 * @returns Legend dot element.
 */
export function LegendDot({ kind, label }: LegendDotProps): React.ReactElement {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("h-3 w-3 rounded-sm border", KIND_STYLES[kind])} />
      {label}
    </span>
  );
}

/**
 * Formats an hour-of-day as a 12h label with am/pm.
 * @param hour - Hour-of-day 0-23.
 * @returns Display label like "9am", "12pm", "5pm".
 */
export function formatHour(hour: number): string {
  if (hour === 0 || hour === 24) return "12am";
  if (hour === 12) return "12pm";
  if (hour < 12) return `${hour}am`;
  return `${hour - 12}pm`;
}

/**
 * Builds a short "9:00am - 10:30am" range label from two ISO timestamps.
 * @param startIso - ISO 8601 timestamp of the range start.
 * @param endIso - ISO 8601 timestamp of the range end.
 * @returns Range label in NZ time.
 */
export function formatTimeRange(startIso: string, endIso: string): string {
  const fmt = new Intl.DateTimeFormat("en-NZ", {
    timeZone: NZ_TZ,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${fmt.format(new Date(startIso))} - ${fmt.format(new Date(endIso))}`;
}
