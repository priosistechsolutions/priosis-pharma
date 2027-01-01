import { calculateExactOnboardingTaxPaise } from "./onboardingMoney.js";

export const PREMIUM_MONTHLY_BASE_PAISE = 49900; // INR 499.00 in integer paise
export const FREE_TRIAL_DAYS = 7;
export const PHARMACY_CODE_REGEX = /^PRX-[A-F0-9]{8}$/;
export const ENQUIRY_CODE_REGEX = /^ENQ-\d{4}-[A-F0-9]{4}$/;

export const BILLING_DURATIONS = ["monthly", "half_yearly", "yearly"] as const;
export type BillingDuration = (typeof BILLING_DURATIONS)[number];

export interface DurationPlanDefinition {
  duration: BillingDuration;
  legacyAlias?: "annual";
  months: 1 | 6 | 12;
  label: string;
  shortLabel: string;
  discountPercent: number;
  baseAmountPaise: number;
  discountAmountPaise: number;
  netAmountPaise: number;
  badgeText: string | null;
}

export const PREMIUM_DURATION_CATALOG: Record<BillingDuration, DurationPlanDefinition> = {
  monthly: {
    duration: "monthly",
    months: 1,
    label: "1 Month",
    shortLabel: "Monthly",
    discountPercent: 0,
    baseAmountPaise: 49900,
    discountAmountPaise: 0,
    netAmountPaise: 49900,
    badgeText: null,
  },
  half_yearly: {
    duration: "half_yearly",
    months: 6,
    label: "6 Months",
    shortLabel: "Half-Yearly",
    discountPercent: 5,
    baseAmountPaise: 299400,
    discountAmountPaise: 14970,
    netAmountPaise: 284430,
    badgeText: "Save 5%",
  },
  yearly: {
    duration: "yearly",
    legacyAlias: "annual",
    months: 12,
    label: "12 Months (Yearly)",
    shortLabel: "Yearly",
    discountPercent: 12,
    baseAmountPaise: 598800,
    discountAmountPaise: 71856,
    netAmountPaise: 526944,
    badgeText: "Best Value · Save 12%",
  },
};

export const PREMIUM_BENEFITS = [
  "Unlimited website pages & all premium pharmacy templates",
  "Full typography, custom colors, gallery & configurable animations",
  "Verified custom pharmacy domain & automated SSL monitoring",
  "Google Search Console & Google Business Profile integrations",
  "Automated XML sitemap, robots.txt, JSON-LD & SEO Audit Engine",
  "Staff roles, compliance vault & optional PRIOSIS branding removal",
] as const;

export const TRIAL_INCLUDED_BENEFITS = [
  "Automatic 7-day trial — zero payment or approval required",
  "Full pharmacy dashboard & unique PRX account identifier",
  "Basic Clinical Modern template & hosted slug preview site",
  "FSDA compliance, licence & pharmacist record workspace",
] as const;

export function normalizeBillingDuration(raw: string | null | undefined): BillingDuration {
  if (raw === "half_yearly") return "half_yearly";
  if (raw === "yearly" || raw === "annual") return "yearly";
  return "monthly";
}

export interface ServerPricingBreakdown {
  duration: BillingDuration;
  durationMonths: 1 | 6 | 12;
  durationLabel: string;
  discountPercent: number;
  baseAmountPaise: number;
  discountAmountPaise: number;
  netBeforeTaxPaise: number;
  taxEnabled: boolean;
  taxRatePercent: number;
  taxAmountPaise: number;
  totalPayablePaise: number;
  baseAmountInr: number;
  discountAmountInr: number;
  netBeforeTaxInr: number;
  taxAmountInr: number;
  totalPayableInr: number;
  currency: "INR";
  taxConfigurationStatus: "unresolved_pending_advisor_review" | "disabled_exempt" | "configured_gst";
}

/**
 * Authoritative exact integer-paise calculation for the PRIOSIS Premium Membership.
 * Preserves existing billing tax configuration without inventing statutory GST rates.
 */
