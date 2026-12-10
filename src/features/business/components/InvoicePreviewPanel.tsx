"use client";
// src/features/business/components/InvoicePreviewPanel.tsx
// Live A4-styled invoice preview; the layout must match the generated PDF.

import {
  balanceDue,
  calcInvoiceTotals,
  dueTermsLine,
  formatNZD,
  goldCardLineLabel,
  lineItemPriceLabel,
  lineItemQtyLabel,
  promoLineLabel,
  quoteAcceptLine,
  quoteCalloutLines,
  UNSUCCESSFUL_LINE_LABEL,
} from "@/features/business/lib/business";
import { quoteExpiredLine } from "@/features/business/lib/business-format";
import { isQuoteExpired } from "@/features/business/lib/invoice-status";
import { bankCode, bankParticulars } from "@/features/business/lib/payment-fields";
import type { LineItem } from "@/features/business/types/business";
import { cn } from "@/shared/lib/cn";
import { formatDateShort } from "@/shared/lib/date-format";
import { displayNZPhone } from "@/shared/lib/normalise-phone";
import type { IdentitySettings } from "@/shared/lib/settings/types";
import Image from "next/image";
import type React from "react";
import { memo } from "react";

interface Props {
  /** Live business identity (name, contact, bank account, GST#, payment terms). */
  identity: IdentitySettings;
  /** Invoice number to display. Use "DRAFT" for unsaved invoices. */
  number: string;
  clientName: string;
  clientEmail: string;
  /** Mobile, printed under the name in place of a blank email. */
  clientPhone?: string | null;
  /** ISO YYYY-MM-DD. */
  issueDate: string;
  /** ISO YYYY-MM-DD. */
  dueDate: string;
  /** NZ date the work was done (YYYY-MM-DD), printed as "Work done"; null hides the row. */
  jobDate?: string | null;
  /** Number of the voided invoice this one replaces, printed under the number. */
  replacesNumber?: string | null;
  lineItems: LineItem[];
  notes: string;
  promoTitle: string | null;
  /** Dollar amount; rendered when > 0. */
  promoDiscount: number;
  /** The hours and rates under the promo row ("1 hr 55 min at $65/hr instead of $100/hr"). */
  promoNote?: string | null;
  /** Gold Card dollars off labour; rendered when > 0. */
  goldCardDiscount?: number;
  /** Gold Card share off labour (0.1 = 10%), for the line's wording. */
  goldCardPercent?: number | null;
  /** Half-price labour discount when operator ticked unsuccessful; rendered when > 0. */
  unsuccessfulDiscount?: number;
  /** What couldn't be fixed and the labour it came off, printed under the discount row. */
  unsuccessfulNote?: string | null;
  /** Live GST-registration flag; controls the "Includes GST" line so the preview matches the saved invoice. */
  gstRegistered?: boolean;
  /** Money handed over before the invoice went out; adds Already paid and Balance due when > 0. */
  alreadyPaid?: number;
  /** A quote: QUOTE title, no due date, and the accept call-out in place of the bank one. */
  isQuote?: boolean;
  /** A saved quote's validity end (ISO); null for the calculator, which sets none. */
  quoteValidUntil?: string | null;
}

/**
 * Live A4-styled invoice preview matching the generated PDF layout.
 * @param props - Component props.
 * @param props.identity - Live business identity for the header/payment/footer.
 * @param props.number - Invoice number to display ("DRAFT" for unsaved).
 * @param props.clientName - Client name shown on the invoice header.
 * @param props.clientEmail - Client email shown on the invoice header.
 * @param props.clientPhone - Client mobile, shown when there's no email.
 * @param props.issueDate - ISO YYYY-MM-DD issue date.
 * @param props.dueDate - ISO YYYY-MM-DD due date.
 * @param props.jobDate - NZ date the work was done, or null to hide the "Work done" row.
 * @param props.replacesNumber - Voided invoice this one replaces, or null.
 * @param props.lineItems - Line items to render.
 * @param props.notes - Footer notes text.
 * @param props.promoTitle - Promo title (when discount > 0).
 * @param props.promoDiscount - Promo discount in dollars; renders the line when > 0.
 * @param props.promoNote - The hours and rates printed under the promo line, or null for none.
 * @param props.goldCardDiscount - Gold Card discount in dollars; renders the line when > 0.
 * @param props.goldCardPercent - Gold Card share off labour, printed in the line's label.
 * @param props.unsuccessfulDiscount - Half-price labour discount; renders the line when > 0.
 * @param props.unsuccessfulNote - What couldn't be fixed, printed under the discount line.
 * @param props.gstRegistered - Live GST-registration flag; controls the "Includes GST" line.
 * @param props.alreadyPaid - Amount already paid; renders Already paid and Balance due when > 0.
 * @param props.isQuote - Render as a quote, as the PDF draws one.
 * @param props.quoteValidUntil - Quote validity end, or null when none is set.
 * @returns Invoice preview element.
 */
