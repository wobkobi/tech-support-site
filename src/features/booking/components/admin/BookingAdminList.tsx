"use client";
// src/features/booking/components/admin/BookingAdminList.tsx
// Admin bookings list with stats, filters (synced to the URL), sorting, and two quick
// actions (complete, review); everything else is on the detail page.

import {
  ROW_CLS,
  STICKY_THEAD_CLS,
  TABLE_CLS,
  TABLE_SCROLL_CLS,
  TBODY_CLS,
  TD_CLS,
  TH_CLS,
  THEAD_CLS,
} from "@/features/admin/components/ui/admin-table";
import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { AdminInput } from "@/features/admin/components/ui/AdminInput";
import { Card } from "@/features/admin/components/ui/Card";
import {
  SEGMENTED_GROUP_CLS,
  segmentedButtonClass,
} from "@/features/admin/components/ui/chip-classes";
import { ConfirmDialog } from "@/features/admin/components/ui/ConfirmDialog";
import { EmptyState } from "@/features/admin/components/ui/EmptyState";
import { ListToolbar } from "@/features/admin/components/ui/ListToolbar";
import { ShowMoreButton } from "@/features/admin/components/ui/ShowMoreButton";
import { SortableTh } from "@/features/admin/components/ui/SortableTh";
import { StatCard } from "@/features/admin/components/ui/StatCard";
import { lastCardSpan, StatStrip } from "@/features/admin/components/ui/StatStrip";
import { StatusPill, type StatusTone } from "@/features/admin/components/ui/StatusPill";
import { StickyList } from "@/features/admin/components/ui/StickyList";
import { useNowMinute } from "@/features/admin/hooks/use-now-minute";
import { type PageQuery, queryValue, useQuerySync } from "@/features/admin/hooks/use-query-sync";
import { useShowMore } from "@/features/admin/hooks/use-show-more";
import { useBookingActions } from "@/features/booking/hooks/use-booking-actions";
import { formatQuotedRange } from "@/features/business/lib/estimate-range";
import { phoneMatchesQuery } from "@/features/contacts/lib/contact-search";
import { cn } from "@/shared/lib/cn";
import { formatDateTimeShort } from "@/shared/lib/date-format";
import { displayNZPhone } from "@/shared/lib/normalise-phone";
import { nzDateKey } from "@/shared/lib/timezone-utils";
import Link from "next/link";
import type React from "react";
import { useMemo, useState } from "react";

export interface AdminBookingRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  startAt: string;
  endAt: string;
  createdAt: string;
  status: "confirmed" | "cancelled" | "completed";
  cancelToken: string;
  reviewSentAt: string | null;
  cancelledAt: string | null;
  noShow: boolean;
  /** Set when the row's Google Calendar event is gone; null while it's there. */
  calendarEventMissingAt: string | null;
  /** Public quote the customer saw before booking (snapshot); null when they didn't get one. */
  quotedLow: number | null;
  quotedHigh: number | null;
  /** Round-trip travel slice of the quoted total, in dollars; null when unknown/not travel. */
  quotedTravel: number | null;
}

type StatusFilter = "all" | "confirmed" | "cancelled" | "completed";
const FILTERS: StatusFilter[] = ["all", "confirmed", "completed", "cancelled"];
type SortKey = "name" | "start" | "status";
type SortDir = "asc" | "desc";

/** Rows per "Show more" batch. */
const BATCH = 25;

/**
 * Natural date order for a status bucket: upcoming soonest first, history newest first.
 * @param filter - The status bucket.
 * @returns Sort direction for the start date.
 */
function startDirFor(filter: StatusFilter): SortDir {
  return filter === "confirmed" ? "asc" : "desc";
}

/** StatusPill tone for each booking status. */
const STATUS_TONE: Record<AdminBookingRow["status"], StatusTone> = {
  confirmed: "info",
  completed: "success",
  cancelled: "critical",
};

/** Which quick action a confirm dialog is gating. */
interface PendingAction {
  id: string;
  kind: "complete" | "review";
  /** Whether a review email already went out - tunes the copy of both dialogs. */
  alreadySent: boolean;
}

/**
 * Admin booking list with StatCards, filters, sorting and per-row quick actions.
 * @param props - Component props.
 * @param props.bookings - Initial booking rows from the server.
 * @param props.query - The page's searchParams, the starting filters.
 * @returns Booking admin list element.
 */
