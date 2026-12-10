// src/features/business/lib/promo-form.ts
// Promo admin form model: the form's string-held state, conversion to and from
// stored promo columns, and the preview promo the customer-facing helpers read.

import type { PromoRow } from "@/app/admin/(shell)/promos/page";
import type { ActivePromo } from "@/features/business/lib/promo-rules";
import { moneyInputText } from "@/shared/lib/money";
import {
  addDaysToDateKey,
  dateKeyParts,
  nzDateKey,
  nzMidnightUtc,
} from "@/shared/lib/timezone-utils";

/** Shared classes for the promo form inputs. */
export const PROMO_INPUT_CLASS =
  "rounded-lg border border-admin-border bg-admin-surface px-3 py-2 text-sm text-admin-text focus:ring-2 focus:ring-russian-violet/30 focus:outline-none";

export type PromoType = "flat" | "percent" | "fixed" | "travel";

/**
 * The stored columns for one amount of a given type, shared by the promo and its tiers so
 * both store values (and the travel inversion) the same way.
 * @param type - The form's discount type.
 * @param amount - The number the operator typed.
 * @returns The four value columns, exactly one of them set.
 */
export function discountColumns(
  type: PromoType,
  amount: number,
): {
  flatHourlyRate: number | null;
  percentDiscount: number | null;
  fixedAmount: number | null;
  travelPercent: number | null;
} {
  return {
    flatHourlyRate: type === "flat" ? amount : null,
    percentDiscount: type === "percent" ? amount / 100 : null,
    fixedAmount: type === "fixed" ? amount : null,
    // Entered as "% off"; stored as the fraction still charged (100% off = 0).
    travelPercent: type === "travel" ? 1 - amount / 100 : null,
  };
}

/**
 * The number to show in a tier's amount input, read the same way as the
 * promo's own.
 * @param tier - The stored tier.
 * @param promo - Its parent, which decides how the value is read.
 * @returns The operator-facing amount, or "" when the tier is blank.
 */
function tierAmountFor(tier: PromoRow["tiers"][number], promo: PromoRow): number | string {
  return amountFor({ ...promo, ...tier });
}

/** Form type > the column the API stores it under. */
export const DISCOUNT_TYPE: Record<
  PromoType,
  "flat_hourly" | "percent" | "fixed_amount" | "free_travel"
> = {
  flat: "flat_hourly",
  percent: "percent",
  fixed: "fixed_amount",
  travel: "free_travel",
};

/** What the amount field means for each type, shown beside the input. */
export const AMOUNT_LABEL: Record<PromoType, string> = {
  flat: "Standard rate during the promo ($/hr)",
  percent: "Discount (%)",
  fixed: "Amount off ($)",
  travel: "Travel discount (%)",
};

/**
 * The form type a stored promo corresponds to. Falls back to the value columns
 * for rows written before discountType existed.
 * @param p - Stored promo row.
 * @returns The matching form type.
 */
export function promoTypeOf(p: PromoRow): PromoType {
  if (p.discountType === "fixed_amount") return "fixed";
  if (p.discountType === "free_travel") return "travel";
  if (p.discountType === "flat_hourly") return "flat";
  if (p.discountType === "percent") return "percent";
  return p.flatHourlyRate !== null ? "flat" : "percent";
}

/**
 * The number to show in the amount field for a stored promo, in the units the
 * operator types rather than the units the column stores.
 * @param p - Stored promo row.
 * @returns The amount, or an empty string when the promo has no value set.
 */
function amountFor(p: PromoRow): number | string {
  switch (promoTypeOf(p)) {
    case "flat":
      return p.flatHourlyRate != null ? moneyInputText(p.flatHourlyRate) : "";
    case "percent":
      // 2dp so a fractional discount like 13.33% survives a round trip.
      return p.percentDiscount !== null ? Math.round(p.percentDiscount * 10000) / 100 : "";
    case "fixed":
      return p.fixedAmount != null ? moneyInputText(p.fixedAmount) : "";
    case "travel":
      // Stored as the fraction still charged; shown as the discount.
      return p.travelPercent !== null ? Math.round((1 - p.travelPercent) * 10000) / 100 : "";
  }
}

