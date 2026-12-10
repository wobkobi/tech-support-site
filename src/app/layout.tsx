// src/app/layout.tsx
// Root layout for the App Router. Injects global styles, metadata, and JSON-LD.

import { PromoBanner } from "@/features/business/components/promo/PromoBanner";
import { formatMoneyCompact } from "@/features/business/lib/business-format";
import { getPublicPricing, publicRateCard } from "@/features/business/lib/pricing-policy.server";
import { GoogleTag } from "@/shared/components/GoogleTag";
import { MetaPixel } from "@/shared/components/MetaPixel";
import { MobileActionBar } from "@/shared/components/MobileActionBar";
import { NavBar } from "@/shared/components/NavBar";
import { SiteFooter } from "@/shared/components/SiteFooter";
import { advertisedHours } from "@/shared/lib/advertised-hours";
import {
  FACEBOOK_PAGE_URL,
  GOOGLE_BUSINESS_PROFILE_URL,
  INSTAGRAM_URL,
} from "@/shared/lib/business-profiles";
import { cn } from "@/shared/lib/cn";
import { jsonLdHtml } from "@/shared/lib/json-ld";
import { SITE_OPEN_GRAPH } from "@/shared/lib/open-graph";
import { servedSuburbGroups } from "@/shared/lib/served-suburbs";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { getSiteUrl } from "@/shared/lib/site-url";
import { DAY_NAMES } from "@/shared/lib/timezone-utils";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import type { Metadata, Viewport } from "next";
import { Exo } from "next/font/google";
import "./globals.css";

const exo = Exo({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  variable: "--font-exo",
});

const siteUrl = getSiteUrl();

// Before paint, send browsers too old for Tailwind v4 to the static fallback. color-mix()
// matches Tailwind v4's support line. ES5-safe; "?full=1" or a stored flag overrides.
const legacyRedirectScript = `(function(){try{var allow=false;try{if(window.localStorage&&localStorage.getItem("ttp-allow-modern")==="1")allow=true;}catch(e){}if(window.location&&window.location.search.indexOf("full=1")!==-1){allow=true;try{localStorage.setItem("ttp-allow-modern","1");}catch(e){}}if(allow)return;var ok=window.CSS&&typeof CSS.supports==="function"&&CSS.supports("color","color-mix(in srgb, #000, #fff)");if(!ok){window.location.replace("/legacy.html");}}catch(e){}})();`;

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Computer Repairs & IT Support Auckland | To the Point Tech",
    template: "%s | To the Point Tech",
  },
  description:
    "Computer repairs and IT help at your home or business, anywhere in Auckland. PCs, Macs, Wi-Fi, phones and printers. Same-day and weekend visits.",
  applicationName: "To the Point Tech",
  authors: [{ name: "Harrison Raynes" }],
  creator: "Harrison Raynes",
  publisher: "To the Point Tech",
  category: "Technology",
  openGraph: {
    ...SITE_OPEN_GRAPH,
    title: "Computer Repairs & IT Support Auckland | To the Point Tech",
    description:
      "Friendly computer and IT support across Auckland. On-site and remote help, transparent pricing, no jargon.",
  },
  // Card type only; X falls back to each page's og:* tags.
  twitter: { card: "summary_large_image" },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  icons: {
    // PNGs cover browsers without SVG favicons. favicon.ico is omitted, or Chrome picks it over the SVG.
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml", sizes: "any" },
      {
        url: "/favicon-32x32.png",
        sizes: "32x32",
        type: "image/png",
        media: "(prefers-color-scheme: light)",
      },
      {
        url: "/favicon-32x32-dark.png",
        sizes: "32x32",
        type: "image/png",
        media: "(prefers-color-scheme: dark)",
      },
      {
        url: "/favicon-16x16.png",
        sizes: "16x16",
        type: "image/png",
        media: "(prefers-color-scheme: light)",
      },
      {
        url: "/favicon-16x16-dark.png",
        sizes: "16x16",
        type: "image/png",
        media: "(prefers-color-scheme: dark)",
      },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  manifest: "/site.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f7f8" }, // seasalt-50
    { media: "(prefers-color-scheme: dark)", color: "#001514" }, // rich-black-950
  ],
  colorScheme: "light",
};

