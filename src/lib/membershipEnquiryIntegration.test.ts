import { describe, expect, it } from "vitest";
import { buildMembershipEnquiryMessage } from "./membershipEnquiry";

const enquiry = {
  requestId: "DEMO-001",
  pharmacyName: "City Pharmacy",
  planName: "Starter",
  billingCycle: "monthly" as const,
  amountInPaise: 149900,
};

describe("Membership enquiry integration", () => {
  it("includes the pharmacy name", () => {
    expect(buildMembershipEnquiryMessage(enquiry))
      .toContain("Pharmacy: City Pharmacy");
  });

  it("includes the quoted amount", () => {
    expect(buildMembershipEnquiryMessage(enquiry))
      .toContain("1,499.00");
  });

  it("supports annual membership", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      billingCycle: "annual",
      amountInPaise: 1499000,
    })).toContain("14,990.00");
  });

  it("omits missing pharmacy names", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      pharmacyName: undefined,
    })).not.toContain("Pharmacy:");
  });

  it("omits blank pharmacy names", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      pharmacyName: "   ",
    })).not.toContain("Pharmacy:");
  });

  it("normalizes pharmacy name line breaks", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      pharmacyName: "City\nPharmacy",
    })).toContain("Pharmacy: City Pharmacy");
  });

  it("omits negative amounts", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      amountInPaise: -100,
    })).not.toContain("Quoted amount:");
  });

  it("omits non-finite amounts", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      amountInPaise: Infinity,
    })).not.toContain("Quoted amount:");
  });

  it("omits fractional paise amounts", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      amountInPaise: 1499.5,
    })).not.toContain("Quoted amount:");
  });

  it("does not invent missing prices", () => {
    expect(buildMembershipEnquiryMessage({
      ...enquiry,
      amountInPaise: undefined,
    })).not.toContain("Quoted amount:");
  });
});
