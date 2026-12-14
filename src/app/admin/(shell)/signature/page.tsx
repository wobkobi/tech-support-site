// src/app/admin/(shell)/signature/page.tsx
// Email signature page: the signature built from the identity settings, ready to copy into iOS
// Mail (or Gmail / Mac Mail) with the logo hotlinked from the site instead of attached.

import { SignatureCopier } from "@/features/admin/components/SignatureCopier";
import { Card } from "@/features/admin/components/ui/Card";
import { PageHeader } from "@/features/admin/components/ui/PageHeader";
import { buildSignature } from "@/features/email/lib/signature";
import { requireAdminAuth } from "@/shared/lib/auth";
import { getIdentity } from "@/shared/lib/business-identity.server";
import { getSiteUrl } from "@/shared/lib/site-url";
import type { Metadata } from "next";
import type React from "react";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Email signature - Admin",
  robots: { index: false, follow: false },
};

/**
 * Renders the signature preview with Copy and Select buttons.
 * @returns The signature page.
 */
export default async function SignaturePage(): Promise<React.ReactElement> {
  await requireAdminAuth("/admin/signature");
  const identity = await getIdentity();
  const { html, text } = buildSignature(identity, getSiteUrl());

  return (
    <>
      <PageHeader
        title="Email signature"
        description="Copy this into a mail app's signature setting. The logo loads from the website, so it isn't lost when pasted."
      />
      <Card>
        <SignatureCopier html={html} text={text} account={identity.email} />
      </Card>
    </>
  );
}
