
import { z } from "zod";
import { HOSTNAME_REGEX, isReservedPlatformDomain } from "./domainValidation.js";

export const GBP_ACCOUNT_RESOURCE_REGEX = /^accounts\/[a-zA-Z0-9_-]+$/;
export const GBP_LOCATION_RESOURCE_REGEX = /^(accounts\/[a-zA-Z0-9_-]+\/)?locations\/[a-zA-Z0-9_-]+$/;
export const GBP_REVIEW_RESOURCE_REGEX =
  /^(accounts\/[a-zA-Z0-9_-]+\/)?locations\/[a-zA-Z0-9_-]+\/reviews\/[a-zA-Z0-9_-]+$/;

export const GBP_DAYS_OF_WEEK = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;

export type GbpDayOfWeek = (typeof GBP_DAYS_OF_WEEK)[number];

/**
 * Normalizes a GBP location resource name into canonical `locations/{id}` format
 * required by Business Information API v1 (`mybusinessbusinessinformation.googleapis.com/v1`).
 */
export function normalizeGbpLocationName(rawName: string): string | null {
  const trimmed = rawName.trim();
  if (!GBP_LOCATION_RESOURCE_REGEX.test(trimmed)) {
    return null;
  }
  const match = trimmed.match(/(locations\/[a-zA-Z0-9_-]+)$/);
  return match ? match[1]! : null;
}

export function normalizeGbpAccountName(rawName: string): string | null {
  const trimmed = rawName.trim();
  if (!GBP_ACCOUNT_RESOURCE_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export const gbpTimeOfDaySchema = z.object({
  hours: z.number().int().min(0).max(24),
  minutes: z.number().int().min(0).max(59).default(0),
});

export const gbpTimePeriodSchema = z.object({
  openDay: z.enum(GBP_DAYS_OF_WEEK),
  openTime: gbpTimeOfDaySchema,
  closeDay: z.enum(GBP_DAYS_OF_WEEK),
  closeTime: gbpTimeOfDaySchema,
});

export const gbpSpecialHourPeriodSchema = z
  .object({
    startDate: z.object({
      year: z.number().int().min(2020).max(2100),
      month: z.number().int().min(1).max(12),
      day: z.number().int().min(1).max(31),
    }),
    endDate: z
      .object({
        year: z.number().int().min(2020).max(2100),
        month: z.number().int().min(1).max(12),
        day: z.number().int().min(1).max(31),
      })
      .optional(),
    closed: z.boolean().default(false),
    openTime: gbpTimeOfDaySchema.optional(),
    closeTime: gbpTimeOfDaySchema.optional(),
  })
  .refine(
    (val) => {
      if (val.closed) return true;
      return Boolean(val.openTime && val.closeTime);
    },
    { message: "Open special hours require both openTime and closeTime unless marked closed." }
  );

export const gbpPostalAddressSchema = z.object({
  regionCode: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}$/, "Region code must be a 2-letter ISO country code (e.g. IN).")
    .default("IN"),
  administrativeArea: z.string().trim().min(2, "State/region is required.").max(100),
  locality: z.string().trim().min(2, "City/locality is required.").max(100),
  postalCode: z.string().trim().min(3, "Postal code is required.").max(20),
  addressLines: z
    .array(z.string().trim().min(2).max(160))
    .min(1, "Provide at least one address line.")
    .max(5),
});

export const gbpLocationUpdateSchema = z.object({
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  confirmedByUser: z.literal(true, {
    errorMap: () => ({
      message: "Explicit user confirmation is required before updating Google Business Profile.",
    }),
  }),
  title: z.string().trim().min(2).max(150).optional(),
  primaryPhone: z
    .string()
    .trim()
    .regex(/^[+\d()\-\s]{6,22}$/, "Enter a valid telephone number.")
    .optional(),
  websiteUri: z
    .string()
    .trim()
    .url("Enter a valid https:// website URL.")
    .refine((val) => {
      try {
        const u = new URL(val);
        const host = u.hostname.toLowerCase();
        return u.protocol === "https:" && HOSTNAME_REGEX.test(host) && !isReservedPlatformDomain(host);
      } catch {
        return false;
      }
    }, "Website URL must use HTTPS on a custom pharmacy domain (not localhost or platform host).")
    .nullable()
    .optional(),
  storefrontAddress: gbpPostalAddressSchema.optional(),
  regularHours: z
    .object({
      periods: z.array(gbpTimePeriodSchema).max(21),
    })
    .optional(),
  specialHours: z
    .object({
      specialHourPeriods: z.array(gbpSpecialHourPeriodSchema).max(50),
    })
    .optional(),
  description: z
    .string()
    .trim()
    .max(750, "Google Business Profile descriptions must be 750 characters or fewer.")
    .optional(),
});

