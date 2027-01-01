import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addCalendarMonthsUtc,
  computeMembershipRenewalPeriod,
  computePremiumDurationPricing,
} from "./membershipPricing";
import { evaluateMembershipEntitlements } from "./billingValidation";
import {
  DEFAULT_CONTACT_SETTINGS,
  DEFAULT_PLATFORM_SITE_CONFIG,
} from "../modules/platform-settings/defaultConfig";
import {
  buildMailtoUrl,
  buildWhatsAppRedirectUrl,
  hasActiveMembershipEnquiryChannel,
  normalizeInternationalPhone,
  renderWhatsAppEnquiryMessage,
  validatePlatformContactSettings,
} from "../modules/platform-settings/contactUtils";
import { normalizePlatformSiteConfig } from "../modules/platform-settings/configNormalizer";
import type { BillingSettings, Subscription, SubscriptionPlan } from "../types/database";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");

const premiumPlan: SubscriptionPlan = {
  id: "plan-premium",
  code: "premium",
  name: "PRIOSIS Premium Membership",
  description: "Full retail and hospital membership",
  monthly_price_inr: 499,
  half_yearly_price_inr: 2844.3,
  annual_price_inr: 5269.44,
  half_yearly_discount_percent: 5,
  annual_discount_percent: 12,
  trial_days: 7,
  max_custom_domains: 1,
  max_staff_members: 25,
  max_websites: 1,
  max_storage_mb: 2048,
  support_level: "priority",
  supported_pharmacy_types: ["retail", "hospital"],
  feature_flags: {
    customDomains: true,
    googleSearchConsole: true,
    googleBusinessProfile: true,
    seoAuditEngine: true,
    hospitalPricing: true,
    prioritySupport: true,
  },
  provider_plan_ids: {},
  sort_order: 1,
  features: [],
  is_active: true,
  created_at: "2027-01-01T00:00:00Z",
  updated_at: "2027-01-01T00:00:00Z",
};

describe("Authoritative Premium Pricing & Integer Paise Math", () => {
  it("calculates exact Monthly, Half-Yearly (5%), and Yearly (12%) pricing in integer paise", () => {
    const monthly = computePremiumDurationPricing("monthly");
    expect(monthly).toMatchObject({
      durationMonths: 1,
      discountPercent: 0,
      baseAmountPaise: 49900,
      discountAmountPaise: 0,
      totalPayablePaise: 49900,
      totalPayableInr: 499.0,
    });

    const halfYearly = computePremiumDurationPricing("half_yearly");
    expect(halfYearly).toMatchObject({
      durationMonths: 6,
      discountPercent: 5,
      baseAmountPaise: 299400,
      discountAmountPaise: 14970,
      totalPayablePaise: 284430,
      baseAmountInr: 2994.0,
      discountAmountInr: 149.7,
      totalPayableInr: 2844.3,
    });

    const yearly = computePremiumDurationPricing("yearly");
    expect(yearly).toMatchObject({
      durationMonths: 12,
      discountPercent: 12,
      baseAmountPaise: 598800,
      discountAmountPaise: 71856,
      totalPayablePaise: 526944,
      baseAmountInr: 5988.0,
      discountAmountInr: 718.56,
      totalPayableInr: 5269.44,
    });
  });

  it("preserves configurable GST settings without inventing statutory rates", () => {
    const unresolved = computePremiumDurationPricing("half_yearly", {
      tax_enabled: false,
      tax_rate_percent: 18,
    });
    expect(unresolved.taxEnabled).toBe(false);
    expect(unresolved.taxAmountPaise).toBe(0);
    expect(unresolved.totalPayableInr).toBe(2844.3);

    const configured = computePremiumDurationPricing("monthly", {
      tax_enabled: true,
      tax_rate_percent: 18,
      tax_configuration_status: "configured_gst",
    });
    expect(configured.taxAmountPaise).toBe(8982);
    expect(configured.totalPayablePaise).toBe(58882);
    expect(configured.totalPayableInr).toBe(588.82);
  });

  it("clamps calendar-month month-end dates and preserves remaining valid paid time on renewal", () => {
    expect(addCalendarMonthsUtc(new Date("2027-01-31T10:15:00Z"), 1).toISOString()).toBe(
      "2027-02-28T10:15:00.000Z"
    );
    expect(addCalendarMonthsUtc(new Date("2028-01-31T10:15:00Z"), 1).toISOString()).toBe(
      "2028-02-29T10:15:00.000Z"
    );

    const renewal = computeMembershipRenewalPeriod({
      duration: "half_yearly",
      currentStatus: "active",
      currentIsComplimentary: false,
      currentPeriodEnd: "2027-02-15T00:00:00Z",
      referenceNow: new Date("2027-02-05T00:00:00Z"),
    });
    expect(renewal.preservedRemainingDays).toBe(10);
    expect(renewal.periodStart.toISOString()).toBe("2027-02-15T00:00:00.000Z");
    expect(renewal.periodEnd.toISOString()).toBe("2027-08-15T00:00:00.000Z");

    // Trial or complimentary accounts start fresh from payment verification time
    const fromTrial = computeMembershipRenewalPeriod({
      duration: "monthly",
      currentStatus: "trialing",
      currentPeriodEnd: "2027-02-10T00:00:00Z",
      referenceNow: new Date("2027-02-05T00:00:00Z"),
    });
    expect(fromTrial.preservedRemainingDays).toBe(0);
    expect(fromTrial.periodStart.toISOString()).toBe("2027-02-05T00:00:00.000Z");
    expect(fromTrial.periodEnd.toISOString()).toBe("2027-03-05T00:00:00.000Z");
  });
});

