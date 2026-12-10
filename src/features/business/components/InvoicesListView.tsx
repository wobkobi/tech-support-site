"use client";
// src/features/business/components/InvoicesListView.tsx
// Lists every invoice with search, filters, sorting and summary cards. Filters, sort and
// page live in the URL so Back and dashboard deep links land on the same view.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { Card } from "@/features/admin/components/ui/Card";
import { EmptyState } from "@/features/admin/components/ui/EmptyState";
import { PageHeader } from "@/features/admin/components/ui/PageHeader";
import { StickyList } from "@/features/admin/components/ui/StickyList";
import { useToast } from "@/features/admin/components/ui/Toast";
import { type PageQuery, queryValue, useQuerySync } from "@/features/admin/hooks/use-query-sync";
import {
  type LikelyIncome,
  PaymentDialog,
} from "@/features/business/components/invoice/PaymentDialog";
import {
  COLUMNS,
  dueColumnDate,
  FILTER_OPTIONS,
  type FilterKey,
  paidInNzMonth,
  type SortDir,
  type SortKey,
} from "@/features/business/components/invoices-list-options";
import {
  InvoicesListCards,
  InvoicesListTable,
} from "@/features/business/components/InvoicesListRows";
import { InvoicesListToolbar } from "@/features/business/components/InvoicesListToolbar";
import {
  type InvoicesSummary,
  InvoicesSummaryCards,
} from "@/features/business/components/InvoicesSummaryCards";
import { balanceDue } from "@/features/business/lib/business";
import {
  deriveInvoiceDisplayStatus,
  isInvoiceOverdue,
} from "@/features/business/lib/invoice-status";
import type { Invoice } from "@/features/business/types/business";
import { nzDateKey } from "@/shared/lib/timezone-utils";
import type React from "react";
import { useEffect, useMemo, useState } from "react";

/** Which Drive action (if any) is currently running. */
type SyncMode = "import" | "sync" | null;

/** Rows shown per page before pagination kicks in. */
const PAGE_SIZE = 25;

/** The already-recorded checks the Pay dialog opens with (GET .../pay). */
interface PayChecks {
  hasLinkedIncome: boolean;
  likelyIncome: LikelyIncome | null;
}

/** Checks when the lookup fails: the dialog opens as if nothing is recorded. */
const NO_PAY_CHECKS: PayChecks = { hasLinkedIncome: false, likelyIncome: null };

/**
 * Fetches the full invoice list.
 * @returns The invoices.
 */
async function fetchInvoices(): Promise<Invoice[]> {
  const r = await fetch("/api/business/invoices");
  const d = (await r.json().catch(() => null)) as { ok?: boolean; invoices?: Invoice[] } | null;
  if (!d?.ok || !d.invoices) throw new Error(`Invoice list failed to load (${r.status})`);
  return d.invoices;
}

/**
 * Client component listing all invoices, with a payment-recording action.
 * @param props - Component props.
 * @param props.query - The page's searchParams, the starting filters.
 * @returns The invoices list element.
 */
