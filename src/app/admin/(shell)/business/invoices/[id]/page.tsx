// src/app/admin/(shell)/business/invoices/[id]/page.tsx
// Invoice detail page: A4 preview (mirrors the PDF) left, context rail right. The preview
// paints from batch 1 while the rail streams from batch 2.

import { Card, CardHeader } from "@/features/admin/components/ui/Card";
import { InfoRow } from "@/features/admin/components/ui/InfoRow";
import { PageHeader } from "@/features/admin/components/ui/PageHeader";
import { StatusPill } from "@/features/admin/components/ui/StatusPill";
import { StickyRail } from "@/features/admin/components/ui/StickyRail";
import { InvoiceActions } from "@/features/business/components/invoice/InvoiceActions";
import { InvoiceStatusBadge } from "@/features/business/components/invoice/InvoiceStatusBadge";
import { InvoiceTimeline } from "@/features/business/components/invoice/InvoiceTimeline";
import {
  balanceDue,
  dueTermsLine,
  formatNZD,
  goldCardLineLabel,
  lineItemPriceLabel,
  lineItemQtyLabel,
  promoLineLabel,
  quoteAcceptLine,
  quoteCalloutLines,
  quoteExpiredLine,
  settledCallout,
  settlementRows,
  UNSUCCESSFUL_LINE_LABEL,
} from "@/features/business/lib/business";
import { findRecordedPayment } from "@/features/business/lib/invoice-payment-match";
import { invoiceRecipient } from "@/features/business/lib/invoice-recipient";
import { findLiveReplacement } from "@/features/business/lib/invoice-replacement.server";
import { invoiceShareUrl } from "@/features/business/lib/invoice-share";
import { isInvoiceOverdue, isQuoteExpired } from "@/features/business/lib/invoice-status";
import { bankCode, bankParticulars } from "@/features/business/lib/payment-fields";
import {
  jobWhollyFailed,
  reviewAskClockStart,
  reviewAskDueAt,
} from "@/features/reviews/lib/review-ask-rules";
import { requireAdminAuth } from "@/shared/lib/auth";
import { parseObjectId } from "@/shared/lib/body-parsers";
import { getIdentity } from "@/shared/lib/business-identity.server";
import { cn } from "@/shared/lib/cn";
import { formatDateShort } from "@/shared/lib/date-format";
import { displayNZPhone } from "@/shared/lib/normalise-phone";
import { prisma } from "@/shared/lib/prisma";
import { ServerTimer } from "@/shared/lib/server-timing";
import { getSettings } from "@/shared/lib/settings/get-settings";
import type { Invoice as PrismaInvoice } from "@prisma/client";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import type React from "react";
import { Suspense } from "react";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Invoice - Business",
  robots: { index: false, follow: false },
};

/** Trimmed income entry shown in the payment rail card. */
interface LinkedIncomeEntry {
  id: string;
  amount: number;
  date: Date;
  method: string;
}

/**
 * Placeholder shown while the context rail (batch 2) streams in.
 * @returns The skeleton element.
 */
function RailSkeleton(): React.ReactElement {
  return (
    <div className="space-y-4" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="h-32 animate-pulse rounded-xl border border-admin-border bg-admin-surface shadow-sm"
        />
      ))}
    </div>
  );
}

/**
 * Streamed context rail: loads the linked booking and contact (batch 2) and renders the cards.
 * @param props - Component props.
 * @param props.invoice - The invoice (batch 1).
 * @param props.incomeEntries - Income entries linked to the invoice (batch 1).
 * @returns The rail element.
 */
