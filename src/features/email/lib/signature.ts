// src/features/email/lib/signature.ts
// Harrison's pasteable mail-app signature (iOS Mail, Gmail, Mac Mail), built once as HTML and as
// plain text. The admin preview renders the same HTML string that gets copied, so they can't drift.

import { escapeHtml } from "@/features/email/lib/email-core";
import type { IdentitySettings } from "@/shared/lib/settings/types";

/** Job title line; not part of the identity settings. */
export const SIGNATURE_TITLE = "Owner / Technician";

/**
 * Logo path on the site. Pasted signatures hotlink it from every email ever sent, so the file
 * must never be renamed or moved.
 */
export const SIGNATURE_LOGO_PATH = "/assets/email-signature-280x95.png";

/** Logo display width: the PNG's real width, so it isn't upscaled and blurred. */
const LOGO_WIDTH = 280;

/** Link colour; body text has none so each mail app's dark mode can recolour it. */
const LINK_COLOUR = "#1a73e8";

/** The two forms one copy writes to the clipboard. */
export interface Signature {
  /** Email-safe HTML: one table, inline styles only. */
  html: string;
  /** Plain-text fallback for apps that drop the HTML. */
  text: string;
}

/**
 * One signature line: its text, an optional link and emoji, and whether it's bold.
 * `null` marks a blank spacer line.
 */
type SignatureLine = { text: string; href?: string; icon?: string; bold?: boolean } | null;

/**
 * The signature lines in order, matching the current Gmail version.
 * @param identity - Live business identity.
 * @param siteUrl - Absolute site origin, e.g. `https://www.tothepoint.co.nz`.
 * @returns Lines top to bottom, with `null` for blank lines.
 */
function signatureLines(identity: IdentitySettings, siteUrl: string): SignatureLine[] {
  return [
    { text: identity.name, bold: true },
    { text: SIGNATURE_TITLE },
    { text: identity.company },
    null,
    { text: identity.phone, href: identity.phoneTel, icon: "📞" },
    { text: identity.email, href: `mailto:${identity.email}`, icon: "✉️" },
    { text: siteUrl, href: siteUrl, icon: "🌐" },
    null,
    { text: identity.location },
  ];
}

/**
 * Builds the signature as email-safe HTML and plain text. Mail apps ignore stylesheets and
 * classes, and `<p>` tags pick up large gaps in iOS Mail, so it's table rows with inline styles.
 * @param identity - Live business identity.
 * @param siteUrl - Absolute site origin; the logo must load from a public absolute URL.
 * @returns The HTML and plain-text forms.
 */
export function buildSignature(identity: IdentitySettings, siteUrl: string): Signature {
  const lines = signatureLines(identity, siteUrl);
  const cell = "padding:0;font-family:Arial, Helvetica, sans-serif;font-size:14px;line-height:1.4";

  const rows = lines.map((line) => {
    if (!line)
      return `<tr><td style="padding:0;height:14px;font-size:0;line-height:0">&nbsp;</td></tr>`;
    let body = escapeHtml(line.text);
    if (line.href) {
      body = `<a href="${escapeHtml(line.href)}" style="color:${LINK_COLOUR};text-decoration:none">${body}</a>`;
    }
    if (line.bold) body = `<strong>${body}</strong>`;
    if (line.icon) body = `${line.icon} ${body}`;
    return `<tr><td style="${cell}">${body}</td></tr>`;
  });

  const logo =
    `<tr><td style="padding:0 0 8px"><a href="${escapeHtml(siteUrl)}">` +
    `<img src="${escapeHtml(siteUrl + SIGNATURE_LOGO_PATH)}" width="${LOGO_WIDTH}" alt="${escapeHtml(identity.company)}" style="display:block;border:0">` +
    `</a></td></tr>`;

  const html = `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">${logo}${rows.join("")}</table>`;

  const text = lines
    .map((line) => (line ? (line.icon ? `${line.icon} ${line.text}` : line.text) : ""))
    .join("\n");

  return { html, text };
}
