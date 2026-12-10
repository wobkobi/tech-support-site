// src/features/business/lib/business-format.ts
// Display helpers for money, durations and dates on the calculator, invoice and admin
// views. Re-exported through business.ts.

import type { PromoRateSummary } from "@/features/business/types/business";
import { formatDateShort } from "@/shared/lib/date-format";
import { roundCents } from "@/shared/lib/money";
import { nzDateParts, nzTodayKey } from "@/shared/lib/timezone-utils";

/**
 * Formats a number as NZD currency string with the sign before the dollar.
 * @param amount - Amount in dollars (positive or negative).
 * @returns Formatted currency string (e.g. "$1,234.56" or "-$1,234.56").
 */
export function formatNZD(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  const body = Math.abs(amount)
    .toFixed(2)
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}$${body}`;
}

/**
 * Money for customer-facing prose: "$65" or "$7.50", unlike {@link formatNZD}'s "$65.00".
 * @param amount - Dollar amount.
 * @returns The formatted amount.
 */
export function formatMoneyCompact(amount: number): string {
  return Number.isInteger(amount) ? `$${amount}` : formatNZD(amount);
}

/**
 * Formats a minute count as a compact "Xh Ym" string for admin display.
 * @param mins - Minutes (non-negative integer).
 * @returns "45 min" / "1h" / "1h 30m".
 */
export function formatMins(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/**
 * Today as YYYY-MM-DD in Pacific/Auckland; UTC would show yesterday every NZ morning.
 * @returns ISO date string for today in NZ.
 */
export function todayISO(): string {
  return nzTodayKey();
}

/**
 * Formats billed time for an invoice's quantity column ("2 hr 20 min", "45 min", "1 hr").
 * Spelled out because customers read h:mm "1:55" as 1.55 hours.
 * @param mins - Billed minutes.
 * @returns The time in hours and minutes.
 */
export function formatBilledTime(mins: number): string {
  const whole = Math.max(0, Math.round(mins));
  const h = Math.floor(whole / 60);
  const m = whole % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

/**
 * Display value for a line quantity. A minutes-derived qty (50 min = 0.8333...) shows at 2 dp;
 * anything up to 3 dp is left alone so a hand-typed 0.125 isn't snapped mid-edit.
 * The stored qty keeps full precision, so line totals don't move.
 * @param qty - Stored quantity.
 * @returns The quantity to show.
 */
export function displayQty(qty: number): number {
  return Number(qty.toFixed(3)) === qty ? qty : Number(qty.toFixed(2));
}

/**
 * Quantity column text for one invoice line: hours and minutes for hourly labour, else the
 * plain count.
 * @param item - Invoice line item.
 * @param item.qty - Decimal quantity (hours on labour rows, a count on flat rows).
 * @param item.minutes - Billed minutes; present only on hourly labour rows. Null on rows Prisma read back without the field.
 * @returns Text for the Qty cell.
 */
export function lineItemQtyLabel(item: { qty: number; minutes?: number | null }): string {
  return item.minutes == null ? String(displayQty(item.qty)) : formatBilledTime(item.minutes);
}

/**
 * Price column text for one invoice line: an hourly labour row reads "$100.00/hr", so "0:45"
 * next to it isn't mistaken for a count of 0.45; a flat row is the plain amount.
 * @param item - Invoice line item.
 * @param item.unitPrice - Hourly rate on labour rows, unit price on flat rows.
 * @param item.minutes - Billed minutes; present only on hourly labour rows.
 * @returns Text for the Price cell.
 */
export function lineItemPriceLabel(item: { unitPrice: number; minutes?: number | null }): string {
  return item.minutes == null ? formatNZD(item.unitPrice) : `${formatNZD(item.unitPrice)}/hr`;
}

/**
 * Converts a duration in minutes to a human-readable label.
 * @param mins - Duration in minutes
 * @returns Formatted label (e.g. "1h 30min")
 */
export function minsToHoursLabel(mins: number): string {
  if (mins < 60) return `${mins}min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}min`;
}

/**
 * Composes the line-item description from device + action + optional details, shared by
 * AI-generated and operator-entered tasks. The catch-all "Other" device never prints: the
 * customer reads "Session preparation", not "Other session preparation". The tag itself
 * stays on the task, so template matching and price history are unchanged.
 * @param device - Device tag (e.g. "Phone").
 * @param action - Action tag (e.g. "Setup").
 * @param details - Optional free-text qualifier appended after " - ".
 * @returns Composed string "Device action" / "Device action - details" ("Action" alone for
 * the "Other" device), or empty when device or action is missing.
 */
export function composeDescription(
  device: string | null | undefined,
  action: string | null | undefined,
  details?: string | null,
): string {
  if (!device || !action) return "";
  const lowerAction = action.toLowerCase();
  const base =
    device.trim().toLowerCase() === "other"
      ? lowerAction.charAt(0).toUpperCase() + lowerAction.slice(1)
      : `${device} ${lowerAction}`;
  const trimmed = details?.trim();
  return trimmed ? `${base} - ${trimmed}` : base;
}

/**
 * Whether one comma item of a task's details only restates its device/action tags, as in
 * "Printer setup - new printer". "New" counts only on a Setup line; "new Canon printer" stays.
 * @param item - One trimmed comma item from details.
 * @param device - The line's device tag.
 * @param action - The line's action tag.
 * @returns True when the item adds nothing the description doesn't already say.
 */
export function restatesTaskLine(
  item: string,
  device: string | null | undefined,
  action: string | null | undefined,
): boolean {
  if (!device || !action) return false;
  const words = item.toLowerCase().replace(/\s+/g, " ").trim();
  const setup = action.toLowerCase() === "setup";
  const rest = setup ? words.replace(/^(?:brand )?new\b ?/, "") : words;
  if (!rest) return rest !== words;
  const d = device.toLowerCase();
  const a = action.toLowerCase();
  return [d, a, `${d} ${a}`].some((s) => rest === s || rest === `${s}s`);
}

/**
 * Totals-block label for an invoice's promo line, shared by the PDF, preview and invoice
 * page. No "labour only" suffix, since a Free travel promo comes off travel.
 * @param title - The promo's title, when the invoice kept one.
 * @returns The label text.
 */
export function promoLineLabel(title: string | null | undefined): string {
  return title ? `Promo: ${title}` : "Promo discount";
}

/**
 * The line under an invoice's promo row, e.g. "1 hr 55 min at $65/hr instead of $100/hr",
 * so the customer can check the discount against the hours.
 * @param rate - The rate pair the promo billed at, or null when the lines had no single pair.
 * @returns The note, or null when there's no single rate to name.
 */
export function promoRateNote(rate: PromoRateSummary | null): string | null {
  if (!rate || rate.mins <= 0 || rate.after >= rate.before) return null;
  return `${formatBilledTime(rate.mins)} at ${formatMoneyCompact(rate.after)}/hr instead of ${formatMoneyCompact(rate.before)}/hr`;
}

/**
 * A Gold Card share as "10% off labour", for its tick boxes and invoice line.
 * @param percent - The share taken off labour (0.1 = 10%).
 * @returns The text, one decimal at most: 12.5% stays 12.5%, 10% doesn't print as 10.0%.
 */
export function goldCardOffText(percent: number): string {
  return `${Number((percent * 100).toFixed(1))}% off labour`;
}

/**
 * Totals-block label for an invoice's Gold Card line, shared by the PDF, preview, invoice
 * page and quick price.
 * @param percent - The share taken off labour (0.1 = 10%), when the invoice kept it.
 * @returns The label text, e.g. "Gold Card discount (10% off labour)".
 */
export function goldCardLineLabel(percent: number | null | undefined): string {
  return `Gold Card discount (${percent ? goldCardOffText(percent) : "labour only"})`;
}

/** Totals-block label for the discount on work that couldn't be fixed. */
export const UNSUCCESSFUL_LINE_LABEL = "Discount for work that couldn't be fixed";

/**
 * The line under an invoice's couldn't-fix row, so the customer can check the discount:
 * "Laptop repair: $25.00 at half price". The row's label already says the work couldn't be
 * fixed, so the note only names the task and the sum. The colon form reads right for
 * verb-phrase lines too ("Install Office").
 * @param tasks - The lines that couldn't be fixed; empty when the whole visit couldn't.
 * @param base - Labour the discount came off, after any promo and Gold Card.
 * @param factor - Share of that labour still charged (0.5 = half).
 * @returns The note, or null when there's no labour to name.
 */
export function unsuccessfulNote(tasks: string[], base: number, factor: number): string | null {
  if (!(base > 0)) return null;
  const names = [...new Set(tasks.map((t) => t.trim()).filter(Boolean))];
  const subject =
    names.length === 0
      ? "All labour"
      : names.length === 1
        ? names[0]
        : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const share =
    factor <= 0
      ? "not charged"
      : factor === 0.5
        ? "at half price"
        : `charged at ${Math.round(factor * 100)}%`;
  return `${subject}: ${formatNZD(base)} ${share}`;
}

/** The invoice fields that say what's been paid. */
interface SettlementSource {
  status: string;
  isQuote?: boolean | null;
  total: number;
  alreadyPaid?: number | null;
  paidAt?: Date | string | null;
  voidedAt?: Date | string | null;
}

/** One totals row under Total. */
export interface SettlementRow {
  label: string;
  value: string;
  /** The closing Balance due row, drawn like Total. */
  bold?: boolean;
}

/**
 * The rows under Total that show what's been paid: money handed over on the day, then the
 * payment that cleared a paid invoice, then a Balance due that reads $0.00 once paid.
 * @param invoice - The invoice's status and payment fields.
 * @returns The rows, or empty when nothing has been paid (Total is then what's owed).
 */
export function settlementRows(invoice: SettlementSource): SettlementRow[] {
  if (invoice.status === "VOIDED") return [];
  const already = invoice.alreadyPaid && invoice.alreadyPaid > 0 ? invoice.alreadyPaid : 0;
  const paid = invoice.status === "PAID";
  if (!paid && already === 0) return [];
  const balance = Math.max(0, roundCents(invoice.total - already));
  const rows: SettlementRow[] = [];
  if (already > 0) rows.push({ label: "Already paid", value: `-${formatNZD(already)}` });
  if (paid && balance > 0) {
    const label = invoice.paidAt ? `Paid ${formatDateShort(invoice.paidAt)}` : "Paid";
    rows.push({ label, value: `-${formatNZD(balance)}` });
  }
  rows.push({ label: "Balance due", value: formatNZD(paid ? 0 : balance), bold: true });
  return rows;
}

/**
 * The box that takes the bank details' place once nothing is owed.
 * @param invoice - The invoice's status and dates.
 * @param replacedByNumber - Live invoice that replaced a voided one, named so the customer
 *   knows which one to pay; null when nothing replaced it.
 * @returns Heading and line, or null while the invoice still asks for payment.
 */
export function settledCallout(
  invoice: SettlementSource,
  replacedByNumber: string | null = null,
): { heading: string; text: string } | null {
  if (invoice.status === "PAID") {
    return {
      heading: "Paid, thank you",
      text: invoice.paidAt
        ? `Paid in full on ${formatDateShort(invoice.paidAt)}. There's nothing more to pay.`
        : "Paid in full. There's nothing more to pay.",
    };
  }
  if (invoice.status === "VOIDED") {
    const kind = invoice.isQuote ? "quote" : "invoice";
    const when = invoice.voidedAt
      ? `was voided on ${formatDateShort(invoice.voidedAt)}`
      : "has been voided";
    return {
      heading: "Voided",
      text: replacedByNumber
        ? `This ${kind} ${when} and replaced by ${replacedByNumber}. There's nothing to pay on this one.`
        : invoice.isQuote
          ? `This quote ${when}, so it no longer stands.`
          : `This invoice ${when}, so there's nothing to pay.`,
    };
  }
  return null;
}