async function InvoiceRail({
  invoice,
  incomeEntries,
}: {
  invoice: PrismaInvoice;
  incomeEntries: LinkedIncomeEntry[];
}): Promise<React.ReactElement> {
  const timer = new ServerTimer();
  const [booking, contact] = await timer.measure("rail", () =>
    Promise.all([
      invoice.bookingId
        ? prisma.booking
            .findUnique({
              where: { id: invoice.bookingId },
              select: { id: true, name: true, startAt: true },
            })
            .catch(() => null)
        : Promise.resolve(null),
      invoice.contactId
        ? prisma.contact
            .findFirst({
              where: { id: invoice.contactId, deletedAt: null },
              select: { id: true, name: true, email: true, phone: true, company: true },
            })
            .catch(() => null)
        : Promise.resolve(null),
    ]),
  );
  timer.log("invoice-detail-rail");

  const recipient = invoiceRecipient(invoice.clientName, contact);
  const overdue = isInvoiceOverdue(invoice);
  // Due date of a review ask still to come; none for quotes, unpaid or wholly failed jobs,
  // or with automatic asks off.
  const { reviews, pricing } = await getSettings();
  const askClock = reviewAskClockStart(invoice);
  const askDueAt =
    reviews.reviewAskEnabled &&
    !invoice.isQuote &&
    invoice.status !== "VOIDED" &&
    !jobWhollyFailed(invoice, pricing.unsuccessfulWorkFactor) &&
    !invoice.reviewAskOutcome &&
    askClock
      ? reviewAskDueAt(askClock, reviews.reviewAskDelayDays)
      : null;
  const isPaid = invoice.status === "PAID";
  const isVoided = invoice.status === "VOIDED";

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Timeline" />
        <InvoiceTimeline
          status={invoice.status}
          createdAt={invoice.createdAt}
          sentAt={invoice.sentAt}
          resentAt={invoice.resentAt}
          clientEmail={invoice.clientEmail}
          resentFromEmail={invoice.resentFromEmail}
          reviewLinkSentAt={invoice.reviewLinkSentAt}
          reviewAskOutcome={invoice.reviewAskOutcome}
          reviewAskNote={invoice.reviewAskNote}
          reviewAskDecidedAt={invoice.reviewAskDecidedAt}
          reviewAskDueAt={askDueAt}
          paidAt={invoice.paidAt}
          paymentMethod={invoice.paymentMethod}
          paymentReference={invoice.paymentReference}
          voidedAt={invoice.voidedAt}
          reminderLastSentAt={invoice.reminderLastSentAt}
          reminderCount={invoice.reminderCount}
          apologySentAt={invoice.apologySentAt}
        />
      </Card>

      <Card>
        <CardHeader title="Payment" />
        {isPaid ? (
          <dl className="space-y-1 text-sm">
            <InfoRow label="Paid">
              {invoice.paidAt ? (
                formatDateShort(invoice.paidAt)
              ) : (
                <span className="text-admin-faint">date not recorded</span>
              )}
            </InfoRow>
            {invoice.paymentMethod && <InfoRow label="Method">{invoice.paymentMethod}</InfoRow>}
            {invoice.paymentReference && (
              <InfoRow label="Reference">{invoice.paymentReference}</InfoRow>
            )}
            {invoice.alreadyPaid != null && invoice.alreadyPaid > 0 && (
              <InfoRow label="Already paid">
                {formatNZD(invoice.alreadyPaid)}
                {invoice.alreadyPaidMethod ? ` (${invoice.alreadyPaidMethod})` : ""}
              </InfoRow>
            )}
          </dl>
        ) : isVoided ? (
          <p className="text-sm text-admin-muted">Voided - no payment due.</p>
        ) : invoice.isQuote ? (
          <div className="space-y-1 text-sm">
            <p className="text-admin-muted">Quote - nothing is due until it's converted.</p>
            {invoice.quoteValidUntil && (
              <dl>
                <InfoRow label="Valid until">{formatDateShort(invoice.quoteValidUntil)}</InfoRow>
              </dl>
            )}
          </div>
        ) : (
          <dl className="space-y-1 text-sm">
            {invoice.alreadyPaid != null && invoice.alreadyPaid > 0 && (
              <InfoRow label="Already paid">
                {formatNZD(invoice.alreadyPaid)}
                {invoice.alreadyPaidMethod ? ` (${invoice.alreadyPaidMethod})` : ""}
              </InfoRow>
            )}
            <InfoRow label="Amount due">{formatNZD(balanceDue(invoice))}</InfoRow>
            <InfoRow label="Due">{formatDateShort(invoice.dueDate)}</InfoRow>
            {overdue && (
              <div className="pt-1">
                <StatusPill tone="critical">OVERDUE</StatusPill>
              </div>
            )}
          </dl>
        )}

        {incomeEntries.length > 0 && (
          <div className="mt-3 border-t border-admin-border pt-3">
            <p className="mb-1 text-sm font-semibold text-admin-muted uppercase">Linked income</p>
            {incomeEntries.map((e) => (
              <div key={e.id} className="flex justify-between gap-3 text-sm">
                <span className="text-admin-text-secondary">
                  {formatDateShort(e.date)} · {e.method}
                </span>
                <span className="font-medium text-admin-text">{formatNZD(e.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Linked records" />
        <dl className="space-y-2 text-sm">
          <InfoRow label="Booking">
            {booking ? (
              <>
                {booking.name}
                <span className="block text-sm font-normal text-admin-muted">
                  {formatDateShort(booking.startAt)} · #{booking.id.slice(-6)}
                </span>
              </>
            ) : (
              <span className="text-admin-faint">None</span>
            )}
          </InfoRow>
          <InfoRow label="Contact">
            {contact ? (
              <Link
                href={`/admin/contacts/${contact.id}`}
                className="text-blue-500 hover:text-blue-700"
              >
                {contact.name}
                {contact.company && (
                  <span className="block text-sm font-normal text-admin-muted">
                    {contact.company}
                  </span>
                )}
                <span className="block text-sm font-normal text-admin-muted">
                  {contact.email || contact.phone || "no details"}
                </span>
              </Link>
            ) : (
              <span className="text-admin-faint">Not linked</span>
            )}
          </InfoRow>
          {contact && (
            <InfoRow label="Addressed to">
              {recipient.toCompany ? `Company, attn ${recipient.attention}` : "Person"}
            </InfoRow>
          )}
          <InfoRow label="Calendar">
            {invoice.calendarEventId ? (
              // calendarEventIds is only filled for merged jobs.
              invoice.calendarEventIds.length > 1 ? (
                `Linked (${invoice.calendarEventIds.length} events billed together)`
              ) : (
                "Linked"
              )
            ) : (
              <span className="text-admin-faint">None</span>
            )}
          </InfoRow>
          {/* The link every email and text about this invoice carries; only its code is shown. */}
          <InfoRow label="Customer link">
            {invoice.shareToken ? (
              <a
                href={invoiceShareUrl(invoice.shareToken, invoice.isQuote)}
                target="_blank"
                rel="noreferrer"
                className="text-blue-500 hover:text-blue-700"
              >
                {invoice.shareToken} ↗
              </a>
            ) : (
              <span className="text-admin-faint">Made when it's first sent</span>
            )}
          </InfoRow>
          <InfoRow label="Drive PDF">
            {invoice.driveWebUrl ? (
              <a
                href={invoice.driveWebUrl}
                target="_blank"
                rel="noreferrer"
                className="text-blue-500 hover:text-blue-700"
              >
                View ↗
              </a>
            ) : (
              <span className="text-admin-faint">Not synced</span>
            )}
          </InfoRow>
        </dl>
      </Card>
    </div>
  );
}

/**
 * Detail page for a single saved invoice.
 * @param props - Page props.
 * @param props.params - Route params containing the invoice ID.
 * @param props.searchParams - Query params; `send=1` auto-opens the send preview.
 * @returns Invoice detail page element.
 */
export default async function InvoiceViewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ send?: string }>;
}): Promise<React.ReactElement> {
  // A malformed id would make Prisma throw (a 500) instead of a 404.
  const id = parseObjectId((await params).id);
  // `?send=1` (from the calculator's "Save & send") opens the send preview on mount.
  const { send } = await searchParams;
  await requireAdminAuth();
  if (!id) notFound();
  const timer = new ServerTimer();

  // Batch 1: invoice, identity and linked income, all keyed on the route id, in parallel.
  const [invoice, identity, incomeEntries] = await timer.measure("batch1", () =>
    Promise.all([
      prisma.invoice.findUnique({ where: { id } }),
      getIdentity(),
      prisma.incomeEntry.findMany({
        where: { invoiceId: id },
        select: { id: true, amount: true, date: true, method: true },
        orderBy: { date: "desc" },
      }),
    ]),
  );
  timer.log("invoice-detail-batch1");
  if (!invoice) notFound();

  const linkedIncome = {
    count: incomeEntries.length,
    total: incomeEntries.reduce((sum, e) => sum + e.amount, 0),
  };

  // Cashbook sheet income never reaches the invoice, so a SENT row may already be paid.
  const recordedPayment =
    invoice.status === "SENT" && !invoice.isQuote ? await findRecordedPayment(invoice) : null;
  // A paid or voided invoice asks for nothing, so its box says so instead of the bank details.
  const replacedBy = invoice.status === "VOIDED" ? await findLiveReplacement(invoice.number) : null;
  const settled = settledCallout(invoice, replacedBy?.number ?? null);
  const quoteLines = quoteCalloutLines(invoice.lineItems, invoice.quoteValidUntil);
  const quoteExpired = invoice.isQuote && isQuoteExpired(invoice.quoteValidUntil);

  return (
    <div>
      {recordedPayment && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-admin-text">
          <p className="font-semibold text-amber-800">
            {recordedPayment.strength === "possible"
              ? "This invoice may have been paid."
              : "This invoice looks like it has been paid."}
          </p>
          <p className="mt-1">
            {recordedPayment.strength === "linked"
              ? "A linked income entry exists, but the invoice is still marked SENT."
              : recordedPayment.strength === "likely"
                ? "An income entry matches this invoice's customer and total, but nothing is recorded against the invoice."
                : `An income entry from "${recordedPayment.customer}" matches the amount owing and shares a name with this client. Check it's their payment.`}{" "}
            {formatNZD(recordedPayment.amount)} on {formatDateShort(recordedPayment.date)} via{" "}
            {recordedPayment.method}. Reminders are paused until it's recorded - use Record payment
            above
            {recordedPayment.strength !== "linked" && " (it links that entry, no second one)"}, or
            ignore this if it's a different job.
          </p>
        </div>
      )}

      <PageHeader
        breadcrumbs={[
          { label: "Invoices", href: "/admin/business/invoices" },
          { label: invoice.number },
        ]}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="font-mono">{invoice.number}</span>
            <InvoiceStatusBadge invoice={invoice} />
          </span>
        }
        actions={
          // Converting a quote renumbers it, so the key remounts the actions with the
          // invoice's DRAFT status and email copy instead of the quote's sent state.
          <InvoiceActions
            key={invoice.number}
            driveWebUrl={invoice.driveWebUrl}
            invoiceId={invoice.id}
            invoiceNumber={invoice.number}
            clientName={invoice.clientName}
            clientEmail={invoice.clientEmail}
            clientPhone={displayNZPhone(invoice.clientPhone)}
            status={invoice.status}
            balance={balanceDue(invoice)}
            hasPaymentIncome={incomeEntries.some((e) => e.id !== invoice.alreadyPaidIncomeId)}
            notes={invoice.notes}
            sentAt={invoice.sentAt?.toISOString() ?? null}
            paidAt={invoice.paidAt?.toISOString() ?? null}
            linkedIncome={linkedIncome}
            // Only a draft opens it: a sent one reopened from history must not offer to send again.
            autoOpenSend={send === "1" && invoice.status === "DRAFT"}
            isOverdue={isInvoiceOverdue(invoice)}
            reminderCount={invoice.reminderCount}
            reminderLastSentAt={invoice.reminderLastSentAt?.toISOString() ?? null}
            apologySentAt={invoice.apologySentAt?.toISOString() ?? null}
            likelyIncome={
              recordedPayment && recordedPayment.strength !== "linked"
                ? {
                    id: recordedPayment.entryId,
                    amount: recordedPayment.amount,
                    date: recordedPayment.date.toISOString(),
                    method: recordedPayment.method,
                    customer: recordedPayment.customer,
                  }
                : null
            }
            isQuote={invoice.isQuote === true}
            replacedBy={replacedBy}
          />
        }
      />

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-6">
        {/* Left: A4 preview - mirrors the trimmed PDF layout (one of three
            hand-synced renderers; keep the markup in step with the PDF). */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8 print:border-0 print:shadow-none">
          {/* Header row: wordmark (left), INVOICE block (right). */}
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
                {invoice.isQuote ? "QUOTE" : identity.gstNumber ? "TAX INVOICE" : "INVOICE"}
              </p>
              <p className="mt-2 font-mono text-sm font-semibold text-slate-700">
                {invoice.number}
              </p>
              {invoice.replacesNumber && (
                <p className="mt-0.5 text-xs text-slate-500">Replaces {invoice.replacesNumber}</p>
              )}
              <p
                className={cn(
                  "mt-1 text-xs",
                  invoice.status === "PAID"
                    ? "font-semibold text-green-600"
                    : invoice.isQuote && invoice.status !== "VOIDED"
                      ? "font-semibold text-russian-violet"
                      : invoice.status === "SENT"
                        ? "font-semibold text-blue-600"
                        : invoice.status === "VOIDED"
                          ? "font-semibold text-[#5a2a82] line-through"
                          : "text-slate-400",
                )}
              >
                {invoice.isQuote && invoice.status !== "VOIDED"
                  ? invoice.quoteValidUntil
                    ? `Valid until ${formatDateShort(invoice.quoteValidUntil)}`
                    : "QUOTE"
                  : invoice.status}
              </p>
              {invoice.status === "VOIDED" && invoice.voidedAt && (
                <p className="mt-0.5 text-xs text-slate-400">
                  Voided {formatDateShort(invoice.voidedAt)}
                </p>
              )}
              {identity.gstNumber && (
                <p className="mt-1 text-xs text-slate-500">GST# {identity.gstNumber}</p>
              )}
            </div>
          </div>

          {/* Bill to and dates, mirroring the PDF; dates drop below on phones. */}
          <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
            <div className="min-w-0">
              <p className="mb-1 text-xs font-bold tracking-wider text-slate-400 uppercase">
                Bill to
              </p>
              <p className="text-base font-bold text-slate-800">{invoice.clientName}</p>
              <p className="text-sm wrap-break-word text-slate-500">
                {invoice.clientEmail || displayNZPhone(invoice.clientPhone)}
              </p>
            </div>
            <div className="space-y-1 self-start text-sm whitespace-nowrap">
              {invoice.jobDate && !invoice.isQuote && (
                <p className="flex justify-between gap-4">
                  <span className="text-slate-500">Work done:</span>
                  <span className="font-bold text-slate-800">
                    {formatDateShort(invoice.jobDate)}
                  </span>
                </p>
              )}
              <p className="flex justify-between gap-4">
                <span className="text-slate-500">Issued:</span>
                <span className="font-bold text-slate-800">
                  {formatDateShort(invoice.issueDate)}
                </span>
              </p>
              {/* A quote has no due date; it shows how long its prices hold. */}
              {invoice.isQuote ? (
                invoice.quoteValidUntil && (
                  <p className="flex justify-between gap-4">
                    <span className="text-slate-500">Valid until:</span>
                    <span className="font-bold text-slate-800">
                      {formatDateShort(invoice.quoteValidUntil)}
                    </span>
                  </p>
                )
              ) : (
                <p className="flex justify-between gap-4">
                  <span className="text-slate-500">Due:</span>
                  <span className="font-bold text-slate-800">
                    {formatDateShort(invoice.dueDate)}
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* Clean table (matches PDF): Description 61%, Qty 15%, Price 11%, Total 13%. */}
          <table className="mb-0 w-full text-sm">
            <thead>
              <tr className="border-b-2 border-russian-violet text-slate-800">
                <th className="w-[61%] px-2 py-2 text-left font-bold sm:px-3">Description</th>
                <th className="w-[15%] px-2 py-2 text-center font-bold sm:px-3">Qty</th>
                <th className="w-[11%] px-2 py-2 text-center font-bold sm:px-3">Price</th>
                <th className="w-[13%] px-2 py-2 text-center font-bold sm:px-3">Total</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lineItems.map((item, idx) => (
                // No zebra striping - matches the generated PDF and the builder preview panel.
                <tr key={idx}>
                  <td className="px-2 py-2 align-top wrap-break-word text-slate-700 sm:px-3">
                    {item.description}
                  </td>
                  <td className="px-2 py-2 text-right align-top text-slate-700 sm:px-3">
                    {lineItemQtyLabel(item)}
                  </td>
                  <td className="px-2 py-2 text-right align-top whitespace-nowrap text-slate-700 sm:px-3">
                    {lineItemPriceLabel(item)}
                  </td>
                  <td className="px-2 py-2 text-right align-top font-bold whitespace-nowrap text-slate-800 sm:px-3">
                    {formatNZD(item.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 mb-6 h-px bg-slate-300" />

          <div className="mb-6 ml-auto w-3/5 space-y-1 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">Subtotal</span>
              <span className="font-medium whitespace-nowrap text-slate-700">
                {formatNZD(invoice.subtotal)}
              </span>
            </div>
            {(invoice.promoDiscount ?? 0) > 0 && (
              <div className="flex justify-between gap-3 text-amber-700">
                <span>{promoLineLabel(invoice.promoTitle)}</span>
                <span className="whitespace-nowrap">-{formatNZD(invoice.promoDiscount ?? 0)}</span>
              </div>
            )}
            {(invoice.promoDiscount ?? 0) > 0 && invoice.promoNote ? (
              <p className="text-xs text-amber-700">{invoice.promoNote}</p>
            ) : null}
            {(invoice.goldCardDiscount ?? 0) > 0 && (
              <div className="flex justify-between gap-3 text-amber-700">
                <span>{goldCardLineLabel(invoice.goldCardPercent)}</span>
                <span className="whitespace-nowrap">
                  -{formatNZD(invoice.goldCardDiscount ?? 0)}
                </span>
              </div>
            )}
            {(invoice.unsuccessfulDiscount ?? 0) > 0 && (
              <div className="flex justify-between gap-3 text-amber-700">
                <span>{UNSUCCESSFUL_LINE_LABEL}</span>
                <span className="whitespace-nowrap">
                  -{formatNZD(invoice.unsuccessfulDiscount ?? 0)}
                </span>
              </div>
            )}
            {(invoice.unsuccessfulDiscount ?? 0) > 0 && invoice.unsuccessfulNote ? (
              <p className="text-xs text-amber-700">{invoice.unsuccessfulNote}</p>
            ) : null}
            {invoice.gstAmount > 0 && (
              <div className="flex justify-between gap-3">
                <span className="text-slate-500">Includes GST</span>
                <span className="font-medium whitespace-nowrap text-slate-700">
                  {formatNZD(invoice.gstAmount)}
                </span>
              </div>
            )}
            <div className="flex justify-between gap-3 border-t border-slate-200 pt-1">
              <span className="font-semibold text-slate-800">Total</span>
              <span className="font-extrabold whitespace-nowrap text-russian-violet">
                {formatNZD(invoice.total)}
              </span>
            </div>
            {/* Paid and left to pay, as the PDF prints them: a paid invoice ends at $0.00,
                never at the balance it had before payment. */}
            {settlementRows(invoice).map((row) =>
              row.bold ? (
                <div
                  key={row.label}
                  className="flex justify-between gap-3 border-t border-slate-200 pt-1"
                >
                  <span className="font-semibold text-slate-800">{row.label}</span>
                  <span className="font-extrabold whitespace-nowrap text-russian-violet">
                    {row.value}
                  </span>
                </div>
              ) : (
                <div key={row.label} className="flex justify-between gap-3">
                  <span className="text-slate-500">{row.label}</span>
                  <span className="font-medium whitespace-nowrap text-slate-700">{row.value}</span>
                </div>
              ),
            )}
          </div>

          {/* The PDF's box: accept a quote (or say it has expired), a settled note, or the bank
              details to pay. */}
          {invoice.isQuote && !settled && quoteExpired && invoice.quoteValidUntil ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
              <p className="mb-1 text-sm font-bold text-russian-violet">This quote has expired</p>
              <p className="text-slate-700">
                {quoteExpiredLine(invoice.quoteValidUntil, identity.phone)}
              </p>
            </div>
          ) : invoice.isQuote && !settled ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
              <p className="mb-1 text-sm font-bold text-russian-violet">Accepting this quote</p>
              <p className="text-slate-700">{quoteAcceptLine(identity.phone)}</p>
              {quoteLines.estimate && <p className="text-slate-700">{quoteLines.estimate}</p>}
              <p>{quoteLines.terms}</p>
            </div>
          ) : settled ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
              <p className="mb-1 text-sm font-bold text-russian-violet">{settled.heading}</p>
              <p className="text-slate-700">{settled.text}</p>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
              <p className="mb-1 text-sm font-bold text-russian-violet">Bank transfer</p>
              <p>Payee: {identity.name}</p>
              <p className="font-semibold text-slate-700">Account: {identity.bankAccount}</p>
              <p className="font-semibold text-slate-700">
                Particulars: {bankParticulars(invoice.clientName)}
              </p>
              <p className="font-semibold text-slate-700">Code: {bankCode(invoice.number)}</p>
              <p>{dueTermsLine(invoice.issueDate, invoice.dueDate)}</p>
            </div>
          )}
          {invoice.notes && (
            <p className="mt-3 text-xs whitespace-pre-line text-slate-500 italic">
              {invoice.notes}
            </p>
          )}

          {/* Sender contact footer (matches the page-bottom footer in the PDF). */}
          <div className="mt-8 border-t border-slate-200 pt-3 text-center text-xs wrap-break-word text-slate-500">
            {identity.email} &nbsp;·&nbsp; {identity.phone} &nbsp;·&nbsp; {identity.website}
            &nbsp;·&nbsp; {identity.location}
          </div>
        </div>

        {/* Right: context rail - streams in via Suspense from batch 2. */}
        <StickyRail className="mt-6 lg:mt-0 print:hidden">
          <Suspense fallback={<RailSkeleton />}>
            <InvoiceRail invoice={invoice} incomeEntries={incomeEntries} />
          </Suspense>
        </StickyRail>
      </div>
    </div>
  );
}
