import type {
  Pharmacy,
  WebsiteBrandingConfig,
  WebsiteSectionConfig,
  WebsiteSectionType,
} from "@/types/database";
import { getPresetByCode } from "./presets";

export const SECTION_LABELS: Record<WebsiteSectionType, string> = {
  hero: "Hero / Homepage Banner",
  about: "About Pharmacy",
  pharmacy_details: "Pharmacy Information",
  services: "Services",
  gallery: "Photo Gallery",
  licence_info: "Licence Information",
  pharmacist_info: "Pharmacist Information",
  compliance_info: "Compliance Information",
  contact: "Contact Information",
  location: "Location / Address",
  footer: "Footer",
};

export function buildDefaultBranding(pharmacy: Pick<
  Pharmacy,
  "pharmacy_name" | "pharmacy_type" | "city" | "state"
>): WebsiteBrandingConfig {
  const defaultPresetCode =
    pharmacy.pharmacy_type === "hospital" ? "hospital-care" : "clinical-modern";
  const preset = getPresetByCode(defaultPresetCode);

  return {
    designPreset: preset.code,
    businessName: pharmacy.pharmacy_name,
    tagline:
      pharmacy.pharmacy_type === "hospital"
        ? `Hospital Pharmacy Services in ${pharmacy.city}, ${pharmacy.state}`
        : `Trusted Community Pharmacy in ${pharmacy.city}, ${pharmacy.state}`,
    logoUrl: null,
    faviconUrl: null,
    ogImageUrl: null,
    primaryColor: preset.brandingDefaults.primaryColor ?? "#0B1F3A",
    secondaryColor: preset.brandingDefaults.secondaryColor ?? "#0D9488",
    accentColor: preset.brandingDefaults.accentColor ?? "#14B8A6",
    backgroundColor: preset.brandingDefaults.backgroundColor ?? "#FFFFFF",
    textColor: preset.brandingDefaults.textColor ?? "#0F172A",
    headingFont: preset.brandingDefaults.headingFont ?? "Inter",
    bodyFont: preset.brandingDefaults.bodyFont ?? "Inter",
    headerStyle: preset.brandingDefaults.headerStyle ?? "standard",
    footerStyle: preset.brandingDefaults.footerStyle ?? "detailed",
    buttonStyle: preset.brandingDefaults.buttonStyle ?? "rounded",
    layoutDensity: preset.brandingDefaults.layoutDensity ?? "comfortable",
    showContactInHeader: true,
    ctaLabel: "Contact Pharmacy",
    copyrightText: `© ${new Date().getFullYear()} ${pharmacy.pharmacy_name}. All rights reserved.`,
    whatsappNumber: "",
    whatsappPrefillText: `Hello ${pharmacy.pharmacy_name}, I would like to inquire about medicines and pharmacy services.`,
    showWhatsappCta: false,
    animationPreset: "subtle",
    removePlatformBranding: false,
  };
}

