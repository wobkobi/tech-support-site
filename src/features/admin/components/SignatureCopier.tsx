"use client";
// src/features/admin/components/SignatureCopier.tsx
// Signature preview plus Copy and Select buttons. The preview renders the exact HTML string that
// gets copied, so what's on screen is what lands in the mail app.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { useToast } from "@/features/admin/components/ui/Toast";
import type React from "react";
import { useRef, useState } from "react";

/** Props for {@link SignatureCopier}. */
interface SignatureCopierProps {
  /** Email-safe signature HTML, rendered as the preview and copied as `text/html`. */
  html: string;
  /** Plain-text fallback copied as `text/plain`. */
  text: string;
  /** Mail account the signature belongs to, named in the iPhone steps. */
  account: string;
}

/**
 * Selects everything inside an element and leaves the selection on screen.
 * @param el - The element to select.
 */
function selectContents(el: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/**
 * Signature preview card with Copy signature and Select signature buttons.
 * @param props - Component props.
 * @param props.html - Signature HTML for the preview and the clipboard.
 * @param props.text - Plain-text fallback for the clipboard.
 * @param props.account - Mail account named in the iPhone steps.
 * @returns The preview and buttons.
 */
export function SignatureCopier({ html, text, account }: SignatureCopierProps): React.ReactElement {
  const previewRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();

  /** Shows the "Copied" state briefly. */
  function confirmCopied(): void {
    setCopied(true);
    toast("Signature copied", { tone: "success" });
    setTimeout(() => setCopied(false), 2000);
  }

  /**
   * Older-browser fallback: select the preview and copy the selection, which carries the
   * rendered HTML with it.
   * @returns Whether the copy went through.
   */
  function copyBySelection(): boolean {
    const el = previewRef.current;
    if (!el) return false;
    selectContents(el);
    // Deprecated but still the only selection-copy route where the async clipboard is refused.
    return document.execCommand("copy");
  }

  /**
   * Writes HTML and plain text to the clipboard. The write starts synchronously inside the
   * click: Safari refuses clipboard writes that happen after an `await`.
   */
  function handleCopy(): void {
    let write: Promise<void>;
    try {
      write = navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
    } catch {
      write = Promise.reject(new Error("clipboard.write unavailable"));
    }
    write.then(confirmCopied, () => {
      if (copyBySelection()) confirmCopied();
      else
        toast("Couldn't copy. Use Select signature, then Copy from the menu.", { tone: "error" });
    });
  }

  /** Selects the preview so the iOS Copy menu can take it. */
  function handleSelect(): void {
    if (previewRef.current) selectContents(previewRef.current);
  }

  return (
    <div className="space-y-4">
      {/* Always white, like the inside of a mail compose window, whatever the admin theme. */}
      <div className="overflow-x-auto rounded-lg border border-admin-border bg-white p-5 text-black scheme-light">
        <div
          id="signature-preview"
          ref={previewRef}
          // Built server-side from the identity settings with every value escaped.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <AdminButton onClick={handleCopy}>{copied ? "Copied" : "Copy signature"}</AdminButton>
        <AdminButton variant="secondary" onClick={handleSelect}>
          Select signature
        </AdminButton>
      </div>

      <div className="space-y-1 text-sm text-admin-muted">
        <p>
          iPhone: Settings &gt; Apps &gt; Mail &gt; Signature &gt; Per Account &gt; paste under{" "}
          {account}.
        </p>
        <p>
          If the pasted signature has no logo, tap Select signature, then Copy from the iPhone menu,
          and paste again.
        </p>
      </div>
    </div>
  );
}
