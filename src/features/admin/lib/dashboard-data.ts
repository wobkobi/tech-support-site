// src/features/admin/lib/dashboard-data.ts
// Admin dashboard data: one batch of parallel Prisma and calendar reads plus the derived values.

import "server-only";

import type { BarGroup } from "@/features/admin/components/charts/BarChart";
import {
  bookingJob,
  calendarOnlyJobs,
  mergeJobs,
  runningJob,
  type DashboardJob,
} from "@/features/admin/lib/dashboard-jobs";
import { balanceDue, formatNZD } from "@/features/business/lib/business";
import { isInvoiceOverdue, NOT_A_QUOTE_FILTER } from "@/features/business/lib/invoice-status";
import {
  basisExpenseRows,
  basisIncomeRows,
  ledgerMonthGroups,
} from "@/features/business/lib/ledger-chart";
import { bucketByNzMonth, nzMonthOf, nzMonthsEnding } from "@/features/business/lib/monthly";
import { loadGstStatus } from "@/features/business/lib/tax/load";
import {
  getBookingCalendarId,
  getCachedScheduleEvents,
  type CalendarEvent,
} from "@/features/calendar/lib/google-calendar";
import { loadReviewAskIndex } from "@/features/reviews/lib/review-ask-coverage.server";
import {
  contactAddresses,
  lastReviewAskAt,
  optOutCovers,
} from "@/features/reviews/lib/review-ask-rules";
import { formatDateTimeShort } from "@/shared/lib/date-format";
import { prisma } from "@/shared/lib/prisma";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { nzDateKey, nzDateParts, nzMidnightUtc } from "@/shared/lib/timezone-utils";
import type { Booking, Contact, Invoice, Review } from "@prisma/client";

/** Record kind behind one row of the activity feed. */
export type ActivityKind = "booking" | "review" | "contact" | "invoice";

/** One row of the unified activity feed. */
export interface ActivityEvent {
  kind: ActivityKind;
  timestamp: Date;
  title: string;
  detail: string;
  href: string;
}

/** A pending review, as the pending-reviews panel reads it. */
export type PendingReviewRow = Pick<
  Review,
  "id" | "text" | "firstName" | "lastName" | "isAnonymous" | "createdAt"
>;

/** A past confirmed booking waiting to be completed. */
export type PastConfirmedBooking = Pick<
  Booking,
  "id" | "name" | "email" | "startAt" | "reviewSentAt"
>;

/** A retainer client, as the retainers-due panel reads it. */
export type RetainerContact = Pick<Contact, "id" | "name" | "retainerTier" | "retainerPrice">;

/** An unpaid invoice (quotes excluded), as the Outstanding card reads it. */
export type OutstandingInvoice = Pick<
  Invoice,
  "id" | "number" | "total" | "alreadyPaid" | "dueDate" | "status" | "clientName"
>;

/** A recently created invoice or quote. */
export type RecentInvoice = Pick<
  Invoice,
  "id" | "number" | "clientName" | "total" | "status" | "isQuote" | "createdAt"
>;

/** A contact never sent a review link, offered as a suggestion in the review-link form. */
export type ReviewLinkCandidate = Pick<Contact, "id" | "name" | "email" | "phone" | "address">;

/** How far ahead the calendar is read for calendar-only jobs. */
const JOB_LOOKAHEAD_DAYS = 90;

/** Jobs shown across the Next job and Upcoming panels. */
const UPCOMING_JOB_LIMIT = 6;

/** Booking fields a dashboard job needs. */
const JOB_BOOKING_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  startAt: true,
  endAt: true,
  address: true,
  meetingType: true,
  notes: true,
} as const;

/**
 * Calendar events for the job lists, through the schedule page's 30s cache. Pass NZ-midnight
 * bounds so the cache key holds all day. A calendar outage falls back to bookings alone.
 * @param from - Start of the window.
 * @param to - End of the window.
 * @returns The events, or none when the calendar couldn't be read.
 */
async function loadJobEvents(from: Date, to: Date): Promise<CalendarEvent[]> {
  try {
    return await getCachedScheduleEvents(from.toISOString(), to.toISOString());
  } catch (err) {
    console.error("[dashboard] Couldn't read the calendar for upcoming jobs:", err);
    return [];
  }
}

