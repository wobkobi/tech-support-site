"use client";
// src/features/reviews/components/admin/use-send-review-ask.tsx
// Shared dialog for hand-sending a review ask: email previews before sending, a text is
// composed server-side to copy (no SMS provider). Both pass `resend` to reuse the link.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { Modal } from "@/features/admin/components/ui/Modal";
import { useToast } from "@/features/admin/components/ui/Toast";
import { apiFetch } from "@/shared/lib/api-client";
import { formatDateShort } from "@/shared/lib/date-format";
import { useRouter } from "next/navigation";
import type React from "react";
import { useRef, useState } from "react";

/** The person a review ask is about to go to. */
export interface ReviewAskTarget {
  name: string;
  email: string | null;
  phone: string | null;
  /** ISO time of their latest ask by any route, or null when never asked. */
  lastAskedAt: string | null;
}

type DialogState =
  | { kind: "closed" }
  | { kind: "email"; target: ReviewAskTarget; html: string | null }
  | {
      kind: "sms";
      target: ReviewAskTarget;
      text: string | null;
      /** Contact the copy stamps as asked; cleared once it has. */
      contactId: string | null;
    };

/** What {@link useSendReviewAsk} hands back. */
export interface SendReviewAsk {
  /** Opens the dialog for one person on the given channel. */
  start: (target: ReviewAskTarget, channel: "email" | "sms") => void;
  /** The dialog element; render it once, anywhere in the component. */
  dialog: React.ReactElement;
}

/**
 * Records a copied review text as sent: there's no SMS provider, so the copy is the last step
 * the site sees.
 * @param contactId - Contact the text is for.
 * @returns The error to show, or null once it's recorded.
 */
export async function markReviewAskTexted(contactId: string): Promise<string | null> {
  const res = await apiFetch(`/api/admin/contacts/${contactId}/review-link-texted`, {
    method: "POST",
  });
  return res.ok ? null : res.error;
}

/**
 * Hand-send a review ask from a list row: preview then send for email, copy for text.
 * @param onSent - Called after an ask goes out (a text once it's copied and recorded), with the
 *   person and the channel.
 * @returns The opener and the dialog element.
 */
export function useSendReviewAsk(
  onSent?: (target: ReviewAskTarget, channel: "email" | "sms") => void,
): SendReviewAsk {
  const { toast } = useToast();
  const router = useRouter();
  const [state, setState] = useState<DialogState>({ kind: "closed" });
  // Bumped by every start() and close(), so a load that finishes after the dialog was closed
  // (or reopened for someone else) is dropped instead of reopening it.
  const requestSeq = useRef(0);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);

  /**
   * Opens the dialog and loads its content: the rendered email, or the text to copy.
   * @param target - Who the ask is for.
   * @param channel - Email or text.
   */
  async function start(target: ReviewAskTarget, channel: "email" | "sms"): Promise<void> {
    const seq = ++requestSeq.current;
    setCopied(false);
    if (channel === "email") {
      setState({ kind: "email", target, html: null });
      const res = await apiFetch<{ html: string }>("/api/admin/preview-review-email", {
        method: "POST",
        json: { name: target.name },
      });
      if (seq !== requestSeq.current) return;
      if (!res.ok) {
        toast(res.error, { tone: "error" });
        setState({ kind: "closed" });
        return;
      }
      setState({ kind: "email", target, html: res.data.html });
      return;
    }
    setState({ kind: "sms", target, text: null, contactId: null });
    const res = await apiFetch<{ smsText: string; contactId: string }>(
      "/api/admin/send-review-link",
      {
        method: "POST",
        json: { name: target.name, phone: target.phone, mode: "sms", resend: true },
      },
    );
    if (seq !== requestSeq.current) return;
    if (!res.ok) {
      toast(res.error, { tone: "error" });
      setState({ kind: "closed" });
      return;
    }
    setState({ kind: "sms", target, text: res.data.smsText, contactId: res.data.contactId });
  }

  /** Sends the previewed email. */
  async function sendEmail(): Promise<void> {
    if (state.kind !== "email") return;
    const { target } = state;
    setSending(true);
    const res = await apiFetch("/api/admin/send-review-link", {
      method: "POST",
      json: { name: target.name, email: target.email, mode: "email", resend: true },
    });
    setSending(false);
    if (!res.ok) {
      toast(res.error, { tone: "error" });
      return;
    }
    toast(`Review ask sent to ${target.name}.`, { tone: "success" });
    setState({ kind: "closed" });
    onSent?.(target, "email");
    router.refresh();
  }

  /** Copies the composed text, then records the ask once. */
  async function copyText(): Promise<void> {
    if (state.kind !== "sms" || !state.text) return;
    await navigator.clipboard.writeText(state.text);
    setCopied(true);
    if (!state.contactId) return;
    const seq = requestSeq.current;
    const error = await markReviewAskTexted(state.contactId);
    if (error) {
      toast(`Copied, but it isn't marked as asked: ${error}`, { tone: "error" });
      return;
    }
    if (seq === requestSeq.current) setState({ ...state, contactId: null });
    onSent?.(state.target, "sms");
    router.refresh();
  }

  /** Closes whichever dialog is open and drops any load still in flight. */
  function close(): void {
    requestSeq.current++;
    setState({ kind: "closed" });
  }

  const target = state.kind === "closed" ? null : state.target;
  const lastAsked = target?.lastAskedAt
    ? `Last asked ${formatDateShort(target.lastAskedAt)}.`
    : "Not asked before.";

  const dialog = (
    <>
      <Modal
        open={state.kind === "email"}
        onClose={close}
        title={`Review ask for ${target?.name ?? ""}`}
        description={`To ${target?.email ?? ""}. ${lastAsked}`}
        size="lg"
        footer={
          <>
            <AdminButton variant="secondary" onClick={close}>
              Cancel
            </AdminButton>
            <AdminButton
              onClick={() => void sendEmail()}
              busy={sending}
              disabled={state.kind !== "email" || state.html === null}
            >
              {sending ? "Sending..." : "Send email"}
            </AdminButton>
          </>
        }
      >
        {state.kind === "email" && state.html !== null ? (
          <iframe
            srcDoc={state.html}
            title="Email preview"
            className="h-[60vh] w-full rounded-lg border border-admin-border"
            sandbox="allow-same-origin"
          />
        ) : (
          <p className="text-sm text-admin-muted">Loading the email...</p>
        )}
      </Modal>

      <Modal
        open={state.kind === "sms"}
        onClose={close}
        title={`Text for ${target?.name ?? ""}`}
        description={`Copy it and send it from your phone. ${lastAsked}`}
        footer={
          <>
            <AdminButton variant="secondary" onClick={close}>
              Close
            </AdminButton>
            <AdminButton
              onClick={() => void copyText()}
              disabled={state.kind !== "sms" || state.text === null}
            >
              {copied ? "Copied!" : "Copy message"}
            </AdminButton>
          </>
        }
      >
        <p className="text-sm leading-relaxed whitespace-pre-line text-admin-text">
          {state.kind === "sms" && state.text !== null ? state.text : "Writing the text..."}
        </p>
      </Modal>
    </>
  );

  /**
   * Fire-and-forget wrapper so row buttons can call {@link start} from onClick.
   * @param t - Who the ask is for.
   * @param channel - Email or text.
   */
  function open(t: ReviewAskTarget, channel: "email" | "sms"): void {
    void start(t, channel);
  }

  return { start: open, dialog };
}
