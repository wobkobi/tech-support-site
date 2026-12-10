"use client";
// src/features/booking/components/admin/BookingActions.tsx
// Booking detail lifecycle actions, each behind a ConfirmDialog and useBookingActions.
// Below lg a pinned bottom bar keeps Call, Maps and the next step in reach.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { AdminCheckbox } from "@/features/admin/components/ui/AdminCheckbox";
import { Card, CardHeader } from "@/features/admin/components/ui/Card";
import { ConfirmDialog } from "@/features/admin/components/ui/ConfirmDialog";
import { useBookingActions } from "@/features/booking/hooks/use-booking-actions";
import { mapsSearchUrl } from "@/features/booking/lib/booking";
import { isPastEditWindow } from "@/shared/lib/edit-window";
import { useRouter } from "next/navigation";
import type React from "react";
import { useState } from "react";

/** Props for {@link BookingActions}. */
interface BookingActionsProps {
  /** Booking id. */
  id: string;
  /** Booking lifecycle status. */
  status: "confirmed" | "cancelled" | "completed";
  /** Appointment start (ISO) - gates the no-show + reschedule actions. */
  startAt: string;
  /** Appointment end (ISO) - starts the past-edit lock. */
  endAt: string;
  /** Live past-edit lock window (hours) - scheduling.pastEditLockHours. */
  lockHours: number;
  /** Google event id; cancel emails and the bill link depend on it. */
  calendarEventId: string | null;
  /** Whether the booking has a customer email; cancel and review emails need one. */
  hasEmail: boolean;
  /** Customer phone for the phone bar's Call button. */
  phone: string | null;
  /** Visit address for the phone bar's Maps button; null for remote jobs. */
  address: string | null;
  /** Newest invoice that isn't voided; replaces Bill once the job is billed. */
  invoiceId: string | null;
  /** Cancel/reschedule magic-link token. */
  cancelToken: string;
  /** Whether a review email has already gone out (tunes the button label + toast). */
  reviewAlreadySent: boolean;
  /** Whether this is a test booking (only test bookings can be deleted). */
  isTest: boolean;
}

/** Which confirm dialog is open. */
type ConfirmKind =
  "complete" | "noshow" | "cancel-operator" | "cancel-onbehalf" | "review" | "delete";

/** Copy + tone for each confirm dialog. */
const CONFIRM_COPY: Record<
  ConfirmKind,
  { title: string; body?: string; confirmLabel: string; tone?: "danger" }
> = {
  // No body: the complete dialog renders the review-email checkbox instead.
  complete: {
    title: "Mark this booking completed?",
    confirmLabel: "Mark completed",
  },
  // No body: the no-show dialog renders the draft-invoice checkbox instead.
  noshow: {
    title: "Mark as no-show?",
    confirmLabel: "Mark no-show",
    tone: "danger",
  },
  "cancel-operator": {
    title: "Cancel this booking on my end?",
    body: "No fee will be charged to the customer.",
    confirmLabel: "Cancel booking",
  },
  "cancel-onbehalf": {
    title: "Cancel for the customer?",
    body: "The standard cancellation fee rules apply (call-out + travel inside the fee windows).",
    confirmLabel: "Cancel for customer",
    tone: "danger",
  },
  review: {
    title: "Send the review email?",
    body: "Emails the customer a link to leave a review for this booking.",
    confirmLabel: "Send email",
  },
  delete: {
    title: "Permanently delete this test booking?",
    body: "This cannot be undone and removes the calendar event too.",
    confirmLabel: "Delete",
    tone: "danger",
  },
};

/**
 * Renders the Actions card with the booking lifecycle buttons + their confirm dialogs. The
 * card is left out when no button applies (a cancelled booking with no invoice), but the
 * phone bar still renders.
 * @param props - Component props.
 * @param props.id - Booking id.
 * @param props.status - Booking lifecycle status.
 * @param props.startAt - Appointment start (ISO).
 * @param props.endAt - Appointment end (ISO).
 * @param props.lockHours - Live past-edit lock window (hours).
 * @param props.calendarEventId - Google event id, if the booking has one.
 * @param props.hasEmail - Whether the booking has a customer email for cancel and review emails.
 * @param props.phone - Customer phone for the Call button.
 * @param props.address - Visit address for the Maps button (null for remote).
 * @param props.invoiceId - Newest non-voided invoice for this booking.
 * @param props.cancelToken - Cancel/reschedule magic-link token.
 * @param props.reviewAlreadySent - Whether a review email already went out.
 * @param props.isTest - Whether this is a deletable test booking.
 * @returns The actions element.
 */