/** Everything the dashboard page and its sections render. */
export interface DashboardData {
  /** NZ "YYYY-MM-DD" key for today, used by the Jobs today card's schedule link. */
  todayKey: string;
  pendingCount: number;
  approvedCount: number;
  confirmedCount: number;
  contactCount: number;
  unsyncedCount: number;
  /** Today's jobs (NZ day): confirmed and completed bookings plus calendar-only jobs. */
  todaysJobs: DashboardJob[];
  /** The job under way now (or just past its end), for the phone's Running over card. */
  runningJob: DashboardJob | null;
  /** The soonest job still to start, if any. */
  nextJob: DashboardJob | undefined;
  /** The upcoming jobs after {@link DashboardData.nextJob}. */
  laterJobs: DashboardJob[];

  pendingReviews: PendingReviewRow[];
  /** The newest ten past confirmed bookings still to be completed. */
  pastConfirmedBookings: PastConfirmedBooking[];
  /** How many past confirmed bookings are still to be completed, including any past the ten listed. */
  pastConfirmedCount: number;
  /** Every retainer client; the retainers panel only shows when there is at least one. */
  retainerContacts: RetainerContact[];
  /** Retainer clients with no "retainer" invoice issued this month. */
  retainersDue: RetainerContact[];
  contactsWithoutReviewLinks: ReviewLinkCandidate[];
  /** SENT invoices not yet paid; a draft hasn't asked the customer for anything yet. */
  outstandingInvoices: OutstandingInvoice[];
  overdueInvoices: OutstandingInvoice[];
  /** Sum of the balance still owed across {@link DashboardData.outstandingInvoices}. */
  outstandingTotal: number;
  /** Draft invoices not sent yet, counted apart so one left unsent still shows. */
  draftInvoiceCount: number;
  /** This NZ month's income total. */
  monthRevenue: number;
  recentInvoices: RecentInvoice[];
  /** Newest ten events across bookings, reviews, contacts and invoices. */
  activity: ActivityEvent[];
  /** Milliseconds since the calendar cache was last refreshed, or null when never. */
  calendarLastRefreshMs: number | null;
  /** Income vs expenses for the last 12 NZ months, oldest first. */
  incomeExpenseGroups: BarGroup[];
  /** Income per month for the sparkline (GST-inclusive, like {@link DashboardData.monthRevenue}). */
  revenueTrend: number[];
  /** GST registered; the chart's series read "(excl. GST)" only when true. */
  gstRegistered: boolean;
}

/**
 * Runs the dashboard's queries and derives every value its sections show.
 * @param now - Request instant; every date bound is built from it.
 * @returns The dashboard data.
 */
