// src/app/admin/(shell)/page.tsx
// Admin dashboard from loadDashboardData: KPIs, upcoming work, next job and recent
// activity. Counts link to their filtered list, rows to their record.

import { BarChart } from "@/features/admin/components/charts/BarChart";
import { incomeExpenseSeries } from "@/features/admin/components/charts/series";
import { Sparkline } from "@/features/admin/components/charts/Sparkline";
import { CompleteEventsPanel } from "@/features/admin/components/CompleteEventsPanel";
import { DashboardPanel } from "@/features/admin/components/dashboard/DashboardPanel";
import { NextJobPanel } from "@/features/admin/components/dashboard/NextJobPanel";
import { PendingReviewsPanel } from "@/features/admin/components/dashboard/PendingReviewsPanel";
import { RecentActivityPanel } from "@/features/admin/components/dashboard/RecentActivityPanel";
import { RetainersDuePanel } from "@/features/admin/components/dashboard/RetainersDuePanel";
import { RunningJobPanel } from "@/features/admin/components/dashboard/RunningJobPanel";
import { SystemStatusPanel } from "@/features/admin/components/dashboard/SystemStatusPanel";
import { UpcomingBookingsPanel } from "@/features/admin/components/dashboard/UpcomingBookingsPanel";
import { QuickActionTiles } from "@/features/admin/components/QuickActionsSheet";
import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { Card, CardHeader } from "@/features/admin/components/ui/Card";
import { PageHeader } from "@/features/admin/components/ui/PageHeader";
import { StatCard } from "@/features/admin/components/ui/StatCard";
import { lastCardSpan, StatStrip } from "@/features/admin/components/ui/StatStrip";
import { StickyRail } from "@/features/admin/components/ui/StickyRail";
import { loadDashboardData } from "@/features/admin/lib/dashboard-data";
import { formatNZD } from "@/features/business/lib/business";
import { SendReviewLinkForm } from "@/features/reviews/components/admin/SendReviewLinkForm";
import { requireAdminAuth } from "@/shared/lib/auth";
import { NZ_TZ } from "@/shared/lib/timezone-utils";
import type { Metadata } from "next";
import type React from "react";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false, follow: false },
};

/** Header date, e.g. "Saturday 10 October", in NZ time whatever the server's zone. */
const TODAY_FORMAT = new Intl.DateTimeFormat("en-NZ", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: NZ_TZ,
});

/** One stat card's content and target. */
interface DashboardStat {
  label: string;
  value: number | string;
  sub?: string;
  href: string;
  urgent: boolean;
  trend?: React.ReactNode;
}

