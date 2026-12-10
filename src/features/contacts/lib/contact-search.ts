// src/features/contacts/lib/contact-search.ts
// Token-scored contact search shared by the picker modal and inline autocomplete.

import type { GoogleContact } from "@/features/business/types/business";
import { displayNZPhone } from "@/shared/lib/normalise-phone";

/**
 * Ranks a contact against one token, lower first: name > email > company > phone,
 * then exact > prefix > substring. Infinity when nothing matches.
 * @param c - Contact to rank.
 * @param token - Lowercased search token.
 * @returns Numeric score (lower = better match) or Infinity.
 */
function scoreContactToken(c: GoogleContact, token: string): number {
  const fields: { value: string; weight: number }[] = [
    { value: c.name?.toLowerCase() ?? "", weight: 0 },
    { value: c.email?.toLowerCase() ?? "", weight: 100 },
    { value: c.company?.toLowerCase() ?? "", weight: 200 },
    { value: c.phone?.toLowerCase() ?? "", weight: 300 },
  ];
  let best = Infinity;
  for (const { value, weight } of fields) {
    if (!value) continue;
    if (value === token) best = Math.min(best, weight);
    else if (value.startsWith(token)) best = Math.min(best, weight + 1);
    else if (value.includes(token)) best = Math.min(best, weight + 2);
  }
  return best;
}

/**
 * Every space-separated token must match some field; results sort by total score.
 * @param contacts - Full contact list.
 * @param query - Raw search input.
 * @returns Filtered, ranked contacts; the full list A-Z for an empty query.
 */
export function filterContacts(contacts: GoogleContact[], query: string): GoogleContact[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return [...contacts].sort((a, b) =>
      (a.name || a.email || "").localeCompare(b.name || b.email || ""),
    );
  }
  const scored: { contact: GoogleContact; score: number }[] = [];
  for (const c of contacts) {
    let total = 0;
    let allMatch = true;
    for (const t of tokens) {
      const s = scoreContactToken(c, t);
      if (s === Infinity) {
        allMatch = false;
        break;
      }
      total += s;
    }
    if (allMatch) scored.push({ contact: c, score: total });
  }
  return scored.sort((a, b) => a.score - b.score).map((s) => s.contact);
}

/**
 * Whether only the company explains the match ("68" finding Michael Smith at 68 Ltd),
 * so the calculator addresses the pick to the company.
 * @param c - The picked contact.
 * @param query - Raw search input at the moment of the pick.
 * @returns True when only the company explains the match.
 */
export function matchedByCompanyOnly(c: GoogleContact, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || !c.company?.trim()) return false;
  const company = c.company.toLowerCase();
  const name = c.name?.toLowerCase() ?? "";
  const email = c.email?.toLowerCase() ?? "";
  return (
    tokens.every((t) => company.includes(t)) &&
    !tokens.every((t) => name.includes(t)) &&
    !tokens.every((t) => email.includes(t))
  );
}

/**
 * Whether a typed query finds a stored phone. Phones are stored E.164 ("+64211234567") but shown
 * local ("021 123 4567"), so a query made only of phone characters is compared as digits against
 * both forms. Anything with letters falls back to a plain substring test.
 * @param phone - Stored phone, usually E.164.
 * @param query - Lowercased, trimmed search input.
 * @returns True when the query appears in the phone.
 */
export function phoneMatchesQuery(phone: string | null | undefined, query: string): boolean {
  if (!phone || !query) return false;
  if (!/^[\d\s()+-]+$/.test(query)) return phone.toLowerCase().includes(query);
  const digits = query.replace(/\D/g, "");
  if (!digits) return false;
  return (
    phone.replace(/\D/g, "").includes(digits) ||
    displayNZPhone(phone).replace(/\D/g, "").includes(digits)
  );
}
