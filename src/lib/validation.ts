import { onboardingSlugSchema } from "./onboardingSlugValidation.js";
import { z } from "zod";
import { appEnv } from "./env.js";
import {
  customDomainSchema as baseCustomDomainSchema,
  domainRequestSchema,
  HOSTNAME_REGEX,
  isReservedPlatformDomain as baseIsReservedPlatformDomain,
  SLUG_REGEX,
} from "./domainValidation.js";
import {
  doesPropertyMatchAllowedDomains,
  doesSitemapBelongToProperty,
  gscAnalyticsQuerySchema,
  parseSearchConsoleProperty,
  searchConsolePropertySchema,
} from "./gscValidation.js";
import {
  evaluateLocationPharmacyMatch,
  gbpAssociateLocationSchema,
  gbpAttributesUpdateSchema,
  gbpLocationUpdateSchema,
  gbpReviewReplySchema,
  normalizeGbpAccountName,
  normalizeGbpLocationName,
} from "./gbpValidation.js";
import {
  ALLOWED_ROBOTS_DIRECTIVES,
  ALLOWED_SCHEMA_TYPES,
  buildCanonicalUrl,
  buildPharmacyStructuredDataGraphs,
  isValidCustomCanonicalUrl,
  pharmacySeoSettingsSchema,
  seoPageConfigSchema,
  validateStructuredDataObject,
} from "./seoValidation.js";
import {
  billingSettingsSchema,
  calculateBillingBreakdown,
  checkoutOrderRequestSchema,
  evaluateSubscriptionAccess,
  isPlanCompatibleWithPharmacyType,
  refundTransactionRequestSchema,
  subscriptionPlanSchema,
  verifyPaymentRequestSchema,
} from "./billingValidation.js";

export {
  ALLOWED_ROBOTS_DIRECTIVES,
  ALLOWED_SCHEMA_TYPES,
  billingSettingsSchema,
  buildCanonicalUrl,
  buildPharmacyStructuredDataGraphs,
  calculateBillingBreakdown,
  checkoutOrderRequestSchema,
  doesPropertyMatchAllowedDomains,
  doesSitemapBelongToProperty,
  domainRequestSchema,
  evaluateLocationPharmacyMatch,
  evaluateSubscriptionAccess,
  gbpAssociateLocationSchema,
  gbpAttributesUpdateSchema,
  gbpLocationUpdateSchema,
  gbpReviewReplySchema,
  gscAnalyticsQuerySchema,
  HOSTNAME_REGEX,
  isPlanCompatibleWithPharmacyType,
  isValidCustomCanonicalUrl,
  normalizeGbpAccountName,
  normalizeGbpLocationName,
  parseSearchConsoleProperty,
  pharmacySeoSettingsSchema,
  refundTransactionRequestSchema,
  searchConsolePropertySchema,
  seoPageConfigSchema,
  SLUG_REGEX,
  subscriptionPlanSchema,
  validateStructuredDataObject,
  verifyPaymentRequestSchema,
};

export const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
export const PIN_CODE_REGEX = /^[1-9][0-9]{5}$/;
export const PHONE_REGEX = /^[+\d()\-\s]{6,20}$/;

export const ALLOWED_BRAND_ASSET_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
] as const;

export const ALLOWED_COMPLIANCE_DOC_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export const MAX_BRAND_ASSET_BYTES = 5 * 1024 * 1024;
export const MAX_COMPLIANCE_DOC_BYTES = 10 * 1024 * 1024;

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
});

export const strongPasswordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters.")
  .regex(/[A-Z]/, "Password must include at least one uppercase letter.")
  .regex(/[a-z]/, "Password must include at least one lowercase letter.")
  .regex(/[0-9]/, "Password must include at least one digit.");

