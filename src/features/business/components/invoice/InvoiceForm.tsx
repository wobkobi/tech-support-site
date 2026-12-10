"use client";
// src/features/business/components/invoice/InvoiceForm.tsx
// Edit form for an existing DRAFT invoice. Owns field state and mirrors changes via
// `onChange` for the live preview; the parent owns submission.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { AdminField } from "@/features/admin/components/ui/AdminField";
import { AdminInput } from "@/features/admin/components/ui/AdminInput";
import { AdminTextarea } from "@/features/admin/components/ui/AdminTextarea";
import { ADMIN_INPUT_CLS, ADMIN_LABEL_CLS } from "@/features/admin/components/ui/field-classes";
import { FieldError } from "@/features/admin/components/ui/FieldError";
import { StickyActionBar } from "@/features/admin/components/ui/StickyActionBar";
import { useUnsavedChangesWarning } from "@/features/admin/hooks/use-unsaved-changes-warning";
import {
  checkContactFields,
  focusFirstInvalid,
  type ContactFieldErrors,
} from "@/features/admin/lib/contact-fields";
import { AlreadyPaidField } from "@/features/business/components/invoice/AlreadyPaidField";
import { LineItemsEditor } from "@/features/business/components/invoice/LineItemsEditor";
import {
  alreadyPaidAmount,
  type AlreadyPaidState,
} from "@/features/business/lib/already-paid-input";
import {
  balanceDue,
  calcInvoiceTotals,
  formatNZD,
  goldCardLineLabel,
  isValidLineItem,
  UNSUCCESSFUL_LINE_LABEL,
} from "@/features/business/lib/business";
import type { LineItem } from "@/features/business/types/business";
import {
  ContactNameInput,
  useGoogleContacts,
} from "@/features/contacts/components/ContactNameInput";
import { EmailInput } from "@/shared/components/EmailInput";
import { PhoneInput } from "@/shared/components/PhoneInput";
import { cn } from "@/shared/lib/cn";
import { displayNZPhone } from "@/shared/lib/normalise-phone";
import { addDaysToDateKey } from "@/shared/lib/timezone-utils";
import type React from "react";
import { useState } from "react";

/** The editable invoice fields this form owns. */
export interface InvoiceFormData {
  clientName: string;
  clientEmail: string;
  /** Mobile as typed; an invoice needs this or the email. */
  clientPhone: string;
  /** ISO YYYY-MM-DD. */
  issueDate: string;
  /** ISO YYYY-MM-DD. */
  dueDate: string;
  /** ISO YYYY-MM-DD the quote holds until; "" on an invoice. */
  quoteValidUntil: string;
  lineItems: LineItem[];
  notes: string;
  /** Money handed over before the invoice went out; recorded in income on save. */
  alreadyPaid: AlreadyPaidState;
}

/** Read-only discount snapshot preserved from invoice creation, shown in totals. */
export interface PreservedDiscounts {
  promoTitle?: string | null;
  promoDiscount?: number;
  /** The hours and rates printed under the promo row, or null when there's no single rate. */
  promoNote?: string | null;
  unsuccessfulDiscount?: number;
  /** What couldn't be fixed and the labour it came off, printed under the discount row. */
  unsuccessfulNote?: string | null;
  goldCardDiscount?: number;
  /** Gold Card share off labour (0.1 = 10%); the invoice's own, never today's rate. */
  goldCardPercent?: number | null;
}

/** Props for {@link InvoiceForm}. */
interface InvoiceFormProps {
  /** Initial field values (the invoice being edited). */
  initial: InvoiceFormData;
  /** Discounts carried from creation - displayed in totals, not editable here. */
  preservedDiscounts?: PreservedDiscounts;
  /** Warning under the discount rows, e.g. when edits have outdated them. */
  discountNote?: string | null;
  /** Live GST-registration flag (drives the "Includes GST" total line). */
  gstRegistered: boolean;
  /** Payment terms in days - changing the issue date re-derives the due date. */
  paymentTermsDays: number;
  /** True for a quote: Valid until replaces Due date, and nothing can be marked paid. */
  isQuote?: boolean;
  /** Submit button label. */
  submitLabel: string;
  /** Whether a submit is in flight. */
  busy?: boolean;
  /** Submit handler; receives the validated form data. */
  onSubmit: (data: InvoiceFormData) => void;
  /** Called on every field change so the parent can mirror a live preview. */
  onChange?: (data: InvoiceFormData) => void;
  /** Optional block above the line items (the AI box), given the form data and a patcher. */
  renderAssist?: (
    form: InvoiceFormData,
    apply: (patch: Partial<InvoiceFormData>) => void,
  ) => React.ReactNode;
}