export function computePremiumDurationPricing(
  durationInput: BillingDuration | "annual",
  taxConfig?: {
    tax_enabled?: boolean;
    tax_rate_percent?: number;
    tax_configuration_status?: "unresolved_pending_advisor_review" | "disabled_exempt" | "configured_gst";
  } | null
): ServerPricingBreakdown {
  const duration = normalizeBillingDuration(durationInput);
  const spec = PREMIUM_DURATION_CATALOG[duration];
  const taxEnabled = Boolean(taxConfig?.tax_enabled);
  const rawRate = Number(taxConfig?.tax_rate_percent ?? 0);
  const taxRatePercent =
    taxEnabled && Number.isFinite(rawRate) && rawRate > 0 && rawRate <= 50 ? rawRate : 0;

  const taxAmountPaise = calculateExactOnboardingTaxPaise(
    spec.netAmountPaise / 100,
    taxEnabled && taxRatePercent > 0,
    taxRatePercent
  );
  const totalPayablePaise = spec.netAmountPaise + taxAmountPaise;

  const taxConfigurationStatus =
    taxConfig?.tax_configuration_status ??
    (taxEnabled && taxRatePercent > 0 ? "configured_gst" : "unresolved_pending_advisor_review");

  return {
    duration,
    durationMonths: spec.months,
    durationLabel: spec.label,
    discountPercent: spec.discountPercent,
    baseAmountPaise: spec.baseAmountPaise,
    discountAmountPaise: spec.discountAmountPaise,
    netBeforeTaxPaise: spec.netAmountPaise,
    taxEnabled: taxEnabled && taxRatePercent > 0,
    taxRatePercent,
    taxAmountPaise,
    totalPayablePaise,
    baseAmountInr: spec.baseAmountPaise / 100,
    discountAmountInr: spec.discountAmountPaise / 100,
    netBeforeTaxInr: spec.netAmountPaise / 100,
    taxAmountInr: taxAmountPaise / 100,
    totalPayableInr: totalPayablePaise / 100,
    currency: "INR",
    taxConfigurationStatus,
  };
}

export function paiseToInrNumber(paise: number): number {
  return Math.round(paise) / 100;
}

export function formatInrExact(amountInr: number): string {
  return `INR ${Number(amountInr || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Adds exact calendar months in UTC, clamping month-end dates to the target month's last day.
 * Example: 2027-01-31T10:00:00Z + 1 month -> 2027-02-28T10:00:00Z (or Feb 29 in leap years).
 */
export function addCalendarMonthsUtc(startDate: Date, months: number): Date {
  const year = startDate.getUTCFullYear();
  const month = startDate.getUTCMonth();
  const day = startDate.getUTCDate();
  const hours = startDate.getUTCHours();
  const minutes = startDate.getUTCMinutes();
  const seconds = startDate.getUTCSeconds();
  const ms = startDate.getUTCMilliseconds();

  const totalMonths = month + months;
  const targetYear = year + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  return new Date(Date.UTC(targetYear, targetMonth, clampedDay, hours, minutes, seconds, ms));
}

export function getMonthsForBillingDuration(duration: BillingDuration | "annual"): number {
  switch (normalizeBillingDuration(duration)) {
    case "half_yearly":
      return 6;
    case "yearly":
      return 12;
    default:
      return 1;
  }
}

/**
 * Server-side renewal calculation preserving remaining valid paid membership time by default.
 * - If currently active PAID (non-complimentary) and not yet expired: adds months onto existing expiry.
 * - Otherwise (trial, expired, paused, complimentary, or explicit reset): starts from referenceNow.
 */
export function computeMembershipRenewalPeriod(params: {
  duration: BillingDuration | "annual";
  currentStatus?: string | null;
  currentIsComplimentary?: boolean | null;
  currentPeriodEnd?: string | null;
  referenceNow?: Date;
  preserveRemainingPaidTime?: boolean;
}): {
  periodStart: Date;
  periodEnd: Date;
  preservedRemainingDays: number;
} {
  const now = params.referenceNow ?? new Date();
  const preserve = params.preserveRemainingPaidTime ?? true;
  const existingEndMs = params.currentPeriodEnd ? Date.parse(params.currentPeriodEnd) : NaN;

  const canCarryForward =
    preserve &&
    params.currentStatus === "active" &&
    !params.currentIsComplimentary &&
    Number.isFinite(existingEndMs) &&
    existingEndMs > now.getTime();

  const periodStart = canCarryForward ? new Date(existingEndMs) : new Date(now.getTime());
  const months = getMonthsForBillingDuration(params.duration);
  const periodEnd = addCalendarMonthsUtc(periodStart, months);
  const preservedRemainingDays = canCarryForward
    ? Math.max(0, Math.ceil((existingEndMs - now.getTime()) / 86_400_000))
    : 0;

  return {
    periodStart,
    periodEnd,
    preservedRemainingDays,
  };
}
