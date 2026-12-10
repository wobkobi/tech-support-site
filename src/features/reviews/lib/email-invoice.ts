// src/features/reviews/lib/email-invoice.ts
// Invoice, quote, reminder, payment-apology and void emails for the business ledger, plus
// the text-message version of the invoice email.

import { balanceDue, daysToPay, formatNZD } from "@/features/business/lib/business";
import {
  DEFAULT_INVOICE_EMAIL_BODY,
  DEFAULT_QUOTE_EMAIL_BODY,
  DEFAULT_RECEIPT_EMAIL_BODY,
  DEFAULT_VOID_EMAIL_BODY,
  DEFAULT_VOID_QUOTE_EMAIL_BODY,
} from "@/features/business/lib/invoice-email-defaults";
import { bankCode, bankParticulars } from "@/features/business/lib/payment-fields";
import {
  brandName,
  buildEmailSignature,
  EMAIL_LINK_COLOUR,
  escapeHtml,
  htmlToText,
  linkifyEscaped,
  missingEmailEnv,
  renderDocumentEmail,
  sendOutreach,
} from "@/features/reviews/lib/email-core";
import { getIdentity } from "@/shared/lib/business-identity.server";
import { formatDateShort } from "@/shared/lib/date-format";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { getSiteUrl } from "@/shared/lib/site-url";

// 16px body copy for older readers, matching the booking and mailing emails.
const BODY_P_STYLE = "margin:0 0 16px;font-size:16px;line-height:1.6;color:#333";
const DETAILS_BOX_STYLE =
  "margin:0 0 16px;padding:12px 16px;background:#f3f4f6;border-radius:8px;font-size:16px;color:#333";

/** Structural subset of the Invoice row needed to render the email body. */
export interface InvoiceEmailData {
  number: string;
  clientName: string;
  clientEmail: string;
  issueDate: Date;
  dueDate: Date;
  total: number;
  /** Money handed over before the invoice went out; the email asks for the rest. */
  alreadyPaid?: number | null;
  /** The customer link to the PDF, the same one texts carry; unset leaves the line out. */
  viewUrl?: string | null;
  /** True when the row is a quote - switches subject/body to quote wording. */
  isQuote?: boolean | null;
  /** Quote validity end; shown in place of the due date. */
  quoteValidUntil?: Date | null;
  /** Voided invoice this one replaces; named in the subject and the details block. */
  replacesNumber?: string | null;
  /** Default greeting target (person behind a company invoice); unset uses the client's first name. */
  defaultGreeting?: string | null;
  /** Invoice status; PAID turns the invoice email into a receipt. Unset reads as unpaid. */
  status?: "DRAFT" | "SENT" | "PAID" | "VOIDED" | null;
}

/**
 * The name an invoice email greets when no override is given.
 * @param invoice - Invoice email fields.
 * @returns The greeting target, unescaped.
 */
function defaultGreetingFor(invoice: InvoiceEmailData): string {
  return (
    invoice.defaultGreeting?.trim() ||
    (invoice.clientName.split(" ")[0] || invoice.clientName).trim()
  );
}

/**
 * The "online copy" line pointing at the customer link.
 * @param url - The customer link, or null when there isn't one.
 * @param noun - "invoice" or "quote", for the link text.
 * @returns The paragraph HTML, or "" with no link.
 */
function onlineCopyLine(url: string | null | undefined, noun: string): string {
  return url
    ? `<p style="margin:0 0 16px;font-size:16px;color:#555">An online copy is also here: <a href="${escapeHtml(url)}" style="color:${EMAIL_LINK_COLOUR}">view ${noun}</a>.</p>`
    : "";
}

interface BuildInvoiceEmailArgs {
  invoice: InvoiceEmailData;
  greetingName?: string;
  customBody?: string;
}

/**
 * Renders the invoice email subject + HTML body without sending. Shared by the preview
 * modal and send route so the preview matches what's sent. A PAID invoice goes out as a
 * receipt: no due line, no bank details, and the untouched default intro swaps for the
 * receipt one.
 * @param args - Render inputs.
 * @param args.invoice - Invoice row fields needed for the body.
 * @param args.greetingName - Optional greeting target (e.g. person inside a company).
 * @param args.customBody - Optional intro replacement (multi-line via pre-wrap).
 * @returns Subject + escaped HTML body.
 */