export function BookingAdminList({
  bookings: initial,
  query: pageQuery,
}: {
  bookings: AdminBookingRow[];
  query: PageQuery;
}): React.ReactElement {
  const actions = useBookingActions();
  const nowMs = useNowMinute();
  const [bookings, setBookings] = useState<AdminBookingRow[]>(initial);
  // Default to confirmed, or everything when nothing is confirmed.
  const [defaultFilter] = useState<StatusFilter>(() =>
    initial.some((b) => b.status === "confirmed") ? "confirmed" : "all",
  );
  const [filter, setFilter] = useState<StatusFilter>(() => {
    const fromUrl = queryValue(pageQuery, "status");
    return FILTERS.find((f) => f === fromUrl) ?? defaultFilter;
  });
  const [query, setQuery] = useState(() => queryValue(pageQuery, "q"));
  const [dateFrom, setDateFrom] = useState(() => queryValue(pageQuery, "from"));
  const [dateTo, setDateTo] = useState(() => queryValue(pageQuery, "to"));
  useQuerySync({
    status: filter === defaultFilter ? "" : filter,
    q: query,
    from: dateFrom,
    to: dateTo,
  });
  const [sortKey, setSortKey] = useState<SortKey>("start");
  const [sortDir, setSortDir] = useState<SortDir>(() => startDirFor(filter));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);

  // Stable "now" so the upcoming/this-month checks don't trip react-hooks/purity.
  const [renderedAt] = useState(() => Date.now());

  const counts = {
    confirmed: bookings.filter((b) => b.status === "confirmed").length,
    cancelled: bookings.filter((b) => b.status === "cancelled").length,
    completed: bookings.filter((b) => b.status === "completed").length,
  };

  // Summary stats. "This month" is derived from a stable render-time clock.
  const monthStart = useMemo(() => {
    const now = new Date(renderedAt);
    return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  }, [renderedAt]);

  const stats = useMemo(() => {
    let upcoming = 0;
    let completedThisMonth = 0;
    let cancelledThisMonth = 0;
    for (const b of bookings) {
      if (b.status === "confirmed" && new Date(b.startAt).getTime() > renderedAt) upcoming++;
      if (b.status === "completed" && new Date(b.startAt).getTime() >= monthStart) {
        completedThisMonth++;
      }
      if (
        b.status === "cancelled" &&
        b.cancelledAt &&
        new Date(b.cancelledAt).getTime() >= monthStart
      ) {
        cancelledThisMonth++;
      }
    }
    return { upcoming, completedThisMonth, cancelledThisMonth };
  }, [bookings, renderedAt, monthStart]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = bookings.filter((b) => {
      if (filter !== "all" && b.status !== filter) return false;
      if (q) {
        const hay = `${b.name} ${b.email}`.toLowerCase();
        if (!hay.includes(q) && !phoneMatchesQuery(b.phone, q)) return false;
      }
      // NZ day, not the UTC one: a 9am NZ start is still yesterday in UTC.
      const day = nzDateKey(new Date(b.startAt));
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      return true;
    });
    const dir = sortDir === "asc" ? 1 : -1;
    return rows.sort((a, b) => {
      if (sortKey === "name") return a.name.localeCompare(b.name) * dir;
      if (sortKey === "status") return a.status.localeCompare(b.status) * dir;
      return (new Date(a.startAt).getTime() - new Date(b.startAt).getTime()) * dir;
    });
  }, [bookings, filter, query, dateFrom, dateTo, sortKey, sortDir]);

  /**
   * Toggles direction on the active column, else switches column.
   * @param key - Column to sort by.
   */
  function toggleSort(key: SortKey): void {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "start" ? "desc" : "asc");
    }
  }

  /**
   * Switches the status bucket; a date sort follows the bucket's natural order.
   * @param f - Status bucket to show.
   */
  function selectFilter(f: StatusFilter): void {
    setFilter(f);
    if (sortKey === "start") setSortDir(startDirFor(f));
  }

  /** Clears the search and date range. */
  function clearSearch(): void {
    setDateFrom("");
    setDateTo("");
    setQuery("");
  }

  const pager = useShowMore(
    filtered,
    BATCH,
    [filter, query, dateFrom, dateTo, sortKey, sortDir].join("|"),
  );
  const searchActive = dateFrom !== "" || dateTo !== "" || query !== "";

  /**
   * The quick actions for one row, shared by the phone cards and the table.
   * @param b - The booking row.
   * @returns The action buttons.
   */
  function renderActions(b: AdminBookingRow): React.ReactElement {
    const isBusy = busyId === b.id;
    // Only once the visit is over: marked completed, or past its booked end (hidden until the
    // clock is read). The route refuses earlier asks too.
    const reviewable =
      b.status === "completed" ||
      (b.status === "confirmed" && nowMs !== null && new Date(b.endAt).getTime() <= nowMs);
    return (
      <>
        {b.status === "confirmed" && (
          <AdminButton
            variant="secondary"
            onClick={() => {
              setPending({
                id: b.id,
                kind: "complete",
                alreadySent: b.reviewSentAt != null,
              });
            }}
            disabled={isBusy}
          >
            Complete
          </AdminButton>
        )}
        {reviewable && (
          <AdminButton
            variant="secondary"
            onClick={() =>
              setPending({
                id: b.id,
                kind: "review",
                alreadySent: b.reviewSentAt != null,
              })
            }
            disabled={isBusy}
          >
            {b.reviewSentAt ? "Resend review" : "Send review"}
          </AdminButton>
        )}
        <AdminButton variant="secondary" href={`/admin/bookings/${b.id}`}>
          View
        </AdminButton>
      </>
    );
  }

  /**
   * Flags a live booking whose calendar event is gone (its emails are paused).
   * @param b - The booking row.
   * @returns The flag, or null when the event is there or the booking is cancelled.
   */
  function renderMissingEvent(b: AdminBookingRow): React.ReactElement | null {
    if (!b.calendarEventMissingAt || b.status === "cancelled") return null;
    return (
      <span
        className="mt-1 block text-sm font-semibold text-coquelicot-700"
        title="The Google Calendar event was deleted. Reminder emails are paused until this booking is cancelled or re-booked."
      >
        no calendar event
      </span>
    );
  }

  /**
   * Runs the pending quick action with an optimistic update, then closes the dialog.
   */
  async function runPending(): Promise<void> {
    if (!pending) return;
    const { id, kind, alreadySent } = pending;
    setBusyId(id);
    const result =
      kind === "complete"
        ? await actions.completeBooking(id)
        : await actions.resendReview(id, alreadySent);
    setBusyId(null);
    setPending(null);
    if (!result.ok) return;
    setBookings((prev) =>
      prev.map((b) => {
        if (b.id !== id) return b;
        if (kind === "complete") return { ...b, status: "completed" };
        return { ...b, reviewSentAt: new Date().toISOString() };
      }),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <StatStrip label="Booking totals" className="grid-cols-2 sm:grid-cols-3">
        <StatCard label="Upcoming confirmed" value={stats.upcoming} tone="default" />
        <StatCard label="Completed this month" value={stats.completedThisMonth} tone="success" />
        <StatCard
          label="Cancelled / no-show this month"
          value={stats.cancelledThisMonth}
          tone={stats.cancelledThisMonth > 0 ? "critical" : "default"}
          className={lastCardSpan(3, { base: 2, sm: 3 })}
        />
      </StatStrip>

      <StickyList
        toolbar={
          <ListToolbar
            search={
              // Status buckets lead the search so phones keep them on top, and they share
              // the search's growing slot so the whole toolbar fits one row on desktop.
              <div className="flex flex-wrap items-center gap-3">
                <div className={cn(SEGMENTED_GROUP_CLS, "flex-wrap")}>
                  {FILTERS.map((f) => {
                    const label = f === "all" ? "All" : f.charAt(0).toUpperCase() + f.slice(1);
                    const count = f === "all" ? bookings.length : counts[f];
                    const isActive = filter === f;
                    return (
                      <button
                        key={f}
                        onClick={() => selectFilter(f)}
                        aria-pressed={isActive}
                        className={segmentedButtonClass(isActive)}
                      >
                        {label}{" "}
                        <span
                          className={cn(
                            "font-normal",
                            isActive ? "text-white/80" : "text-admin-muted",
                          )}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <AdminInput
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, email, phone"
                  className="h-10 min-w-0 flex-1 basis-48"
                />
              </div>
            }
            filters={
              <>
                {/* One unit, so "to" can't wrap away from its dates. */}
                <div className="flex w-full items-center gap-2 sm:w-auto">
                  <AdminInput
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    aria-label="From date"
                    className="h-10 min-w-0 flex-1 sm:w-44 sm:flex-none"
                  />
                  <span className="text-sm text-admin-muted">to</span>
                  <AdminInput
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    aria-label="To date"
                    className="h-10 min-w-0 flex-1 sm:w-44 sm:flex-none"
                  />
                </div>
                {searchActive && (
                  <AdminButton variant="ghost" onClick={clearSearch}>
                    Clear
                  </AdminButton>
                )}
              </>
            }
          />
        }
      >
        {filtered.length === 0 ? (
          <Card padding="none" flushOnPhone>
            <EmptyState
              title="No bookings found."
              action={
                searchActive ? (
                  <AdminButton variant="secondary" onClick={clearSearch}>
                    Clear the search
                  </AdminButton>
                ) : filter !== "all" ? (
                  <AdminButton variant="secondary" onClick={() => selectFilter("all")}>
                    Show all bookings
                  </AdminButton>
                ) : undefined
              }
            />
          </Card>
        ) : (
          <div className="flex flex-col gap-4">
            {/* Phone cards: the five-column table needs about 640px. */}
            <ul className="flex flex-col gap-2 md:hidden">
              {pager.visible.map((b) => (
                <li
                  key={b.id}
                  className="rounded-lg border border-admin-border bg-admin-surface p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={`/admin/bookings/${b.id}`}
                      className="min-w-0 font-semibold wrap-break-word text-russian-violet hover:underline"
                    >
                      {b.name}
                    </Link>
                    <StatusPill tone={STATUS_TONE[b.status]}>{b.status}</StatusPill>
                  </div>
                  <p className="mt-1 text-sm text-admin-text-secondary">
                    {formatDateTimeShort(b.startAt)}
                  </p>
                  {b.phone && (
                    <a
                      href={`tel:${b.phone}`}
                      className="text-sm text-admin-muted hover:text-admin-text"
                    >
                      {displayNZPhone(b.phone)}
                    </a>
                  )}
                  {b.quotedLow != null && b.quotedHigh != null && (
                    <p className="text-sm text-admin-muted">
                      Quoted {formatQuotedRange(b.quotedLow, b.quotedHigh, b.quotedTravel)}
                    </p>
                  )}
                  {renderMissingEvent(b)}
                  <div className="mt-2 flex flex-wrap gap-2">{renderActions(b)}</div>
                </li>
              ))}
            </ul>
            <Card padding="none" className={cn("hidden md:block", TABLE_SCROLL_CLS)}>
              <table className={cn(TABLE_CLS, "min-w-160")}>
                <thead className={cn(THEAD_CLS, STICKY_THEAD_CLS)}>
                  <tr>
                    <SortableTh
                      label="Customer"
                      active={sortKey === "name"}
                      dir={sortDir}
                      onSort={() => toggleSort("name")}
                    />
                    <SortableTh
                      label="When"
                      active={sortKey === "start"}
                      dir={sortDir}
                      onSort={() => toggleSort("start")}
                    />
                    <SortableTh
                      label="Status"
                      active={sortKey === "status"}
                      dir={sortDir}
                      onSort={() => toggleSort("status")}
                    />
                    <th className={TH_CLS}>Quoted</th>
                    <th className={cn(TH_CLS, "text-right")}>Actions</th>
                  </tr>
                </thead>
                <tbody className={TBODY_CLS}>
                  {pager.visible.map((b) => {
                    return (
                      <tr key={b.id} className={ROW_CLS}>
                        <td className={cn(TD_CLS, "align-top")}>
                          <Link
                            href={`/admin/bookings/${b.id}`}
                            className="font-semibold text-russian-violet hover:underline"
                          >
                            {b.name}
                          </Link>
                          <div className="text-sm break-all text-admin-muted">{b.email}</div>
                          {b.phone && (
                            <div className="text-sm text-admin-muted">
                              {displayNZPhone(b.phone)}
                            </div>
                          )}
                        </td>
                        <td
                          className={cn(
                            TD_CLS,
                            "align-top whitespace-nowrap text-admin-text-secondary",
                          )}
                        >
                          {formatDateTimeShort(b.startAt)}
                        </td>
                        <td className={cn(TD_CLS, "align-top")}>
                          <StatusPill tone={STATUS_TONE[b.status]}>{b.status}</StatusPill>
                          {renderMissingEvent(b)}
                        </td>
                        <td
                          className={cn(
                            TD_CLS,
                            "align-top whitespace-nowrap text-admin-text-secondary",
                          )}
                        >
                          {b.quotedLow != null && b.quotedHigh != null ? (
                            formatQuotedRange(b.quotedLow, b.quotedHigh, b.quotedTravel)
                          ) : (
                            <span className="text-admin-muted">-</span>
                          )}
                        </td>
                        <td className={cn(TD_CLS, "text-right align-top")}>
                          <div className="flex flex-wrap justify-end gap-2">{renderActions(b)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
            <ShowMoreButton pager={pager} noun={["booking", "bookings"]} />
          </div>
        )}
      </StickyList>

      <ConfirmDialog
        open={pending !== null}
        title={
          pending?.kind === "complete"
            ? "Mark this booking completed?"
            : pending?.alreadySent
              ? "Resend the review email?"
              : "Send the review email?"
        }
        body={
          pending?.kind !== "complete"
            ? "Emails the customer a link to leave a review for this booking."
            : "This only changes the status. The review request goes out with the invoice."
        }
        confirmLabel={pending?.kind === "complete" ? "Mark completed" : "Send email"}
        busy={busyId !== null}
        onConfirm={() => void runPending()}
        onCancel={() => busyId === null && setPending(null)}
      />
    </div>
  );
}
