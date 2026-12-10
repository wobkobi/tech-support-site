"use client";
// src/app/admin/(shell)/business/invoices/[id]/SendInvoiceModal.tsx
// Send flow for the invoice detail page: preview state and requests, and the modal with
// editable copy, the review ask checkbox and an "add to contacts" prompt.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { AdminField } from "@/features/admin/components/ui/AdminField";
import { AdminInput } from "@/features/admin/components/ui/AdminInput";
import { AdminTextarea } from "@/features/admin/components/ui/AdminTextarea";
import { Modal } from "@/features/admin/components/ui/Modal";
import { useToast } from "@/features/admin/components/ui/Toast";
import { ADMIN_CHECKBOX_CLS, ADMIN_LABEL_CLS } from "@/features/admin/components/ui/field-classes";
import { AddToContactsModal } from "@/features/business/components/AddToContactsModal";
import {
  DEFAULT_INVOICE_EMAIL_BODY,
  DEFAULT_QUOTE_EMAIL_BODY,
  DEFAULT_RECEIPT_EMAIL_BODY,
} from "@/features/business/lib/invoice-email-defaults";
import {
  reviewAskNoteLabel,
  type InvoiceReviewAskInfo,
} from "@/features/reviews/lib/review-ask-rules";
import { useRouter } from "next/navigation";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";

/** Send-flow state and actions returned by {@link useInvoiceSend}. */
export interface InvoiceSendFlow {
  /** True for a quote, so the modal and toast say "quote". */
  isQuote: boolean;
  previewOpen: boolean;
  /** `defaultGreeting` is who a blank greeting greets - the person behind a company invoice. */
  preview: { subject: string; html: string; to: string; defaultGreeting?: string } | null;
  loading: boolean;
  sending: boolean;
  error: string | null;
  sentLocal: boolean;
  greetingName: string;
  setGreetingName: (value: string) => void;
  /** Recipient for this send; starts as the invoice's clientEmail. A change is saved on send. */
  toEmail: string;
  setToEmail: (value: string) => void;
  customBody: string;
  setCustomBody: (value: string) => void;
  reviewAsk: boolean;
  setReviewAsk: (value: boolean) => void;
  /** Null when the invoice gets no automatic ask (quote, already decided, or asks off). */
  reviewAskInfo: InvoiceReviewAskInfo | null;
  showAddContact: boolean;
  setShowAddContact: (value: boolean) => void;
  openPreview: () => Promise<void>;
  confirmSend: () => Promise<void>;
  closePreview: () => void;
}

/** Static JSON request headers - module-scoped so it's a stable useCallback dep. */
const headers = { "Content-Type": "application/json" };

/**
 * Why no review ask will go out, shown in place of the checkbox. A missing contact keeps
 * the checkbox, with an "add to contacts" prompt.
 * @param info - Review ask forecast from the preview route.
 * @returns The note, or null when the checkbox shows.
 */
function reviewAskSkipText(info: InvoiceReviewAskInfo): string | null {
  if (!info.skip || info.skip === "no_contact") return null;
  if (info.skip === "asked_recently" && info.blockingAsk) {
    const gap = `you ask each person at most once every ${info.gapDays} days`;
    return info.blockingAsk.queued
      ? `No review ask with this invoice. Their review ask from another invoice goes out on ${info.blockingAsk.label}, and ${gap}.`
      : `No review ask with this invoice. You asked them for a review on ${info.blockingAsk.label}, and ${gap}.`;
  }
  if (info.skip === "google_asked" && info.blockingAsk) {
    return info.blockingAsk.queued
      ? `No review ask with this invoice. Their Google review ask from another invoice goes out on ${info.blockingAsk.label}, and each person gets one.`
      : `No review ask with this invoice. They had their Google review ask on ${info.blockingAsk.label}, and each person gets one.`;
  }
  return `No review ask with this invoice - ${reviewAskNoteLabel(info.skip)}.`;
}

