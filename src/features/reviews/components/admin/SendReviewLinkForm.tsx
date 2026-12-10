"use client";
// src/features/reviews/components/admin/SendReviewLinkForm.tsx
// Form for sending a review link to a past client via email or SMS.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { AdminField } from "@/features/admin/components/ui/AdminField";
import { AdminInput } from "@/features/admin/components/ui/AdminInput";
import {
  ADMIN_EYEBROW_CLS,
  ADMIN_INPUT_CLS,
  ADMIN_LINK_CLS,
} from "@/features/admin/components/ui/field-classes";
import { Modal } from "@/features/admin/components/ui/Modal";
import { useToast } from "@/features/admin/components/ui/Toast";
import { EmailInput } from "@/shared/components/EmailInput";
import { PhoneInput } from "@/shared/components/PhoneInput";
import { cn } from "@/shared/lib/cn";
import { formatDateShort } from "@/shared/lib/date-format";
import { formatNZPhone, validatePhone } from "@/shared/lib/normalise-phone";
import { useRouter } from "next/navigation";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { CopyLinkButton } from "./CopyLinkButton";
import { markReviewAskTexted } from "./use-send-review-ask";

/**
 * A contact entry used to pre-fill the review link form.
 */
export interface ContactSuggestion {
  /** Contact database ID */
  id: string;
  /** Display name */
  name: string;
  /** Email address, or null */
  email: string | null;
  /** Phone number, or null */
  phone: string | null;
  /** Street address, or null */
  address: string | null;
}

/**
 * Props for the {@link SendReviewLinkForm} component.
 */
interface SendReviewLinkFormProps {
  /** Contacts worth asking - not already reviewed, and not sent a link recently. Shown in a pre-fill dropdown. */
  contactSuggestions?: ContactSuggestion[];
  /** Start the form expanded without needing to click the toggle */
  defaultOpen?: boolean;
  /** Pre-fill the fields for one person, e.g. arriving from a contact's detail page. SMS mode is chosen when they have a phone but no email. */
  prefill?: { name: string; email: string | null; phone: string | null };
  /** Scroll the form into view and focus its first field on mount (the quick actions shortcut). */
  focusOnMount?: boolean;
}

/**
 * Form for sending a review link to a past client via email or generating SMS text.
 * Email mode shows a rendered preview before sending.
 * @param props - Component props.
 * @param props.contactSuggestions - Contacts worth asking (not already reviewed, not sent a link recently), shown in a pre-fill dropdown.
 * @param props.defaultOpen - Start the form expanded. Defaults to false.
 * @param props.prefill - Pre-fill the fields for one person (name + email/phone).
 * @param props.focusOnMount - Scroll into view and focus the first field on mount.
 * @returns Send review link form element.
 */
