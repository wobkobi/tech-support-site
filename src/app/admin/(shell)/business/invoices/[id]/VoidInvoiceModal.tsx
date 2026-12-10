"use client";
// src/app/admin/(shell)/business/invoices/[id]/VoidInvoiceModal.tsx
// Void flow for the invoice detail page: state and requests, and the modal that previews
// the notification and warns about linked income.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { AdminField } from "@/features/admin/components/ui/AdminField";
import { AdminInput } from "@/features/admin/components/ui/AdminInput";
import { AdminTextarea } from "@/features/admin/components/ui/AdminTextarea";
import { Modal } from "@/features/admin/components/ui/Modal";
import { useToast } from "@/features/admin/components/ui/Toast";
import { ADMIN_CHECKBOX_CLS, ADMIN_LABEL_CLS } from "@/features/admin/components/ui/field-classes";
import { formatNZD } from "@/features/business/lib/business";
import {
  DEFAULT_VOID_EMAIL_BODY,
  DEFAULT_VOID_QUOTE_EMAIL_BODY,
} from "@/features/business/lib/invoice-email-defaults";
import { useRouter } from "next/navigation";
import type React from "react";
import { useCallback, useState } from "react";

/** Count + dollar total of income entries linked to this invoice. */
export interface LinkedIncome {
  count: number;
  total: number;
}

/** Void-flow state and actions returned by {@link useInvoiceVoid}. */
export interface InvoiceVoidFlow {
  voidModalOpen: boolean;
  voiding: boolean;
  error: string | null;
  voidGreetingName: string;
  setVoidGreetingName: (value: string) => void;
  voidCustomBody: string;
  setVoidCustomBody: (value: string) => void;
  voidSendNotification: boolean;
  setVoidSendNotification: (value: boolean) => void;
  voidPreview: { subject: string; html: string; to: string; defaultGreeting?: string } | null;
  voidPreviewLoading: boolean;
  openVoidModal: () => void;
  resendVoidNotification: () => void;
  loadVoidPreview: (greetingOverride?: string, bodyOverride?: string) => Promise<void>;
  submitVoid: (opts: {
    sendNotification: boolean;
    greetingName?: string;
    customBody?: string;
  }) => Promise<void>;
  closeVoidModal: () => void;
}

/** Static JSON request headers - module-scoped so it's a stable useCallback dep. */
const headers = { "Content-Type": "application/json" };

/**
 * Owns the void modal's state and the preview/void requests.
 * @param opts - Hook options.
 * @param opts.invoiceId - Invoice id used by the preview-void-email and void routes.
 * @param opts.clientEmail - Recipient; with none the void goes through silently.
 * @param opts.isQuote - Seeds the withdrawn-quote body instead of the void-invoice one.
 * @param opts.onVoided - Called after a successful void so the caller can flip its status.
 * @returns Void-flow state and actions.
 */