/**
 * Admin dashboard page showing stat cards, live data panels and the income chart.
 * @param props - Page props.
 * @param props.searchParams - `extend=1` from the + menu's Add time to job: show the Running
 *   now card at every width, or say no job is running. `review=1` (with a `new` stamp) from Send
 *   review link: scroll to that card and focus it.
 * @returns Dashboard page element.
 */
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ extend?: string; review?: string; new?: string }>;
}): Promise<React.ReactElement> {
  await requireAdminAuth("/admin");

  const renderedAt = new Date();
  const [data, query] = await Promise.all([loadDashboardData(renderedAt), searchParams]);
  const { runningJob } = data;
  const extendAsked = query.extend === "1";
  // Phones always get the card while a job runs; desktop only when asked for it.
  let runningCard: React.ReactElement | null = null;
  if (runningJob) {
    runningCard = (
      <RunningJobPanel
        // A new job remounts the panel, so the last job's Undo doesn't carry over.
        key={runningJob.key}
        source={runningJob.source}
        jobKey={runningJob.key}
        name={runningJob.name}
        endAt={runningJob.endAt.toISOString()}
        renderedAt={renderedAt.toISOString()}
      />
    );
  } else if (extendAsked) {
    runningCard = (
      <DashboardPanel
        title="Running now"
        empty="No job is running right now. Time can be added from a job's start until an hour after its end."
      >
        {null}
      </DashboardPanel>
    );
  }
  const {
    todayKey,
    monthRevenue,
    outstandingTotal,
    outstandingInvoices,
    overdueInvoices,
    draftInvoiceCount,
    pendingCount,
    approvedCount,
    confirmedCount,
    contactCount,
    unsyncedCount,
  } = data;

  // A draft hasn't been sent, so it isn't owed yet; the card names any still waiting.
  const draftsLine =
    draftInvoiceCount > 0
      ? `; ${draftInvoiceCount} draft${draftInvoiceCount === 1 ? "" : "s"} not sent yet`
      : "";

  // --- KPI row: the money and today's workload ---
  const kpis: DashboardStat[] = [
    {
      label: "Revenue this month",
      value: formatNZD(monthRevenue),
      // Once registered the chart counts income excl. GST, so say which side this is.
      sub: data.gstRegistered ? "Incl. GST" : undefined,
      href: `/admin/business`,
      urgent: false,
      trend: <Sparkline values={data.revenueTrend} />,
    },
    {
      label: "Outstanding",
      value: formatNZD(outstandingTotal),
      sub: `${outstandingInvoices.length} invoice${outstandingInvoices.length === 1 ? "" : "s"}${overdueInvoices.length > 0 ? `, ${overdueInvoices.length} overdue` : ""}${draftsLine}`,
      // Overdue first, then the drafts when nothing is owed, else the plain list.
      href:
        overdueInvoices.length > 0
          ? `/admin/business/invoices?status=overdue`
          : outstandingInvoices.length === 0 && draftInvoiceCount > 0
            ? `/admin/business/invoices?status=draft`
            : `/admin/business/invoices`,
      urgent: overdueInvoices.length > 0,
    },
    {
      // Calendar-only jobs count too, and only the schedule lists them.
      label: "Jobs today",
      value: data.todaysJobs.length,
      href: `/admin/schedule?day=${todayKey}`,
      urgent: false,
    },
    {
      label: "Pending reviews",
      value: pendingCount,
      href: `/admin/reviews`,
      urgent: pendingCount > 0,
    },
  ];

  // --- Secondary stats: running totals, below the chart ---
  const secondaryStats: DashboardStat[] = [
    {
      label: "Confirmed bookings",
      value: confirmedCount,
      href: `/admin/bookings?status=confirmed`,
      urgent: false,
    },
    {
      label: "Approved reviews",
      value: approvedCount,
      href: `/admin/reviews`,
      urgent: false,
    },
    {
      label: "Total contacts",
      value: contactCount,
      href: `/admin/contacts`,
      urgent: false,
    },
    {
      label: "Unsynced",
      value: unsyncedCount,
      href: `/admin/contacts?sync=unsynced`,
      urgent: unsyncedCount > 0,
    },
  ];

  const todayCount = data.todaysJobs.length;
  /**
   * The next job panel, rendered once for phones and once for desktop.
   * @param className - Classes that hide the copy at the other size.
   * @returns The panel element.
   */
  const nextJobPanel = (className: string): React.ReactElement => (
    <NextJobPanel nextJob={data.nextJob} className={className} />
  );

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`${TODAY_FORMAT.format(new Date())} · ${todayCount} job${todayCount === 1 ? "" : "s"} today`}
        actions={
          // Phones reach these through the bottom bar's + and the tiles below.
          <div className="flex gap-2 max-lg:hidden">
            <AdminButton variant="secondary" href="/admin/business/quick">
              Quick price
            </AdminButton>
            <AdminButton href="/admin/business/calculator">New invoice</AdminButton>
          </div>
        }
      />

      {extendAsked && runningCard && <div className="mb-6 max-lg:hidden">{runningCard}</div>}

      {/* Phone: the job under way, the next job and the shortcuts come before any figures. */}
      <div className="mb-4 flex flex-col gap-4 lg:hidden">
        {runningCard}
        {nextJobPanel("")}
        <nav aria-label="Quick actions">
          <QuickActionTiles stamp="dashboard" />
        </nav>
      </div>

      <StatStrip label="Today and this month" className="mb-6 grid-cols-2 lg:grid-cols-4">
        {kpis.map((s) => (
          <StatCard
            key={s.label}
            label={s.label}
            value={s.value}
            sub={s.sub}
            href={s.href}
            trend={s.trend}
            size="lg"
            tone={s.urgent ? "critical" : "violet"}
          />
        ))}
      </StatStrip>

      {/* What needs doing first; history below. */}
      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-8">
          <UpcomingBookingsPanel laterJobs={data.laterJobs} />
          <BarChart
            title="Income vs expenses"
            description="Last 12 months"
            series={incomeExpenseSeries(data.gstRegistered)}
            groups={data.incomeExpenseGroups}
            groupHeading="Month"
            // Not "Profit": the Tax page's profit depreciates assets and claims km, not fuel.
            differenceLabel="Income less expenses"
            emptyText="No income or expenses recorded in the last 12 months."
          />
          <CompleteEventsPanel
            pastConfirmedBookings={data.pastConfirmedBookings.map((b) => ({
              id: b.id,
              name: b.name,
              email: b.email,
              startAt: b.startAt.toISOString(),
              reviewSentAt: b.reviewSentAt ? b.reviewSentAt.toISOString() : null,
            }))}
            totalCount={data.pastConfirmedCount}
          />
        </div>

        <StickyRail className="flex flex-col gap-6 lg:col-span-4">
          {nextJobPanel("max-lg:hidden")}
          <PendingReviewsPanel pendingReviews={data.pendingReviews} pendingCount={pendingCount} />
          {/* Hidden entirely until at least one retainer client exists. */}
          {data.retainerContacts.length > 0 && (
            <RetainersDuePanel retainersDue={data.retainersDue} />
          )}
          <Card>
            <CardHeader title="Send review link" />
            <SendReviewLinkForm
              // A fresh stamp remounts the form, so a repeat tap refocuses it.
              key={query.new ?? "review-form"}
              contactSuggestions={data.contactsWithoutReviewLinks}
              defaultOpen
              focusOnMount={query.review === "1"}
            />
          </Card>
        </StickyRail>
      </div>

      <StatStrip label="Running totals" className="mb-6 grid-cols-2 lg:grid-cols-4">
        {secondaryStats.map((s, i) => (
          <StatCard
            key={s.label}
            label={s.label}
            value={s.value}
            href={s.href}
            tone={s.urgent ? "critical" : "violet"}
            className={
              i === secondaryStats.length - 1
                ? lastCardSpan(secondaryStats.length, { base: 2, lg: 4 })
                : undefined
            }
          />
        ))}
      </StatStrip>

      {/* Same 8/4 split as above; the short status card pins beside the long activity list
          instead of stretching to its height. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="min-w-0 lg:col-span-8">
          <RecentActivityPanel activity={data.activity} />
        </div>
        <StickyRail className="lg:col-span-4">
          <SystemStatusPanel
            calendarLastRefreshMs={data.calendarLastRefreshMs}
            latestInvoice={data.recentInvoices[0]}
            unsyncedCount={unsyncedCount}
          />
        </StickyRail>
      </div>
    </>
  );
}
