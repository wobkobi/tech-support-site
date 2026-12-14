// scripts/check-email-signature.ts
// The pasteable mail-app signature: logo from an absolute public URL at its real width, email-safe
// markup (one table, inline styles, no <p> or classes), escaped values, and a plain-text fallback
// in the same order.
// Run with: npm test -- email-signature

import { buildSignature, SIGNATURE_LOGO_PATH } from "@/features/email/lib/signature";
import { DEFAULT_SETTINGS } from "@/shared/lib/settings/defaults";
import { expect, expectEqual, finish } from "./lib/harness.js";

const SITE = "https://www.tothepoint.co.nz";
const identity = DEFAULT_SETTINGS.identity;
const { html, text } = buildSignature(identity, SITE);

console.log("Signature HTML");
expect(
  "logo is an absolute URL",
  html.includes(`src="${SITE}${SIGNATURE_LOGO_PATH}"`),
  html.slice(0, 300),
);
expect("logo shown at its real 280px width", html.includes('width="280"'));
expect("logo has alt text", html.includes(`alt="${identity.company}"`));
expect("one table", (html.match(/<table/g) ?? []).length === 1);
expect("no <p> tags", !/<p[\s>]/.test(html));
expect("no classes or stylesheets", !/class=|<style/.test(html));
expect("phone is a tel: link", html.includes(`href="${identity.phoneTel}"`));
expect("email is a mailto: link", html.includes(`href="mailto:${identity.email}"`));
expect("name is bold", html.includes(`<strong>${identity.name}</strong>`));
expect("body text carries no colour", !/<td style="[^"]*[^-]color:/.test(html));

console.log("Escaping");
const hostile = buildSignature({ ...identity, name: `<b>"x"&</b>` }, SITE).html;
expect("values are escaped", hostile.includes("&lt;b&gt;&quot;x&quot;&amp;&lt;/b&gt;"));
expect("no raw injected tag", !hostile.includes("<b>"));

console.log("Plain text");
expectEqual("lines in order", text.split("\n"), [
  identity.name,
  "Owner / Technician",
  identity.company,
  "",
  `📞 ${identity.phone}`,
  `✉️ ${identity.email}`,
  `🌐 ${SITE}`,
  "",
  identity.location,
]);

finish();