export async function buildInvoiceEmail({
  invoice,
  greetingName,
  customBody,
}: BuildInvoiceEmailArgs): Promise<{ subject: string; html: string }> {
  const siteUrl = getSiteUrl();
  const identity = await getIdentity();
  const isQuote = invoice.isQuote === true;
  const isReceipt = !isQuote && invoice.status === "PAID";
  const defaultBody = isQuote
    ? DEFAULT_QUOTE_EMAIL_BODY
    : isReceipt
      ? DEFAULT_RECEIPT_EMAIL_BODY
      : DEFAULT_INVOICE_EMAIL_BODY;
  // The send modal pre-fills the invoice default; left as it is, a receipt uses its own.
  const typedBody =
    isReceipt && customBody?.trim() === DEFAULT_INVOICE_EMAIL_BODY ? undefined : customBody;
  const bodyText = (typedBody ?? defaultBody).trim();
  // Escape first so the body can't inject markup, then linkify.
  const safeBody = linkifyEscaped(escapeHtml(bodyText || defaultBody));
  // Typed override > person behind a company invoice > first word of clientName.
  const greetingTarget = greetingName?.trim() || defaultGreetingFor(invoice);
  const safeGreeting = escapeHtml(greetingTarget);
  const safeNumber = escapeHtml(invoice.number);
  const dueDate = escapeHtml(formatDateShort(invoice.dueDate));
  const totalLabel = escapeHtml(formatNZD(invoice.total));
  const prepaidLines =
    !isQuote && !isReceipt && invoice.alreadyPaid && invoice.alreadyPaid > 0
      ? `<p style="margin:0 0 4px"><strong>Already paid:</strong> -${escapeHtml(formatNZD(invoice.alreadyPaid))}</p>
      <p style="margin:0 0 4px"><strong>Balance due:</strong> ${escapeHtml(formatNZD(balanceDue(invoice)))}</p>`
      : "";

  const days = daysToPay(invoice.issueDate, invoice.dueDate);
  const termsNote = days > 0 ? ` (${days} day${days === 1 ? "" : "s"} from issue)` : "";
  // Quotes show validity instead of a due date; receipts say it's paid. Neither has a bank block.
  const dateLine = isQuote
    ? invoice.quoteValidUntil
      ? `<p style="margin:0"><strong>Valid until:</strong> ${escapeHtml(formatDateShort(invoice.quoteValidUntil))}</p>`
      : ""
    : isReceipt
      ? `<p style="margin:0"><strong>Paid in full</strong> - nothing to pay.</p>`
      : `<p style="margin:0"><strong>Due:</strong> ${dueDate}${termsNote}</p>`;
  const paymentBlock =
    isQuote || isReceipt
      ? ""
      : `<p style="margin:0 0 8px;font-size:16px;color:#333"><strong>Bank transfer:</strong></p>
    <p style="${BODY_P_STYLE}">
      Payee: ${escapeHtml(identity.name)}<br />
      Account: <strong>${escapeHtml(identity.bankAccount)}</strong><br />
      Particulars: <strong>${escapeHtml(bankParticulars(invoice.clientName))}</strong><br />
      Code: <strong>${escapeHtml(bankCode(invoice.number))}</strong>
    </p>`;

  // A replacement says so up front, so it doesn't read as a second bill for the same job.
  const replaces = !isQuote && invoice.replacesNumber ? invoice.replacesNumber : null;
  const replacesLine = replaces
    ? `<p style="margin:0 0 4px"><strong>Replaces:</strong> ${escapeHtml(replaces)} (voided, nothing to pay on it)</p>`
    : "";
  // Append " Tech" to match the signature and body brand name.
  const subject = isQuote
    ? `Your quote from ${brandName(identity)} (${invoice.number})`
    : isReceipt
      ? `Your receipt from ${brandName(identity)} (${invoice.number})`
      : replaces
        ? `Your corrected invoice from ${brandName(identity)} (${invoice.number})`
        : `Your invoice from ${brandName(identity)} (${invoice.number})`;
  const html = renderDocumentEmail(`
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#0c0a3e">Hi ${safeGreeting},</h1>

    <p style="${BODY_P_STYLE};white-space:pre-wrap">${safeBody}</p>

    <div style="${DETAILS_BOX_STYLE}">
      <p style="margin:0 0 4px"><strong>${isQuote ? "Quote" : "Invoice"}:</strong> ${safeNumber}</p>
      ${replacesLine}
      <p style="margin:0 0 4px"><strong>Total:</strong> ${totalLabel}</p>
      ${prepaidLines}
      ${dateLine}
    </div>

    ${onlineCopyLine(invoice.viewUrl, isQuote ? "quote" : "invoice")}

    ${paymentBlock}

    <p style="margin:0;font-size:16px;color:#333">Any questions, just reply.</p>

    ${await buildEmailSignature(siteUrl)}
`);

  return { subject, html };
}