describe("Feature Entitlements (Free Trial vs Premium vs Complimentary vs Expired)", () => {
  const now = new Date("2027-03-01T12:00:00Z");

  it("grants basic features on Free Trial while blocking Premium-only capabilities", () => {
    const trialSub: Subscription = {
      id: "sub-trial",
      pharmacy_id: "ph-1",
      plan_id: premiumPlan.id,
      status: "trialing",
      billing_cycle: "monthly",
      start_date: "2027-02-26T12:00:00Z",
      trial_ends_at: "2027-03-05T12:00:00Z",
      current_period_start: "2027-02-26T12:00:00Z",
      current_period_end: "2027-03-05T12:00:00Z",
      renewal_date: "2027-03-05T12:00:00Z",
      grace_period_ends_at: null,
      canceled_at: null,
      cancel_at_period_end: false,
      cancellation_reason: null,
      payment_status: "none",
      provider: "trial",
      provider_subscription_id: null,
      last_payment_at: null,
      pending_plan_id: null,
      is_current: true,
      is_complimentary: false,
      activation_source: "trial",
      billing_history: [],
      notes: null,
      created_at: "2027-02-26T12:00:00Z",
      updated_at: "2027-02-26T12:00:00Z",
    };

    const result = evaluateMembershipEntitlements({
      subscription: trialSub,
      plan: premiumPlan,
      now,
    });

    expect(result.tier).toBe("trial");
    expect(result.daysRemaining).toBe(4);
    expect(result.entitlements.basicHostedPublishing).toBe(true);
    expect(result.entitlements.customDomains).toBe(false);
    expect(result.entitlements.premiumTemplates).toBe(false);
    expect(result.entitlements.googleSearchConsole).toBe(false);
    expect(result.entitlements.googleBusinessProfile).toBe(false);
    expect(result.entitlements.staffManagement).toBe(false);
  });

  it("unlocks all Premium capabilities for active & complimentary memberships and restricts expired editing safely", () => {
    const activeSub: Subscription = {
      id: "sub-act",
      pharmacy_id: "ph-1",
      plan_id: premiumPlan.id,
      status: "active",
      billing_cycle: "half_yearly",
      start_date: "2027-03-01T00:00:00Z",
      trial_ends_at: null,
      current_period_start: "2027-03-01T00:00:00Z",
      current_period_end: "2027-09-01T00:00:00Z",
      renewal_date: "2027-09-01T00:00:00Z",
      grace_period_ends_at: null,
      canceled_at: null,
      cancel_at_period_end: false,
      cancellation_reason: null,
      payment_status: "none",
      provider: "complimentary",
      provider_subscription_id: null,
      last_payment_at: null,
      pending_plan_id: null,
      is_current: true,
      is_complimentary: true,
      complimentary_reason: "Healthcare compliance pilot partner",
      activation_source: "complimentary",
      billing_history: [],
      notes: null,
      created_at: "2027-03-01T00:00:00Z",
      updated_at: "2027-03-01T00:00:00Z",
    };

    const compResult = evaluateMembershipEntitlements({
      subscription: activeSub,
      plan: premiumPlan,
      now,
    });
    expect(compResult.tier).toBe("complimentary");
    expect(compResult.isComplimentary).toBe(true);
    expect(compResult.entitlements.customDomains).toBe(true);
    expect(compResult.entitlements.premiumTemplates).toBe(true);

    const expiredResult = evaluateMembershipEntitlements({
      subscription: { ...activeSub, status: "expired" },
      plan: premiumPlan,
      billingSettings: { expired_allow_editing: false } as Partial<BillingSettings>,
      now,
    });
    expect(expiredResult.isExpiredOrRestricted).toBe(true);
    expect(expiredResult.canEditWebsite).toBe(false);
    expect(expiredResult.canManageBilling).toBe(true);
  });
});