/**
 * The quote box's first line. A quote goes out by email or by text and the PDF can't tell
 * which, so the wording fits both.
 * @param phone - Business phone number to ring.
 * @returns The line on how to accept the quote.
 */
export function quoteAcceptLine(phone: string): string {
  return `Reply to my message or ring ${phone} to go ahead.`;
}

/**
 * The quote box's only line once the validity date has passed, in place of the accept line
 * and the rates-held line.
 * @param validUntil - Date the quote was valid until.
 * @param phone - Business phone number to ring.
 * @returns The line on getting an updated quote.
 */
export function quoteExpiredLine(validUntil: Date | string, phone: string): string {
  return `This quote expired on ${formatDateShort(validUntil)} - ring ${phone} for an updated one.`;
}

/**
 * The quote box's lines under "how to go ahead". Labour bills on the time the job actually
 * takes, so a quote's hours are an estimate and the box says so; a quote of flat lines only
 * has nothing to estimate and skips that line.
 * @param lineItems - The quote's lines; hourly ones carry minutes.
 * @param validUntil - Date the rates are held until, or null when the quote sets none.
 * @returns The estimate line (null with no hourly line) and the line on how long rates hold.
 */
export function quoteCalloutLines(
  lineItems: readonly { minutes?: number | null }[],
  validUntil: Date | string | null | undefined,
): { estimate: string | null; terms: string } {
  return {
    estimate: lineItems.some((l) => l.minutes != null)
      ? "The times above are my best estimate. I charge for the time the job actually takes, so the final bill may be a little more or less. If it looks like taking much longer, I'll check with you before carrying on."
      : null,
    terms: validUntil
      ? `These rates are held until ${formatDateShort(validUntil)}.`
      : "Prices may change if the scope does - anything extra is agreed first.",
  };
}