export function InvoicesListView({ query }: { query: PageQuery }): React.ReactElement {
  const { toast } = useToast();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [syncMode, setSyncMode] = useState<SyncMode>(null);

  // The URL carries statuses in lower case (?status=overdue).
  const [search, setSearch] = useState(() => queryValue(query, "q"));
  const [statusFilter, setStatusFilter] = useState<FilterKey>(() => {
    const v = queryValue(query, "status").toUpperCase();
    return FILTER_OPTIONS.find((o) => o.value === v)?.value ?? "all";
  });
  const [fromDate, setFromDate] = useState(() => queryValue(query, "from"));
  const [toDate, setToDate] = useState(() => queryValue(query, "to"));
  const [sortKey, setSortKey] = useState<SortKey>(() => {
    const v = queryValue(query, "sort");
    return COLUMNS.find((c) => c.key === v)?.key ?? "issued";
  });
  const [sortDir, setSortDir] = useState<SortDir>(() =>
    queryValue(query, "dir") === "asc" ? "asc" : "desc",
  );
  const [page, setPage] = useState(() => Math.max(1, Number(queryValue(query, "page")) || 1));
  useQuerySync({
    q: search,
    status: statusFilter === "all" ? "" : statusFilter.toLowerCase(),
    from: fromDate,
    to: toDate,
    sort: sortKey === "issued" && sortDir === "desc" ? "" : sortKey,
    dir: sortKey === "issued" && sortDir === "desc" ? "" : sortDir,
    page: page > 1 ? String(page) : "",
  });
  const [payTarget, setPayTarget] = useState<Invoice | null>(null);
  const [payChecks, setPayChecks] = useState<PayChecks>(NO_PAY_CHECKS);

  // One "now" per mount so the OVERDUE derivation stays stable across renders.
  const now = useMemo(() => new Date(), []);
  const thisMonth = nzDateKey(now).slice(0, 7);

  useEffect(() => {
    fetchInvoices()
      .then(setInvoices)
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, []);

  /**
   * Reloads the invoice list; a failure keeps the current rows and raises the banner.
   */
  async function reload(): Promise<void> {
    setRetrying(true);
    try {
      setInvoices(await fetchInvoices());
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setRetrying(false);
    }
  }

  /**
   * Refreshes a single invoice row after a payment (picks up paidAt + method).
   * @param id - Invoice ID to refresh.
   */
  async function refreshInvoice(id: string): Promise<void> {
    try {
      const r = await fetch(`/api/business/invoices/${id}`);
      const d = await r.json();
      if (!d.ok) throw new Error(`refresh failed (${r.status})`);
      // The single-invoice endpoint carries no contact fields; keep the list's.
      setInvoices((prev) =>
        prev.map((i) =>
          i.id === id
            ? {
                ...d.invoice,
                contactName: i.contactName,
                contactCompany: i.contactCompany,
                attention: i.attention,
              }
            : i,
        ),
      );
    } catch {
      // The payment itself saved; only this row is stale.
      setLoadError(true);
    }
  }

  /**
   * Opens the Pay dialog once the already-recorded checks are back, so a Cashbook row that
   * looks like this payment is offered for linking instead of being entered twice.
   * @param inv - Invoice to record a payment on.
   */
  async function openPay(inv: Invoice): Promise<void> {
    let checks = NO_PAY_CHECKS;
    try {
      const r = await fetch(`/api/business/invoices/${inv.id}/pay`);
      const d = await r.json();
      if (!d.ok) throw new Error(`pay checks failed (${r.status})`);
      checks = { hasLinkedIncome: d.hasLinkedIncome === true, likelyIncome: d.likelyIncome };
    } catch {
      toast("Couldn't check the Cashbook for this payment. Look there before adding income.", {
        tone: "error",
      });
    }
    setPayChecks(checks);
    setPayTarget(inv);
  }

  /** Imports new invoices from Google Drive PDFs and refreshes the list. */
  async function handleImportDrive(): Promise<void> {
    setSyncMode("import");
    try {
      const res = await fetch("/api/business/invoices/import-drive", { method: "POST" });
      const d = await res.json();
      if (d.ok) {
        toast(
          `Imported ${d.created} invoice${d.created !== 1 ? "s" : ""} from Drive.${
            d.errors ? ` ${d.errors} error${d.errors !== 1 ? "s" : ""}.` : ""
          }`,
          { tone: d.errors ? "warning" : "success" },
        );
        await reload();
      } else {
        toast("Import from Drive failed.", { tone: "error" });
      }
    } catch {
      toast("Import from Drive failed. Check your connection.", { tone: "error" });
    }
    setSyncMode(null);
  }

  /** Syncs Drive PDF links onto existing invoice records and refreshes the list. */
  async function handleSyncDrive(): Promise<void> {
    setSyncMode("sync");
    try {
      const res = await fetch("/api/business/invoices/sync-drive", { method: "POST" });
      const d = await res.json();
      if (d.ok) {
        toast(`Synced ${d.matched} invoice${d.matched !== 1 ? "s" : ""} from Drive.`, {
          tone: "success",
        });
        await reload();
      } else {
        toast("Drive sync failed.", { tone: "error" });
      }
    } catch {
      toast("Drive sync failed. Check your connection.", { tone: "error" });
    }
    setSyncMode(null);
  }

  /**
   * Applies a sort: toggles the active column, else switches (dates/totals start descending).
   * @param key - Column to sort by.
   */
  function toggleSort(key: SortKey): void {
    setPage(1);
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "issued" || key === "due" || key === "total" ? "desc" : "asc");
    }
  }

  /**
   * Toggles a summary-card filter: clicking the active bucket clears it.
   * @param key - Filter bucket the card represents.
   */
  function toggleFilter(key: FilterKey): void {
    setPage(1);
    setStatusFilter((s) => (s === key ? "all" : key));
  }

  // Summary across ALL invoices. PAID rows without paidAt skip "paid this month"; quotes
  // get their own counter and stay out of dollar stats. The month is NZ's, whatever clock the
  // browser keeps.
  const summary = useMemo<InvoicesSummary>(() => {
    let outstanding = 0;
    let overdue = 0;
    let overdueCount = 0;
    let paidThisMonth = 0;
    let paidCount = 0;
    let draftCount = 0;
    let draftSum = 0;
    let quoteCount = 0;
    let quoteSum = 0;
    for (const inv of invoices) {
      if (inv.isQuote) {
        if (inv.status !== "VOIDED") {
          quoteCount += 1;
          quoteSum += inv.total;
        }
        continue;
      }
      if (inv.status === "SENT") {
        // Money handed over on the day is already in, so only the balance is outstanding.
        outstanding += balanceDue(inv);
        if (isInvoiceOverdue(inv, now)) {
          overdue += balanceDue(inv);
          overdueCount += 1;
        }
      }
      if (paidInNzMonth(inv, thisMonth)) {
        paidThisMonth += inv.total;
        paidCount += 1;
      }
      if (inv.status === "DRAFT") {
        draftCount += 1;
        draftSum += inv.total;
      }
    }
    return {
      outstanding,
      overdue,
      overdueCount,
      paidThisMonth,
      paidCount,
      draftCount,
      draftSum,
      quoteCount,
      quoteSum,
    };
  }, [invoices, now, thisMonth]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      // The linked contact's name and company match too.
      const haystack = [inv.number, inv.clientName, inv.contactName, inv.contactCompany];
      if (q && !haystack.some((field) => field?.toLowerCase().includes(q))) {
        return false;
      }
      if (statusFilter === "OVERDUE") {
        if (!isInvoiceOverdue(inv, now)) return false;
      } else if (statusFilter === "QUOTE") {
        // Live quotes only, matching the card; a voided quote is under Voided.
        if (!inv.isQuote || inv.status === "VOIDED") return false;
      } else if (statusFilter === "PAID_MONTH") {
        if (!paidInNzMonth(inv, thisMonth)) return false;
      } else if (
        statusFilter !== "all" &&
        (inv.status !== statusFilter || (inv.isQuote && statusFilter !== "VOIDED"))
      ) {
        // Stored-status buckets are invoice-only, except Voided, which takes voided quotes too.
        return false;
      }
      // Compare NZ days as strings; parsing YYYY-MM-DD gives UTC midnight (midday NZ).
      const issued = nzDateKey(new Date(inv.issueDate));
      if (fromDate && issued < fromDate) return false;
      if (toDate && issued > toDate) return false;
      return true;
    });
  }, [invoices, search, statusFilter, fromDate, toDate, now, thisMonth]);

  const sorted = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case "number":
          return a.number.localeCompare(b.number) * dir;
        case "client":
          return a.clientName.localeCompare(b.clientName) * dir;
        case "issued":
          return (new Date(a.issueDate).getTime() - new Date(b.issueDate).getTime()) * dir;
        case "due": {
          // A quote sorts by its Valid until; one without a date goes last either way.
          const aDue = dueColumnDate(a);
          const bDue = dueColumnDate(b);
          if (!aDue || !bDue) return (aDue ? 0 : 1) - (bDue ? 0 : 1);
          return (new Date(aDue).getTime() - new Date(bDue).getTime()) * dir;
        }
        case "total":
          return (a.total - b.total) * dir;
        case "status":
          return (
            deriveInvoiceDisplayStatus(a, now).localeCompare(deriveInvoiceDisplayStatus(b, now)) *
            dir
          );
      }
    });
  }, [filtered, sortKey, sortDir, now]);

  const anyFilterActive =
    search !== "" || statusFilter !== "all" || fromDate !== "" || toDate !== "";

  // Clamp the page, which may lag a render behind a filter that shrank the results.
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paged = useMemo(
    () => sorted.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [sorted, currentPage],
  );
  const rangeStart = sorted.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(currentPage * PAGE_SIZE, sorted.length);
  const emptyText =
    invoices.length > 0
      ? "No invoices match your filters."
      : loadError
        ? "Invoices didn't load."
        : "No invoices yet.";

  return (
    <div>
      <PageHeader
        title="Invoices"
        actions={
          <>
            <AdminButton
              variant="secondary"
              onClick={() => void handleImportDrive()}
              busy={syncMode === "import"}
              disabled={syncMode !== null}
            >
              Import from Drive
            </AdminButton>
            <AdminButton
              variant="secondary"
              onClick={() => void handleSyncDrive()}
              busy={syncMode === "sync"}
              disabled={syncMode !== null}
            >
              Sync Drive
            </AdminButton>
            <AdminButton href="/admin/business/calculator">New invoice</AdminButton>
          </>
        }
      />

      <InvoicesSummaryCards summary={summary} statusFilter={statusFilter} onToggle={toggleFilter} />

      <StickyList
        toolbar={
          // Every filter change goes back to page 1.
          <InvoicesListToolbar
            search={search}
            statusFilter={statusFilter}
            fromDate={fromDate}
            toDate={toDate}
            onSearchChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            onStatusChange={(v) => {
              setStatusFilter(v);
              setPage(1);
            }}
            onFromChange={(v) => {
              setFromDate(v);
              setPage(1);
            }}
            onToChange={(v) => {
              setToDate(v);
              setPage(1);
            }}
            anyFilterActive={anyFilterActive}
            onClear={() => {
              setSearch("");
              setStatusFilter("all");
              setFromDate("");
              setToDate("");
              setPage(1);
            }}
          />
        }
      >
        {loadError && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <span>
              {invoices.length === 0
                ? "Couldn't load invoices."
                : "Couldn't refresh invoices - the list may be out of date."}
            </span>
            <AdminButton
              size="xs"
              variant="secondary"
              onClick={() => void reload()}
              busy={retrying}
            >
              Try again
            </AdminButton>
          </div>
        )}

        {/* Phone cards below lg (the table is hard to read there), the sortable table from lg. */}
        {loading ? (
          <Card>
            <p className="text-sm text-admin-muted">Loading...</p>
          </Card>
        ) : sorted.length === 0 ? (
          <Card padding="none">
            <EmptyState title={emptyText} />
          </Card>
        ) : (
          <>
            <InvoicesListCards rows={paged} onPay={(inv) => void openPay(inv)} />
            <InvoicesListTable
              rows={paged}
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={toggleSort}
              onPay={(inv) => void openPay(inv)}
            />
          </>
        )}

        {/* Pagination - only when the filtered set spills past one page. */}
        {!loading && sorted.length > PAGE_SIZE && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-admin-muted">
            <span>
              Showing {rangeStart}-{rangeEnd} of {sorted.length}
            </span>
            <div className="flex items-center gap-2">
              <AdminButton
                variant="secondary"
                size="xs"
                onClick={() => setPage(currentPage - 1)}
                disabled={currentPage <= 1}
              >
                Previous
              </AdminButton>
              <span className="px-1 font-medium text-admin-text">
                Page {currentPage} of {totalPages}
              </span>
              <AdminButton
                variant="secondary"
                size="xs"
                onClick={() => setPage(currentPage + 1)}
                disabled={currentPage >= totalPages}
              >
                Next
              </AdminButton>
            </div>
          </div>
        )}
      </StickyList>

      {payTarget && (
        <PaymentDialog
          open
          invoice={{
            id: payTarget.id,
            number: payTarget.number,
            balance: balanceDue(payTarget),
            clientName: payTarget.clientName,
            status: payTarget.status,
            paidAt: payTarget.paidAt,
            reminderLastSentAt: payTarget.reminderLastSentAt,
            apologySentAt: payTarget.apologySentAt,
          }}
          hasLinkedIncome={payChecks.hasLinkedIncome}
          likelyIncome={payChecks.likelyIncome}
          onClose={(recorded) => {
            const id = payTarget.id;
            setPayTarget(null);
            if (recorded) void refreshInvoice(id);
          }}
        />
      )}
    </div>
  );
}
