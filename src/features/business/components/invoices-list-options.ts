// src/features/business/components/invoices-list-options.ts
// Filter buckets, sortable columns and the row pay rule shared by the invoices list.

import type { Invoice } from "@/features/business/types/business";
import { nzDateKey } from "@/shared/lib/timezone-utils";

/** Status filter buckets (OVERDUE, PAID_MONTH and QUOTE are derived, not stored statuses). */
export type FilterKey =
  "all" | "QUOTE" | "DRAFT" | "SENT" | "OVERDUE" | "PAID" | "PAID_MONTH" | "VOIDED";
/** Sortable column keys. */
export type SortKey = "number" | "client" | "issued" | "due" | "total" | "status";
/** Sort direction. */
export type SortDir = "asc" | "desc";

/** Sortable columns, in table order. */
export const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "number", label: "Number" },
  { key: "client", label: "Client" },
  { key: "issued", label: "Issued" },
  { key: "due", label: "Due" },
  { key: "total", label: "Total" },
  { key: "status", label: "Status" },
];

/** Status-filter dropdown options. */
export const FILTER_OPTIONS: { value: FilterKey; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "QUOTE", label: "Quotes" },
  { value: "DRAFT", label: "Draft" },
  { value: "SENT", label: "Sent" },
  { value: "OVERDUE", label: "Overdue" },
  { value: "PAID", label: "Paid" },
  { value: "PAID_MONTH", label: "Paid this month" },
  { value: "VOIDED", label: "Voided" },
];

/**
 * Whether a payment can be recorded from the list: SENT only. A DRAFT offers
 * "Send invoice" instead (the detail page can still record payment).
 * @param inv - The invoice.
 * @returns True when the Record-payment action should show.
 */
export function canPay(inv: Invoice): boolean {
  return inv.status === "SENT" && !inv.isQuote;
}

/**
 * Whether an invoice (never a quote) was paid in the given NZ month. PAID rows without a
 * paidAt stay out. Shared by the "Paid this month" card and its filter so the two agree.
 * @param inv - The invoice.
 * @param month - NZ month as YYYY-MM.
 * @returns True when it counts as paid that month.
 */
export function paidInNzMonth(inv: Invoice, month: string): boolean {
  return (
    !inv.isQuote &&
    inv.status === "PAID" &&
    !!inv.paidAt &&
    nzDateKey(new Date(inv.paidAt)).slice(0, 7) === month
  );
}

/**
 * The date in a row's Due column: a quote's Valid until, else the invoice's due date. A quote's
 * stored dueDate is a placeholder it never shows.
 * @param inv - The invoice.
 * @returns ISO date, or null for a quote with no validity date.
 */
export function dueColumnDate(inv: Invoice): string | null {
  return inv.isQuote ? (inv.quoteValidUntil ?? null) : inv.dueDate;
}
