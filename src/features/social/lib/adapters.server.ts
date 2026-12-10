// src/features/social/lib/adapters.server.ts
// Registry of platform adapters, keyed like the post's targets. Server-only: the
// adapters call the Graph API with the Page token and Google with the OAuth token.

import "server-only";

import type { PlatformAdapter } from "@/features/social/lib/adapter";
import { facebook } from "@/features/social/lib/facebook.server";
import { google } from "@/features/social/lib/google-business.server";
import { instagram } from "@/features/social/lib/instagram.server";
import type { SocialPlatformKey } from "@/features/social/lib/platforms";

export const PLATFORMS: Record<SocialPlatformKey, PlatformAdapter> = {
  facebook,
  instagram,
  google,
};