/** Where an invoice stands, which sets what its text asks for. */
export type InvoiceTextState = "open" | "overdue" | "paid";

/**
 * The text-message version of the invoice email, sent from the operator's phone: the
 * greeting, what it is and what's owed, the customer link on a line of its own (a full stop
 * touching a link gets pulled into it on some phones), then the sign-off.
 * @param invoice - Invoice email fields, with the customer link.
 * @param state - Open, overdue or paid; paid makes it a receipt. Ignored on a quote.
 * @param identity - Business identity.
 * @param identity.name - Operator's full name; the text signs off with the first word.
 * @param identity.company - Business name, for the brand.
 * @returns The message text.
 */
export function buildInvoiceText(
  invoice: InvoiceEmailData,
  state: InvoiceTextState,
  identity: { name: string; company: string },
): string {
  const brand = brandName(identity);
  let intro: string;
  if (invoice.isQuote) {
    intro = `here's your quote from ${brand} for ${formatNZD(invoice.total)}. If you're happy with it, just reply or give me a ring and I'll get it booked in.`;
  } else if (state === "paid") {
    intro = `here's your receipt from ${brand} for ${formatNZD(invoice.total)} - it's all paid.`;
  } else {
    const kind = invoice.replacesNumber ? "corrected invoice" : "invoice";
    // Names the one it replaces, so they don't pay both.
    const replaces = invoice.replacesNumber
      ? ` It replaces ${invoice.replacesNumber}, so please ignore that one.`
      : "";
    // A part-paid invoice asks for the rest, as the email does.
    const owed = formatNZD(balanceDue(invoice));
    const due = formatDateShort(invoice.dueDate);
    intro =
      state === "overdue"
        ? `here's your ${kind} from ${brand}.${replaces} ${owed} was due on ${due} - the bank details are on it.`
        : `here's your ${kind} from ${brand}.${replaces} ${owed} is due by ${due}, and the bank details are on it.`;
  }
  const signOff = identity.name.trim().split(/\s+/)[0] || brand;
  return [`Hi ${defaultGreetingFor(invoice)}, ${intro}`, invoice.viewUrl, `Thanks, ${signOff}`]
    .filter(Boolean)
    .join("\n\n");
}

interface SendInvoiceEmailArgs {
  invoice: InvoiceEmailData;
  pdfBytes: Uint8Array;
  greetingName?: string;
  customBody?: string;
}

/**
 * Sends the rendered invoice email via Resend with the PDF attached.
 * Failures are caught and logged - never throws.
 * @param args - Send inputs.
 * @param args.invoice - Invoice row fields needed for the body.
 * @param args.pdfBytes - Raw PDF bytes returned by `generateInvoicePdf`.
 * @param args.greetingName - Optional greeting target (forwarded to {@link buildInvoiceEmail}).
 * @param args.customBody - Optional intro replacement.
 * @returns True if the email was accepted by Resend, false on failure or misconfig.
 */