export interface FormState {
  title: string;
  description: string;
  /** Start date in YYYY-MM-DD form. Widened to NZ midnight when sent. */
  startDate: string;
  /** End date (inclusive) in YYYY-MM-DD form. Widened to NZ midnight of the next day. */
  endDate: string;
  type: PromoType;
  amount: string;
  isActive: boolean;
  /** Higher wins when windows overlap. Held as a string for the input. */
  priority: string;
  /** Automatic promos apply to everyone; a code promo only to whoever enters it. */
  kind: "automatic" | "code";
  /** The code, uppercase. Ignored when the kind is automatic. */
  code: string;
  /** Total uses allowed across everyone. Blank for no cap. */
  maxRedemptions: string;
  /** Uses allowed per customer. Blank for no cap. */
  perCustomerLimit: string;
  newCustomersOnly: boolean;
  /** NZ weekdays it applies on (0 = Sunday); empty means every day. */
  activeWeekdays: number[];
  /** NZ start time as "HH:mm", or "" for no time restriction. */
  activeFrom: string;
  /** NZ end time as "HH:mm", or "" for no time restriction. */
  activeTo: string;
  /** Floor for the pre-discount total. Blank for none. */
  minSpend: string;
  /** Spend bands as input strings; empty for a single-value promo. Amounts read like the top-level one. */
  tiers: { minSpend: string; amount: string }[];
}

/**
 * "HH:mm" > minutes past midnight, or null when blank or unparseable.
 * @param value - Time-input value.
 * @returns Minutes past midnight, or null.
 */
export function toMinuteOfDay(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute >= 0 && minute <= 1439 ? minute : null;
}

/**
 * Minutes past midnight > the "HH:mm" a time input expects.
 * @param minute - Minutes past midnight, or null.
 * @returns Time-input value, or "" when there is none.
 */