/** DOM ids of the client fields, for focusing the first bad one. */
const FIELD_IDS = {
  name: "invoice-client-name",
  email: "invoice-client-email",
  phone: "invoice-client-phone",
};
/** DOM ids of the other labelled fields. */
const OTHER_IDS = {
  issue: "invoice-issue-date",
  due: "invoice-due-date",
  validUntil: "invoice-valid-until",
  notes: "invoice-notes",
};

/**
 * Adds `days` to a YYYY-MM-DD date on the string alone, since a local midnight read
 * back through toISOString lands a day early in NZ.
 * @param iso - Base date (YYYY-MM-DD).
 * @param days - Days to add.
 * @returns The shifted date, or the input unchanged when it isn't a full date.
 */
function addDaysISO(iso: string, days: number): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? addDaysToDateKey(iso, days) : iso;
}

/**
 * Edit form for an invoice's client/dates/line-items/notes.
 * @param props - Component props.
 * @param props.initial - Initial field values.
 * @param props.preservedDiscounts - Read-only discount snapshot for totals.
 * @param props.discountNote - Warning shown under the discount rows.
 * @param props.gstRegistered - Live GST-registration flag.
 * @param props.paymentTermsDays - Net terms; re-derives due date on issue change.
 * @param props.isQuote - Whether the draft is a quote (Valid until, no Already paid).
 * @param props.submitLabel - Submit button label.
 * @param props.busy - Whether a submit is in flight.
 * @param props.onSubmit - Submit handler receiving the validated data.
 * @param props.onChange - Change handler for mirroring a live preview.
 * @param props.renderAssist - Optional block rendered above the line items.
 * @returns The form element.
 */
