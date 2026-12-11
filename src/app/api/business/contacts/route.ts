// src/app/api/business/contacts/route.ts
// Admin contact picker: the operator's Google Contacts via the People API, sanitised.

import type { GoogleContact } from "@/features/business/types/business";
import { getOAuth2Client } from "@/features/calendar/lib/google-calendar";
import { errorResponse } from "@/shared/lib/api-response";
import { isAdminRequest } from "@/shared/lib/auth";
import { people as googlePeople, type people_v1 } from "@googleapis/people";
import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/business/contacts - Returns sanitised Google Contacts for the contact picker.
 * @param request - Incoming Next.js request
 * @returns JSON `{ ok, contacts }`; each contact has id, name, email, phone, company and address.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) {
    return errorResponse("Unauthorized", 401);
  }

  try {
    const auth = getOAuth2Client();
    const people = googlePeople({ version: "v1", auth });

    // Page through every connection; one page silently drops the rest.
    const connections: people_v1.Schema$Person[] = [];
    let pageToken: string | undefined;
    do {
      const res = await people.people.connections.list({
        resourceName: "people/me",
        pageSize: 1000,
        personFields: "names,emailAddresses,phoneNumbers,addresses,organizations",
        ...(pageToken ? { pageToken } : {}),
      });
      if (res.data.connections) connections.push(...res.data.connections);
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);

    const contacts: GoogleContact[] = connections
      .map((person) => ({
        id: person.resourceName ?? "",
        name: person.names?.[0]?.displayName ?? person.names?.[0]?.givenName ?? "",
        email: person.emailAddresses?.[0]?.value ?? "",
        phone: person.phoneNumbers?.[0]?.value ?? "",
        company: person.organizations?.[0]?.name ?? "",
        address: person.addresses?.[0]?.formattedValue?.trim() ?? "",
      }))
      .filter((c) => c.id && (c.name || c.email));

    return NextResponse.json({ ok: true, contacts });
  } catch (err) {
    console.error("[contacts] failed:", err);
    return errorResponse("Could not fetch contacts", 503);
  }
}
