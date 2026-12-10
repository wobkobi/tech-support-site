// src/shared/lib/address-match.ts
// Loose address matching for calendar event locations, which arrive in whatever form the
// calendar app wrote them.

/**
 * Lowercase words of an address, punctuation and line breaks dropped.
 * @param s - Address text.
 * @returns The words.
 */
function addressWords(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Whether an event location is home: the home street line's number and street name appear in
 * order. Only those two words are matched, so "Rd" vs "Road" and a missing suburb still count.
 * A "Home" label isn't enough: Apple Calendar puts it on a customer's contact-card address too.
 * @param location - Event location as Google returns it.
 * @param homeLine - The base address's street line, e.g. "92 Walker Road".
 * @returns True when the location is home.
 */
export function isHomeLocation(location: string, homeLine: string): boolean {
  const key = addressWords(homeLine).slice(0, 2);
  if (key.length < 2) return false;
  const words = addressWords(location);
  return words.some((w, i) => w === key[0] && words[i + 1] === key[1]);
}