export function BookingActions({
  id,
  status,
  startAt,
  endAt,
  lockHours,
  calendarEventId,
  hasEmail,
  phone,
  address,
  invoiceId,
  cancelToken,
  reviewAlreadySent,
  isTest,
}: BookingActionsProps): React.ReactElement {
  const router = useRouter();
  const actions = useBookingActions();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmKind | null>(null);
  // Ticked by default: a no-show is normally chased for the call-out fee.
  const [draftInvoice, setDraftInvoice] = useState(true);
  // Stable "now" so the past-booking check doesn't trip react-hooks/purity.
  const [renderedAt] = useState(() => Date.now());

  const isCancelled = status === "cancelled";
  const isConfirmed = status === "confirmed";
  const isCompleted = status === "completed";
  const isPast = new Date(startAt).getTime() < renderedAt;
  const isFuture = !isPast;
  // Cancelling a completed job would only send a bogus Google "cancelled" email.
  const isOpen = !isCancelled && !isCompleted;
  // Mirrors the PATCH route's past-edit lock.
  const isEditLocked = isPastEditWindow(new Date(endAt).getTime(), renderedAt, lockHours);
  const hasCalendarEvent = calendarEventId != null;
  // The calculator prefills from the calendar event, so billing needs one.
  const billHref =
    (isConfirmed || isCompleted) && calendarEventId
      ? `/admin/business/calculator?eventId=${encodeURIComponent(calendarEventId)}`
      : null;
  const invoiceHref = invoiceId ? `/admin/business/invoices/${invoiceId}` : null;
  // Directions only matter while the visit is still ahead.
  const mapsHref = isOpen && address ? mapsSearchUrl(address) : null;
  // Only when at least one button below will render.
  const showPhoneBar =
    phone != null || mapsHref != null || isConfirmed || invoiceHref != null || billHref != null;
  // Mirrors the resend-review route: only once the visit is over, and only with an email.
  const reviewable =
    hasEmail && (isCompleted || (isConfirmed && new Date(endAt).getTime() <= renderedAt));
  // Every button below needs one of these; a cancelled booking usually has none.
  const hasButtons = isOpen || reviewable || invoiceHref != null || billHref != null || isTest;

  /** Opens the complete dialog. */
  function openComplete(): void {
    setConfirm("complete");
  }

  /**
   * Runs the confirmed action, then refreshes (delete navigates to the list).
   * @param kind - Which action was confirmed.
   */
  async function run(kind: ConfirmKind): Promise<void> {
    setBusy(true);
    const result = await (async () => {
      switch (kind) {
        case "complete":
          return actions.completeBooking(id);
        case "noshow":
          return actions.markNoShow(id, draftInvoice);
        case "cancel-operator":
          return actions.cancelBooking(id, "operator");
        case "cancel-onbehalf":
          return actions.cancelBooking(id, "on-behalf");
        case "review":
          return actions.resendReview(id, reviewAlreadySent);
        case "delete":
          return actions.deleteBooking(id);
      }
    })();
    setBusy(false);
    setConfirm(null);
    if (!result.ok) return;
    if (kind === "delete") {
      router.push("/admin/bookings");
    } else {
      router.refresh();
    }
  }

  const copy =
    confirm === "review" && reviewAlreadySent
      ? { ...CONFIRM_COPY.review, title: "Resend the review email?", confirmLabel: "Resend email" }
      : confirm
        ? CONFIRM_COPY[confirm]
        : null;

  const completeBody =
    "This only changes the status. The review request goes out with the invoice.";

  // The fee is always recorded; the box only decides whether to draft the invoice now.
  const noShowBody = (
    <div className="flex flex-col gap-2">
      <p>The call-out fee plus round-trip travel is charged for a no-show.</p>
      <p>The calendar event is removed without emailing the customer.</p>
      <AdminCheckbox
        checked={draftInvoice}
        onChange={setDraftInvoice}
        disabled={busy}
        label="Draft the invoice for it"
      />
    </div>
  );

  // Mirrors the PATCH route: an upcoming booking with an email gets the site's cancellation
  // email, and Google emails too when it deletes the invite.
  const emailsCustomer = hasEmail && isFuture;
  const cancelBody = (
    <div className="flex flex-col gap-2">
      <p>{copy?.body}</p>
      <p className="font-medium text-admin-text">
        {emailsCustomer
          ? hasCalendarEvent
            ? "The customer gets a cancellation email, and Google Calendar removes the visit from their calendar."
            : "The customer gets a cancellation email."
          : hasCalendarEvent
            ? "Google Calendar emails the customer that the visit is cancelled."
            : "The customer isn't emailed - let them know yourself."}
      </p>
    </div>
  );

  /** Body for the open dialog: the ones built from live state, else the copy. */
  const body =
    confirm === "complete"
      ? completeBody
      : confirm === "noshow"
        ? noShowBody
        : confirm === "cancel-operator" || confirm === "cancel-onbehalf"
          ? cancelBody
          : copy?.body;

  return (
    <>
      {hasButtons && (
        <Card>
          <CardHeader title="Actions" />
          <div className="flex flex-col gap-2">
            {isConfirmed && (
              <AdminButton variant="secondary" onClick={openComplete} disabled={busy}>
                Mark completed
              </AdminButton>
            )}
            {invoiceHref ? (
              <AdminButton variant="secondary" href={invoiceHref}>
                View invoice
              </AdminButton>
            ) : (
              billHref && (
                <AdminButton variant="secondary" href={billHref}>
                  Bill in calculator
                </AdminButton>
              )
            )}
            {isConfirmed && isPast && (
              <AdminButton
                variant="secondary"
                onClick={() => {
                  setDraftInvoice(true);
                  setConfirm("noshow");
                }}
                disabled={busy || isEditLocked}
              >
                Mark no-show
              </AdminButton>
            )}
            {reviewable && (
              <AdminButton variant="secondary" onClick={() => setConfirm("review")} disabled={busy}>
                {reviewAlreadySent ? "Resend review email" : "Send review email"}
              </AdminButton>
            )}
            {isOpen && isFuture && (
              <AdminButton
                variant="secondary"
                href={`/booking/edit?token=${cancelToken}`}
                prefetch={false}
              >
                Reschedule ↗
              </AdminButton>
            )}
            {isOpen && (
              <>
                <AdminButton
                  variant="secondary"
                  onClick={() => setConfirm("cancel-operator")}
                  disabled={busy || isEditLocked}
                >
                  Cancel - my call
                </AdminButton>
                <AdminButton
                  variant="danger"
                  onClick={() => setConfirm("cancel-onbehalf")}
                  disabled={busy || isEditLocked}
                >
                  Cancel - for customer
                </AdminButton>
                {isEditLocked && (
                  <p className="text-sm text-admin-muted">
                    Cancelling locks {lockHours}h after a booking ends. Completing stays open.
                  </p>
                )}
              </>
            )}
            {isTest && (
              <AdminButton variant="danger" onClick={() => setConfirm("delete")} disabled={busy}>
                Delete booking
              </AdminButton>
            )}
          </div>
        </Card>
      )}

      {/* Phone bar. The page reserves room under it (see globals.css). */}
      {showPhoneBar && (
        <div
          data-phone-bar="fixed"
          className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-admin-border bg-admin-surface/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm sm:px-6 lg:hidden print:hidden"
        >
          {phone && (
            <AdminButton variant="secondary" href={`tel:${phone}`} className="flex-1">
              Call
            </AdminButton>
          )}
          {mapsHref && (
            <AdminButton variant="secondary" href={mapsHref} className="flex-1">
              Maps ↗
            </AdminButton>
          )}
          {isConfirmed ? (
            <AdminButton onClick={openComplete} disabled={busy} className="flex-1">
              Complete
            </AdminButton>
          ) : invoiceHref ? (
            <AdminButton href={invoiceHref} className="flex-1">
              Invoice
            </AdminButton>
          ) : (
            billHref && (
              <AdminButton href={billHref} className="flex-1">
                Bill
              </AdminButton>
            )
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={copy?.title ?? ""}
        body={body}
        confirmLabel={copy?.confirmLabel ?? "Confirm"}
        tone={copy?.tone}
        busy={busy}
        onConfirm={() => confirm && void run(confirm)}
        onCancel={() => !busy && setConfirm(null)}
      />
    </>
  );
}