/**
 * Whole NZ calendar days from an invoice's issue date to its due date, so a printed day count
 * always agrees with the printed dates (a due date can be edited or imported).
 * @param issueDate - Invoice issue date (a Date or YYYY-MM-DD).
 * @param dueDate - Invoice due date (a Date or YYYY-MM-DD).
 * @returns Days between the two NZ dates; 0 or less when due on issue.
 */
export function daysToPay(issueDate: Date | string, dueDate: Date | string): number {
  const [iy, im, id] = nzDateParts(new Date(issueDate));
  const [dy, dm, dd] = nzDateParts(new Date(dueDate));
  return Math.round((Date.UTC(dy, dm - 1, dd) - Date.UTC(iy, im - 1, id)) / 86_400_000);
}

/**
 * The payment-terms line under the bank details, worked out from the invoice's own dates.
 * Shared by the PDF, the live preview and the admin invoice page so all three read the same.
 * @param issueDate - Invoice issue date (a Date or YYYY-MM-DD).
 * @param dueDate - Invoice due date (a Date or YYYY-MM-DD).
 * @returns "Due within 7 days of issue (by 17 Dec 2026)." or "Due on 10 Dec 2026." when due on issue.
 */
export function dueTermsLine(issueDate: Date | string, dueDate: Date | string): string {
  const days = daysToPay(issueDate, dueDate);
  const by = formatDateShort(dueDate);
  return days > 0
    ? `Due within ${days} day${days === 1 ? "" : "s"} of issue (by ${by}).`
    : `Due on ${by}.`;
}
