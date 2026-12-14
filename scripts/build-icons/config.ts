// scripts/build-icons/config.ts
// Configuration and specifications for icon/image generation.

/* ---------- Brand Palette ---------- */

export const PALETTE = {
  seasalt500: "#f6f7f8",
  seasalt800: "#fcfcfc", // legacy near-white card (pre-flip seasalt-800); not a slot in the current scale
  richBlack500: "#001514",
  russianViolet500: "#0c0a3e",
  coquelicot500: "#f34213",
  moonstone500: "#43bccd",
} as const;

/* ---------- Source Files ---------- */

export const LOGO_MARK = "public/source/logo.svg"; // Square logo mark (441x441)
export const LOGO_FULL = "public/source/logo-full.svg"; // Wordmark and tagline (2000x674)
export const LOGO_WORDMARK = "public/source/logo-wordmark.svg"; // Wordmark, no tagline (2000x674)
export const LOGO_PROFILE = "public/source/profile.svg"; // Profile picture logo (542x542)
export const BACKDROP = "public/source/backdrop.jpg"; // Background image

/* ---------- Favicon Specs ---------- */

/**
 * Specification for a single favicon variant. Only tab favicons get a `-dark` variant:
 * iOS touch icons and the PWA manifest ignore `media` queries.
 */
export interface IconSpec {
  /** Output filename without extension. */
  name: string;
  /** Pixel dimensions (square). */
  size: number;
  /** Whether to render on an opaque background (vs transparent). */
  opaque: boolean;
  /** Generate a matching `-dark.png` for use with `prefers-color-scheme`. */
  hasDarkVariant?: boolean;
  /**
   * Render as a maskable PWA icon: opaque background, logo scaled to 80% so
   * the safe zone survives Android's circle/squircle/rounded-square crop.
   */
  maskable?: boolean;
}

export const FAVICON_SPECS: IconSpec[] = [
  // Apple touch icon - one size covers all modern iPhones
  { name: "apple-touch-icon", size: 180, opaque: true },
  // PWA / Android home-screen icons (any-purpose, transparent)
  { name: "android-chrome-192x192", size: 192, opaque: false },
  { name: "android-chrome-256x256", size: 256, opaque: false },
  { name: "android-chrome-384x384", size: 384, opaque: false },
  { name: "android-chrome-512x512", size: 512, opaque: false },
  // Dedicated maskable variant - 80% logo on opaque bg for Android crop
  { name: "android-chrome-maskable-512x512", size: 512, opaque: true, maskable: true },
  // Browser-tab favicons - the only icons where dark mode actually works
  { name: "favicon-32x32", size: 32, opaque: false, hasDarkVariant: true },
  { name: "favicon-16x16", size: 16, opaque: false, hasDarkVariant: true },
];

/* ---------- Social Image Specs ---------- */

/**
 * Specification for a social media image variant.
 */
export interface SocialSpec {
  /** Output filename without extension. */
  name: string;
  /** Canvas width in pixels. */
  width: number;
  /** Canvas height in pixels. */
  height: number;
  /** Gaussian blur radius applied to the backdrop. */
  blur: number;
  /** Logo scale as a fraction of the canvas dimensions. */
  logoScale: number;
  /** JPEG output quality (1-100). */
  quality: number;
  /** Use square logo mark instead of full wordmark. */
  useMarkLogo?: boolean;
  /**
   * Width:height of the full-width centred strip the platform crops the image to. The card
   * and logo fit inside that strip instead of the whole canvas.
   */
  safeAspect?: number;
  /** Directory the image is written to. */
  outDir: string;
  /** Extra directory to copy the finished image to. */
  copyTo?: string;
}

// Upload-only images (banners and profile pictures pasted into each platform by hand)
// go to ../marketing/ beside the repo, next to the ad creatives, not public/, so the
// site only serves what it actually links to.
const MARKETING_BANNERS = "../marketing/banners";
const MARKETING_PROFILES = "../marketing/profiles";

