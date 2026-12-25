import { describe, expect, it } from "vitest";
import { SlidingWindowRateLimiter } from "@/lib/rateLimit";
import {
  customDomainSchema,
  isSafeHttpUrl,
  slugSchema,
  validateUploadFile,
} from "@/lib/validation";

describe("Validation and Security Guards", () => {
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