export const gbpAttributeValueSchema = z.object({
  name: z
    .string()
    .trim()
    .regex(/^attributes\/[a-zA-Z0-9_.-]+$/, "Attribute name must use attributes/<key> format."),
  valueType: z.enum(["BOOL", "ENUM", "URL", "REPEATED_ENUM"]).optional(),
  values: z.array(z.union([z.boolean(), z.string(), z.number()])).max(20).optional(),
  uriValues: z
    .array(
      z.object({
        uri: z
          .string()
          .trim()
          .url()
          .refine((u) => u.startsWith("https://"), "Attribute URL must use HTTPS."),
      })
    )
    .max(5)
    .optional(),
});

export const gbpAttributesUpdateSchema = z.object({
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  confirmedByUser: z.literal(true, {
    errorMap: () => ({
      message: "Explicit user confirmation is required before updating business attributes.",
    }),
  }),
  attributes: z.array(gbpAttributeValueSchema).min(1).max(30),
});

export const gbpAssociateLocationSchema = z.object({
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  accountResourceName: z
    .string()
    .trim()
    .regex(GBP_ACCOUNT_RESOURCE_REGEX, "Invalid Google Business account resource name."),
  locationResourceName: z
    .string()
    .trim()
    .regex(GBP_LOCATION_RESOURCE_REGEX, "Invalid Google Business location resource name."),
  confirmLocationMatch: z.boolean().default(false),
});

export const gbpReviewReplySchema = z.object({
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  reviewResourceName: z
    .string()
    .trim()
    .regex(GBP_REVIEW_RESOURCE_REGEX, "Invalid Google Business review resource name."),
  comment: z
    .string()
    .trim()
    .min(2, "Reply text must be at least 2 characters.")
    .max(4096, "Reply text must be 4096 characters or fewer."),
  confirmedByUser: z.literal(true, {
    errorMap: () => ({
      message: "Explicit user confirmation is required before posting a review reply.",
    }),
  }),
  allowEditExistingReply: z.boolean().default(false),
});

/**
 * Evaluates how well a Google Business Profile location aligns with a pharmacy's database record
 * and verified domains. Used to warn against accidental cross-business association without silently
 * claiming ownership.
 */
export function evaluateLocationPharmacyMatch(params: {
  locationTitle?: string | null;
  locationWebsiteUri?: string | null;
  locationPostalCode?: string | null;
  locationCity?: string | null;
  pharmacyName: string;
  pharmacyPostalCode?: string | null;
  pharmacyCity?: string | null;
  allowedHostnames: string[];
}): {
  websiteMatchesVerifiedDomain: boolean;
  websiteHost: string | null;
  hasWebsiteConflictWithOtherDomain: boolean;
  nameOrAddressMatch: boolean;
  eligibleWithoutWarning: boolean;
} {
  let websiteHost: string | null = null;
  if (params.locationWebsiteUri) {
    try {
      websiteHost = new URL(params.locationWebsiteUri).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      websiteHost = null;
    }
  }

  const normalizedAllowed = params.allowedHostnames.map((h) =>
    h.trim().toLowerCase().replace(/^www\./, "")
  );
  const websiteMatchesVerifiedDomain = Boolean(
    websiteHost && normalizedAllowed.includes(websiteHost)
  );
  const hasWebsiteConflictWithOtherDomain = Boolean(
    websiteHost && normalizedAllowed.length > 0 && !normalizedAllowed.includes(websiteHost)
  );

  const normLocTitle = (params.locationTitle ?? "").trim().toLowerCase();
  const normPharmName = params.pharmacyName.trim().toLowerCase();
  const titleWords = normPharmName.split(/\s+/).filter((w) => w.length >= 3);
  const titleOverlap =
    Boolean(normLocTitle && normPharmName) &&
    (normLocTitle.includes(normPharmName) ||
      normPharmName.includes(normLocTitle) ||
      titleWords.some((word) => normLocTitle.includes(word)));

  const postalMatch = Boolean(
    params.locationPostalCode &&
      params.pharmacyPostalCode &&
      params.locationPostalCode.trim() === params.pharmacyPostalCode.trim()
  );
  const cityMatch = Boolean(
    params.locationCity &&
      params.pharmacyCity &&
      params.locationCity.trim().toLowerCase() === params.pharmacyCity.trim().toLowerCase()
  );

  const nameOrAddressMatch = titleOverlap || postalMatch || cityMatch;
  const eligibleWithoutWarning =
    !hasWebsiteConflictWithOtherDomain && (websiteMatchesVerifiedDomain || nameOrAddressMatch);

  return {
    websiteMatchesVerifiedDomain,
    websiteHost,
    hasWebsiteConflictWithOtherDomain,
    nameOrAddressMatch,
    eligibleWithoutWarning,
  };
}