export const SOCIAL_SPECS: SocialSpec[] = [
  // Open Graph (Facebook, LinkedIn, Discord, etc.). Every page's og:image and the
  // LocalBusiness JSON-LD image point at this public/ file via SITE_OPEN_GRAPH in
  // src/shared/lib/open-graph.ts.
  {
    name: "og-1200x630",
    width: 1200,
    height: 630,
    blur: 25,
    logoScale: 0.85,
    quality: 90,
    outDir: "public",
  },
  // Twitter/X Card
  {
    name: "twitter-card-1200x600",
    width: 1200,
    height: 600,
    blur: 25,
    logoScale: 0.85,
    quality: 90,
    outDir: MARKETING_BANNERS,
  },
  // General social banner (high-res)
  {
    name: "banner-social-1600x900",
    width: 1600,
    height: 900,
    blur: 32,
    logoScale: 0.8,
    quality: 90,
    outDir: MARKETING_BANNERS,
  },
  // Facebook cover photo
  {
    name: "facebook-cover-1640x624",
    width: 1640,
    height: 624,
    blur: 30,
    logoScale: 0.75,
    quality: 90,
    outDir: MARKETING_BANNERS,
  },
  // LinkedIn banner
  {
    name: "linkedin-banner-1584x396",
    width: 1584,
    height: 396,
    blur: 28,
    logoScale: 0.6,
    quality: 90,
    outDir: MARKETING_BANNERS,
  },
  // YouTube banner
  {
    name: "youtube-banner-2560x1440",
    width: 2560,
    height: 1440,
    blur: 35,
    logoScale: 0.5,
    quality: 85,
    outDir: MARKETING_BANNERS,
  },
  // Profile pics (square) - use profile logo
  {
    name: "profile-square-1000",
    width: 1000,
    height: 1000,
    blur: 25,
    logoScale: 0.85,
    quality: 90,
    useMarkLogo: true,
    outDir: MARKETING_PROFILES,
  },
  {
    name: "profile-square-512",
    width: 512,
    height: 512,
    blur: 20,
    logoScale: 0.85,
    quality: 90,
    useMarkLogo: true,
    outDir: MARKETING_PROFILES,
  },
  {
    name: "profile-square-200",
    width: 200,
    height: 200,
    blur: 12,
    logoScale: 0.85,
    quality: 90,
    useMarkLogo: true,
    outDir: MARKETING_PROFILES,
  },
  // Circle-safe profile pics (scaled to fit within inscribed circle)
  {
    name: "profile-circle-1000",
    width: 1000,
    height: 1000,
    blur: 25,
    logoScale: 0.65,
    quality: 90,
    useMarkLogo: true,
    outDir: MARKETING_PROFILES,
  },
  {
    name: "profile-circle-512",
    width: 512,
    height: 512,
    blur: 20,
    logoScale: 0.65,
    quality: 90,
    useMarkLogo: true,
    outDir: MARKETING_PROFILES,
  },
  {
    name: "profile-circle-200",
    width: 200,
    height: 200,
    blur: 12,
    logoScale: 0.65,
    quality: 90,
    useMarkLogo: true,
    outDir: MARKETING_PROFILES,
  },
  // Platform-specific profile pics. The Instagram one is also the avatar in the admin's
  // social post previews (PlatformPreview.tsx), so it stays served from public/.
  {
    name: "instagram-profile-320",
    width: 320,
    height: 320,
    blur: 15,
    logoScale: 0.65,
    quality: 90,
    useMarkLogo: true,
    outDir: "public",
    copyTo: MARKETING_PROFILES,
  },
  {
    name: "google-business-720",
    width: 720,
    height: 720,
    blur: 22,
    logoScale: 0.65,
    quality: 90,
    useMarkLogo: true,
    outDir: MARKETING_PROFILES,
  },
  // Apple Business place card logo: Apple rejects anything 1024px or smaller. Blur
  // scales with the canvas so the backdrop reads the same as the 720px Google one.
  {
    name: "apple-business-2048",
    width: 2048,
    height: 2048,
    blur: 60,
    logoScale: 0.65,
    quality: 90,
    useMarkLogo: true,
    outDir: MARKETING_PROFILES,
  },
  // Apple Business place card cover: 2x Apple's 1600x1040 minimum, same 20:13 shape, so a
  // size check that rejects the exact limit still passes. Maps and Wallet crop it to a
  // full-width 2.5:1 strip (the middle 8/13 of the height), so the card fits inside that.
  {
    name: "apple-business-cover-3200x2080",
    width: 3200,
    height: 2080,
    blur: 64,
    logoScale: 0.7,
    quality: 90,
    safeAspect: 2.5,
    outDir: MARKETING_BANNERS,
  },
];

/* ---------- Additional Assets ---------- */

/**
 * Specification for an additional marketing asset.
 */