export function useInvoiceVoid({
  invoiceId,
  clientEmail,
  isQuote,
  onVoided,
}: {
  invoiceId: string;
  clientEmail: string;
  isQuote: boolean;
  onVoided: () => void;
}): InvoiceVoidFlow {
  const router = useRouter();
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);

  // Void modal state.
  const [voidModalOpen, setVoidModalOpen] = useState(false);
  const [voidGreetingName, setVoidGreetingName] = useState("");
  const defaultBody = isQuote ? DEFAULT_VOID_QUOTE_EMAIL_BODY : DEFAULT_VOID_EMAIL_BODY;
  const [voidCustomBody, setVoidCustomBody] = useState(defaultBody);
  const [voidSendNotification, setVoidSendNotification] = useState(true);
  const [voidPreview, setVoidPreview] = useState<{
    subject: string;
    html: string;
    to: string;
    defaultGreeting?: string;
  } | null>(null);
  const [voidPreviewLoading, setVoidPreviewLoading] = useState(false);

  /**
   * Opens the SENT/PAID void modal with the message reset to the default.
   */
  function openVoidModal(): void {
    setError(null);
    setVoidCustomBody(defaultBody);
    setVoidGreetingName("");
    setVoidSendNotification(Boolean(clientEmail));
    setVoidModalOpen(true);
    // Pass the reset values explicitly; the setters above haven't applied yet.
    void loadVoidPreview("", defaultBody);
  }

  /**
   * Reopens the void modal on a VOIDED invoice to resend the notification (idempotent).
   */
  function resendVoidNotification(): void {
    if (!clientEmail) return;
    setError(null);
    setVoidCustomBody(defaultBody);
    setVoidGreetingName("");
    setVoidSendNotification(true);
    setVoidModalOpen(true);
    void loadVoidPreview("", defaultBody);
  }

  /**
   * Fetches the void notification preview; only the first load spins.
   * @param greetingOverride - Greeting to preview instead of state (avoids a stale closure).
   * @param bodyOverride - Body to preview instead of component state.
   */
  async function loadVoidPreview(greetingOverride?: string, bodyOverride?: string): Promise<void> {
    if (!clientEmail) return;
    setError(null);
    if (!voidPreview) setVoidPreviewLoading(true);
    try {
      const res = await fetch(`/api/business/invoices/${invoiceId}/preview-void-email`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          greetingName: greetingOverride ?? voidGreetingName,
          customBody: bodyOverride ?? voidCustomBody,
        }),
      });
      const d = (await res.json()) as
        | { ok: true; subject: string; html: string; to: string; defaultGreeting?: string }
        | { error: string };
      if ("error" in d) throw new Error(d.error);
      setVoidPreview({
        subject: d.subject,
        html: d.html,
        to: d.to,
        defaultGreeting: d.defaultGreeting,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load preview");
    } finally {
      setVoidPreviewLoading(false);
    }
  }

  /**
   * Posts the void and updates local state, for both the silent DRAFT path and the modal.
   * @param opts - Whether to notify + any operator overrides.
   * @param opts.sendNotification - True to email the client; false to void silently.
   * @param opts.greetingName - Optional override for the email greeting.
   * @param opts.customBody - Optional override for the email body.
   */
  async function submitVoid(opts: {
    sendNotification: boolean;
    greetingName?: string;
    customBody?: string;
  }): Promise<void> {
    setError(null);
    setVoiding(true);
    try {
      const res = await fetch(`/api/business/invoices/${invoiceId}/void`, {
        method: "POST",
        headers,
        body: JSON.stringify(opts),
      });
      const d = (await res.json()) as
        | {
            ok: true;
            voidedAt: string | null;
            notified: boolean;
            incomeEntryCount: number;
            alreadyVoided: boolean;
          }
        | { error: string };
      if ("error" in d) throw new Error(d.error);
      onVoided();
      setVoidModalOpen(false);
      // A remaining ledger entry or failed email downgrades the toast to a warning.
      const parts: string[] = [];
      if (d.alreadyVoided) {
        parts.push(
          d.notified ? "Notification re-sent." : "Notification re-send failed - check server logs.",
        );
      } else {
        parts.push(isQuote ? "Quote voided." : "Invoice voided.");
        if (opts.sendNotification) {
          parts.push(
            d.notified ? "Client notified." : "Notification email failed - send manually.",
          );
        }
      }
      if (d.incomeEntryCount > 0) {
        parts.push(
          `${d.incomeEntryCount} linked income entr${d.incomeEntryCount === 1 ? "y" : "ies"} remain - reverse manually in the ledger.`,
        );
      }
      const failed = (opts.sendNotification && !d.notified) || d.incomeEntryCount > 0;
      toast(parts.join(" "), { tone: failed ? "warning" : "success" });
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Could not void ${isQuote ? "quote" : "invoice"}`,
      );
      toast(
        err instanceof Error ? err.message : `Could not void ${isQuote ? "quote" : "invoice"}`,
        { tone: "error" },
      );
    } finally {
      setVoiding(false);
    }
  }

  /** Closes the void modal without submitting. Disabled while a void is in-flight. */
  const closeVoidModal = useCallback((): void => {
    if (voiding) return;
    setVoidModalOpen(false);
    setError(null);
    setVoidPreview(null);
  }, [voiding]);

  return {
    voidModalOpen,
    voiding,
    error,
    voidGreetingName,
    setVoidGreetingName,
    voidCustomBody,
    setVoidCustomBody,
    voidSendNotification,
    setVoidSendNotification,
    voidPreview,
    voidPreviewLoading,
    openVoidModal,
    resendVoidNotification,
    loadVoidPreview,
    submitVoid,
    closeVoidModal,
  };
}

/**
 * Void invoice / resend-notification modal.
 * @param props - Component props.
 * @param props.flow - Void-flow state and actions from {@link useInvoiceVoid}.
 * @param props.invoiceNumber - Used in the fallback subject line.
 * @param props.clientName - Used in the greeting placeholder.
 * @param props.clientEmail - Recipient; with none the modal explains the silent void.
 * @param props.isQuote - Swaps the wording and the default body to a quote's.
 * @param props.isVoided - True when re-sending the notification on a VOIDED invoice.
 * @param props.linkedIncome - Linked income count + total for the pre-flight warning.
 * @returns Void modal element.
 */
export function VoidInvoiceModal({
  flow,
  invoiceNumber,
  clientName,
  clientEmail,
  isQuote,
  isVoided,
  linkedIncome,
}: {
  flow: InvoiceVoidFlow;
  invoiceNumber: string;
  clientName: string;
  clientEmail: string;
  isQuote: boolean;
  isVoided: boolean;
  linkedIncome: LinkedIncome;
}): React.ReactElement {
  const {
    voidModalOpen,
    voiding,
    error,
    voidGreetingName,
    setVoidGreetingName,
    voidCustomBody,
    setVoidCustomBody,
    voidSendNotification,
    setVoidSendNotification,
    voidPreview,
    voidPreviewLoading,
    loadVoidPreview,
    submitVoid,
    closeVoidModal,
  } = flow;
  const noun = isQuote ? "quote" : "invoice";
  const defaultBody = isQuote ? DEFAULT_VOID_QUOTE_EMAIL_BODY : DEFAULT_VOID_EMAIL_BODY;

  return (
    <Modal
      open={voidModalOpen}
      onClose={closeVoidModal}
      dirty={!voiding && (voidGreetingName !== "" || voidCustomBody !== defaultBody)}
      title={isVoided ? "Resend void notification" : `Void ${noun}`}
      description={
        clientEmail ? (
          isVoided ? (
            <>
              Re-send the void notification to <span className="font-medium">{clientEmail}</span>.
              The {noun} stays voided either way.
            </>
          ) : (
            <>
              This {noun} was sent to <span className="font-medium">{clientEmail}</span>. Notify
              them so they don't pay the original.
            </>
          )
        ) : (
          "No client email on file - voiding silently."
        )
      }
      size="lg"
      footer={
        <>
          <AdminButton variant="secondary" onClick={closeVoidModal} disabled={voiding}>
            Cancel
          </AdminButton>
          <AdminButton
            variant={isVoided ? "primary" : "danger"}
            busy={voiding}
            onClick={() =>
              void submitVoid({
                sendNotification: Boolean(clientEmail) && voidSendNotification,
                greetingName: voidGreetingName || undefined,
                customBody: voidCustomBody,
              })
            }
          >
            {isVoided
              ? "Send notification"
              : clientEmail && voidSendNotification
                ? "Void & notify"
                : `Void ${noun}`}
          </AdminButton>
        </>
      }
    >
      {error && (
        <p className="mb-4 rounded-lg border border-coquelicot-200 bg-coquelicot-100 px-4 py-3 text-sm text-coquelicot-800">
          {error}
        </p>
      )}

      {/* Pre-flight: voiding does not reverse a recorded payment's ledger row. */}
      {linkedIncome.count > 0 && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          This {noun} has {linkedIncome.count} linked income entr
          {linkedIncome.count === 1 ? "y" : "ies"} totalling {formatNZD(linkedIncome.total)}.
          Voiding won't reverse {linkedIncome.count === 1 ? "it" : "them"} - reverse manually in the
          ledger.
        </p>
      )}

      {clientEmail ? (
        <>
          <label className="mb-3 flex items-start gap-2 text-sm text-admin-text">
            <input
              type="checkbox"
              checked={voidSendNotification}
              onChange={(e) => setVoidSendNotification(e.target.checked)}
              disabled={voiding}
              className={ADMIN_CHECKBOX_CLS}
            />
            <span>
              Send notification email to <strong>{clientEmail}</strong>
            </span>
          </label>

          {voidSendNotification && (
            <>
              <AdminField
                label="Greeting (the person you're emailing)"
                htmlFor="void-greeting-name"
                className="mb-4"
              >
                <AdminInput
                  id="void-greeting-name"
                  type="text"
                  value={voidGreetingName}
                  onChange={(e) => setVoidGreetingName(e.target.value)}
                  onBlur={() => void loadVoidPreview()}
                  placeholder={
                    voidPreview?.defaultGreeting
                      ? `Leave blank to greet ${voidPreview.defaultGreeting}`
                      : `${clientName?.trim().split(" ")[0] || "First name"} (leave blank to use the first word of the client name)`
                  }
                  disabled={voiding}
                />
              </AdminField>
              <AdminField label="Message" htmlFor="void-custom-body" className="mb-4">
                <AdminTextarea
                  id="void-custom-body"
                  rows={5}
                  value={voidCustomBody}
                  onChange={(e) => setVoidCustomBody(e.target.value)}
                  onBlur={() => void loadVoidPreview()}
                  disabled={voiding}
                />
              </AdminField>
              <p className={ADMIN_LABEL_CLS}>Subject</p>
              <p className="mb-4 text-sm font-medium text-admin-text">
                {voidPreview?.subject ??
                  `${isQuote ? "Quote" : "Invoice"} ${invoiceNumber} - voided`}
              </p>
              <p className={ADMIN_LABEL_CLS}>Body</p>
              <div className="rounded-lg border border-admin-border bg-admin-bg p-2">
                {voidPreviewLoading && !voidPreview ? (
                  <p className="p-6 text-center text-sm text-admin-muted">Loading preview...</p>
                ) : voidPreview ? (
                  <iframe
                    title="Void notification email preview"
                    srcDoc={voidPreview.html}
                    sandbox="allow-same-origin"
                    className="h-105 w-full rounded bg-admin-surface"
                  />
                ) : null}
              </div>
              <p className="mt-3 text-sm text-admin-muted italic">
                The VOIDED-stamped PDF will be attached automatically.
              </p>
            </>
          )}
        </>
      ) : (
        <p className="text-sm text-admin-text-secondary">
          No notification will be sent. The {noun} will be marked VOIDED and the Drive PDF will get
          a diagonal VOID stamp.
        </p>
      )}
    </Modal>
  );
}
