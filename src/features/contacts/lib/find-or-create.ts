// src/features/contacts/lib/find-or-create.ts
// Find-or-create helpers for Contact rows by email or phone.
// Email is not `@unique`, so prisma.contact.upsert can't be used; find + conditional create replaces it.

import { normaliseEmail, normaliseEmailOrNull } from "@/shared/lib/normalise-email";
import { normaliseName } from "@/shared/lib/normalise-name";
import {
  isNZMobileKey,
  normaliseContactPhone,
  storedPhoneForms,
} from "@/shared/lib/normalise-phone";
import { prisma } from "@/shared/lib/prisma";
import type { Contact, Prisma } from "@prisma/client";

/**
 * Fields used when creating a Contact. The helpers normalise the match key
 * themselves, so callers may pass raw or pre-normalised values.
 */
export interface ContactSeed {
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  /** True when `address` could not be confidently geocoded and needs review. */
  addressUnverified?: boolean;
  /** Auckland candidates offered to the operator; empty when nothing matched. */
  addressCandidates?: string[];
  googleContactId?: string | null;
  /** Business the person invoices under; stored only when a row is created. */
  company?: string | null;
}

/**
 * Where-branches that match a contact on its primary or any alternate email, for an OR.
 * The primary compares case-insensitively (older rows can carry capitals); alternates are
 * stored normalised, and a scalar list only matches exactly.
 * @param email - Address to match (normalised here).
 * @returns The two OR branches.
 */
export function contactEmailMatch(email: string): Prisma.ContactWhereInput[] {
  const e = normaliseEmail(email);
  return [{ email: { equals: e, mode: "insensitive" } }, { altEmails: { has: e } }];
}

/**
 * Where-filter for a live (not soft-deleted) contact using this address as its primary or
 * an alternate email.
 * @param email - Address to match (normalised here).
 * @returns The Prisma where-input.
 */
export function liveContactByEmail(email: string): Prisma.ContactWhereInput {
  return { deletedAt: null, OR: contactEmailMatch(email) };
}

export interface FindOrCreateResult {
  contact: Contact;
  created: boolean;
  /** True when the email was added to an existing contact matched by Google link or mobile. */
  emailAttached?: boolean;
}

/**
 * Finds a live Contact by email (case-insensitive), creating one with `seed` if none exists.
 * On a miss, attach the email to the contact matching `seed.googleContactId`, then to a
 * no-email contact matching an NZ mobile (landlines are shared by households, so never match).
 * @param email - Email to match on (normalised internally).
 * @param seed - Fields used if a new row is created.
 * @returns The contact, whether it was newly created, and whether the email was attached.
 */
export async function findOrCreateContactByEmail(
  email: string,
  seed: ContactSeed,
): Promise<FindOrCreateResult> {
  const normalisedEmail = normaliseEmail(email);
  const existing = await prisma.contact.findFirst({
    where: liveContactByEmail(normalisedEmail),
  });
  if (existing) return { contact: existing, created: false };
  const googleContactId = seed.googleContactId?.trim();
  if (googleContactId) {
    const linked = await prisma.contact.findFirst({
      where: { googleContactId, deletedAt: null },
      orderBy: { createdAt: "asc" },
    });
    if (linked) {
      const contact = await prisma.contact.update({
        where: { id: linked.id },
        data: linked.email ? { altEmails: { push: normalisedEmail } } : { email: normalisedEmail },
      });
      return { contact, created: false, emailAttached: true };
    }
  }
  const phoneKey = normaliseContactPhone(seed.phone);
  if (phoneKey && isNZMobileKey(phoneKey)) {
    const forms = storedPhoneForms(phoneKey);
    const phoneMatches = await prisma.contact.findMany({
      where: {
        OR: [{ phone: { in: forms } }, { altPhones: { hasSome: forms } }],
        deletedAt: null,
      },
      orderBy: { createdAt: "asc" },
    });
    // Emptiness is checked in JS: Mongo stores no key for an unset email, and
    // `email: null` would not match an absent key.
    const phoneOnly = phoneMatches.find((c) => !c.email?.trim());
    if (phoneOnly) {
      const contact = await prisma.contact.update({
        where: { id: phoneOnly.id },
        data: { email: normalisedEmail },
      });
      return { contact, created: false, emailAttached: true };
    }
  }
  const contact = await prisma.contact.create({
    data: {
      name: normaliseName(seed.name) || seed.name,
      email: normalisedEmail,
      phone: seed.phone ?? null,
      address: seed.address ?? null,
      addressUnverified: seed.addressUnverified ?? false,
      addressCandidates: seed.addressCandidates ?? [],
      company: seed.company?.trim() || null,
      // Explicit null: `where: { deletedAt: null }` won't match an absent Mongo key.
      deletedAt: null,
      googleContactId: seed.googleContactId ?? null,
    },
  });
  return { contact, created: true };
}