/**
 * Root layout component.
 * @param props - Layout props.
 * @param props.children - Content to render inside the layout.
 * @returns The RootLayout wrapper element.
 */
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>): Promise<React.ReactElement> {
  // Live settings and rates so the JSON-LD never drifts.
  const [{ availability, identity }, pricing] = await Promise.all([
    getSettings(),
    getPublicPricing(),
  ]);
  const telephone = identity.phoneTel.replace(/^tel:/, "");
  // Cheapest to dearest public hourly rate, standard (no promo).
  const hourly = publicRateCard(pricing, null).map((line) => line.price);
  const [minRate, maxRate] = [Math.min(...hourly), Math.max(...hourly)];
  const priceRange =
    minRate === maxRate
      ? `NZ${formatMoneyCompact(minRate)} per hour`
      : `NZ${formatMoneyCompact(minRate)}-${formatMoneyCompact(maxRate)} per hour`;
  const openingHoursSpecification = advertisedHours(identity, availability).map(
    ({ day, open, close }) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: DAY_NAMES[day],
      opens: `${String(open).padStart(2, "0")}:00`,
      closes: `${String(close).padStart(2, "0")}:00`,
    }),
  );
  // Region headings are Services-page layout only; areaServed takes the flat list.
  const servedSuburbs = servedSuburbGroups(identity).flatMap((g) => g.suburbs);
  // One coverage circle centred on the base address; the radius is operator-set.
  const geoMidpoint = {
    "@type": "GeoCoordinates",
    latitude: identity.baseAddress.lat ?? -36.8717,
    longitude: identity.baseAddress.lng ?? 174.7185,
  };
  const geoRadius = String(identity.serviceRadiusKm * 1000);

  const localBusinessJsonLd = {
    "@context": "https://schema.org",
    "@type": ["LocalBusiness", "ProfessionalService"],
    "@id": `${siteUrl}#business`,
    // No `legalName`: a sole trader's legal name is the owner's own, not the trading name.
    name: "To the Point Tech",
    alternateName: ["To the Point Tech Auckland", "To the Point IT Support"],
    url: siteUrl,
    image: `${siteUrl}/og-1200x630.jpg`,
    logo: `${siteUrl}/assets/logo-mark-512.png`,
    description:
      "Friendly computer and IT support across Auckland. On-site and remote help with PCs, Macs, Wi-Fi, phones, printers, smart TVs, and small-business IT. Same-day and weekend appointments, evenings by arrangement.",
    slogan: "Clear explanations, no jargon, solutions that actually work.",
    telephone,
    email: identity.email,
    // Same @id as /about's Person; name and url stay inline since Google won't resolve
    // an @id defined on another page.
    founder: {
      "@type": "Person",
      "@id": `${siteUrl}/about#person`,
      name: identity.name,
      url: `${siteUrl}/about`,
    },
    address: {
      "@type": "PostalAddress",
      addressLocality: identity.baseAddress.locality,
      addressRegion: identity.homeRegion,
      postalCode: identity.baseAddress.postcode,
      addressCountry: "NZ",
    },
    geo: {
      "@type": "GeoCoordinates",
      latitude: identity.baseAddress.lat ?? -36.8717,
      longitude: identity.baseAddress.lng ?? 174.7185,
    },
    areaServed: [
      { "@type": "GeoCircle", geoMidpoint, geoRadius },
      ...servedSuburbs.map((name) => ({
        "@type": "City",
        name,
        containedInPlace: { "@type": "AdministrativeArea", name: identity.homeRegion },
      })),
    ],
    // No `serviceArea`: superseded by `areaServed`.
    openingHoursSpecification,
    contactPoint: [
      {
        "@type": "ContactPoint",
        telephone,
        email: identity.email,
        contactType: "customer support",
        areaServed: "NZ",
        availableLanguage: ["English"],
      },
    ],
    priceRange,
    paymentAccepted: ["Cash", "Bank Transfer"],
    currenciesAccepted: "NZD",
    knowsAbout: [
      "Computer Repair",
      "Laptop Repair",
      "Wi-Fi Setup",
      "Network Troubleshooting",
      "Virus and Malware Removal",
      "Data Recovery",
      "Data Transfer",
      "Cloud Backup",
      "Smart Home Setup",
      "Smart TV Setup",
      "Printer Setup",
      "Email Configuration",
      "Account Recovery",
      "Windows Support",
      "macOS Support",
      "iOS Support",
      "Android Support",
      "Small Business IT",
      "Remote Tech Support",
    ],
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "Tech Support Services",
      itemListElement: [
        {
          name: "Computer & Laptop Repair",
          description:
            "Diagnosis and repair for slow PCs and laptops, software issues, hardware faults and tune-ups.",
        },
        {
          name: "Wi-Fi & Network Setup",
          description:
            "Reliable Wi-Fi, mesh installs, dead-spot fixes, router configuration and speed troubleshooting.",
        },
        {
          name: "Phone & Tablet Help",
          description:
            "iPhone, iPad and Android setup, account sync, app help, and migrating to a new device.",
        },
        {
          name: "Virus & Malware Removal",
          description:
            "Scam pop-up cleanup, malware removal, and security hardening so your devices stay safe.",
        },
        {
          name: "Data Recovery & Transfer",
          description:
            "Recovering files from failing drives, migrating data between devices, and restoring backups.",
        },
        {
          name: "Cloud & Photo Backup",
          description:
            "OneDrive, iCloud and Google Photos setup with automatic backup of important files and photos.",
        },
        {
          name: "Smart TV & Home Setup",
          description:
            "Smart TVs, streaming apps, AirPlay/Chromecast, smart lights, cameras and voice assistants.",
        },
        {
          name: "Email & Account Setup",
          description:
            "Email configuration, password recovery, account sync across devices, and spam filtering.",
        },
        {
          name: "Printer Setup",
          description:
            "Printer install, network printing, driver troubleshooting and scan-to-email setup.",
        },
        {
          name: "Remote Support",
          description:
            "Quick remote help for software issues, account problems and follow-up support.",
          // Remote bills the Standard rate plus the Remote modifier.
          price: pricing.remoteRate,
        },
      ].map((s) => ({
        "@type": "Offer",
        itemOffered: {
          "@type": "Service",
          name: s.name,
          description: s.description,
          areaServed: "Auckland, NZ",
        },
        priceCurrency: "NZD",
        priceSpecification: {
          "@type": "UnitPriceSpecification",
          price: s.price ?? pricing.baseRate,
          priceCurrency: "NZD",
          unitCode: "HUR",
        },
      })),
    },
    // Points scanners and AI agents at the online booking flow, which no widget detector recognises.
    potentialAction: {
      "@type": "ReserveAction",
      name: "Book an appointment",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${siteUrl}/booking`,
        actionPlatform: [
          "https://schema.org/DesktopWebPlatform",
          "https://schema.org/MobileWebPlatform",
        ],
      },
    },
    // Business profiles only; personal ones live on the Person entity on /about.
    sameAs: [GOOGLE_BUSINESS_PROFILE_URL, FACEBOOK_PAGE_URL, INSTAGRAM_URL],
  };

  const websiteJsonLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${siteUrl}#website`,
    url: siteUrl,
    name: "To the Point Tech",
    // Brand variants people actually type; feeds Google's site-name display.
    alternateName: ["To the Point", "To the Point Tech Auckland"],
    publisher: { "@id": `${siteUrl}#business` },
    inLanguage: "en-NZ",
  };

  return (
    <html lang="en-NZ" className={cn(exo.variable, "font-sans")}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: legacyRedirectScript }} />
      </head>
      <body suppressHydrationWarning>
        <a
          href="#main"
          className="sr-only bg-russian-violet px-5 py-3 text-base font-bold text-seasalt shadow-lg transition-colors focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-100 focus:ring-2 focus:ring-moonstone-500 focus:ring-offset-2 focus:outline-none"
        >
          Skip to content
        </a>
        <PromoBanner />
        <NavBar phone={identity.phone} phoneTel={identity.phoneTel} />
        {children}
        <SiteFooter phone={identity.phone} phoneTel={identity.phoneTel} email={identity.email} />
        <MobileActionBar phoneTel={identity.phoneTel} />

        <Analytics />
        <SpeedInsights />
        <GoogleTag />
        <MetaPixel />
        <script
          id="ld-business"
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(localBusinessJsonLd) }}
        />
        <script
          id="ld-website"
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(websiteJsonLd) }}
        />
      </body>
    </html>
  );
}