/**
 * Owns the send preview's state and requests; opens once on mount when asked.
 * @param opts - Hook options.
 * @param opts.invoiceId - Invoice id used by the preview-email and send-email routes.
 * @param opts.invoiceNumber - Used in the success toast.
 * @param opts.clientName - Used in the success toast.
 * @param opts.clientEmail - Recipient; auto-open is skipped when empty.
 * @param opts.isQuote - Swaps the default body and the wording to a quote's.
 * @param opts.isPaid - Seeds the receipt body instead of the invoice one for a paid invoice.
 * @param opts.sentAt - First-sent stamp; seeds the local "already sent" flag.
 * @param opts.autoOpenSend - Open the send preview on mount when true.
 * @returns Send-flow state and actions.
 */
export function useInvoiceSend({
  invoiceId,
  invoiceNumber,
  clientName,
  clientEmail,
  isQuote,
  isPaid,
  sentAt,
  autoOpenSend,
}: {
  invoiceId: string;
  invoiceNumber: string;
  clientName: string;
  clientEmail: string;
  isQuote: boolean;
  isPaid: boolean;
  sentAt?: string | null;
  autoOpenSend: boolean;
}): InvoiceSendFlow {
  const router = useRouter();
  const { toast } = useToast();
  // Send-email preview state
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<{
    subject: string;
    html: string;
    to: string;
    defaultGreeting?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentLocal, setSentLocal] = useState<boolean>(sentAt != null);
  // Operator-typed greeting override. Empty = the preview's defaultGreeting.
  const [greetingName, setGreetingName] = useState("");
  // Recipient override; the send route saves a changed address to invoice and contact.
  const [toEmail, setToEmail] = useState(clientEmail);
  // Editable email body, seeded with the quote, receipt (paid) or invoice default.
  const [customBody, setCustomBody] = useState(
    isQuote
      ? DEFAULT_QUOTE_EMAIL_BODY
      : isPaid
        ? DEFAULT_RECEIPT_EMAIL_BODY
        : DEFAULT_INVOICE_EMAIL_BODY,
  );
  // The automatic review ask goes out unless the operator unticks it.
  const [reviewAsk, setReviewAsk] = useState(true);
  const [reviewAskInfo, setReviewAskInfo] = useState<InvoiceReviewAskInfo | null>(null);
  const [showAddContact, setShowAddContact] = useState(false);

  /**
   * Opens the send modal and fetches the preview; only the first load spins.
   */
  const openPreview = useCallback(
    async function openPreviewImpl(): Promise<void> {
      setError(null);
      if (!preview) setLoading(true);
      setPreviewOpen(true);
      try {
        const res = await fetch(`/api/business/invoices/${invoiceId}/preview-email`, {
          method: "POST",
          headers,
          body: JSON.stringify({ greetingName, customBody }),
        });
        const d = (await res.json()) as
          | {
              ok: true;
              subject: string;
              html: string;
              to: string;
              reviewAsk: InvoiceReviewAskInfo | null;
              defaultGreeting?: string;
            }
          | { error: string };
        if ("error" in d) throw new Error(d.error);
        setPreview({
          subject: d.subject,
          html: d.html,
          to: d.to,
          defaultGreeting: d.defaultGreeting,
        });
        setReviewAskInfo(d.reviewAsk);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load preview");
      } finally {
        setLoading(false);
      }
    },
    // Read fresh each call so the preview matches current edits.
    [invoiceId, greetingName, customBody, preview],
  );

  /** Confirms the send action: POSTs to send-email, refreshes on success. */
  async function confirmSend(): Promise<void> {
    setError(null);
    setSending(true);
    try {
      const res = await fetch(`/api/business/invoices/${invoiceId}/send-email`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          greetingName,
          customBody,
          toEmail,
          ...(reviewAskInfo ? { reviewAsk } : {}),
        }),
      });
      const d = (await res.json()) as { ok: true; sentAt: string } | { error: string };
      if ("error" in d) throw new Error(d.error);
      setSentLocal(true);
      setPreviewOpen(false);
      setPreview(null);
      toast(
        `${isQuote ? "Quote" : "Invoice"} ${invoiceNumber} sent to ${clientName || "client"} (${toEmail.trim()}).`,
        {
          tone: "success",
        },
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send email");
    } finally {
      setSending(false);
    }
  }

  /** Closes the send preview modal without sending. */
  const closePreview = useCallback((): void => {
    if (sending) return;
    setPreviewOpen(false);
    setPreview(null);
    setError(null);
    setReviewAsk(true);
  }, [sending]);

  // Calculator "Save & send": open the send preview once on mount.
  const didAutoOpen = useRef(false);
  useEffect(() => {
    if (autoOpenSend && clientEmail && !didAutoOpen.current) {
      didAutoOpen.current = true;
      void openPreview();
    }
  }, [autoOpenSend, clientEmail, openPreview]);

  return {
    isQuote,
    previewOpen,
    preview,
    loading,
    sending,
    error,
    sentLocal,
    greetingName,
    setGreetingName,
    toEmail,
    setToEmail,
    customBody,
    setCustomBody,
    reviewAsk,
    setReviewAsk,
    reviewAskInfo,
    showAddContact,
    setShowAddContact,
    openPreview,
    confirmSend,
    closePreview,
  };
}