export async function sendInvoiceEmail({
  invoice,
  pdfBytes,
  greetingName,
  customBody,
}: SendInvoiceEmailArgs): Promise<boolean> {
  const from = process.env.EMAIL_FROM;
  if (!from || !process.env.RESEND_API_KEY) {
    console.warn(
      "[email] Not configured (%s) - skipping invoice email.",
      missingEmailEnv("EMAIL_FROM", "RESEND_API_KEY"),
    );
    return false;
  }
  if (!invoice.clientEmail) {
    console.warn(`[email] Invoice ${invoice.number} has no clientEmail - skipping send.`);
    return false;
  }

  const { subject, html } = await buildInvoiceEmail({
    invoice,
    greetingName,
    customBody,
  });
  try {
    const result = await sendOutreach({
      from,
      replyTo: process.env.ADMIN_EMAIL,
      to: invoice.clientEmail,
      subject,
      html,
      text: htmlToText(html),
      attachments: [
        {
          filename: `${invoice.isQuote ? "Quote" : "Invoice"} ${invoice.number}.pdf`,
          content: Buffer.from(pdfBytes),
        },
      ],
    });
    // A rejection comes back as { error }, not a throw; true would mark it sent.
    if (result.error) {
      console.error("[email] Resend rejected invoice %s:", invoice.number, result.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error("[email] Failed to send invoice %s:", invoice.number, error);
    return false;
  }
}

interface SendInvoiceReminderEmailArgs {
  invoice: InvoiceEmailData;
  pdfBytes: Uint8Array;
  /** 1 for the first nudge, 2 for the second-and-final. Sets the tone. */
  reminderNumber: number;
}

/**
 * Sends an overdue-invoice nudge with the PDF attached. Never throws.
 * @param args - Send inputs.
 * @param args.invoice - Invoice row fields needed for the body.
 * @param args.pdfBytes - Raw PDF bytes (OVERDUE watermark already applied by the caller's generate).
 * @param args.reminderNumber - 1 or 2; the second says it's the last one.
 * @returns True if Resend accepted the message, false on failure or misconfig.
 */
export async function sendInvoiceReminderEmail({
  invoice,
  pdfBytes,
  reminderNumber,
}: SendInvoiceReminderEmailArgs): Promise<boolean> {
  const from = process.env.EMAIL_FROM;
  if (!from || !process.env.RESEND_API_KEY) {
    console.warn(
      "[email] Not configured (%s) - skipping invoice reminder.",
      missingEmailEnv("EMAIL_FROM", "RESEND_API_KEY"),
    );
    return false;
  }
  if (!invoice.clientEmail) {
    console.warn(`[email] Invoice ${invoice.number} has no clientEmail - skipping reminder.`);
    return false;
  }

  const siteUrl = getSiteUrl();
  const identity = await getIdentity();
  const { comms } = await getSettings();
  const greeting = escapeHtml(defaultGreetingFor(invoice));
  const safeNumber = escapeHtml(invoice.number);
  const dueDate = escapeHtml(formatDateShort(invoice.dueDate));
  // A part-paid invoice is chased for the balance, not the full price.
  const totalLabel = escapeHtml(formatNZD(balanceDue(invoice)));
  const closing =
    reminderNumber >= comms.invoiceReminderMaxCount
      ? "This is the last automatic reminder I'll send. If something's holding payment up, just reply and we'll sort it out."
      : "If you've already paid in the last day or two, please ignore this - bank transfers can cross over.";

  const subject = `Friendly reminder - invoice ${invoice.number} (${totalLabel})`;
  const html = renderDocumentEmail(`
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#0c0a3e">Hi ${greeting},</h1>

    <p style="${BODY_P_STYLE}">Just a friendly nudge - invoice ${safeNumber} was due on ${dueDate} and hasn't come through yet. A copy is attached.</p>

    <div style="${DETAILS_BOX_STYLE}">
      <p style="margin:0 0 4px"><strong>Invoice:</strong> ${safeNumber}</p>
      <p style="margin:0 0 4px"><strong>Amount due:</strong> ${totalLabel}</p>
      <p style="margin:0"><strong>Was due:</strong> ${dueDate}</p>
    </div>

    ${onlineCopyLine(invoice.viewUrl, "invoice")}

    <p style="margin:0 0 8px;font-size:16px;color:#333"><strong>Bank transfer:</strong></p>
    <p style="${BODY_P_STYLE}">
      Payee: ${escapeHtml(identity.name)}<br />
      Account: <strong>${escapeHtml(identity.bankAccount)}</strong><br />
      Particulars: <strong>${escapeHtml(bankParticulars(invoice.clientName))}</strong><br />
      Code: <strong>${escapeHtml(bankCode(invoice.number))}</strong>
    </p>

    <p style="margin:0;font-size:16px;color:#333">${closing}</p>

    ${await buildEmailSignature(siteUrl)}
`);

  try {
    const result = await sendOutreach({
      from,
      replyTo: process.env.ADMIN_EMAIL,
      to: invoice.clientEmail,
      subject,
      html,
      text: htmlToText(html),
      attachments: [
        {
          filename: `Invoice ${invoice.number}.pdf`,
          content: Buffer.from(pdfBytes),
        },
      ],
    });
    // A rejection comes back as { error }, not a throw; true would stamp it sent.
    if (result.error) {
      console.error("[email] Resend rejected reminder for %s:", invoice.number, result.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error("[email] Failed to send reminder for invoice %s:", invoice.number, error);
    return false;
  }
}

interface SendPaymentApologyEmailArgs {
  invoice: InvoiceEmailData;
  /** When the reminder that shouldn't have gone out was sent. */
  reminderSentAt: Date;
  /** When the payment actually landed - always earlier than the reminder. */
  paidAt: Date;
}

/**
 * Apologises for chasing an already-paid invoice, sent once the payment is recorded.
 * Attachment-free on purpose. Never throws.
 * @param args - Send inputs.
 * @param args.invoice - Invoice row fields needed for the body.
 * @param args.reminderSentAt - When the wrongly-sent reminder went out.
 * @param args.paidAt - When the payment actually landed.
 * @returns True if Resend accepted the message, false on failure or misconfig.
 */
export async function sendPaymentApologyEmail({
  invoice,
  reminderSentAt,
  paidAt,
}: SendPaymentApologyEmailArgs): Promise<boolean> {
  const from = process.env.EMAIL_FROM;
  if (!from || !process.env.RESEND_API_KEY) {
    console.warn(
      "[email] Not configured (%s) - skipping payment apology.",
      missingEmailEnv("EMAIL_FROM", "RESEND_API_KEY"),
    );
    return false;
  }
  if (!invoice.clientEmail) {
    console.warn(`[email] Invoice ${invoice.number} has no clientEmail - skipping apology.`);
    return false;
  }

  const siteUrl = getSiteUrl();
  const greeting = escapeHtml(defaultGreetingFor(invoice));
  const safeNumber = escapeHtml(invoice.number);
  const remindedOn = escapeHtml(formatDateShort(reminderSentAt));
  const paidOn = escapeHtml(formatDateShort(paidAt));
  // The payment that came through, which on a part-paid invoice is the balance.
  const totalLabel = escapeHtml(formatNZD(balanceDue(invoice)));

  const subject = `Sorry - invoice ${invoice.number} was already paid`;
  const html = renderDocumentEmail(`
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#0c0a3e">Hi ${greeting},</h1>

    <p style="${BODY_P_STYLE}">I sent you a reminder about invoice ${safeNumber} on ${remindedOn}, but your payment had already come through on ${paidOn}. That one's on me - I hadn't marked it off yet.</p>

    <div style="${DETAILS_BOX_STYLE}">
      <p style="margin:0 0 4px"><strong>Invoice:</strong> ${safeNumber}</p>
      <p style="margin:0 0 4px"><strong>Amount:</strong> ${totalLabel}</p>
      <p style="margin:0"><strong>Paid:</strong> ${paidOn}</p>
    </div>

    <p style="${BODY_P_STYLE}">Nothing is owed, and you can ignore the reminder. Sorry for the chase.</p>

    <p style="margin:0;font-size:16px;color:#333">If anything doesn't look right, just reply.</p>

    ${await buildEmailSignature(siteUrl)}
`);

  try {
    // Resend returns { error } rather than throwing; a rejection must leave apologySentAt unstamped.
    const result = await sendOutreach({
      from,
      replyTo: process.env.ADMIN_EMAIL,
      to: invoice.clientEmail,
      subject,
      html,
      text: htmlToText(html),
    });
    if (result.error) {
      console.error("[email] Resend rejected apology for %s:", invoice.number, result.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error("[email] Failed to send apology for invoice %s:", invoice.number, error);
    return false;
  }
}

interface BuildVoidEmailArgs {
  invoice: InvoiceEmailData;
  greetingName?: string;
  customBody?: string;
}

/**
 * Renders the "your invoice has been voided" email, or for a quote the "quote withdrawn"
 * one. Like {@link buildInvoiceEmail} without the bank-transfer block. The modal pre-fills
 * the invoice default; left as it is on a quote, the quote default is used.
 * @param args - Render inputs.
 * @param args.invoice - Invoice row fields needed for the body.
 * @param args.greetingName - Optional operator-typed greeting target.
 * @param args.customBody - Optional override; falls back to {@link DEFAULT_VOID_EMAIL_BODY}.
 * @returns Subject + escaped HTML body.
 */
export async function buildVoidEmail({
  invoice,
  greetingName,
  customBody,
}: BuildVoidEmailArgs): Promise<{
  subject: string;
  html: string;
}> {
  const siteUrl = getSiteUrl();
  const isQuote = invoice.isQuote === true;
  const defaultBody = isQuote ? DEFAULT_VOID_QUOTE_EMAIL_BODY : DEFAULT_VOID_EMAIL_BODY;
  const typedBody =
    isQuote && customBody?.trim() === DEFAULT_VOID_EMAIL_BODY ? undefined : customBody;
  const bodyText = (typedBody ?? defaultBody).trim();
  const safeBody = linkifyEscaped(escapeHtml(bodyText || defaultBody));
  const greetingTarget = greetingName?.trim() || defaultGreetingFor(invoice);
  const safeGreeting = escapeHtml(greetingTarget);
  const safeNumber = escapeHtml(invoice.number);
  const issueDate = escapeHtml(formatDateShort(invoice.issueDate));
  const totalLabel = escapeHtml(formatNZD(invoice.total));

  const subject = isQuote
    ? `Quote ${invoice.number} - withdrawn`
    : `Invoice ${invoice.number} - voided`;
  const html = renderDocumentEmail(`
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#0c0a3e">Hi ${safeGreeting},</h1>

    <p style="${BODY_P_STYLE};white-space:pre-wrap">${safeBody}</p>

    <div style="${DETAILS_BOX_STYLE}">
      <p style="margin:0 0 4px"><strong>${isQuote ? "Withdrawn quote" : "Voided invoice"}:</strong> ${safeNumber}</p>
      <p style="margin:0 0 4px"><strong>${isQuote ? "Quoted amount" : "Original amount"}:</strong> ${totalLabel}</p>
      <p style="margin:0"><strong>Issued:</strong> ${issueDate}</p>
    </div>

    <p style="margin:0;font-size:16px;color:#333">Any questions, just reply.</p>

    ${await buildEmailSignature(siteUrl)}
`);

  return { subject, html };
}

interface SendVoidNotificationArgs {
  invoice: InvoiceEmailData;
  pdfBytes: Uint8Array;
  greetingName?: string;
  customBody?: string;
}

/**
 * Sends the void notification with the VOID-stamped PDF attached. Returns false on
 * failure so the void endpoint can report `notified: false` without rolling back.
 * @param args - Send inputs.
 * @param args.invoice - Invoice row fields needed for the body.
 * @param args.pdfBytes - PDF bytes (already VOID-stamped).
 * @param args.greetingName - Optional greeting target.
 * @param args.customBody - Optional intro replacement.
 * @returns True if Resend accepted the email, false otherwise.
 */
export async function sendVoidNotification({
  invoice,
  pdfBytes,
  greetingName,
  customBody,
}: SendVoidNotificationArgs): Promise<boolean> {
  const from = process.env.EMAIL_FROM;
  if (!from || !process.env.RESEND_API_KEY) {
    console.warn(
      "[email] Not configured (%s) - skipping void notification.",
      missingEmailEnv("EMAIL_FROM", "RESEND_API_KEY"),
    );
    return false;
  }
  if (!invoice.clientEmail) {
    console.warn(
      "[email] Invoice %s has no clientEmail - skipping void notification.",
      invoice.number,
    );
    return false;
  }

  const { subject, html } = await buildVoidEmail({ invoice, greetingName, customBody });
  try {
    // Resend returns { error } rather than throwing; don't report a rejection as notified.
    const result = await sendOutreach({
      from,
      replyTo: process.env.ADMIN_EMAIL,
      to: invoice.clientEmail,
      subject,
      html,
      text: htmlToText(html),
      attachments: [
        {
          filename: invoice.isQuote
            ? `Quote ${invoice.number} WITHDRAWN.pdf`
            : `Invoice ${invoice.number} VOIDED.pdf`,
          content: Buffer.from(pdfBytes),
        },
      ],
    });
    if (result.error) {
      console.error(
        "[email] Resend rejected void notification for %s:",
        invoice.number,
        result.error,
      );
      return false;
    }
    console.log(
      "[email] Void notification sent for %s:",
      invoice.number,
      result.data?.id ?? "(no id returned)",
    );
    return true;
  } catch (error) {
    console.error("[email] Failed to send void notification for %s:", invoice.number, error);
    return false;
  }
}