export async function loadDashboardData(now: Date): Promise<DashboardData> {
  // Bounds on NZ midnight; Vercel runs in UTC, 12-13h behind.
  const [nzYear, nzMonth, nzDay] = nzDateParts(now);
  const todayStart = nzMidnightUtc(nzYear, nzMonth, nzDay);
  const todayEnd = nzMidnightUtc(nzYear, nzMonth, nzDay + 1);
  const monthStart = nzMidnightUtc(nzYear, nzMonth, 1);
  const monthEnd = nzMidnightUtc(nzYear, nzMonth + 1, 1);
  // The income vs expenses chart covers the 12 NZ months ending with this one.
  const months = nzMonthsEnding(nzMonthOf(now), 12);
  const first = months[0] ?? nzMonthOf(now);
  const chartStart = nzMidnightUtc(first.year, first.month, 1);

  // --- Parallel dashboard queries ---
  const [
    pendingCount,
    approvedCount,
    confirmedCount,
    contactCount,
    unsyncedCount,
    upcomingBookings,
    pendingReviews,
    recentContacts,
    pastConfirmedBookings,
    reviewAskContacts,
    reviewAsks,
    todaysBookings,
    monthIncome,
    unpaidInvoices,
    recentBookings,
    changedBookings,
    recentInvoices,
    latestCacheEntry,
    retainerContacts,
    chartIncome,
    chartExpenses,
    gst,
    jobEvents,
    pastConfirmedCount,
  ] = await Promise.all([
    prisma.review.count({ where: { status: "pending" } }),
    prisma.review.count({ where: { status: "approved" } }),
    prisma.booking.count({ where: { status: "confirmed" } }),
    prisma.contact.count({ where: { deletedAt: null } }),
    // `isSet: false` catches rows created before the field existed; `null` alone misses them.
    prisma.contact.count({
      where: {
        OR: [{ googleContactId: null }, { googleContactId: { isSet: false } }],
        deletedAt: null,
      },
    }),
    prisma.booking.findMany({
      where: { status: "confirmed", startAt: { gte: now } },
      orderBy: { startAt: "asc" },
      take: UPCOMING_JOB_LIMIT,
      select: JOB_BOOKING_SELECT,
    }),
    prisma.review.findMany({
      where: { status: "pending" },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        text: true,
        firstName: true,
        lastName: true,
        isAnonymous: true,
        createdAt: true,
      },
    }),
    prisma.contact.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, name: true, email: true, phone: true, createdAt: true },
    }),
    prisma.booking.findMany({
      where: { status: "confirmed", startAt: { lt: now } },
      orderBy: { startAt: "desc" },
      take: 10,
      select: { id: true, name: true, email: true, startAt: true, reviewSentAt: true },
    }),
    // Review-link suggestions: every live contact, filtered against the ask index below.
    prisma.contact.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        altEmails: true,
        phone: true,
        address: true,
        reviewLinkSentAt: true,
      },
    }),
    loadReviewAskIndex(),
    // Today's confirmed and completed bookings, so a finished job still counts toward "Jobs
    // today"; calendar-only jobs join them.
    prisma.booking.findMany({
      where: {
        status: { in: ["confirmed", "completed"] },
        startAt: { gte: todayStart, lt: todayEnd },
      },
      orderBy: { startAt: "asc" },
      select: { ...JOB_BOOKING_SELECT, status: true },
    }),
    // This-month income, bounded at month end so a future-dated entry can't lift the card.
    prisma.incomeEntry.aggregate({
      where: { date: { gte: monthStart, lt: monthEnd } },
      _sum: { amount: true },
    }),
    // Unpaid (DRAFT or SENT), quotes excluded; split into outstanding and drafts below.
    prisma.invoice.findMany({
      where: { status: { in: ["DRAFT", "SENT"] }, ...NOT_A_QUOTE_FILTER },
      orderBy: { dueDate: "asc" },
      select: {
        id: true,
        number: true,
        total: true,
        alreadyPaid: true,
        dueDate: true,
        status: true,
        clientName: true,
      },
    }),
    // Newest bookings by when they were made - feeds the activity timeline. Its start can be
    // weeks out, so sorting on it would put every upcoming booking above real events.
    prisma.booking.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, name: true, startAt: true, status: true, createdAt: true },
    }),
    // Latest-touched bookings - cancellations and customer changes for the activity timeline.
    prisma.booking.findMany({
      orderBy: { updatedAt: "desc" },
      take: 20,
      select: {
        id: true,
        name: true,
        history: true,
        cancelledAt: true,
        cancelledBy: true,
        noShow: true,
      },
    }),
    // Recent invoices (any status) - feeds the activity timeline.
    prisma.invoice.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      select: {
        id: true,
        number: true,
        clientName: true,
        total: true,
        status: true,
        isQuote: true,
        createdAt: true,
      },
    }),
    // Newest cache row > calendar freshness for system status.
    prisma.calendarEventCache.findFirst({
      orderBy: { fetchedAt: "desc" },
      select: { fetchedAt: true },
    }),
    // Retainer clients; isSet guards pre-field rows.
    prisma.contact.findMany({
      where: { deletedAt: null, retainerTier: { isSet: true, not: null } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, retainerTier: true, retainerPrice: true },
    }),
    // Chart series: income and expense rows for its 12 months, bucketed per NZ month below.
    prisma.incomeEntry.findMany({
      where: { date: { gte: chartStart } },
      select: { date: true, amount: true },
    }),
    prisma.expenseEntry.findMany({
      where: { date: { gte: chartStart } },
      select: { date: true, amountIncl: true, amountExcl: true },
    }),
    // GST basis for the chart's income and expense series.
    loadGstStatus(),
    // Jobs entered straight into the calendar have no Booking row, so read the calendar too.
    loadJobEvents(todayStart, nzMidnightUtc(nzYear, nzMonth, nzDay + JOB_LOOKAHEAD_DAYS)),
    // The Complete events list shows the newest ten; its badge counts them all.
    prisma.booking.count({ where: { status: "confirmed", startAt: { lt: now } } }),
  ]);

  // --- Retainers due this month ---
  // Invoiced = a "retainer" line on an invoice issued this month. Matched in JS: the Mongo
  // connector can't regex-filter composite lineItems.
  let retainersDue: typeof retainerContacts = [];
  if (retainerContacts.length > 0) {
    const monthInvoices = await prisma.invoice.findMany({
      where: {
        contactId: { in: retainerContacts.map((r) => r.id) },
        issueDate: { gte: monthStart, lt: monthEnd },
        status: { not: "VOIDED" },
        // A QUOTE for a retainer must not count as invoiced.
        ...NOT_A_QUOTE_FILTER,
      },
      select: { contactId: true, lineItems: true },
    });
    const invoicedIds = new Set(
      monthInvoices
        .filter((inv) => inv.lineItems.some((li) => /retainer/i.test(li.description)))
        .map((inv) => inv.contactId),
    );
    retainersDue = retainerContacts.filter((r) => !invoicedIds.has(r.id));
  }

  // --- Review-link coverage ---
  // Suggest only contacts never asked by any route (link, invoice or booking, on any of their
  // addresses) who haven't stopped review asks or unsubscribed from email.
  const contactsWithoutReviewLinks: ReviewLinkCandidate[] = reviewAskContacts.flatMap((c) => {
    const addresses = contactAddresses(c);
    if (lastReviewAskAt(c, reviewAsks, addresses)) return [];
    if (optOutCovers(reviewAsks.reviewOptOuts, c, addresses)) return [];
    if (optOutCovers(reviewAsks.mailingOptOuts, c, addresses)) return [];
    return [{ id: c.id, name: c.name, email: c.email, phone: c.phone, address: c.address }];
  });

  // --- Derived KPIs for the dashboard sections ---
  const monthRevenue = monthIncome._sum.amount ?? 0;
  // Only a sent invoice is owed; money handed over on the day is already in, so only the
  // balance counts.
  const outstandingInvoices = unpaidInvoices.filter((inv) => inv.status === "SENT");
  const draftInvoiceCount = unpaidInvoices.length - outstandingInvoices.length;
  const outstandingTotal = outstandingInvoices.reduce((s, inv) => s + balanceDue(inv), 0);
  // Same rule as the invoice list, so the alert count matches what its link opens.
  const overdueInvoices = outstandingInvoices.filter((inv) => isInvoiceOverdue(inv, now));
  const todayKey = nzDateKey(now);

  // --- Jobs: confirmed bookings plus calendar-only jobs ---
  // An event any Booking row holds (cancelled ones too) is that booking's, never a second job.
  const bookingCalendarId = getBookingCalendarId();
  const candidateEventIds = jobEvents
    .filter((e) => e.calendarEmail === bookingCalendarId)
    .map((e) => e.id);
  const bookedEventIds = new Set(
    candidateEventIds.length > 0
      ? (
          await prisma.booking.findMany({
            where: { calendarEventId: { in: candidateEventIds } },
            select: { calendarEventId: true },
          })
        ).flatMap((b) => (b.calendarEventId ? [b.calendarEventId] : []))
      : [],
  );
  const { identity } = await getSettings();
  const calendarJobs = calendarOnlyJobs(
    jobEvents,
    bookingCalendarId,
    bookedEventIds,
    identity.baseAddress.line || process.env.HOME_ADDRESS || "",
  );
  const todaysJobs = mergeJobs(
    [todaysBookings.map(bookingJob), calendarJobs],
    todayStart,
    todayEnd,
  );
  const completedTodayIds = new Set(
    todaysBookings.flatMap((b) => (b.status === "completed" ? [b.id] : [])),
  );
  const [nextJob, ...laterJobs] = mergeJobs(
    [upcomingBookings.map(bookingJob), calendarJobs],
    now,
    null,
  ).slice(0, UPCOMING_JOB_LIMIT);

  // --- Unified activity feed: merge recent events across tables and sort by time ---
  const activity: ActivityEvent[] = [
    ...recentBookings.map((b) => ({
      kind: "booking" as const,
      timestamp: b.createdAt,
      title: `Booking: ${b.name}`,
      detail: `For ${formatDateTimeShort(b.startAt.toISOString())}${b.status === "cancelled" ? " (cancelled)" : ""}`,
      href: `/admin/bookings/${b.id}`,
    })),
    ...changedBookings.flatMap((b) => {
      const row = { kind: "booking" as const, href: `/admin/bookings/${b.id}` };
      // Only the customer's changes: the operator already knows about their own.
      const changes = b.history
        .filter((c) => c.by === "customer")
        .map((c) => ({
          ...row,
          timestamp: c.at,
          title: `${c.kind === "rescheduled" ? "Rescheduled" : "Booking updated"}: ${b.name}`,
          detail: c.detail ?? "",
        }));
      if (!b.cancelledAt) return changes;
      return [
        ...changes,
        {
          ...row,
          timestamp: b.cancelledAt,
          title: `${b.noShow ? "No-show" : "Cancelled"}: ${b.name}`,
          detail: b.noShow
            ? "Marked as a no-show"
            : b.cancelledBy === "customer"
              ? "By customer"
              : "By operator",
        },
      ];
    }),
    ...pendingReviews.map((r) => ({
      kind: "review" as const,
      timestamp: r.createdAt,
      title: `Review pending`,
      detail: r.text.length > 60 ? r.text.slice(0, 60) + "..." : r.text,
      href: "/admin/reviews",
    })),
    ...recentContacts.map((c) => ({
      kind: "contact" as const,
      timestamp: c.createdAt,
      title: `New contact: ${c.name}`,
      detail: c.email ?? c.phone ?? "no contact info",
      href: `/admin/contacts/${c.id}`,
    })),
    ...recentInvoices.map((inv) => ({
      kind: "invoice" as const,
      timestamp: inv.createdAt,
      title: `${inv.isQuote ? "Quote" : "Invoice"} ${inv.number}: ${inv.clientName}`,
      detail: `${inv.isQuote ? "Quote" : inv.status.charAt(0) + inv.status.slice(1).toLowerCase()} - ${formatNZD(inv.total)}`,
      href: `/admin/business/invoices/${inv.id}`,
    })),
  ]
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
    .slice(0, 10);

  // --- System status freshness ---
  // Use the `now` passed in for this request to keep render pure.
  const calendarLastRefreshMs = latestCacheEntry?.fetchedAt
    ? now.getTime() - latestCacheEntry.fetchedAt.getTime()
    : null;

  // --- Income vs expenses chart ---
  // Bars on the GST basis; the sparkline stays money received, like its card.
  const incomeExpenseGroups = ledgerMonthGroups(
    { income: basisIncomeRows(chartIncome, gst), expenses: basisExpenseRows(chartExpenses, gst) },
    months,
    now,
  );
  const revenueTrend = bucketByNzMonth(chartIncome, { date: "date", amount: "amount" }, months);

  return {
    todayKey,
    pendingCount,
    approvedCount,
    confirmedCount,
    contactCount,
    unsyncedCount,
    todaysJobs,
    // A job marked complete is done, however recently it ended.
    runningJob: runningJob(
      todaysJobs.filter((j) => !completedTodayIds.has(j.key)),
      now.getTime(),
    ),
    nextJob,
    laterJobs,

    pendingReviews,
    pastConfirmedBookings,
    pastConfirmedCount,
    retainerContacts,
    retainersDue,
    contactsWithoutReviewLinks,
    outstandingInvoices,
    overdueInvoices,
    outstandingTotal,
    draftInvoiceCount,
    monthRevenue,
    recentInvoices,
    activity,
    calendarLastRefreshMs,
    incomeExpenseGroups,
    revenueTrend,
    gstRegistered: gst.registered,
  };
}
