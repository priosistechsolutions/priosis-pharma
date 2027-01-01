import type { PlatformSiteConfig } from "../modules/platform-settings/types.js";
import { BILLING_DURATIONS, PREMIUM_DURATION_CATALOG } from "./membershipPricing.js";

export const PLATFORM_PUBLIC_DISCOVERY_PATHS = [
  { path: "/", priority: "1.0", changefreq: "weekly" },
  { path: "/about", priority: "0.8", changefreq: "monthly" },
  { path: "/contact", priority: "0.7", changefreq: "monthly" },
  { path: "/privacy-policy", priority: "0.5", changefreq: "monthly" },
  { path: "/terms-and-conditions", priority: "0.5", changefreq: "monthly" },
  { path: "/refund-policy", priority: "0.4", changefreq: "monthly" },
  { path: "/subscription-policy", priority: "0.4", changefreq: "monthly" },
  { path: "/cookie-policy", priority: "0.4", changefreq: "monthly" },
  { path: "/acceptable-use-policy", priority: "0.4", changefreq: "monthly" },
  { path: "/disclaimer", priority: "0.4", changefreq: "monthly" },
  { path: "/data-deletion", priority: "0.4", changefreq: "monthly" },
] as const;

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function resolvePlatformOrigin(
  config: PlatformSiteConfig,
  fallbackOrigin = "https://priosispharma.priosis.online"
): string {
  try {
    const parsed = new URL(config.brand.officialWebsiteUrl || fallbackOrigin);
    if (parsed.protocol === "https:") {
      return `https://${parsed.host}`;
    }
  } catch {
    // fallback below
  }
  return stripTrailingSlash(fallbackOrigin);
}

export function buildPlatformStructuredDataGraphs(
  config: PlatformSiteConfig,
  options?: {
    canonicalOrigin?: string;
    pageTitle?: string;
    pagePath?: string;
  }
): Array<Record<string, unknown>> {
  const origin = stripTrailingSlash(
    options?.canonicalOrigin || resolvePlatformOrigin(config)
  );
  const brandName = config.brand.name || "PRIOSIS PHARMA";
  const orgId = `${origin}/#organization`;
  const websiteId = `${origin}/#website`;
  const appId = `${origin}/#software-application`;

  const sameAs = Object.values(config.brand.verifiedSocialLinks).filter(
    (link) => typeof link === "string" && link.startsWith("https://")
  );

  const support = config.contactSettings.support;
  const contactPoints: Array<Record<string, unknown>> = [];
  if (
    (support.emailEnabled && support.email) ||
    (support.phoneEnabled && support.phoneNumber)
  ) {
    contactPoints.push({
      "@type": "ContactPoint",
      contactType: "customer support",
      ...(support.emailEnabled && support.email ? { email: support.email } : {}),
      ...(support.phoneEnabled && support.phoneNumber
        ? { telephone: support.phoneNumber }
        : {}),
      areaServed: "IN",
      availableLanguage: ["en"],
    });
  }

  const offers = BILLING_DURATIONS.map((duration) => {
    const tier = PREMIUM_DURATION_CATALOG[duration];
    return {
      "@type": "Offer",
      name: `PRIOSIS Premium Membership (${tier.label})`,
      price: (tier.netAmountPaise / 100).toFixed(2),
      priceCurrency: "INR",
      availability: "https://schema.org/InStock",
      url: `${origin}/register`,
      description: `7-day automatic introductory free trial included on eligible pharmacy onboarding; ${tier.label} premium access at INR ${(tier.netAmountPaise / 100).toFixed(2)}${tier.discountPercent > 0 ? ` (${tier.discountPercent}% discount)` : ""}.`,
    };
  });

  const organizationNode: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": orgId,
    name: config.brand.organizationLegalIdentity || brandName,
    alternateName: brandName,
    url: `${origin}/`,
    logo: config.brand.logoUrl || `${origin}/favicon.svg`,
    description: config.seo.description,
    ...(sameAs.length > 0 ? { sameAs } : {}),
    ...(contactPoints.length > 0 ? { contactPoint: contactPoints } : {}),
  };

  const websiteNode: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": websiteId,
    name: brandName,
    url: `${origin}/`,
    publisher: { "@id": orgId },
    inLanguage: "en-IN",
  };

  const softwareAppNode: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": appId,
    name: brandName,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    description: config.seo.aiDescription || config.seo.description,
    url: `${origin}/`,
    provider: { "@id": orgId },
    featureList: config.features.map((f) => f.title),
    offers,
  };

  const graphs: Array<Record<string, unknown>> = [
    organizationNode,
    websiteNode,
    softwareAppNode,
  ];

  const pagePath = options?.pagePath;
  if (pagePath && pagePath !== "/") {
    graphs.push({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Home",
          item: `${origin}/`,
        },
        {
          "@type": "ListItem",
          position: 2,
          name: options?.pageTitle || "Information",
          item: `${origin}${pagePath}`,
        },
      ],
    });
  }

  return graphs;
}

