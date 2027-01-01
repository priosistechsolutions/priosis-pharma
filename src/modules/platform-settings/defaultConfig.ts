import type { PlatformContactSettings, PlatformSiteConfig } from "./types";

export const DEFAULT_WHATSAPP_ENQUIRY_TEMPLATE = [
  "Hello PRIOSIS PHARMA,",
  "",
  "I want to purchase a premium membership.",
  "",
  "Pharmacy: {{pharmacyName}}",
  "Account ID: {{accountId}}",
  "Enquiry ID: {{enquiryId}}",
  "Selected Membership: {{durationLabel}}",
  "Discount: {{discountPercent}}%",
  "Payable Amount: {{payableAmount}}",
  "",
  "Please share the payment details.",
].join("\n");

export const DEFAULT_CONTACT_SETTINGS: PlatformContactSettings = {
  membership: {
    whatsappNumber: "",
    whatsappEnabled: false,
    whatsappTemplate: DEFAULT_WHATSAPP_ENQUIRY_TEMPLATE,
    email: "",
    emailEnabled: false,
  },
  support: {
    whatsappNumber: "",
    whatsappEnabled: false,
    email: "",
    emailEnabled: false,
    phoneNumber: "",
    phoneEnabled: false,
    supportHours: "",
  },
  display: {
    showPublicSupportSection: true,
    showInHeader: true,
    showInFooter: true,
    showFloatingWhatsapp: false,
    showInPharmacyDashboard: true,
    showOnAuthPages: true,
    showOnPricingPages: true,
  },
};

export const DEFAULT_PLATFORM_SITE_CONFIG: PlatformSiteConfig = {
  brand: {
    name: "PRIOSIS PHARMA",
    tagline: "Enterprise Multi-Tenant Pharmacy Infrastructure",
    logoUrl: null,
    faviconUrl: null,
    primaryColor: "#0B1F3A",
    secondaryColor: "#0D9488",
    themeColor: "#0B1F3A",
    organizationLegalIdentity: null,
    officialWebsiteUrl: "https://priosispharma.priosis.online/",
    verifiedSocialLinks: {
      linkedin: "",
      x: "",
      facebook: "",
      instagram: "",
      youtube: "",
    },
  },
  seo: {
    title: "PRIOSIS PHARMA — Multi-Tenant Pharmacy Website Platform",
    description:
      "PRIOSIS PHARMA enterprise multi-tenant pharmacy website, custom domain, and FSDA compliance management platform.",
    ogImageUrl: null,
    ogImageAlt:
      "PRIOSIS PHARMA — Multi-Tenant Pharmacy Website, Domain & FSDA Compliance Platform",
    socialTitle: "PRIOSIS PHARMA — Multi-Tenant Pharmacy Website Platform",
    socialDescription:
      "Launch white-label Retail and Hospital pharmacy websites with SSL custom domains, FSDA compliance records, and a 7-day automatic free trial.",
    googleSiteVerification: "",
    bingSiteVerification: "",
    otherVerificationMeta: [],
    aiDescription:
      "PRIOSIS PHARMA is an enterprise multi-tenant SaaS platform enabling Retail and Hospital pharmacies in India to operate independently branded public websites, verified custom domains, structured FSDA licence and pharmacist disclosures, hospital PTR/PTC modules where applicable, and SEO workflows under PostgreSQL Row Level Security isolation.",
    aiDiscovery: {
      llmsEnabled: true,
      allowSearchCrawlers: true,
      allowAiTrainingCrawlers: false,
      blockedAiCrawlers: ["GPTBot", "Google-Extended", "CCBot", "ClaudeBot", "anthropic-ai"],
    },
  },
  hero: {
    badge: "PRIOSIS PHARMA • Enterprise Multi-Tenant Pharmacy Infrastructure",
    headline:
      "Centralized Pharmacy Website, Domain & FSDA Compliance Platform",
    description:
      "Operate independently branded websites for retail and hospital pharmacies under one secure PostgreSQL-isolated governance layer.",
    primaryCtaLabel: "Start 7-Day Free Trial",
    secondaryCtaLabel: "Sign In to Console",
  },
  features: [
    {
      id: "multi-tenant",
      icon: "building",
      title: "Multi-Tenant Pharmacy Engine",
      description:
        "Manage independent retail and hospital pharmacies from a single central platform without duplicating codebases.",
    },
    {
      id: "custom-domains",
      icon: "globe",
      title: "Server-Verified Custom Domains",
      description:
        "Each pharmacy runs on its own verified custom domain (e.g., medicalstore1.in) with SSL and zero cross-tenant leakage.",
    },
    {
      id: "compliance",
      icon: "file-check",
      title: "FSDA & Regulatory Compliance",
      description:
        "Configurable licence, registered pharmacist, stock disclosure, and hospital PTR/PTC modules separated from platform verification.",
    },
    {
      id: "security",
      icon: "lock",
      title: "PostgreSQL RLS Isolation",
      description:
        "Server-enforced Row Level Security, role-based access control, private document storage, and immutable audit logging.",
    },
  ],
  sections: [
    {
      id: "supported-profiles",
      icon: "stethoscope",
      eyebrow: "Supported Profiles",
      title: "Retail & Hospital Pharmacy Separation",
      paragraphs: [
        "Retail Pharmacies: Receive branded storefront sections, drug licence disclosures, registered pharmacist credentials, and stock logs without irrelevant hospital pricing workflows.",
        "Hospital Pharmacies: Unlock configurable PTR (Price to Retailer) and PTC (Price to Consumer) disclosures enforced at both database and UI boundaries.",
      ],
    },
    {
      id: "regulatory-integrity",
      icon: "shield",
      eyebrow: "Regulatory Integrity",
      title: "Verified Tenant vs Official Licensing",
      paragraphs: [
        "Creating a pharmacy profile or verifying a custom domain on PRIOSIS PHARMA confirms domain ownership and platform record status only.",
        "Official FSDA licensing and regulatory approvals remain strictly governed by the respective state licensing authority.",
      ],
    },
  ],
  contactSettings: DEFAULT_CONTACT_SETTINGS,
};

export function createDefaultBrandingSeoReset(
  current: PlatformSiteConfig
): PlatformSiteConfig {
  return {
    ...current,
    brand: { ...DEFAULT_PLATFORM_SITE_CONFIG.brand },
    seo: { ...DEFAULT_PLATFORM_SITE_CONFIG.seo },
  };
}