/**
 * Send invoice preview modal, plus the "add to contacts" modal it can open.
 * @param props - Component props.
 * @param props.flow - Send-flow state and actions from {@link useInvoiceSend}.
 * @param props.invoiceId - Invoice id the new contact gets backfilled onto.
 * @param props.clientName - Used in the "add to contacts" link and modal.
 * @param props.clientEmail - Recipient shown until the preview loads.
 * @returns Send modal element.
 */
export function SendInvoiceModal({
  flow,
  invoiceId,
  clientName,
  clientEmail,
}: {
  flow: InvoiceSendFlow;
  invoiceId: string;
  clientName: string;
  clientEmail: string;
}): React.ReactElement {
  const {
    isQuote,
    previewOpen,
    preview,
    loading,
    sending,
    error,
    greetingName,
    setGreetingName,
    toEmail,
    setToEmail,
    customBody,
    setCustomBody,
    reviewAsk,
    setReviewAsk,
    reviewAskInfo,
    showAddContact,
    setShowAddContact,
    openPreview,
    confirmSend,
    closePreview,
  } = flow;
  const reviewAskSkipNote = reviewAskInfo ? reviewAskSkipText(reviewAskInfo) : null;

  /**
   * Backfills the invoice's contactId (best effort, like the calculator's save), then
   * re-fetches the preview so the "not in your contacts" note clears. The PATCH is awaited
   * so the preview reads the linked contact.
   * @param newContactId - The contact just added, or null when the modal was cancelled.
   */
  async function linkContactAndRefresh(newContactId: string | null | undefined): Promise<void> {
    if (newContactId) {
      await fetch(`/api/business/invoices/${invoiceId}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ contactId: newContactId }),
      }).catch(() => undefined);
    }
    await openPreview();
  }

  return (
    <>
      <Modal
        open={previewOpen}
        onClose={closePreview}
        title={isQuote ? "Send quote" : "Send invoice"}
        description={
          <>
            To: <span className="font-medium">{toEmail.trim() || preview?.to || clientEmail}</span>
          </>
        }
        size="lg"
        footer={
          <>
            <AdminButton variant="secondary" onClick={closePreview} disabled={sending}>
              Cancel
            </AdminButton>
            <AdminButton
              onClick={() => void confirmSend()}
              busy={sending}
              disabled={loading || !!error || !preview || !toEmail.trim()}
            >
              Send email
            </AdminButton>
          </>
        }
      >
        {loading && <p className="py-6 text-center text-sm text-admin-muted">Loading preview...</p>}
        {error && !loading && (
          <p className="rounded-lg border border-coquelicot-200 bg-coquelicot-100 px-4 py-3 text-sm text-coquelicot-800">
            {error}
          </p>
        )}
        {preview && !loading && (
          <div>
            <AdminField label="Send to" htmlFor="send-to-email" className="mb-4">
              <AdminInput
                id="send-to-email"
                type="email"
                value={toEmail}
                onChange={(e) => setToEmail(e.target.value)}
                placeholder={clientEmail || "name@example.com"}
                disabled={sending}
              />
              {toEmail.trim().toLowerCase() !== clientEmail.trim().toLowerCase() && (
                <p className="mt-1 text-sm text-admin-muted">
                  Replaces {clientEmail || "no email"} on this invoice and their contact (the old
                  address stays on the contact as a spare). A review ask that already went out is
                  sent again to the new address.
                </p>
              )}
            </AdminField>
            <AdminField
              label="Greeting (the person you're emailing)"
              htmlFor="greeting-name"
              className="mb-4"
            >
              <AdminInput
                id="greeting-name"
                type="text"
                value={greetingName}
                onChange={(e) => setGreetingName(e.target.value)}
                onBlur={() => void openPreview()}
                placeholder={
                  preview.defaultGreeting
                    ? `Leave blank to greet ${preview.defaultGreeting}`
                    : "John (leave blank to use the first word of the client name)"
                }
                disabled={sending}
              />
            </AdminField>
            <AdminField label="Message" htmlFor="custom-body" className="mb-4">
              <AdminTextarea
                id="custom-body"
                rows={4}
                value={customBody}
                onChange={(e) => setCustomBody(e.target.value)}
                onBlur={() => void openPreview()}
                disabled={sending}
              />
            </AdminField>
            {reviewAskSkipNote && (
              <p className="mb-4 text-sm text-admin-muted">{reviewAskSkipNote}</p>
            )}
            {reviewAskInfo && !reviewAskSkipNote && (
              <div className="mb-4">
                <label className="flex items-start gap-2 text-sm text-admin-text">
                  <input
                    type="checkbox"
                    checked={reviewAsk}
                    disabled={sending}
                    onChange={(e) => setReviewAsk(e.target.checked)}
                    className={ADMIN_CHECKBOX_CLS}
                  />
                  <span>
                    Ask for a Google review {reviewAskInfo.delayDays}{" "}
                    {reviewAskInfo.delayDays === 1 ? "day" : "days"} after they pay
                    <span className="ml-1 text-sm text-admin-muted">
                      {reviewAskInfo.dueLabel
                        ? `(a separate email on ${reviewAskInfo.dueLabel})`
                        : "(a separate email)"}
                    </span>
                  </span>
                </label>
                {reviewAsk && reviewAskInfo.skip === "no_contact" && (
                  <p className="mt-1 ml-6 text-sm text-admin-muted italic">
                    Not in your contacts yet -{" "}
                    <button
                      type="button"
                      onClick={() => setShowAddContact(true)}
                      className="font-semibold text-russian-violet not-italic underline hover:opacity-80"
                    >
                      add {clientName?.trim() || "them"} to contacts
                    </button>{" "}
                    before {reviewAskInfo.dueLabel ?? "then"} or no review ask will go out.
                  </p>
                )}
              </div>
            )}
            <p className={ADMIN_LABEL_CLS}>Subject</p>
            <p className="mb-4 text-sm font-medium text-admin-text">{preview.subject}</p>
            <p className={ADMIN_LABEL_CLS}>Body</p>
            <div className="rounded-lg border border-admin-border bg-admin-bg p-2">
              <iframe
                title={isQuote ? "Quote email preview" : "Invoice email preview"}
                srcDoc={preview.html}
                sandbox="allow-same-origin"
                className="h-105 w-full rounded bg-admin-surface"
              />
            </div>
          </div>
        )}
      </Modal>

      {showAddContact && (
        <AddToContactsModal
          name={clientName}
          email={clientEmail}
          onClose={(newContactId) => {
            setShowAddContact(false);
            void linkContactAndRefresh(newContactId);
          }}
        />
      )}
    </>
  );
}
