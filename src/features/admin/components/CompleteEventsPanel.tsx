"use client";
// src/features/admin/components/CompleteEventsPanel.tsx
// Dashboard panel listing past confirmed bookings still to be completed. Completing only
// changes the status; the review ask goes out on its own a few days after the invoice.

import { DashboardPanel } from "@/features/admin/components/dashboard/DashboardPanel";
import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { StatusPill } from "@/features/admin/components/ui/StatusPill";
import { useBookingActions } from "@/features/booking/hooks/use-booking-actions";
import { formatDateShort } from "@/shared/lib/date-format";
import { useRouter } from "next/navigation";
import type React from "react";
import { useState } from "react";
import { FaCheck } from "react-icons/fa6";

/**
 * A past confirmed booking that is ready to be completed.
 */
interface PastBookingRow {
  /** Booking database ID */
  id: string;
  /** Customer name */
  name: string;
  /** Customer email - null for phone-only bookings */
  email: string | null;
  /** Start time as ISO string */
  startAt: string;
  /** ISO string of when review was last sent, or null */
  reviewSentAt: string | null;
}

/**
 * Props for {@link CompleteEventsPanel}.
 */
interface CompleteEventsPanelProps {
  /** Confirmed bookings with a start time in the past (the newest ten) */
  pastConfirmedBookings: PastBookingRow[];
  /** How many past confirmed bookings there are in all, listed or not */
  totalCount: number;
}

/**
 * Past confirmed bookings, each with a button to mark it complete.
 * @param props - Component props.
 * @param props.pastConfirmedBookings - Past confirmed bookings awaiting completion.
 * @param props.totalCount - How many there are in all, for the badge and the View all link.
 * @returns The panel element.
 */
export function CompleteEventsPanel({
  pastConfirmedBookings,
  totalCount,
}: CompleteEventsPanelProps): React.ReactElement {
  const router = useRouter();
  const actions = useBookingActions();
  // Derived from props so a refresh brings in new rows; removed hides completed ones until the
  // refreshed props drop them too.
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const bookings = pastConfirmedBookings.filter((b) => !removed.has(b.id));
  // Rows removed here but not yet gone from the refreshed count.
  const pendingRemovals = pastConfirmedBookings.length - bookings.length;
  const remaining = Math.max(0, totalCount - pendingRemovals);
  const [completing, setCompleting] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  /**
   * Marks a booking completed. No confirm dialog: it only changes the status.
   * @param id - Booking ID to complete.
   */
  async function complete(id: string): Promise<void> {
    setCompleting(id);
    setErrors((prev) => ({ ...prev, [id]: "" }));
    // Toasts (success and failure alike) come from the shared hook; the inline
    // message is what keeps a failed row explaining itself after one fades.
    const result = await actions.completeBooking(id);
    setCompleting(null);
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, [id]: result.error ?? "Something went wrong." }));
      return;
    }

    setDone((prev) => new Set(prev).add(id));
    // Re-render the server components so the dashboard stat cards (Confirmed
    // bookings, Pending reviews) reflect the completion.
    router.refresh();
    // Remove from list after a short delay so the user sees the success state
    setTimeout(() => {
      setRemoved((prev) => new Set(prev).add(id));
      setDone((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, 1800);
  }

  /**
   * Wraps complete to return void for use as an event handler.
   * @param id - Booking ID.
   */
  function handleComplete(id: string): void {
    void complete(id);
  }

  return (
    <DashboardPanel
      title="Complete events"
      description="Past confirmed bookings waiting to be marked complete"
      badge={remaining > 0 ? <StatusPill tone="critical">{remaining}</StatusPill> : undefined}
      action={
        remaining > bookings.length
          ? { label: "View all", href: "/admin/bookings?status=confirmed" }
          : undefined
      }
      empty="No events waiting to be completed."
    >
      {bookings.length === 0 ? null : (
        <ul className="divide-y divide-admin-border">
          {bookings.map((b) => {
            const isDone = done.has(b.id);
            const isRunning = completing === b.id;
            const err = errors[b.id];
            return (
              <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-admin-text">{b.name}</p>
                  <p className="text-sm wrap-anywhere text-admin-muted">
                    {formatDateShort(b.startAt)}
                    {b.email ? ` · ${b.email}` : " · no email"}
                  </p>
                  {err && <p className="text-sm text-coquelicot-600">{err}</p>}
                </div>
                {isDone ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-moonstone-700">
                    Done
                    <FaCheck className="h-3 w-3" aria-hidden />
                  </span>
                ) : (
                  <AdminButton
                    variant="outline"
                    disabled={isRunning}
                    onClick={() => handleComplete(b.id)}
                    className="shrink-0"
                  >
                    {isRunning ? "Working…" : "Mark complete"}
                  </AdminButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </DashboardPanel>
  );
}