function InvoicePreviewPanelImpl({
  identity,
  number,
  clientName,
  clientEmail,
  clientPhone = null,
  issueDate,
  dueDate,
  jobDate = null,
  replacesNumber = null,
  lineItems,
  notes,
  promoTitle,
  promoDiscount,
  promoNote = null,
  goldCardDiscount = 0,
  goldCardPercent = null,
  unsuccessfulDiscount = 0,
  unsuccessfulNote = null,
  gstRegistered,
  alreadyPaid = 0,
  isQuote = false,
  quoteValidUntil = null,
}: Props): React.ReactElement {
  const totals = calcInvoiceTotals(
    lineItems,
    promoDiscount + goldCardDiscount + unsuccessfulDiscount,
    gstRegistered,
  );
  const showPromoLine = promoDiscount > 0;
  const showUnsuccessfulLine = unsuccessfulDiscount > 0;
  const quoteLines = quoteCalloutLines(lineItems, quoteValidUntil);
  const quoteExpired = isQuote && isQuoteExpired(quoteValidUntil);
  // The calculator's "DRAFT" is a placeholder, not a number to print or pay against.
  const realNumber = number === "DRAFT" ? "" : number;
  return (
    // Only this frame is admin chrome; the body keeps its own palette and Helvetica, whose
    // letters are as wide as the Arimo the PDF embeds, so lines wrap the same.
    <div
      className={cn(
        "overflow-hidden rounded-lg border border-admin-border bg-admin-surface",
        // Pinned on lg+ and no taller than the screen above the save bar, so the header, lines
        // and totals stay in view while the form scrolls; the bank box and footer scroll inside.
        // 12rem = the 4.5rem pin offset + the save bar, its gap and the page's bottom padding.
        "lg:sticky lg:top-18 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto",
        // Print: defeat sticky + scroll so the browser captures the full invoice.
        "print:static print:max-h-none print:overflow-visible print:rounded-none print:border-0",
      )}
    >
      {/* The A4 sheet: its footer sits at the foot of the page, as on the PDF. */}
      <div className="flex flex-col px-5 pt-6 pb-6 font-[Helvetica,Arial,sans-serif] sm:px-10 sm:pt-10 sm:pb-10 lg:aspect-210/297 print:aspect-auto">
        {/* Header row: chip + wordmark on the left, INVOICE block on the right. */}
        <div className="mb-8 flex items-start justify-between gap-4">
          <Image
            src="/source/logo-wordmark.svg"
            alt="To the Point Tech"
            width={2000}
            height={674}
            className="h-12 w-auto sm:h-20"
            preload
          />
          <div className="text-right">
            <p className="text-xl leading-none font-extrabold text-russian-violet sm:text-2xl">
              {isQuote ? "QUOTE" : identity.gstNumber ? "TAX INVOICE" : "INVOICE"}
            </p>
            <p className="mt-2 font-mono text-sm text-slate-700">{realNumber || "TTP-XXXX-0000"}</p>
            {replacesNumber && (
              <p className="mt-1 text-[11px] text-slate-500">Replaces {replacesNumber}</p>
            )}
            {number === "DRAFT" && (
              <p className="mt-1 text-[11px] font-bold text-slate-400 uppercase">DRAFT</p>
            )}
            {quoteExpired && <p className="mt-1 text-[11px] font-bold text-red-700">EXPIRED</p>}
            {identity.gstNumber && (
              <p className="mt-1 text-[11px] text-slate-500">GST# {identity.gstNumber}</p>
            )}
          </div>
        </div>

        {/* Bill to (left) + dates (right). */}
        <div className="mb-6 flex items-start justify-between gap-6">
          {/* Long names and emails wrap inside their column, as the PDF fits them. */}
          <div className="min-w-0">
            <p className="mb-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
              Bill to
            </p>
            <p className="text-sm font-bold wrap-break-word text-slate-800">
              {clientName || "Client name"}
            </p>
            <p className="text-xs break-all text-slate-500">
              {clientEmail || displayNZPhone(clientPhone) || "client@email.com"}
            </p>
          </div>
          <div className="space-y-1 text-[11px]">
            {jobDate && !isQuote && (
              <p className="flex justify-between gap-4">
                <span className="text-slate-500">Work done:</span>
                <span className="font-bold text-slate-800">{formatDateShort(jobDate)}</span>
              </p>
            )}
            <p className="flex justify-between gap-4">
              <span className="text-slate-500">Issued:</span>
              <span className="font-bold text-slate-800">
                {issueDate ? formatDateShort(issueDate) : "-"}
              </span>
            </p>
            {/* A quote has no payment due date, and the calculator sets no validity date. */}
            {isQuote && quoteValidUntil && (
              <p className="flex justify-between gap-4">
                <span className="text-slate-500">Valid until:</span>
                <span className="font-bold text-slate-800">{formatDateShort(quoteValidUntil)}</span>
              </p>
            )}
            {!isQuote && (
              <p className="flex justify-between gap-4">
                <span className="text-slate-500">Due:</span>
                <span className="font-bold text-slate-800">
                  {dueDate ? formatDateShort(dueDate) : "-"}
                </span>
              </p>
            )}
          </div>
        </div>

        <div className="mb-0 h-px bg-slate-300" />

        {/* Line items table - no zebra striping (matches the PDF + Xero/QuickBooks).
            `table-fixed` enforces the <th> percentage widths so long descriptions
            wrap inside their cell instead of blowing out the column. At sm+ the
            widths mirror the PDF (Description 61% / Qty 15% / Price 11% / Total 13%);
            below sm those numeric columns widen so the right-aligned figures don't
            overflow their cell and collide on a narrow phone. */}
        <table className="mb-0 w-full table-fixed text-xs">
          <thead>
            <tr className="border-b-2 border-russian-violet text-slate-800">
              <th className="w-[40%] px-2 py-2 text-left font-bold sm:w-[61%]">Description</th>
              <th className="w-[16%] px-1 py-2 text-center font-bold sm:w-[15%] sm:px-2">Qty</th>
              <th className="w-[20%] px-1 py-2 text-center font-bold sm:w-[11%] sm:px-2">Price</th>
              <th className="w-[24%] px-1 py-2 text-center font-bold sm:w-[13%] sm:px-2">Total</th>
            </tr>
          </thead>
          <tbody>
            {lineItems.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-2 py-3 text-center text-xs text-slate-300 italic">
                  (no line items yet)
                </td>
              </tr>
            ) : (
              lineItems.map((item, idx) => (
                <tr
                  key={idx}
                  className={cn(
                    "border-b border-slate-100",
                    idx === lineItems.length - 1 && "border-b-0",
                  )}
                >
                  <td className="px-2 py-2 align-top wrap-break-word text-slate-700">
                    {item.description || (
                      <span className="text-slate-300 italic">(line description)</span>
                    )}
                  </td>
                  <td className="px-1 py-2 text-right align-top text-slate-700 sm:px-2">
                    {lineItemQtyLabel(item)}
                  </td>
                  <td className="px-1 py-2 text-right align-top whitespace-nowrap text-slate-700 sm:px-2">
                    {lineItemPriceLabel(item)}
                  </td>
                  <td className="px-1 py-2 text-right align-top font-bold whitespace-nowrap text-slate-700 sm:px-2">
                    {formatNZD(item.lineTotal)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="mb-4 h-px bg-slate-300" />

        {/* Totals (right-aligned). */}
        <div className="mb-6 ml-auto w-3/5 space-y-1 text-xs">
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Subtotal</span>
            <span className="whitespace-nowrap text-slate-700">{formatNZD(totals.subtotal)}</span>
          </div>
          {showPromoLine && (
            <div className="flex justify-between gap-3 text-amber-700">
              <span>{promoLineLabel(promoTitle)}</span>
              <span className="whitespace-nowrap">-{formatNZD(promoDiscount)}</span>
            </div>
          )}
          {showPromoLine && promoNote && <p className="text-[11px] text-amber-700">{promoNote}</p>}
          {goldCardDiscount > 0 && (
            <div className="flex justify-between gap-3 text-amber-700">
              <span>{goldCardLineLabel(goldCardPercent)}</span>
              <span className="whitespace-nowrap">-{formatNZD(goldCardDiscount)}</span>
            </div>
          )}
          {showUnsuccessfulLine && (
            <div className="flex justify-between gap-3 text-amber-700">
              <span>{UNSUCCESSFUL_LINE_LABEL}</span>
              <span className="whitespace-nowrap">-{formatNZD(unsuccessfulDiscount)}</span>
            </div>
          )}
          {showUnsuccessfulLine && unsuccessfulNote && (
            <p className="text-[11px] text-amber-700">{unsuccessfulNote}</p>
          )}
          {totals.gstAmount > 0 && (
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">Includes GST</span>
              <span className="whitespace-nowrap text-slate-700">
                {formatNZD(totals.gstAmount)}
              </span>
            </div>
          )}
          <div className="h-px bg-slate-300" />
          <div className="flex justify-between gap-3 text-sm font-extrabold text-russian-violet">
            <span>Total</span>
            <span className="whitespace-nowrap">{formatNZD(totals.total)}</span>
          </div>
          {alreadyPaid > 0 && (
            <>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500">Already paid</span>
                <span className="whitespace-nowrap text-slate-700">-{formatNZD(alreadyPaid)}</span>
              </div>
              <div className="h-px bg-slate-300" />
              <div className="flex justify-between gap-3 text-sm font-extrabold text-russian-violet">
                <span>Balance due</span>
                <span className="whitespace-nowrap">
                  {formatNZD(balanceDue({ total: totals.total, alreadyPaid }))}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Quote: the accept call-out, or the expired one, worded as the PDF's quote box. */}
        {quoteExpired && quoteValidUntil ? (
          <div className="mb-4 space-y-1 rounded-lg border border-slate-200 px-3 py-3 text-[11px]">
            <p className="text-xs font-bold text-russian-violet">This quote has expired</p>
            <p className="text-slate-700">{quoteExpiredLine(quoteValidUntil, identity.phone)}</p>
          </div>
        ) : isQuote ? (
          <div className="mb-4 space-y-1 rounded-lg border border-slate-200 px-3 py-3 text-[11px]">
            <p className="text-xs font-bold text-russian-violet">Accepting this quote</p>
            <p className="text-slate-700">{quoteAcceptLine(identity.phone)}</p>
            {quoteLines.estimate && <p className="text-slate-700">{quoteLines.estimate}</p>}
            <p className="text-slate-500">{quoteLines.terms}</p>
          </div>
        ) : (
          <div className="mb-4 space-y-1 rounded-lg border border-slate-200 px-3 py-3 text-[11px]">
            <p className="text-xs font-bold text-russian-violet">Bank transfer</p>
            <p className="text-slate-500">Payee: {identity.name}</p>
            <p className="font-semibold text-slate-700">Account: {identity.bankAccount}</p>
            <p className="font-semibold text-slate-700">
              Particulars: {clientName ? bankParticulars(clientName) : "[surname]"}
            </p>
            <p className="font-semibold text-slate-700">
              Code: {realNumber ? bankCode(realNumber) : "[invoice number]"}
            </p>
            <p className="text-slate-500">
              {dueDate && issueDate
                ? dueTermsLine(issueDate, dueDate)
                : `Due within ${identity.paymentTermsDays} days of issue.`}
            </p>
          </div>
        )}

        {notes && <p className="mb-6 text-[11px] whitespace-pre-line text-slate-500">{notes}</p>}

        {/* Sender contact footer. */}
        <div className="mt-auto border-t border-slate-200 pt-3 text-center text-[10px] wrap-break-word text-slate-500">
          {identity.email} · {identity.phone} · {identity.website} · {identity.location}
        </div>
      </div>
    </div>
  );
}

// Memoised so parent re-renders with identical props skip the preview.
export const InvoicePreviewPanel = memo(InvoicePreviewPanelImpl);