export interface AdditionalAsset {
  /** Output filename without extension. */
  name: string;
  /** Canvas width in pixels. */
  width: number;
  /** Canvas height in pixels. */
  height: number;
  /** Compositing type determining which layers to include. */
  type: "logo-on-bg" | "logo-only" | "mark-only" | "mark-on-bg" | "bg-only";
  /** Output file format. */
  format: "png" | "jpg";
  /**
   * Solid fill behind the art, for backgrounds outside the site's control (dark-mode mail clients
   * would swallow the navy mark).
   */
  plate?: string;
  /** Corner radius in pixels for {@link AdditionalAsset.plate}. Ignored without it. */
  plateRadius?: number;
  /** Which logo a "logo-only" asset draws: with the tagline (default) or the wordmark alone. */
  logo?: "full" | "wordmark";
}

// Never delete public/assets/email-signature-400x135.png: delivered emails still hotlink it.
// Never rename or move email-signature-280x95.png either: the pasted mail-app signature from
// /admin/signature (SIGNATURE_LOGO_PATH) hotlinks it from every email sent with it.
export const ADDITIONAL_ASSETS: AdditionalAsset[] = [
  // Email signatures: white plate for dark-mode clients; 280px so a pasted signature fits an
  // iPhone compose viewport. The site's emails show it at 140px, where the tagline is too
  // small to read, so they use the wordmark. Keep the full one: sent emails hotlink it.
  {
    name: "email-signature-wordmark-280x95",
    width: 280,
    height: 95,
    type: "logo-only",
    format: "png",
    plate: "#ffffff",
    plateRadius: 10,
    logo: "wordmark",
  },
  {
    name: "email-signature-280x95",
    width: 280,
    height: 95,
    type: "logo-only",
    format: "png",
    plate: "#ffffff",
    plateRadius: 10,
  },
  // Invoice/document header
  { name: "document-header-800x270", width: 800, height: 270, type: "logo-only", format: "png" },
  // QR code landing background
  {
    name: "qr-landing-bg-1080x1920",
    width: 1080,
    height: 1920,
    type: "bg-only",
    format: "jpg",
  },
  // Square logo mark only (transparent)
  { name: "logo-mark-512", width: 512, height: 512, type: "mark-only", format: "png" },
  { name: "logo-mark-256", width: 256, height: 256, type: "mark-only", format: "png" },
  // Square mark on background (for WhatsApp, etc.)
  { name: "logo-mark-bg-512", width: 512, height: 512, type: "mark-on-bg", format: "jpg" },
];

/* ---------- Backdrop Variant Specs ---------- */

/**
 * Specification for an optimised backdrop image variant.
 */
export interface BackdropVariant {
  /** Output filename without extension (written to public/source/). */
  name: string;
  /** Target width in pixels (height derived from aspect ratio). */
  width: number;
  /** Compression quality (1-100). */
  quality: number;
  /** Output format. */
  format: "webp" | "avif";
}

export const BACKDROP_VARIANTS: BackdropVariant[] = [
  // Heavy blur (radius 35) lets 1440px upscale invisibly at ~1/4 the bytes of 2560px
  { name: "backdrop-blur", width: 1440, quality: 90, format: "avif" },
  // WebP fallback for iOS 15 / older Safari (no AVIF)
  { name: "backdrop-blur", width: 1440, quality: 90, format: "webp" },
];

/* ---------- Old-Browser Page Images ---------- */

/** A plain resized JPEG for the static old-browser page. */
export interface LegacyImage {
  /** Source image under public/source/. */
  source: string;
  /** Output filename without extension (written to public/source/). */
  name: string;
  /** Target width in pixels (height derived from aspect ratio). */
  width: number;
  /** JPEG quality (1-100). */
  quality: number;
}

/**
 * Small JPEGs for static public/legacy.html, whose browsers decode neither AVIF nor WebP
 * and which bypasses the Next image optimiser.
 */
export const LEGACY_IMAGES: LegacyImage[] = [
  { source: BACKDROP, name: "legacy-hero", width: 1600, quality: 72 },
  { source: "public/source/harrison-2026.jpg", name: "legacy-harrison", width: 640, quality: 78 },
];

/* ---------- QR Code Specs ---------- */

/**
 * Specification for a QR code variant.
 */
export interface QRCodeSpec {
  /** Output filename without extension. */
  name: string;
  /** Human-readable label used in log output. */
  displayName: string;
  /** URL encoded in the QR code. */
  url: string;
}

export const QR_CODE_SPECS: QRCodeSpec[] = [
  {
    name: "qr-booking",
    displayName: "Booking QR Code",
    // Canonical www origin (matches getSiteUrl) so the scan lands on the real
    // host, not an apex > www redirect hop. Scheme omitted to keep the encode
    // short - phones prepend https:// automatically.
    url: "www.tothepoint.co.nz/booking",
  },
];