function fromMinuteOfDay(minute: number | null): string {
  if (minute == null) return "";
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Weekday labels for the recurring-window picker, indexed 0 = Sunday. */
export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * ISO timestamp > its NZ calendar date as "YYYY-MM-DD" for <input type="date">. NZ, not the
 * browser's zone: promo days are NZ days wherever the form is edited.
 * @param iso - ISO 8601 timestamp.
 * @returns Date-input string, or empty for invalid input.
 */
export function toDateInput(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return nzDateKey(d);
}

/**
 * YYYY-MM-DD > ISO timestamp at NZ midnight (start of that NZ day).
 * @param date - YYYY-MM-DD string.
 * @returns ISO timestamp.
 */
export function startOfDayISO(date: string): string {
  const [y, m, d] = dateKeyParts(date);
  return nzMidnightUtc(y, m, d).toISOString();
}

/**
 * YYYY-MM-DD > ISO timestamp at NZ midnight of the next day, so the end date is inclusive.
 * @param date - YYYY-MM-DD string.
 * @returns ISO timestamp.
 */
export function endOfDayISO(date: string): string {
  return startOfDayISO(addDaysToDateKey(date, 1));
}

/**
 * `endAt` ISO > the inclusive NZ date it ends on: the NZ day of the instant before `endAt`.
 * @param iso - ISO 8601 timestamp.
 * @returns Date-input string.
 */
export function endIsoToInclusiveDate(iso: string): string {
  if (!iso) return "";
  const end = Date.parse(iso);
  if (isNaN(end)) return "";
  return nzDateKey(new Date(end - 1));
}

/**
 * Turns the form into the promo shape the customer-facing helpers read, so the preview matches
 * the real banner. Null until there is an amount, so it never previews "Limited offer".
 * @param form - Current form state.
 * @returns A promo to describe, or null when the form is not ready.
 */
export function previewPromo(form: FormState): ActivePromo | null {
  const amount = parseFloat(form.amount);
  if (isNaN(amount) || amount <= 0) return null;
  if (!form.endDate) return null;
  const parsedLimit = parseInt(form.perCustomerLimit, 10);
  const perCustomerLimit = Number.isNaN(parsedLimit) ? null : parsedLimit;
  return {
    id: "preview",
    title: form.title,
    description: form.description || null,
    startAt: startOfDayISO(form.startDate),
    endAt: endOfDayISO(form.endDate),
    kind: form.kind,
    code: form.kind === "code" ? form.code : null,
    discountType: DISCOUNT_TYPE[form.type],
    ...discountColumns(form.type, amount),
    minSpend: form.minSpend.trim() ? parseFloat(form.minSpend) : null,
    tiers: form.tiers
      .filter((t) => t.minSpend.trim() && t.amount.trim())
      .map((t) => ({
        minSpend: parseFloat(t.minSpend),
        ...discountColumns(form.type, parseFloat(t.amount)),
      })),
    activeWeekdays: form.activeWeekdays,
    activeFromMinute: toMinuteOfDay(form.activeFrom),
    activeToMinute: toMinuteOfDay(form.activeTo),
    customerLimited: form.newCustomersOnly || perCustomerLimit != null,
    newCustomersOnly: form.newCustomersOnly,
    perCustomerLimit,
  };
}

/**
 * Empty form pre-populated with today + a week-out end.
 * @returns Default FormState.
 */
export function emptyForm(): FormState {
  const now = new Date();
  const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  return {
    title: "",
    description: "",
    startDate: toDateInput(now.toISOString()),
    endDate: toDateInput(nextWeek.toISOString()),
    type: "flat",
    amount: "",
    isActive: true,
    priority: "0",
    kind: "automatic",
    code: "",
    maxRedemptions: "",
    perCustomerLimit: "",
    newCustomersOnly: false,
    activeWeekdays: [],
    activeFrom: "",
    activeTo: "",
    minSpend: "",
    tiers: [],
  };
}

/**
 * Short chips naming every advanced setting that differs from the default, so
 * the folded "Advanced options" summary never hides a live restriction.
 * @param form - Current form state.
 * @returns One chip per non-default setting; empty when all are default.
 */
export function advancedChips(form: FormState): string[] {
  const chips: string[] = [];
  const priority = parseInt(form.priority, 10);
  if (!isNaN(priority) && priority !== 0) chips.push(`Priority ${priority}`);
  if (form.minSpend.trim()) chips.push(`Min spend $${form.minSpend.trim()}`);
  if (form.tiers.length > 0)
    chips.push(`${form.tiers.length} spend tier${form.tiers.length === 1 ? "" : "s"}`);
  if (form.maxRedemptions.trim()) chips.push(`${form.maxRedemptions.trim()} uses total`);
  if (form.perCustomerLimit.trim()) chips.push(`${form.perCustomerLimit.trim()} per customer`);
  if (form.newCustomersOnly) chips.push("New customers only");
  if (form.activeWeekdays.length > 0)
    chips.push(form.activeWeekdays.map((d) => WEEKDAY_LABELS[d]).join(", "));
  if (form.activeFrom || form.activeTo)
    chips.push(`${form.activeFrom || "start"} to ${form.activeTo || "end"}`);
  return chips;
}

/**
 * A stored promo loaded back into the form, in the units the operator types.
 * @param p - Stored promo row.
 * @returns Form state for editing it.
 */
export function formFromPromo(p: PromoRow): FormState {
  return {
    title: p.title,
    description: p.description ?? "",
    startDate: toDateInput(p.startAt),
    // Stored as start-of-next-day; render the inclusive end date.
    endDate: endIsoToInclusiveDate(p.endAt),
    type: promoTypeOf(p),
    amount: String(amountFor(p)),
    isActive: p.isActive,
    priority: String(p.priority),
    kind: p.kind,
    code: p.code ?? "",
    maxRedemptions: p.maxRedemptions != null ? String(p.maxRedemptions) : "",
    perCustomerLimit: p.perCustomerLimit != null ? String(p.perCustomerLimit) : "",
    newCustomersOnly: p.newCustomersOnly,
    activeWeekdays: p.activeWeekdays,
    activeFrom: fromMinuteOfDay(p.activeFromMinute),
    activeTo: fromMinuteOfDay(p.activeToMinute),
    minSpend: p.minSpend != null ? moneyInputText(p.minSpend) : "",
    tiers: [...p.tiers]
      .sort((a, b) => a.minSpend - b.minSpend)
      .map((t) => ({ minSpend: moneyInputText(t.minSpend), amount: String(tierAmountFor(t, p)) })),
  };
}