export function buildDefaultSections(
  pharmacy: Pick<
    Pharmacy,
    | "pharmacy_name"
    | "pharmacy_type"
    | "organization_name"
    | "address_line1"
    | "address_line2"
    | "city"
    | "district"
    | "state"
    | "postal_code"
    | "public_email"
    | "public_phone"
  >
): WebsiteSectionConfig[] {
  const isHospital = pharmacy.pharmacy_type === "hospital";
  const fullAddress = [
    pharmacy.address_line1,
    pharmacy.address_line2,
    pharmacy.city,
    pharmacy.district,
    pharmacy.state,
    pharmacy.postal_code,
  ]
    .filter(Boolean)
    .join(", ");

  return [
    {
      id: "sec-hero",
      type: "hero",
      enabled: true,
      order: 0,
      title: "Hero / Homepage Banner",
      content: {
        badgeText: isHospital ? "Hospital Pharmacy" : "Licensed Retail Pharmacy",
        headline: `${pharmacy.pharmacy_name}`,
        description: isHospital
          ? `Dedicated inpatient and outpatient pharmaceutical care operated by ${pharmacy.organization_name} in ${pharmacy.city}.`
          : `Genuine prescription medicines, pharmacist guidance, and essential healthcare support in ${pharmacy.city}, ${pharmacy.state}.`,
        ctaLabel: "View Services",
        ctaPath: "/services",
        imageUrl: null,
      },
    },
    {
      id: "sec-about",
      type: "about",
      enabled: true,
      order: 1,
      title: "About Pharmacy",
      content: {
        headline: `About ${pharmacy.pharmacy_name}`,
        description: `${pharmacy.pharmacy_name} operates under ${pharmacy.organization_name} with qualified pharmacist supervision and transparent public compliance disclosures.`,
        imageUrl: null,
      },
    },
    {
      id: "sec-pharmacy-details",
      type: "pharmacy_details",
      enabled: true,
      order: 2,
      title: "Pharmacy Information",
      content: {
        headline: "Pharmacy Profile & Operating Information",
        description: `Serving patients in ${pharmacy.city}, ${pharmacy.district} district (${pharmacy.state}).`,
        hoursSummary: "Monday – Saturday: 9:00 AM – 9:00 PM",
      },
    },
    {
      id: "sec-services",
      type: "services",
      enabled: true,
      order: 3,
      title: "Services",
      content: {
        headline: "Patient Care & Pharmacy Services",
        description: "Core dispensing and patient support services available at our pharmacy counter.",
        highlights: isHospital
          ? [
              "Inpatient & Outpatient Prescription Dispensing",
              "Clinical Pharmacist Medication Counseling",
              "Cold-Chain & Specialty Medicine Handling",
              "Transparent Hospital Pricing Disclosures",
            ]
          : [
              "Prescription Medicine Dispensing",
              "Over-the-Counter Wellness Essentials",
              "Registered Pharmacist Counseling",
              "Chronic Care Refill Support",
            ],
      },
    },
    {
      id: "sec-licence-info",
      type: "licence_info",
      enabled: true,
      order: 4,
      title: "Licence Information",
      content: {
        headline: "Drug Licence Disclosures",
        description:
          "Publicly approved drug licence metadata published by the pharmacy is displayed below.",
      },
    },
    {
      id: "sec-pharmacist-info",
      type: "pharmacist_info",
      enabled: true,
      order: 5,
      title: "Pharmacist Information",
      content: {
        headline: "Registered Pharmacists",
        description:
          "Supervising registered pharmacist credentials approved for public display.",
      },
    },
    {
      id: "sec-compliance-info",
      type: "compliance_info",
      enabled: true,
      order: 6,
      title: "Compliance Information",
      content: {
        headline: "Regulatory Transparency & Disclosures",
        description:
          "Public compliance disclosures reflect records published by the pharmacy. Official government licensing status remains solely with the issuing state regulatory authority.",
      },
    },
    {
      id: "sec-contact",
      type: "contact",
      enabled: true,
      order: 7,
      title: "Contact Information",
      content: {
        headline: "Contact Our Pharmacy",
        description:
          pharmacy.public_phone || pharmacy.public_email
            ? "Reach our pharmacy desk during operating hours for prescription inquiries."
            : "Visit our pharmacy premises during operating hours for assistance.",
      },
    },
    {
      id: "sec-location",
      type: "location",
      enabled: true,
      order: 8,
      title: "Location / Address",
      content: {
        headline: "Visit Us",
        description: fullAddress,
        mapEmbedNote: `${pharmacy.city}, ${pharmacy.district}, ${pharmacy.state} - ${pharmacy.postal_code}`,
      },
    },
    {
      id: "sec-footer",
      type: "footer",
      enabled: true,
      order: 9,
      title: "Footer",
      content: {
        description: `${pharmacy.pharmacy_name} — ${pharmacy.city}, ${pharmacy.state}`,
      },
    },
  ];
}

export const DEFAULT_PUBLIC_PAGES_META: Array<{
  slug: string;
  title: string;
  is_home: boolean;
}> = [
  { slug: "home", title: "Home", is_home: true },
  { slug: "about", title: "About Pharmacy", is_home: false },
  { slug: "pharmacy-details", title: "Pharmacy Details", is_home: false },
  { slug: "services", title: "Services", is_home: false },
  { slug: "licence-information", title: "Licence Information", is_home: false },
  { slug: "pharmacist-information", title: "Pharmacist Information", is_home: false },
  { slug: "contact", title: "Contact", is_home: false },
  { slug: "privacy-policy", title: "Privacy Policy", is_home: false },
];
