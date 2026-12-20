// src/app/api/business/invoices/[id]/route.ts
// Admin single invoice. PATCH handles a contactId backfill or a content edit (VOIDED is
// terminal; payment and voiding go through /pay and /void); DELETE removes DRAFTs only.

import {
  calcInvoiceTotals,
  isValidLineItem,
  withSplitLineTotals,
} from "@/features/business/lib/business";
import {
  parseAlreadyPaid,
  syncAlreadyPaidIncome,
} from "@/features/business/lib/invoice-already-paid";
import { syncInvoicePdfToDriveById } from "@/features/business/lib/invoice-drive-sync";
import { getPolicy } from "@/features/business/lib/pricing-policy.server";
import {
  releaseBookingRedemptions,
  releaseInvoiceRedemptions,
  settlePromoRedemption,
} from "@/features/business/lib/promo-redemption";
import type { LineItem } from "@/features/business/types/business";
import { attachEmailIfMissing, rememberBilledEmail } from "@/features/contacts/lib/find-or-create";
import { errorResponse } from "@/shared/lib/api-response";
import { isAdminRequest } from "@/shared/lib/auth";
import { parseAmount, parseDate, parseObjectId, parseString } from "@/shared/lib/body-parsers";
import { normaliseEmail } from "@/shared/lib/normalise-email";
import { normaliseName } from "@/shared/lib/normalise-name";
import { validatePhone } from "@/shared/lib/normalise-phone";
import { prisma } from "@/shared/lib/prisma";
import { validateEmail } from "@/shared/lib/validate-email";
import { NextRequest, NextResponse } from "next/server";

/**
 * Brings a draft's promo use in line with its re-priced discount: a discount down to $0 frees
 * the use, and one back above $0 counts it again.
 * @param invoiceId - The draft invoice.
 * @param promoId - The promo it was raised with.
 * @param discount - The re-priced promo discount.
 */
async function syncPromoRedemption(
  invoiceId: string,
  promoId: string | null,
  discount: number,
): Promise<void> {
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { bookingId: true, contactId: true },
  });
  if (discount <= 0) {
    // Billed without the promo now, so the booking-time use goes too, as on a POST.
    await releaseInvoiceRedemptions(invoiceId);
    if (invoice?.bookingId) await releaseBookingRedemptions(invoice.bookingId);
    return;
  }
  const updated = await prisma.promoRedemption.updateMany({
    where: { invoiceId },
    data: { discountValue: discount },
  });
  if (updated.count > 0 || !promoId) return;
  await settlePromoRedemption({
    promoId,
    invoiceId,
    bookingId: invoice?.bookingId ?? null,
    contactId: invoice?.contactId ?? null,
    discountValue: discount,
  });
}