/**
 * Gives a live contact with no email the address it was billed or emailed at. Skipped when
 * another live contact already owns the address, so no duplicate is created. Best-effort.
 * @param contactId - Contact to fill, or null when the invoice isn't linked.
 * @param email - Address to attach (normalised internally).
 * @returns True when the email was written.
 */
export async function attachEmailIfMissing(
  contactId: string | null | undefined,
  email: string | null | undefined,
): Promise<boolean> {
  const normalisedEmail = normaliseEmail(email);
  if (!contactId || !normalisedEmail) return false;
  try {
    const contact = await prisma.contact.findFirst({
      where: { id: contactId, deletedAt: null },
      select: { email: true },
    });
    // Emptiness in JS for the same absent-key reason as the phone match above.
    if (!contact || contact.email?.trim()) return false;
    const owner = await prisma.contact.findFirst({
      where: {
        ...liveContactByEmail(normalisedEmail),
        id: { not: contactId },
      },
      select: { id: true },
    });
    if (owner) return false;
    await prisma.contact.update({
      where: { id: contactId },
      data: { email: normalisedEmail },
    });
    return true;
  } catch (err) {
    console.error("[contacts] Could not attach email to contact", contactId, err);
    return false;
  }
}

/**
 * Keeps an address the owner corrected on an invoice with its contact: fills an empty email,
 * otherwise adds it to `altEmails` so the review ask and reminders accept it as theirs. The
 * contact's main email is never replaced, and an address another live contact owns is left.
 * Best-effort.
 * @param contactId - The invoice's contact, or null when it isn't linked.
 * @param email - The corrected address (normalised internally).
 * @returns True when the contact was changed.
 */
export async function rememberBilledEmail(
  contactId: string | null | undefined,
  email: string | null | undefined,
): Promise<boolean> {
  const normalisedEmail = normaliseEmail(email);
  if (!contactId || !normalisedEmail) return false;
  if (await attachEmailIfMissing(contactId, normalisedEmail)) return true;
  try {
    const contact = await prisma.contact.findFirst({
      where: { id: contactId, deletedAt: null },
      select: { email: true, altEmails: true },
    });
    if (!contact?.email?.trim()) return false;
    const known = [contact.email, ...contact.altEmails].map((e) => e.trim().toLowerCase());
    if (known.includes(normalisedEmail)) return false;
    const owner = await prisma.contact.findFirst({
      where: {
        ...liveContactByEmail(normalisedEmail),
        id: { not: contactId },
      },
      select: { id: true },
    });
    if (owner) return false;
    await prisma.contact.update({
      where: { id: contactId },
      data: { altEmails: { push: normalisedEmail } },
    });
    return true;
  } catch (err) {
    // Constant message: the address stays out of the format string and the logs.
    console.error("[contacts] Could not add a billed email to contact", contactId, err);
    return false;
  }
}

/**
 * Finds a live Contact by phone, in any form it may be stored in ({@link storedPhoneForms}).
 * @param phone - Phone number to match on (normalised internally).
 * @param options - Lookup options.
 * @param options.mobileOnly - Never match a landline, which a household shares.
 * @returns The contact, or null when none has this number.
 */
export async function findContactByPhone(
  phone: string,
  { mobileOnly = false }: { mobileOnly?: boolean } = {},
): Promise<Contact | null> {
  const normalisedPhone = normaliseContactPhone(phone) ?? phone.trim();
  if (!normalisedPhone || (mobileOnly && !isNZMobileKey(normalisedPhone))) return null;
  const forms = storedPhoneForms(normalisedPhone);
  return prisma.contact.findFirst({
    where: { OR: [{ phone: { in: forms } }, { altPhones: { hasSome: forms } }], deletedAt: null },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Finds a live Contact by phone (normalised to E.164), creating one with `seed` if none exists.
 * @param phone - Phone number to match on (normalised internally).
 * @param seed - Fields used if a new row is created.
 * @param options - Lookup options.
 * @param options.mobileOnly - A landline never matches, so it always gets a new contact.
 * @returns The contact and whether it was newly created.
 */
export async function findOrCreateContactByPhone(
  phone: string,
  seed: ContactSeed,
  options: { mobileOnly?: boolean } = {},
): Promise<FindOrCreateResult> {
  const normalisedPhone = normaliseContactPhone(phone) ?? phone;
  const existing = await findContactByPhone(phone, options);
  if (existing) return { contact: existing, created: false };
  const contact = await prisma.contact.create({
    data: {
      name: normaliseName(seed.name) || seed.name,
      email: normaliseEmailOrNull(seed.email),
      phone: normalisedPhone,
      address: seed.address ?? null,
      addressUnverified: seed.addressUnverified ?? false,
      addressCandidates: seed.addressCandidates ?? [],
      company: seed.company?.trim() || null,
      // Explicit null - see the note in findOrCreateContactByEmail.
      deletedAt: null,
      googleContactId: seed.googleContactId ?? null,
    },
  });
  return { contact, created: true };
}