export const resetPasswordSchema = z
  .object({
    password: strongPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Full name must be at least 2 characters.").max(120),
    email: z.string().trim().email("Enter a valid email address."),
    password: strongPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Slug must be at least 2 characters.")
  .max(80, "Slug must be 80 characters or fewer.")
  .regex(SLUG_REGEX, "Slug may only contain lowercase letters, numbers, and single hyphens.");

export function isReservedPlatformDomain(hostname: string, primaryDomain = appEnv.VITE_PRIMARY_DOMAIN): boolean {
  return baseIsReservedPlatformDomain(hostname, primaryDomain);
}

export const customDomainSchema = baseCustomDomainSchema;

export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function isSafeNavigationTarget(target: string): boolean {
  const trimmed = target.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  return isSafeHttpUrl(trimmed);
}

export function sanitizeFileName(fileName: string): string {
  const base = fileName
    .toLowerCase()
    .replace(/[^a-z0-9.\-_]/g, "-")
    .replace(/-+/g, "-")
    .replace(/-+\./g, ".")
    .replace(/^-+|-+$/g, "");
  return base || `asset-${Date.now()}.png`;
}

export const websiteBrandingSchema = z.object({
  designPreset: z.string().trim().min(2).max(60),
  businessName: z.string().trim().min(2, "Display name must be at least 2 characters.").max(140),
  tagline: z.string().trim().max(200).default(""),
  logoUrl: z
    .string()
    .trim()
    .nullable()
    .optional()
    .refine((val) => !val || isSafeHttpUrl(val), "Logo URL must be a valid http(s) URL."),
  faviconUrl: z
    .string()
    .trim()
    .nullable()
    .optional()
    .refine((val) => !val || isSafeHttpUrl(val), "Favicon URL must be a valid http(s) URL."),
  ogImageUrl: z
    .string()
    .trim()
    .nullable()
    .optional()
    .refine((val) => !val || isSafeHttpUrl(val), "Open Graph image URL must be a valid http(s) URL."),
  primaryColor: z.string().regex(HEX_COLOR_REGEX, "Primary color must be a 6-digit hex code."),
  secondaryColor: z.string().regex(HEX_COLOR_REGEX, "Secondary color must be a 6-digit hex code."),
  accentColor: z.string().regex(HEX_COLOR_REGEX, "Accent color must be a 6-digit hex code."),
  backgroundColor: z.string().regex(HEX_COLOR_REGEX, "Background color must be a 6-digit hex code."),
  textColor: z.string().regex(HEX_COLOR_REGEX, "Text color must be a 6-digit hex code."),
  headingFont: z.string().trim().min(2).max(60),
  bodyFont: z.string().trim().min(2).max(60),
  headerStyle: z.enum(["standard", "centered", "minimal"]),
  footerStyle: z.enum(["detailed", "compact"]),
  buttonStyle: z.enum(["rounded", "pill", "sharp"]),
  layoutDensity: z.enum(["comfortable", "compact"]),
  showContactInHeader: z.boolean(),
  ctaLabel: z.string().trim().max(60).default("Contact Pharmacy"),
  copyrightText: z.string().trim().max(160).default(""),
  openingHours: z.string().trim().max(120).optional(),
  socialLinks: z
    .object({
      website: z.string().trim().max(240).optional().refine((v) => !v || isSafeHttpUrl(v), "Invalid website URL."),
      instagram: z.string().trim().max(240).optional().refine((v) => !v || isSafeHttpUrl(v), "Invalid Instagram URL."),
      facebook: z.string().trim().max(240).optional().refine((v) => !v || isSafeHttpUrl(v), "Invalid Facebook URL."),
      linkedin: z.string().trim().max(240).optional().refine((v) => !v || isSafeHttpUrl(v), "Invalid LinkedIn URL."),
      x: z.string().trim().max(240).optional().refine((v) => !v || isSafeHttpUrl(v), "Invalid X URL."),
      youtube: z.string().trim().max(240).optional().refine((v) => !v || isSafeHttpUrl(v), "Invalid YouTube URL."),
    })
    .optional(),
  whatsappNumber: z
    .string()
    .trim()
    .max(24)
    .optional()
    .refine(
      (val) => !val || /^\+[1-9]\d{7,14}$/.test(val.replace(/[\s\-().]/g, "")),
      "Enter a valid international WhatsApp number (e.g., +919876543210)."
    ),
  whatsappPrefillText: z.string().trim().max(240).optional(),
  showWhatsappCta: z.boolean().optional(),
  animationPreset: z.enum(["none", "subtle", "elevated"]).optional(),
  removePlatformBranding: z.boolean().optional(),
  templateCategory: z.string().trim().max(40).optional(),
  headerLayout: z.enum(["split", "centered", "stacked", "minimal", "utility-bar"]).optional(),
  heroStyle: z
    .enum([
      "gradient-banner",
      "clinical-split",
      "editorial",
      "compact-card",
      "dark-slate",
      "botanical",
      "framed",
    ])
    .optional(),
  cardStyle: z.enum(["bordered", "elevated", "flat-tint", "left-accent"]).optional(),
  borderRadiusScale: z.enum(["sharp", "medium", "rounded", "pill"]).optional(),
  sectionSpacing: z.enum(["compact", "balanced", "spacious"]).optional(),
  servicesLayout: z.enum(["grid-4", "grid-3", "grid-2", "list-cards"]).optional(),
  galleryLayout: z.enum(["grid-3", "grid-2", "strip"]).optional(),
  emergencyPhone: z
    .string()
    .trim()
    .max(24)
    .optional()
    .or(z.literal("")),
  prescriptionGuidance: z.string().trim().max(320).optional(),
  showComplianceBadge: z.boolean().optional(),
});

export const websiteSectionSchema = z.object({
  id: z.string().trim().min(1).max(60),
  type: z.enum([
    "hero",
    "about",
    "pharmacy_details",
    "services",
    "gallery",
    "licence_info",
    "pharmacist_info",
    "compliance_info",
    "contact",
    "location",
    "footer",
  ]),
  enabled: z.boolean(),
  order: z.number().int().min(0).max(50),
  title: z.string().trim().min(1, "Section title is required.").max(120),
  content: z
    .object({
      headline: z.string().trim().max(200).optional(),
      description: z.string().trim().max(2500).optional(),
      imageUrl: z
        .string()
        .trim()
        .nullable()
        .optional()
        .refine((val) => !val || isSafeHttpUrl(val), "Image URL must be a valid http(s) URL."),
      imageAlt: z.string().trim().max(160).optional(),
      ctaLabel: z.string().trim().max(60).optional(),
      ctaPath: z
        .string()
        .trim()
        .max(200)
        .optional()
        .refine((val) => !val || isSafeNavigationTarget(val), "Invalid or unsafe CTA link."),
      badgeText: z.string().trim().max(80).optional(),
      highlights: z.array(z.string().trim().max(140)).max(12).optional(),
      galleryItems: z
        .array(
          z.object({
            imageUrl: z.string().trim().refine((val) => isSafeHttpUrl(val), "Gallery image URL must be http(s)."),
            caption: z.string().trim().max(160).optional(),
            altText: z.string().trim().max(160).optional(),
          })
        )
        .max(12)
        .optional(),
      hoursSummary: z.string().trim().max(240).optional(),
      mapEmbedNote: z.string().trim().max(240).optional(),
    })
    .passthrough(),
});

export const websiteSectionsListSchema = z.array(websiteSectionSchema).min(1).max(20);

export const websitePageSeoSchema = z.object({
  title: z.string().trim().min(2).max(120),
  seo_title: z.string().trim().max(120).nullable().optional(),
  meta_description: z.string().trim().max(320).nullable().optional(),
});

export const pharmacyLicenseSchema = z.object({
  license_type: z.string().trim().min(2, "Licence category/type is required.").max(120),
  license_number: z.string().trim().min(2, "Licence number is required.").max(100),
  issuing_authority: z.string().trim().min(2, "Issuing authority is required.").max(140),
  state: z.string().trim().min(2, "State is required.").max(80),
  holder_name: z.string().trim().min(2, "Licence holder name is required.").max(140),
  valid_from: z.string().trim().optional().or(z.literal("")),
  valid_until: z.string().trim().optional().or(z.literal("")),
  validity_mode: z.enum(["perpetual_5yr_retention", "fixed_expiry"]).default("perpetual_5yr_retention"),
  form_number: z.string().trim().max(80).optional().or(z.literal("")),
  retention_fee_due_date: z.string().trim().optional().or(z.literal("")),
  last_retention_paid_at: z.string().trim().optional().or(z.literal("")),
  authority_portal_reference: z.string().trim().max(160).optional().or(z.literal("")),
  license_status: z
    .enum([
      "active",
      "expiring_soon",
      "expired",
      "renewal_pending",
      "suspended",
      "revoked",
      "inactive",
    ])
    .default("active"),
  renewal_reference: z.string().trim().max(120).optional().or(z.literal("")),
  supporting_document_id: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
  is_public: z.boolean().default(false),
});

export const pharmacistFormSchema = z.object({
  full_name: z.string().trim().min(2, "Pharmacist name is required.").max(120),
  registration_number: z.string().trim().min(2, "Registration number is required.").max(80),
  registration_council: z.string().trim().min(2, "Registration authority/council is required.").max(140),
  council_state: z.string().trim().max(80).optional().or(z.literal("")),
  qualification: z.string().trim().max(120).optional().or(z.literal("")),
  role_title: z.string().trim().min(2).max(100).default("Registered Pharmacist"),
  is_in_charge: z.boolean().default(false),
  private_email: z.string().trim().email("Enter a valid private email.").optional().or(z.literal("")),
  private_phone: z
    .string()
    .trim()
    .regex(PHONE_REGEX, "Enter a valid phone number.")
    .optional()
    .or(z.literal("")),
  registration_date: z.string().trim().optional().or(z.literal("")),
  valid_until: z.string().trim().optional().or(z.literal("")),
  registration_status: z
    .enum(["active", "expiring_soon", "expired", "inactive", "suspended"])
    .default("active"),
  supporting_document_id: z.string().uuid().nullable().optional(),
  is_public: z.boolean().default(false),
});

export const complianceRecordSchema = z.object({
  category: z.enum([
    "licence_info",
    "pharmacist_info",
    "display_info",
    "documentation",
    "stock_disclosure",
    "hospital_pricing",
    "state_specific",
  ]),
  record_type: z.string().trim().min(2).max(80),
  title: z.string().trim().min(2, "Record title is required.").max(160),
  jurisdiction: z.string().trim().max(100).optional().or(z.literal("")),
  status: z.enum(["pending", "complete", "expired", "attention_required"]).default("pending"),
  requirement_definition_id: z.string().uuid().nullable().optional(),
  supporting_document_id: z.string().uuid().nullable().optional(),
  next_reminder_at: z.string().trim().optional().or(z.literal("")),
  payload: z.record(z.unknown()).default({}),
  is_public: z.boolean().default(false),
});

export const stockUpdateSchema = z
  .object({
    reporting_period_start: z.string().trim().min(8, "Period start date is required."),
    reporting_period_end: z.string().trim().min(8, "Period end date is required."),
    summary: z.string().trim().min(3, "Summary is required.").max(1000),
    items: z
      .array(
        z.object({
          category: z.string().trim().min(1).max(120),
          status: z.string().trim().min(1).max(80),
          notes: z.string().trim().max(300).optional(),
        })
      )
      .max(100)
      .default([]),
    supporting_document_id: z.string().uuid().nullable().optional(),
    is_public: z.boolean().default(false),
  })
  .refine((v) => v.reporting_period_end >= v.reporting_period_start, {
    message: "Period end date must be on or after start date.",
    path: ["reporting_period_end"],
  });

export const hospitalPriceRecordSchema = z.object({
  item_name: z.string().trim().min(2, "Item name is required.").max(160),
  generic_name: z.string().trim().max(160).optional().or(z.literal("")),
  dosage_form: z.string().trim().max(80).optional().or(z.literal("")),
  pack_size: z.string().trim().max(60).optional().or(z.literal("")),
  manufacturer: z.string().trim().max(140).optional().or(z.literal("")),
  ptr_amount: z.number().min(0, "PTR cannot be negative.").nullable().optional(),
  ptc_amount: z.number().min(0, "PTC cannot be negative.").nullable().optional(),
  mrp_amount: z.number().min(0, "MRP cannot be negative.").nullable().optional(),
  effective_date: z.string().trim().min(8, "Effective date is required."),
  is_public: z.boolean().default(false),
});

export const requirementDefinitionSchema = z.object({
  code: slugSchema,
  title: z.string().trim().min(3).max(160),
  category: z.enum([
    "licence_info",
    "pharmacist_info",
    "display_info",
    "documentation",
    "stock_disclosure",
    "hospital_pricing",
    "state_specific",
  ]),
  state_scope: z.string().trim().min(2).max(80).default("ALL"),
  pharmacy_type_scope: z.enum(["all", "retail", "hospital"]).default("all"),
  description: z.string().trim().max(600).optional().or(z.literal("")),
  is_active: z.boolean().default(true),
});

export function validateSvgSafety(svgContent: string): { valid: true } | { valid: false; error: string } {
  const lower = svgContent.toLowerCase();
  if (
    /<\s*(script|foreignobject|iframe|object|embed)\b/i.test(svgContent) ||
    /\bon[a-z]+\s*=/i.test(svgContent) ||
    lower.includes("javascript:") ||
    lower.includes("data:text/html")
  ) {
    return {
      valid: false,
      error: "SVG image contains disallowed script, event handler, or embedded HTML content.",
    };
  }
  return { valid: true };
}

export function validateUploadFile(
  file: { type: string; size: number; name: string },
  kind: "brand_asset" | "compliance_document"
): { valid: true } | { valid: false; error: string } {
  if (kind === "brand_asset") {
    if (!ALLOWED_BRAND_ASSET_MIME_TYPES.includes(file.type as (typeof ALLOWED_BRAND_ASSET_MIME_TYPES)[number])) {
      return {
        valid: false,
        error: "Unsupported image format. Allowed: PNG, JPG, WEBP, SVG, ICO.",
      };
    }
    if (file.size <= 0 || file.size > MAX_BRAND_ASSET_BYTES) {
      return {
        valid: false,
        error: "Brand asset must be between 1 byte and 5 MB.",
      };
    }
    return { valid: true };
  }

  if (!ALLOWED_COMPLIANCE_DOC_MIME_TYPES.includes(file.type as (typeof ALLOWED_COMPLIANCE_DOC_MIME_TYPES)[number])) {
    return {
      valid: false,
      error: "Unsupported document format. Allowed: PDF, PNG, JPG, WEBP.",
    };
  }
  if (file.size <= 0 || file.size > MAX_COMPLIANCE_DOC_BYTES) {
    return {
      valid: false,
      error: "Compliance document must be between 1 byte and 10 MB.",
    };
  }
  return { valid: true };
}

export const organizationFormSchema = z.object({
  name: z.string().trim().min(2, "Organization name must be at least 2 characters.").max(120),
  slug: slugSchema,
  legal_name: z.string().trim().max(150).optional().or(z.literal("")),
  contact_email: z.string().trim().email("Enter a valid contact email.").optional().or(z.literal("")),
  contact_phone: z
    .string()
    .trim()
    .regex(PHONE_REGEX, "Enter a valid phone number.")
    .optional()
    .or(z.literal("")),
  address: z.string().trim().max(250).optional().or(z.literal("")),
  city: z.string().trim().max(80).optional().or(z.literal("")),
  district: z.string().trim().max(80).optional().or(z.literal("")),
  state: z.string().trim().max(80).optional().or(z.literal("")),
  postal_code: z
    .string()
    .trim()
    .regex(PIN_CODE_REGEX, "Enter a valid 6-digit PIN code.")
    .optional()
    .or(z.literal("")),
  is_active: z.boolean().default(true),
});

export const pharmacyFormSchema = z.object({
  pharmacy_name: z.string().trim().min(2, "Pharmacy name must be at least 2 characters.").max(140),
  pharmacy_type: z.enum(["retail", "hospital"]),
  organization_id: z.string().uuid("Select a valid organization.").nullable().optional(),
  organization_name: z
    .string()
    .trim()
    .min(2, "Organization name must be at least 2 characters.")
    .max(140),
  owner_name: z.string().trim().min(2, "Owner name must be at least 2 characters.").max(120),
  email: z.string().trim().email("Enter a valid primary email address."),
  phone: z.string().trim().regex(PHONE_REGEX, "Enter a valid primary phone number (6-20 chars)."),
  public_email: z
    .string()
    .trim()
    .email("Enter a valid public email address.")
    .optional()
    .or(z.literal("")),
  public_phone: z
    .string()
    .trim()
    .regex(PHONE_REGEX, "Enter a valid public phone number.")
    .optional()
    .or(z.literal("")),
  address_line1: z.string().trim().min(3, "Address line 1 is required.").max(200),
  address_line2: z.string().trim().max(200).optional().or(z.literal("")),
  city: z.string().trim().min(2, "City is required.").max(80),
  district: z.string().trim().min(2, "District is required.").max(80),
  state: z.string().trim().min(2, "State is required.").max(80),
  postal_code: z.string().trim().regex(PIN_CODE_REGEX, "Enter a valid 6-digit PIN code (e.g., 400001)."),
  country: z.string().trim().min(2).default("India"),
  slug: slugSchema,
  website_status: z.enum(["draft", "active", "inactive", "suspended"]).default("draft"),
  account_status: z.enum(["active", "inactive", "suspended", "archived"]).default("active"),
  is_main_branch: z.boolean().default(false),
  require_publish_approval: z.boolean().default(false),
  ptr_ptc_enabled: z.boolean().default(false),
});

export const pharmacyOnboardingSchema = pharmacyFormSchema
  .pick({
    pharmacy_name: true,
    pharmacy_type: true,
    organization_name: true,
    owner_name: true,
    email: true,
    phone: true,
    address_line1: true,
    address_line2: true,
    city: true,
    district: true,
    state: true,
    postal_code: true,
    country: true,
    slug: true,
  })
  .extend({
    country: z.literal("India").default("India"),
    slug: onboardingSlugSchema,
  })
  .strict();

export type PharmacyOnboardingInput = z.input<
  typeof pharmacyOnboardingSchema
>;

export type PharmacyOnboardingDetails = z.output<
  typeof pharmacyOnboardingSchema
>;

export const pharmacyProfileSelfUpdateSchema = z.object({
  pharmacy_name: z.string().trim().min(2, "Pharmacy name must be at least 2 characters.").max(140),
  owner_name: z.string().trim().min(2, "Owner name is required.").max(120),
  phone: z.string().trim().regex(PHONE_REGEX, "Enter a valid contact phone."),
  public_email: z.string().trim().email("Enter a valid public email.").optional().or(z.literal("")),
  public_phone: z
    .string()
    .trim()
    .regex(PHONE_REGEX, "Enter a valid public phone.")
    .optional()
    .or(z.literal("")),
  address_line1: z.string().trim().min(3, "Address line 1 is required.").max(200),
  address_line2: z.string().trim().max(200).optional().or(z.literal("")),
  city: z.string().trim().min(2, "City is required.").max(80),
  district: z.string().trim().min(2, "District is required.").max(80),
  state: z.string().trim().min(2, "State is required.").max(80),
  postal_code: z.string().trim().regex(PIN_CODE_REGEX, "Enter a valid 6-digit PIN code."),
});

export const memberAssignmentSchema = z.object({
  email: z.string().trim().email("Enter a valid work email address."),
  fullName: z.string().trim().min(2, "Full name must be at least 2 characters.").max(120),
  role: z.enum(["super_admin", "organization_admin", "pharmacy_admin", "pharmacy_staff"]),
  organizationId: z.string().uuid().nullable().optional(),
  pharmacyId: z.string().uuid().nullable().optional(),
  isPrimaryOwner: z.boolean().default(false),
});

export const profileSelfUpdateSchema = z.object({
  full_name: z.string().trim().min(2, "Full name must be at least 2 characters.").max(120),
  phone: z
    .string()
    .trim()
    .regex(PHONE_REGEX, "Enter a valid phone number.")
    .optional()
    .or(z.literal("")),
});

export const pharmacyLegalPolicySchema = z.object({
  policy_type: z.enum([
    "privacy_notice",
    "website_terms",
    "medical_disclaimer",
    "grievance_disclosure",
  ]),
  title: z.string().trim().min(2, "Policy title must be at least 2 characters.").max(160),
  version: z.string().trim().min(1, "Version is required.").max(50),
  document_content: z
    .string()
    .trim()
    .min(20, "Policy content must be at least 20 characters.")
    .max(200000, "Policy content is too large.")
    .refine(
      (value) => !/<\s*(script|iframe|object|embed|style|link|form)\b/i.test(value),
      "Unsafe HTML tags are not permitted in pharmacy policy text."
    )
    .refine(
      (value) => !/\bon[a-z]+\s*=/i.test(value) && !/javascript:/i.test(value),
      "Executable markup or script attributes are not permitted."
    ),
  effective_date: z.string().trim().optional().or(z.literal("")),
  review_acknowledged: z.boolean().default(false),
});