/**
 * GET /api/business/invoices/[id] - Returns a single invoice by ID.
 * @param request - Incoming Next.js request
 * @param root0 - Route context
 * @param root0.params - Route params containing the invoice ID
 * @returns JSON with the invoice or a 404 error
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) {
    return errorResponse("Unauthorized", 401);
  }

  const id = parseObjectId((await params).id);
  if (!id) return errorResponse("Invoice not found", 404);
  const invoice = await prisma.invoice.findUnique({ where: { id } });
  if (!invoice) return errorResponse("Not found", 404);
  return NextResponse.json({ ok: true, invoice });
}

/**
 * PATCH /api/business/invoices/[id] - Updates an invoice's content or links its contact.
 * @param request - Incoming Next.js request
 * @param root0 - Route context
 * @param root0.params - Route params containing the invoice ID
 * @returns JSON with the updated invoice
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) {
    return errorResponse("Unauthorized", 401);
  }

  const id = parseObjectId((await params).id);
  if (!id) return errorResponse("Invoice not found", 404);
  const body = await request.json();

  // Current row, for the edit rules and the VOIDED-is-immutable invariant.
  const current = await prisma.invoice.findUnique({
    where: { id },
    select: {
      status: true,
      promoDiscount: true,
      promoId: true,
      unsuccessfulDiscount: true,
      goldCardPercent: true,
      goldCardDiscount: true,
      isQuote: true,
      total: true,
      alreadyPaid: true,
      clientName: true,
      clientEmail: true,
      notes: true,
      clientPhone: true,
    },
  });
  if (!current) {
    return errorResponse("Invoice not found", 404);
  }

  // Content edit, including notes-only edits.
  if (
    body.clientName !== undefined ||
    body.clientEmail !== undefined ||
    body.clientPhone !== undefined ||
    body.issueDate !== undefined ||
    body.dueDate !== undefined ||
    body.lineItems !== undefined ||
    body.alreadyPaid !== undefined ||
    body.quoteValidUntil !== undefined ||
    body.notes !== undefined
  ) {
    if (current.status === "VOIDED") {
      return NextResponse.json(
        { error: "Voided invoices are immutable; issue a new invoice instead." },
        { status: 409 },
      );
    }
    // Only DRAFT money and dates are editable. Notes and client details stay editable once
    // sent, since a typo there doesn't change what's owed.
    const editsContent =
      body.issueDate !== undefined ||
      body.dueDate !== undefined ||
      body.lineItems !== undefined ||
      body.alreadyPaid !== undefined ||
      body.quoteValidUntil !== undefined;
    if (current.status !== "DRAFT" && editsContent) {
      return NextResponse.json(
        {
          error:
            "Only draft invoices can have lines, amounts or dates changed; use Change invoice.",
        },
        { status: 409 },
      );
    }
    const { clientName, clientEmail, issueDate, dueDate, lineItems, notes } = body;
    const phone =
      body.clientPhone !== undefined
        ? validatePhone(typeof body.clientPhone === "string" ? body.clientPhone : "")
        : undefined;
    if (phone?.result === "invalid") {
      return errorResponse("Enter a valid mobile number", 400);
    }
    const nameValue =
      clientName !== undefined && typeof clientName === "string" ? normaliseName(clientName) : "";
    if (clientName !== undefined && !nameValue) {
      return errorResponse("Enter the client's name", 400);
    }
    // Either can be cleared, but not both, or the invoice has nowhere to go. Checked only
    // when one changes, so a notes edit on an imported invoice with neither still saves.
    const emailAfter =
      clientEmail !== undefined ? normaliseEmail(clientEmail) : current.clientEmail;
    // Same check as sending, or a typo like "jo@gmail" lands on the contact too.
    if (clientEmail !== undefined && emailAfter && validateEmail(emailAfter) !== "ok") {
      return errorResponse("Enter a valid email address", 400);
    }
    const phoneAfter = phone ? phone.e164 : current.clientPhone;
    if ((clientEmail !== undefined || phone) && !emailAfter && !phoneAfter) {
      return errorResponse("Add an email or a mobile number", 400);
    }
    // A non-finite numeric would persist NaN totals.
    if (
      lineItems !== undefined &&
      (!Array.isArray(lineItems) || !lineItems.every(isValidLineItem))
    ) {
      return errorResponse("Invalid line item", 400);
    }
    // Re-derive line totals so they always add up to the subtotal.
    const lines =
      lineItems !== undefined ? withSplitLineTotals(lineItems as LineItem[]) : undefined;
    // A cleared date input submits "", which must 400 here or Prisma 500s.
    const issueDateValue = issueDate !== undefined ? parseDate(issueDate) : undefined;
    const dueDateValue = dueDate !== undefined ? parseDate(dueDate) : undefined;
    if (issueDateValue === null || dueDateValue === null) {
      return errorResponse("Enter a valid issue date and due date", 400);
    }
    // Only a quote has a validity date; an invoice ignores it.
    const quoteValidValue =
      current.isQuote && body.quoteValidUntil !== undefined
        ? parseDate(body.quoteValidUntil)
        : undefined;
    if (quoteValidValue === null) {
      return errorResponse("Enter a valid date for Valid until", 400);
    }
    // alreadyPaid and alreadyPaidMethod travel together; a null amount clears both.
    const prepaid =
      body.alreadyPaid !== undefined
        ? current.isQuote
          ? { ok: true as const, amount: null, method: null }
          : parseAlreadyPaid(body.alreadyPaid, body.alreadyPaidMethod)
        : undefined;
    if (prepaid && !prepaid.ok) return errorResponse(prepaid.error, 400);
    // A re-priced discount only rides with replacement line items; absent keeps the stored one.
    const repricesUnsuccessful = lineItems !== undefined && body.unsuccessfulDiscount !== undefined;
    let unsuccessfulDiscount = current.unsuccessfulDiscount ?? 0;
    if (repricesUnsuccessful) {
      const parsed = parseAmount(body.unsuccessfulDiscount ?? 0);
      if (parsed === null) return errorResponse("Invalid unsuccessful-work discount", 400);
      unsuccessfulDiscount = parsed;
    }
    // Only an invoice raised with a promo can have it re-priced; this never adds one.
    const repricesPromo =
      lineItems !== undefined && body.promoDiscount !== undefined && current.promoId != null;
    let promoDiscount = current.promoDiscount ?? 0;
    if (repricesPromo) {
      const parsed = parseAmount(body.promoDiscount ?? 0);
      if (parsed === null) return errorResponse("Invalid promo discount", 400);
      promoDiscount = parsed;
    }
    // Same for the Gold Card: only an invoice raised for a holder re-prices it.
    const repricesGoldCard =
      lineItems !== undefined &&
      body.goldCardDiscount !== undefined &&
      current.goldCardPercent != null;
    let goldCardDiscount = current.goldCardDiscount ?? 0;
    if (repricesGoldCard) {
      const parsed = parseAmount(body.goldCardDiscount ?? 0);
      if (parsed === null) return errorResponse("Invalid Gold Card discount", 400);
      goldCardDiscount = parsed;
    }
    // GST mode comes from live settings, never the body.
    const { GST_REGISTERED } = await getPolicy();
    // Keep the discounts, or recomputing would silently strip them from the total.
    const { subtotal, gstAmount, total } = calcInvoiceTotals(
      lines ?? [],
      promoDiscount + goldCardDiscount + unsuccessfulDiscount,
      GST_REGISTERED,
    );
    // More than the total would book money against nothing.
    const paidAfter = prepaid ? (prepaid.amount ?? 0) : (current.alreadyPaid ?? 0);
    if (paidAfter > (lines !== undefined ? total : current.total)) {
      return errorResponse("Already paid is more than the invoice total", 400);
    }

    // Draft edits are normal drafting; only changes after sending are worth a timeline step.
    const changed =
      current.status === "DRAFT"
        ? []
        : [
            clientName !== undefined && nameValue !== current.clientName && "Name",
            clientEmail !== undefined && emailAfter !== current.clientEmail && "Email",
            phone && (phoneAfter || null) !== (current.clientPhone || null) && "Phone",
            notes !== undefined && (notes || null) !== (current.notes || null) && "Notes",
          ].filter((field) => typeof field === "string");

    const invoice = await prisma.invoice.update({
      where: { id },
      data: {
        ...(changed.length > 0 && {
          history: { push: { kind: "edited", at: new Date(), detail: changed.join(", ") } },
        }),
        ...(clientName !== undefined && { clientName: nameValue }),
        ...(clientEmail !== undefined && { clientEmail: emailAfter }),
        ...(phone && { clientPhone: phone.e164 || null }),
        ...(issueDateValue && { issueDate: issueDateValue }),
        ...(dueDateValue && { dueDate: dueDateValue }),
        ...(quoteValidValue && { quoteValidUntil: quoteValidValue }),
        ...(lines !== undefined && {
          lineItems: lines,
          subtotal,
          gstAmount,
          total,
          gst: gstAmount > 0,
        }),
        ...(repricesUnsuccessful && {
          unsuccessful: unsuccessfulDiscount > 0,
          unsuccessfulDiscount: unsuccessfulDiscount > 0 ? unsuccessfulDiscount : null,
          unsuccessfulNote: unsuccessfulDiscount > 0 ? parseString(body.unsuccessfulNote) : null,
        }),
        // promoTitle and promoId stay, so the redemption still settles against the promo.
        ...(repricesPromo && {
          promoDiscount: promoDiscount > 0 ? promoDiscount : null,
          promoNote: promoDiscount > 0 ? parseString(body.promoNote) : null,
        }),
        // goldCardPercent stays, so a later re-price still knows the client holds one.
        ...(repricesGoldCard && {
          goldCardDiscount: goldCardDiscount > 0 ? goldCardDiscount : null,
        }),
        ...(notes !== undefined && { notes: notes || null }),
        ...(prepaid && { alreadyPaid: prepaid.amount, alreadyPaidMethod: prepaid.method }),
      },
    });
    // The settled redemption follows a re-priced discount; failure is only logged.
    if (repricesPromo && !current.isQuote && promoDiscount !== (current.promoDiscount ?? 0)) {
      await syncPromoRedemption(id, current.promoId, promoDiscount).catch((err: unknown) => {
        console.error("[invoice-patch] Failed to update promo redemption:", err);
      });
    }
    // A corrected address belongs to the customer too, so the review ask can use it.
    if (clientEmail !== undefined && emailAfter && emailAfter !== current.clientEmail) {
      await rememberBilledEmail(invoice.contactId, emailAfter);
    }
    const incomeSheetWarning = prepaid ? (await syncAlreadyPaidIncome(id)).sheetSyncWarning : false;
    await syncInvoicePdfToDriveById(id, "[invoice-patch]");
    return NextResponse.json({ ok: true, invoice, incomeSheetWarning });
  }

  // contactId-only backfill from the calculator and the send modal.
  if (body.contactId !== undefined) {
    const contactId = parseObjectId(body.contactId);
    // A well-formed id for a missing or deleted contact would leave the invoice orphaned.
    if (
      contactId &&
      !(await prisma.contact.findFirst({
        where: { id: contactId, deletedAt: null },
        select: { id: true },
      }))
    ) {
      return errorResponse("Contact not found", 404);
    }
    const invoice = await prisma.invoice.update({ where: { id }, data: { contactId } });
    // The redemption was settled before the contact existed; link it so per-customer
    // limits bind. Clearing the contact never unlinks it.
    if (contactId) {
      await attachEmailIfMissing(contactId, invoice.clientEmail);
      await prisma.promoRedemption
        .updateMany({ where: { invoiceId: id }, data: { contactId } })
        .catch((err: unknown) => {
          console.error("[invoice-patch] Failed to link promo redemption to contact:", err);
        });
    }
    return NextResponse.json({ ok: true, invoice });
  }

  return errorResponse("Nothing to update", 400);
}

/**
 * DELETE /api/business/invoices/[id] - Deletes an invoice by ID.
 * @param request - Incoming Next.js request
 * @param root0 - Route context
 * @param root0.params - Route params containing the invoice ID
 * @returns JSON confirmation
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) {
    return errorResponse("Unauthorized", 401);
  }

  const id = parseObjectId((await params).id);
  if (!id) return errorResponse("Invoice not found", 404);
  // Only DRAFTs are deletable (audit trail); enforced here against crafted requests.
  const existing = await prisma.invoice.findUnique({
    where: { id },
    select: { status: true, alreadyPaidIncomeId: true },
  });
  if (!existing) {
    return errorResponse("Invoice not found", 404);
  }
  if (existing.status !== "DRAFT") {
    return errorResponse(
      "Only DRAFT invoices can be deleted. Void the invoice instead to preserve the audit trail.",
      409,
    );
  }
  // A deleted draft is usually re-raised, so drop its already-paid entry to avoid a double count.
  let incomeSheetWarning = false;
  if (existing.alreadyPaidIncomeId) {
    await prisma.invoice.update({ where: { id }, data: { alreadyPaid: null } });
    incomeSheetWarning = (await syncAlreadyPaidIncome(id)).sheetSyncWarning;
  }
  // Likewise the redemption, or the re-raised invoice reads as a second use.
  await releaseInvoiceRedemptions(id);
  await prisma.invoice.delete({ where: { id } });
  return NextResponse.json({ ok: true, incomeSheetWarning });
}