export function buildPlatformLlmsTxt(
  config: PlatformSiteConfig,
  origin: string,
  full = false
): string {
  const baseUrl = stripTrailingSlash(origin);
  const support = config.contactSettings.support;
  const membership = config.contactSettings.membership;

  const lines: string[] = [
    `# ${config.brand.name}`,
    "",
    `> ${config.seo.aiDescription || config.seo.description}`,
    "",
    "## Platform Overview",
    `- Canonical URL: ${baseUrl}/`,
    "- Pharmacy Types Supported: Retail Pharmacy and Hospital Pharmacy (India)",
    "- Architecture: Single centralized multi-tenant SaaS application with PostgreSQL Row Level Security tenant isolation and independent pharmacy websites.",
    "- Regulatory Separation: PRIOSIS PHARMA operates strictly as a SaaS software provider and does not sell or dispense medicines. Individual pharmacy drug licences and FSDA compliance remain solely the responsibility of each licensed pharmacy operator.",
    "",
    "## Published Features",
    ...config.features.map((f) => `- **${f.title}**: ${f.description}`),
    "",
    "## Authoritative Membership Pricing (INR)",
    "- Introductory Free Trial: 7 calendar days automatically activated upon verified email/Google onboarding (no credit card or payment required).",
    "- Monthly (1 Month): INR 499.00 (0% discount)",
    "- Half-Yearly (6 Months): INR 2,844.30 (5% discount off INR 2,994.00 base)",
    "- Yearly (12 Months): INR 5,269.44 (12% discount off INR 5,988.00 base)",
    "- Activation Workflow: Customers generate an authenticated enquiry and complete payment via manual UPI/QR channels verified by PRIOSIS PHARMA administrators.",
    "",
    "## Public Documentation & Legal Policies",
    `- [About PRIOSIS PHARMA](${baseUrl}/about): Platform scope, supported pharmacy profiles, and technical overview.`,
    `- [Privacy Policy](${baseUrl}/privacy-policy): Data collection, DPDP Act 2023 notice, consent, retention, and grievance workflow.`,
    `- [Terms & Conditions](${baseUrl}/terms-and-conditions): Platform usage terms, pharmacy operator obligations, and liability boundaries.`,
    `- [Subscription Policy](${baseUrl}/subscription-policy): 7-day trial terms, renewal windows, and expiry behavior.`,
    `- [Refund & Cancellation Policy](${baseUrl}/refund-policy): Manual payment verification, cancellation, and refund rules.`,
    `- [Cookie Policy](${baseUrl}/cookie-policy): Essential session storage and optional cookie preferences.`,
    `- [Acceptable Use Policy](${baseUrl}/acceptable-use-policy): Permitted use and prohibited unlawful pharmacy or platform activity.`,
    `- [Medical & Regulatory Disclaimer](${baseUrl}/disclaimer): Explicit SaaS vs licensed pharmacy separation.`,
    `- [Data Deletion & Privacy Rights](${baseUrl}/data-deletion): Account access, correction, and deletion request process.`,
    `- [Contact & Support](${baseUrl}/contact): Published public support channels.`,
  ];

  if (full) {
    lines.push(
      "",
      "## Technical SEO & Multi-Tenant Separation",
      "- Public tenant websites run exclusively on verified custom domains with domain-scoped robots.txt, XML sitemaps, canonical URLs, and Pharmacy/LocalBusiness JSON-LD.",
      "- Administrative portals (/admin, /portal), authentication routes (/login, /register, /onboarding), draft pages, and compliance documents are strictly excluded from public discovery endpoints.",
      "",
      "## Published Public Contact Channels",
      support.emailEnabled && support.email
        ? `- Support Email: ${support.email}`
        : "- Support Email: Configured dynamically in Platform Settings when published.",
      support.phoneEnabled && support.phoneNumber
        ? `- Support Phone: ${support.phoneNumber}`
        : "- Support Phone: Not publicly listed.",
      support.whatsappEnabled && support.whatsappNumber
        ? `- Support WhatsApp: https://wa.me/${support.whatsappNumber.replace(/\D/g, "")}`
        : "- Support WhatsApp: Not publicly listed.",
      membership.whatsappEnabled && membership.whatsappNumber
        ? "- Membership Enquiries: Enabled for authenticated pharmacies via /portal/billing."
        : "- Membership Enquiries: Available inside the authenticated Pharmacy Owner Portal."
    );
  }

  return `${lines.join("\n")}\n`;
}