describe("Contact & Enquiry Settings Validation and URL Encoding", () => {
  it("contains zero hardcoded personal numbers or emails in default settings", () => {
    expect(DEFAULT_CONTACT_SETTINGS.membership.whatsappNumber).toBe("");
    expect(DEFAULT_CONTACT_SETTINGS.membership.email).toBe("");
    expect(DEFAULT_CONTACT_SETTINGS.support.whatsappNumber).toBe("");
    expect(DEFAULT_CONTACT_SETTINGS.support.phoneNumber).toBe("");
    expect(DEFAULT_CONTACT_SETTINGS.support.email).toBe("");
    expect(hasActiveMembershipEnquiryChannel(DEFAULT_CONTACT_SETTINGS)).toBe(false);
    expect(normalizePlatformSiteConfig(null).contactSettings).toEqual(DEFAULT_CONTACT_SETTINGS);
    expect(DEFAULT_PLATFORM_SITE_CONFIG.hero.primaryCtaLabel).toMatch(/trial/i);
  });

  it("validates international phone numbers and generates encoded WhatsApp & mailto links", () => {
    expect(normalizeInternationalPhone("+91 98765-43210")).toBe("+919876543210");
    expect(normalizeInternationalPhone("invalid")).toBe("");

    const msg = renderWhatsAppEnquiryMessage(undefined, {
      pharmacyName: "City Pharmacy",
      accountId: "PRX-8F29A731",
      enquiryId: "ENQ-2027-A81C",
      durationLabel: "6 Months",
      discountPercent: 5,
      payableAmount: "INR 2,844.30",
    });

    expect(msg).toContain("Account ID: PRX-8F29A731");
    expect(msg).toContain("Enquiry ID: ENQ-2027-A81C");
    expect(msg).toContain("Payable Amount: INR 2,844.30");

    const waUrl = buildWhatsAppRedirectUrl("+919876543210", msg);
    expect(waUrl).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
    expect(buildMailtoUrl("care@pharmacy.example", "Support")).toContain("mailto:care@pharmacy.example");

    const errors = validatePlatformContactSettings({
      ...DEFAULT_CONTACT_SETTINGS,
      membership: {
        ...DEFAULT_CONTACT_SETTINGS.membership,
        whatsappEnabled: true,
        whatsappNumber: "123",
      },
    });
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe("Upgrade Migrations 0043-0047 Security & Transaction Invariants", () => {
  const migrationFiles = [
    "0043_membership_pricing_entitlements_and_account_ids.sql",
    "0044_auto_trial_onboarding.sql",
    "0045_contact_settings_and_whatsapp_enquiries.sql",
    "0046_manual_payments_and_entitlements.sql",
    "0047_expired_public_site_and_server_entitlements.sql",
  ];

  it.each(migrationFiles)("%s is transaction-wrapped and uses safe search_path", (filename) => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), "utf8");
    expect(sql.trim().startsWith("--")).toBe(true);
    expect(sql).toContain("BEGIN;");
    expect(sql).toContain("COMMIT;");
    expect(sql).not.toMatch(/\bDROP TABLE\b/i);
    if (sql.includes("SECURITY DEFINER")) {
      expect(sql).toContain("SET search_path = pg_catalog, public");
    }
  });

  it("enforces immutable PRX IDs, duplicate UTR uniqueness, complimentary separation, and RLS", () => {
    const sql43 = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "0043_membership_pricing_entitlements_and_account_ids.sql"),
      "utf8"
    );
    const sql46 = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "0046_manual_payments_and_entitlements.sql"),
      "utf8"
    );

    expect(sql43).toContain("protect_immutable_pharmacy_code");
    expect(sql43).toContain("uq_payment_transactions_verified_utr");
    expect(sql43).toContain("499.00");
    expect(sql43).toContain("2844.30");
    expect(sql43).toContain("5269.44");
    expect(sql43).toContain("ALTER TABLE public.membership_status_history ENABLE ROW LEVEL SECURITY");

    expect(sql46).toContain("verify_manual_payment_and_activate_membership");
    expect(sql46).toContain("admin_manage_pharmacy_membership");
    expect(sql46).toContain("duplicate_utr");
  });
});