export function InvoiceForm({
  initial,
  preservedDiscounts,
  discountNote,
  gstRegistered,
  paymentTermsDays,
  isQuote = false,
  submitLabel,
  busy = false,
  onSubmit,
  onChange,
  renderAssist,
}: InvoiceFormProps): React.ReactElement {
  const [form, setForm] = useState<InvoiceFormData>(initial);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ContactFieldErrors>({});
  const contacts = useGoogleContacts();
  // Saving routes away client-side without beforeunload, so this guards only unsaved edits.
  useUnsavedChangesWarning(JSON.stringify(form) !== JSON.stringify(initial));

  /**
   * Merges a patch into the form and notifies the parent for the live preview.
   * @param patch - Fields to change.
   */
  function update(patch: Partial<InvoiceFormData>): void {
    const next = { ...form, ...patch };
    setForm(next);
    onChange?.(next);
  }

  const promoDiscount = preservedDiscounts?.promoDiscount ?? 0;
  const goldCardDiscount = preservedDiscounts?.goldCardDiscount ?? 0;
  const unsuccessfulDiscount = preservedDiscounts?.unsuccessfulDiscount ?? 0;
  const totals = calcInvoiceTotals(
    form.lineItems,
    promoDiscount + goldCardDiscount + unsuccessfulDiscount,
    gstRegistered,
  );
  const paid = alreadyPaidAmount(form.alreadyPaid);

  /**
   * Validates the form and hands off to the parent on success.
   */
  function submit(): void {
    // The email can go blank only when a mobile takes its place.
    const found = checkContactFields(
      { name: form.clientName, email: form.clientEmail, phone: form.clientPhone },
      { emailRequired: !form.clientPhone.trim() },
    );
    if (found.email && !form.clientEmail.trim()) found.email = "Enter an email or a mobile number.";
    setFieldErrors(found);
    if (focusFirstInvalid(found, FIELD_IDS)) {
      setError(null);
      return;
    }
    if (form.lineItems.length === 0) {
      setError("Add at least one line item.");
      return;
    }
    if (!form.lineItems.every(isValidLineItem)) {
      setError("Every line item needs a description and numeric qty/price.");
      return;
    }
    if (totals.subtotal <= 0) {
      setError(`The ${isQuote ? "quote" : "invoice"} total must be greater than zero.`);
      return;
    }
    if (isQuote && !form.quoteValidUntil) {
      setError("Enter the date the quote is valid until.");
      return;
    }
    if (form.alreadyPaid.amount.trim() && paid === 0) {
      setError("Enter the amount already paid as a number, or clear it.");
      return;
    }
    if (paid > totals.total) {
      setError("The amount already paid is more than the invoice total.");
      return;
    }
    setError(null);
    onSubmit(form);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="space-y-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminField label="Client name" htmlFor={FIELD_IDS.name}>
          <ContactNameInput
            id={FIELD_IDS.name}
            value={form.clientName}
            onChange={(clientName) => {
              update({ clientName });
              setFieldErrors((prev) => ({ ...prev, name: undefined }));
            }}
            contacts={contacts}
            // A picked contact brings their email too, unless one is already typed.
            // One update: update() spreads the render's form, so two in a row lose the first.
            onPick={(c) => {
              const fillEmail = !!c.email && !form.clientEmail.trim();
              const fillPhone = !!c.phone && !form.clientPhone.trim();
              update({
                clientName: c.name || c.email,
                ...(fillEmail && { clientEmail: c.email }),
                ...(fillPhone && { clientPhone: displayNZPhone(c.phone) }),
              });
              setFieldErrors((prev) => ({
                ...prev,
                name: undefined,
                ...((fillEmail || fillPhone) && { email: undefined }),
                ...(fillPhone && { phone: undefined }),
              }));
            }}
            disabled={busy}
            invalid={fieldErrors.name ? true : undefined}
            describedBy={fieldErrors.name ? `${FIELD_IDS.name}-error` : undefined}
            className={cn(ADMIN_INPUT_CLS, fieldErrors.name && "border-coquelicot-500/60")}
          />
          <FieldError id={`${FIELD_IDS.name}-error`} message={fieldErrors.name} />
        </AdminField>
        <AdminField label="Client email" htmlFor={FIELD_IDS.email}>
          <EmailInput
            id={FIELD_IDS.email}
            value={form.clientEmail}
            onChange={(v) => {
              update({ clientEmail: v });
              setFieldErrors((prev) => ({ ...prev, email: undefined }));
            }}
            error={fieldErrors.email}
            maxLength={320}
            autoComplete="off"
            disabled={busy}
            className={ADMIN_INPUT_CLS}
          />
        </AdminField>
        <AdminField label="Client mobile" htmlFor={FIELD_IDS.phone} optional>
          <PhoneInput
            id={FIELD_IDS.phone}
            value={form.clientPhone}
            onChange={(v) => {
              update({ clientPhone: v });
              // A mobile also lifts the "Enter an email" error.
              setFieldErrors((prev) => ({ ...prev, phone: undefined, email: undefined }));
            }}
            error={fieldErrors.phone ?? null}
            autoComplete="off"
            disabled={busy}
            className={ADMIN_INPUT_CLS}
          />
        </AdminField>
        <AdminField label="Issue date" htmlFor={OTHER_IDS.issue}>
          <AdminInput
            id={OTHER_IDS.issue}
            type="date"
            value={form.issueDate}
            onChange={(e) =>
              // Re-derive the due date off the net terms; still overridable.
              update({
                issueDate: e.target.value,
                dueDate: addDaysISO(e.target.value, paymentTermsDays),
              })
            }
            disabled={busy}
          />
        </AdminField>
        {isQuote ? (
          <AdminField label="Valid until" htmlFor={OTHER_IDS.validUntil}>
            <AdminInput
              id={OTHER_IDS.validUntil}
              type="date"
              value={form.quoteValidUntil}
              onChange={(e) => update({ quoteValidUntil: e.target.value })}
              disabled={busy}
            />
          </AdminField>
        ) : (
          <AdminField label="Due date" htmlFor={OTHER_IDS.due}>
            <AdminInput
              id={OTHER_IDS.due}
              type="date"
              value={form.dueDate}
              onChange={(e) => update({ dueDate: e.target.value })}
              disabled={busy}
            />
          </AdminField>
        )}
      </div>

      {renderAssist?.(form, (patch) => {
        update(patch);
        setError(null);
      })}

      <div>
        <span className={ADMIN_LABEL_CLS}>Line items</span>
        <LineItemsEditor
          items={form.lineItems}
          onChange={(lineItems) => update({ lineItems })}
          disabled={busy}
        />
      </div>

      <AdminField label="Notes" htmlFor={OTHER_IDS.notes}>
        <AdminTextarea
          id={OTHER_IDS.notes}
          rows={3}
          value={form.notes}
          onChange={(e) => update({ notes: e.target.value })}
          disabled={busy}
          placeholder="Optional note shown on the invoice."
        />
      </AdminField>

      {/* A quote takes no money until it's converted to an invoice. */}
      {!isQuote && (
        <AlreadyPaidField
          value={form.alreadyPaid}
          onChange={(alreadyPaid) => update({ alreadyPaid })}
          total={totals.total}
          disabled={busy}
          inputClassName={ADMIN_INPUT_CLS}
          labelClassName={ADMIN_LABEL_CLS}
          coversNote="Nothing left owing. Mark the invoice paid once it's sent."
        />
      )}

      {/* Totals - recomputed live; the server recomputes the same way on save. */}
      <div className="ml-auto w-full max-w-xs space-y-1 text-sm sm:w-3/5">
        <div className="flex justify-between gap-3">
          <span className="text-admin-muted">Subtotal</span>
          <span className="font-medium text-admin-text">{formatNZD(totals.subtotal)}</span>
        </div>
        {promoDiscount > 0 && (
          <div className="flex justify-between gap-3 text-amber-700">
            <span>
              Promo{preservedDiscounts?.promoTitle ? `: ${preservedDiscounts.promoTitle}` : ""}
            </span>
            <span>-{formatNZD(promoDiscount)}</span>
          </div>
        )}
        {promoDiscount > 0 && preservedDiscounts?.promoNote && (
          <p className="text-xs text-amber-700">{preservedDiscounts.promoNote}</p>
        )}
        {goldCardDiscount > 0 && (
          <div className="flex justify-between gap-3 text-amber-700">
            <span>{goldCardLineLabel(preservedDiscounts?.goldCardPercent)}</span>
            <span>-{formatNZD(goldCardDiscount)}</span>
          </div>
        )}
        {unsuccessfulDiscount > 0 && (
          <div className="flex justify-between gap-3 text-amber-700">
            <span>{UNSUCCESSFUL_LINE_LABEL}</span>
            <span>-{formatNZD(unsuccessfulDiscount)}</span>
          </div>
        )}
        {unsuccessfulDiscount > 0 && preservedDiscounts?.unsuccessfulNote && (
          <p className="text-xs text-amber-700">{preservedDiscounts.unsuccessfulNote}</p>
        )}
        {discountNote && <p className="text-sm text-amber-700">{discountNote}</p>}
        {totals.gstAmount > 0 && (
          <div className="flex justify-between gap-3">
            <span className="text-admin-muted">Includes GST</span>
            <span className="font-medium text-admin-text">{formatNZD(totals.gstAmount)}</span>
          </div>
        )}
        <div className="flex justify-between gap-3 border-t border-admin-border pt-1">
          <span className="font-semibold text-admin-text">Total</span>
          <span className="font-semibold text-russian-violet">{formatNZD(totals.total)}</span>
        </div>
        {paid > 0 && (
          <>
            <div className="flex justify-between gap-3">
              <span className="text-admin-muted">Already paid</span>
              <span className="font-medium text-admin-text">-{formatNZD(paid)}</span>
            </div>
            <div className="flex justify-between gap-3 border-t border-admin-border pt-1">
              <span className="font-semibold text-admin-text">Balance due</span>
              <span className="font-semibold text-russian-violet">
                {formatNZD(balanceDue({ total: totals.total, alreadyPaid: paid }))}
              </span>
            </div>
          </>
        )}
      </div>

      {error && (
        <p className="rounded-lg border border-coquelicot-200 bg-coquelicot-100 px-4 py-3 text-sm text-coquelicot-800">
          {error}
        </p>
      )}

      <StickyActionBar variant="page">
        <AdminButton type="submit" busy={busy}>
          {submitLabel}
        </AdminButton>
      </StickyActionBar>
    </form>
  );
}
