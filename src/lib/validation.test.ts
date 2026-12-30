import { describe, expect, it } from "vitest";
import { SlidingWindowRateLimiter } from "@/lib/rateLimit";
import {
  customDomainSchema,
  isSafeHttpUrl,
  registerSchema,
  pharmacyOnboardingSchema,
  pharmacyFormSchema,
  slugSchema,
  validateUploadFile,
} from "@/lib/validation";

describe("Validation and Security Guards", () => {
  it("validates customer registration details and password policy", () => {
    const validRegistration = {
      fullName: "Priosis Customer",
      email: "customer@example.com",
      password: "SecurePass123",
      confirmPassword: "SecurePass123",
    };

    expect(registerSchema.safeParse(validRegistration).success).toBe(true);
    expect(
      registerSchema.safeParse({ ...validRegistration, fullName: "A" }).success
    ).toBe(false);
    expect(
      registerSchema.safeParse({ ...validRegistration, email: "invalid-email" }).success
    ).toBe(false);
    expect(
      registerSchema.safeParse({ ...validRegistration, password: "weak", confirmPassword: "weak" }).success
    ).toBe(false);
    expect(
      registerSchema.safeParse({ ...validRegistration, confirmPassword: "DifferentPass123" }).success
    ).toBe(false);
  });

  it("validates pharmacy slugs strictly", () => {
    expect(slugSchema.safeParse("city-pharmacy-1").success).toBe(true);
    expect(slugSchema.safeParse("a").success).toBe(false);
    expect(slugSchema.safeParse("bad slug!").success).toBe(false);
    expect(slugSchema.safeParse("-leading-hyphen").success).toBe(false);
  });

  it("accepts valid custom pharmacy domains and blocks reserved/invalid hosts", () => {
    expect(customDomainSchema.safeParse("medicalstore1.in").success).toBe(true);
    expect(customDomainSchema.safeParse("citypharmacy.in").success).toBe(true);
    expect(customDomainSchema.safeParse("abcmedical.com").success).toBe(true);

    expect(customDomainSchema.safeParse("priosis.online").success).toBe(false);
    expect(customDomainSchema.safeParse("www.priosis.online").success).toBe(false);
    expect(customDomainSchema.safeParse("sub.priosis.online").success).toBe(false);
    expect(customDomainSchema.safeParse("localhost").success).toBe(false);
    expect(customDomainSchema.safeParse("127.0.0.1").success).toBe(false);
    expect(customDomainSchema.safeParse("demo.vercel.app").success).toBe(false);
    expect(customDomainSchema.safeParse("https://citypharmacy.in").success).toBe(false);
  });

  it("rejects dangerous URL protocols", () => {
    expect(isSafeHttpUrl("https://citypharmacy.in/logo.png")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
  });

  it("enforces MIME type and file size upload policies", () => {
    expect(
      validateUploadFile({ name: "logo.png", type: "image/png", size: 1024 * 100 }, "brand_asset")
        .valid
    ).toBe(true);
    expect(
      validateUploadFile({ name: "script.html", type: "text/html", size: 512 }, "brand_asset").valid
    ).toBe(false);
    expect(
      validateUploadFile(
        { name: "licence.pdf", type: "application/pdf", size: 2 * 1024 * 1024 },
        "compliance_document"
      ).valid
    ).toBe(true);
    expect(
      validateUploadFile(
        { name: "huge.pdf", type: "application/pdf", size: 12 * 1024 * 1024 },
        "compliance_document"
      ).valid
    ).toBe(false);
  });

  it("enforces sliding window rate limits cleanly", () => {
    const limiter = new SlidingWindowRateLimiter();
    expect(limiter.check("k1", 2, 1000, 1000).allowed).toBe(true);
    expect(limiter.check("k1", 2, 1000, 1200).allowed).toBe(true);
    expect(limiter.check("k1", 2, 1000, 1500).allowed).toBe(false);
    expect(limiter.check("k1", 2, 1000, 2100).allowed).toBe(true);
  });
});

describe("Pharmacy Onboarding Validation", () => {
  const validDetails = {
    pharmacy_name: "City Pharmacy",
    pharmacy_type: "retail",
    organization_name: "City Healthcare",
    owner_name: "Test Owner",
    email: "owner@example.com",
    phone: "+919876543210",
    address_line1: "12 Main Road",
    address_line2: "",
    city: "Lucknow",
    district: "Lucknow",
    state: "Uttar Pradesh",
    postal_code: "226001",
    country: "India",
    slug: "city-pharmacy",
  };

  it("accepts valid retail and hospital pharmacy details", () => {
    for (const pharmacy_type of ["retail", "hospital"]) {
      expect(
        pharmacyOnboardingSchema.safeParse({
          ...validDetails,
          pharmacy_type,
        }).success
      ).toBe(true);
    }
  });

  it("rejects invalid contact details, PIN codes and slugs", () => {
    for (const invalid of [
      { email: "invalid-email" },
      { phone: "abc" },
      { postal_code: "123" },
      { slug: "bad slug!" },
      { pharmacy_type: "unsupported" },
    ]) {
      expect(
        pharmacyOnboardingSchema.safeParse({
          ...validDetails,
          ...invalid,
        }).success
      ).toBe(false);
    }
  });

  it("rejects missing required pharmacy details", () => {
    for (const field of [
      "pharmacy_name",
      "pharmacy_type",
      "organization_name",
      "owner_name",
      "email",
      "phone",
      "address_line1",
      "city",
      "district",
      "state",
      "postal_code",
      "slug",
    ]) {
      expect(
        pharmacyOnboardingSchema.safeParse({
          ...validDetails,
          [field]: undefined,
        }).success
      ).toBe(false);
    }
  });

  it("rejects unauthorized administrative and billing fields", () => {
    for (const extra of [
      { role: "super_admin" },
      { organization_id: null },
      { account_status: "active" },
      { website_status: "active" },
      { is_main_branch: true },
      { require_publish_approval: false },
      { ptr_ptc_enabled: true },
      { is_primary_owner: true },
      { payment_status: "paid" },
      { subscription_status: "active" },
      { amount: 0 },
    ]) {
      expect(
        pharmacyOnboardingSchema.safeParse({
          ...validDetails,
          ...extra,
        }).success
      ).toBe(false);
    }
  });

  it("defaults to India and rejects unsupported countries", () => {
    const result = pharmacyOnboardingSchema.parse({
      ...validDetails,
      country: undefined,
    });

    expect(result.country).toBe("India");

    expect(
      pharmacyOnboardingSchema.safeParse({
        ...validDetails,
        country: "USA",
      }).success
    ).toBe(false);
  });

  it("preserves existing manual pharmacy validation", () => {
    expect(
      pharmacyFormSchema.safeParse({
        ...validDetails,
        organization_id: null,
        website_status: "draft",
        account_status: "active",
        is_main_branch: false,
        require_publish_approval: true,
        ptr_ptc_enabled: false,
      }).success
    ).toBe(true);
  });
});
