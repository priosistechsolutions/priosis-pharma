import { describe, expect, it } from "vitest";
import { buildMembershipEnquiryMessage } from "./membershipEnquiry";

describe("Membership enquiry", () => {
  const enquiry = {
    requestId: "TEST-001",
    pharmacyName: "Demo Pharmacy",
    planName: "Starter",
    billingCycle: "monthly" as const,
  };

  it("includes request ID", () => {
    expect(buildMembershipEnquiryMessage(enquiry))
      .toContain("Request ID: TEST-001");
  });

  it("includes pharmacy name", () => {
    expect(buildMembershipEnquiryMessage(enquiry))
      .toContain("Pharmacy: Demo Pharmacy");
  });

  it("includes selected plan", () => {
    expect(buildMembershipEnquiryMessage(enquiry))
      .toContain("Selected plan: Starter");
  });

  it("supports monthly billing", () => {
    expect(buildMembershipEnquiryMessage(enquiry))
      .toContain("Billing cycle: monthly");
  });

  it("supports annual billing", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      billingCycle: "annual",
    })).toContain("Billing cycle: annual");
  });

  it("normalizes line breaks", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      pharmacyName: "Demo\nPharmacy",
    })).toContain("Pharmacy: Demo Pharmacy");
  });
});