export function SendReviewLinkForm({
  contactSuggestions = [],
  defaultOpen = false,
  prefill,
  focusOnMount = false,
}: SendReviewLinkFormProps): React.ReactElement {
  const { toast } = useToast();
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusOnMount) return;
    rootRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    rootRef.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
  }, [focusOnMount]);
  // Prefer email; fall back to SMS only when there's a phone but no email.
  const [mode, setMode] = useState<"email" | "sms">(
    prefill && !prefill.email && prefill.phone ? "sms" : "email",
  );
  const [contactSearch, setContactSearch] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(prefill?.name ?? "");
  const [email, setEmail] = useState(prefill?.email ?? "");
  const [phoneInput, setPhoneInput] = useState(prefill?.phone ? formatNZPhone(prefill.phone) : "");
  const [loading, setLoading] = useState(false);
  const [smsText, setSmsText] = useState<string | null>(null);
  /** Contact the copied text stamps as asked; cleared once it has. */
  const [smsContactId, setSmsContactId] = useState<string | null>(null);
  /** Set when they were asked before: their link and when, so Send again can follow. */
  const [existing, setExisting] = useState<{ url: string; askedAt: string | null } | null>(null);
  const [copied, setCopied] = useState(false);
  /** Rendered HTML preview returned from the preview API (email mode only). */
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);

  /** Resets transient results (preview, SMS text, existing-link). Does NOT clear form fields. */
  function resetState(): void {
    setSmsText(null);
    setExisting(null);
    setPreviewHtml(null);
  }

  /** Clears all form fields after a successful send. */
  function clearFields(): void {
    setName("");
    setEmail("");
    setPhoneInput("");
  }

  /**
   * Fetches the email preview HTML from the server and stores it in state.
   * @param e - Form submit event.
   * @returns Promise resolving when the preview is loaded.
   */
  async function handlePreview(e: React.SyntheticEvent): Promise<void> {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/admin/preview-review-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = (await res.json()) as { ok?: boolean; html?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Request failed");
      setPreviewHtml(data.html ?? "");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Something went wrong.", { tone: "error" });
    } finally {
      setLoading(false);
    }
  }

  /**
   * Sends the review link email (called after the admin confirms the preview, or from
   * Send again once they've been told the person was asked before).
   * @param resend - Send even though they were asked before.
   * @returns Promise resolving when the send completes.
   */
  async function handleSend(resend = false): Promise<void> {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/send-review-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, mode: "email", resend }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        reviewUrl?: string;
        existing?: boolean;
        askedAt?: string | null;
      };
      if (!res.ok) throw new Error(data.error ?? "Request failed");

      setPreviewHtml(null);
      if (data.existing && data.reviewUrl) {
        // Asked before: say when, and offer Send again or the link to copy.
        // Stays inline - it is a result to act on, not a notification.
        setExisting({ url: data.reviewUrl, askedAt: data.askedAt ?? null });
      } else {
        setExisting(null);
        toast("Review link sent.", { tone: "success" });
        clearFields();
        router.refresh();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Something went wrong.", { tone: "error" });
    } finally {
      setLoading(false);
    }
  }

  /**
   * Generates the SMS copy text.
   * @param resend - Write it even though they were asked before.
   * @returns Promise resolving when the text is ready.
   */
  async function generateSms(resend: boolean): Promise<void> {
    setLoading(true);
    setSmsText(null);
    setExisting(null);
    try {
      const res = await fetch("/api/admin/send-review-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone: phoneInput, mode: "sms", resend }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        reviewUrl?: string;
        smsText?: string;
        contactId?: string;
        existing?: boolean;
        askedAt?: string | null;
      };
      if (!res.ok) throw new Error(data.error ?? "Request failed");

      if (data.existing && data.reviewUrl) {
        setExisting({ url: data.reviewUrl, askedAt: data.askedAt ?? null });
      } else if (data.smsText) {
        // Composed server-side so the operator + business name come from the
        // live identity settings.
        setSmsText(data.smsText);
        setSmsContactId(data.contactId ?? null);
        clearFields();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Something went wrong.", { tone: "error" });
    } finally {
      setLoading(false);
    }
  }

  /**
   * Handles SMS form submission.
   * @param e - Form submit event.
   * @returns Promise resolving when the text is ready.
   */
  async function handleSmsSubmit(e: React.SyntheticEvent): Promise<void> {
    e.preventDefault();
    await generateSms(false);
  }

  /**
   * Copies the SMS text to the clipboard, then records the ask once.
   * @returns Promise resolving when the copy completes.
   */
  async function handleCopy(): Promise<void> {
    if (!smsText) return;
    await navigator.clipboard.writeText(smsText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    if (!smsContactId) return;
    const error = await markReviewAskTexted(smsContactId);
    if (error) {
      toast(`Copied, but it isn't marked as asked: ${error}`, { tone: "error" });
      return;
    }
    setSmsContactId(null);
    router.refresh();
  }

  const phoneCheck = validatePhone(phoneInput);
  const phoneE164 = phoneCheck.e164;
  const phoneValid = phoneCheck.result === "ok";

  /**
   * Pre-fills the form fields from a selected contact suggestion.
   * @param id - The contact id to look up, or empty string to clear.
   */
  function applyContact(id: string): void {
    const c = contactSuggestions.find((s) => s.id === id);
    if (!c) return;
    resetState();
    setName(c.name);
    setEmail(c.email ?? "");
    setPhoneInput(c.phone ? formatNZPhone(c.phone) : "");
  }

  return (
    <div ref={rootRef}>
      {!defaultOpen && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen((v) => !v);
            resetState();
            clearFields();
          }}
          className={cn("w-full text-left text-[0.9375rem]", ADMIN_LINK_CLS)}
        >
          {open ? "Hide form" : "+ Send review link to past client"}
        </button>
      )}

      {open && (
        <div className="mt-4 flex flex-col gap-3">
          {/* Contact picker - only shown when there are suggestions */}
          {contactSuggestions.length > 0 && (
            <div
              ref={pickerRef}
              className="relative"
              onBlur={(e) => {
                if (!pickerRef.current?.contains(e.relatedTarget)) setListOpen(false);
              }}
            >
              <AdminField label="Pick an existing contact" htmlFor="srl-contact-search">
                <AdminInput
                  id="srl-contact-search"
                  type="search"
                  placeholder="Search by name, address or email…"
                  value={contactSearch}
                  onFocus={() => setListOpen(true)}
                  onChange={(e) => {
                    setContactSearch(e.target.value);
                    setListOpen(true);
                  }}
                />
              </AdminField>
              {listOpen && (
                <div className="absolute top-full z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-admin-border bg-admin-surface shadow-lg">
                  {contactSuggestions
                    .filter((c) => {
                      const q = contactSearch.toLowerCase();
                      return (
                        !q ||
                        c.name.toLowerCase().includes(q) ||
                        c.email?.toLowerCase().includes(q) ||
                        c.address?.toLowerCase().includes(q) ||
                        c.phone?.includes(q)
                      );
                    })
                    .map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        tabIndex={0}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          applyContact(c.id);
                          setContactSearch("");
                          setListOpen(false);
                        }}
                        className="flex w-full flex-col gap-0.5 px-3 py-2.5 text-left hover:bg-admin-bg"
                      >
                        <span className="text-[0.9375rem] font-medium text-admin-text">
                          {c.name}
                        </span>
                        {c.address && (
                          <span className="text-sm text-admin-text-secondary">{c.address}</span>
                        )}
                        <span className="text-sm text-admin-muted">
                          {[c.email, c.phone].filter(Boolean).join(" · ") || "No contact info"}
                        </span>
                      </button>
                    ))}
                  {contactSuggestions.filter((c) => {
                    const q = contactSearch.toLowerCase();
                    return (
                      !q ||
                      c.name.toLowerCase().includes(q) ||
                      c.email?.toLowerCase().includes(q) ||
                      c.address?.toLowerCase().includes(q) ||
                      c.phone?.includes(q)
                    );
                  }).length === 0 && (
                    <p className="px-3 py-2.5 text-sm text-admin-muted">No contacts found</p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Mode toggle */}
          <div className="flex gap-2">
            {(["email", "sms"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  resetState();
                }}
                aria-pressed={mode === m}
                className={cn(
                  "h-10 rounded-md border px-4 text-sm font-semibold transition-colors",
                  mode === m
                    ? "border-russian-violet bg-russian-violet/10 text-russian-violet"
                    : "border-admin-border-strong bg-admin-surface text-admin-text-secondary hover:border-russian-violet",
                )}
              >
                {m === "email" ? "📧 Email" : "💬 SMS"}
              </button>
            ))}
          </div>

          {/* Email mode: form, with the preview + confirm send in a dialog over
              it. The form stays mounted underneath so backing out of the preview
              returns the typed details untouched. */}
          {mode === "email" && (
            <form onSubmit={handlePreview} className="flex flex-col gap-3">
              <div className="flex flex-col gap-2">
                <AdminInput
                  type="text"
                  autoComplete="off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name"
                  required
                />
                <EmailInput
                  id="srl-email"
                  value={email}
                  onChange={setEmail}
                  placeholder="Email address"
                  autoComplete="off"
                  required
                  className={ADMIN_INPUT_CLS}
                />
              </div>
              <AdminButton
                type="submit"
                variant="outline"
                disabled={loading}
                className="self-start"
              >
                {loading ? "Loading preview..." : "Preview email"}
              </AdminButton>
            </form>
          )}

          {/* Email preview - exactly what the client receives, so the send is a
              confirmation of something seen rather than a leap of faith. */}
          <Modal
            open={mode === "email" && previewHtml !== null}
            onClose={() => setPreviewHtml(null)}
            title="Preview review link email"
            description={email ? `Sending to ${email}` : undefined}
            size="lg"
            footer={
              <>
                <AdminButton variant="secondary" onClick={() => setPreviewHtml(null)}>
                  Back
                </AdminButton>
                <AdminButton onClick={() => void handleSend()} busy={loading}>
                  {loading ? "Sending..." : "Send email"}
                </AdminButton>
              </>
            }
          >
            <iframe
              srcDoc={previewHtml ?? ""}
              title="Email preview"
              className="h-[60vh] w-full rounded-lg border border-admin-border"
              sandbox="allow-same-origin"
            />
          </Modal>

          {/* SMS mode */}
          {mode === "sms" && (
            <form onSubmit={handleSmsSubmit} className="flex flex-col gap-3">
              <div className="flex flex-col gap-2">
                <AdminInput
                  type="text"
                  autoComplete="off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name"
                  required
                />
                <PhoneInput
                  id="srl-phone"
                  value={phoneInput}
                  onChange={setPhoneInput}
                  autoComplete="off"
                  required
                  hideError
                  className={ADMIN_INPUT_CLS}
                />
              </div>
              {phoneInput && (
                <p
                  className={cn(
                    "-mt-1 text-sm",
                    phoneValid ? "text-admin-muted" : "text-coquelicot-600",
                  )}
                >
                  {phoneValid ? `Stored as: ${phoneE164}` : "Invalid phone number"}
                </p>
              )}
              <AdminButton
                type="submit"
                variant="outline"
                disabled={loading || (!!phoneInput && !phoneValid)}
                className="self-start"
              >
                {loading ? "Generating..." : "Generate text"}
              </AdminButton>
            </form>
          )}

          {/* Asked before - say when, and let the operator send it again anyway */}
          {existing && (
            <div className="rounded-lg border border-admin-border bg-admin-bg p-3">
              <p className="mb-2 text-sm font-semibold text-admin-text">
                {existing.askedAt
                  ? `Already asked on ${formatDateShort(existing.askedAt)}.`
                  : "Already asked before."}
              </p>
              <p className="mb-3 text-sm break-all text-admin-muted">{existing.url}</p>
              <div className="flex flex-wrap items-center gap-2">
                <AdminButton
                  busy={loading}
                  size="xs"
                  onClick={() => void (mode === "email" ? handleSend(true) : generateSms(true))}
                >
                  {mode === "email" ? "Send again" : "Write the text again"}
                </AdminButton>
                <CopyLinkButton url={existing.url} />
              </div>
            </div>
          )}

          {/* SMS copy box */}
          {smsText && (
            <div className="rounded-lg border border-admin-border bg-admin-bg p-3">
              <p className={cn("mb-2", ADMIN_EYEBROW_CLS)}>Copy and send from your phone</p>
              <p className="mb-3 text-sm leading-relaxed text-admin-text">{smsText}</p>
              <AdminButton variant="outline" onClick={handleCopy} size="xs">
                {copied ? "Copied!" : "Copy message"}
              </AdminButton>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
