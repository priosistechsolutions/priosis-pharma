import { describe, expect, it } from "vitest";

import {
  createMembershipEnquiryRequestSchema,
  membershipEnquiryRpcResponseSchema,
  membershipEnquiryResponseSchema,
} from "./membershipEnquiryValidation";

const intentId = "11111111-1111-4111-8111-111111111111";
const enquiryId = "22222222-2222-4222-8222-222222222222";

const request = {
  action: "create_membership_enquiry",
  intentId,
  expectedAmountInPaise: 149900,
};

const rpcResponse = {
  outcome: "created",
  enquiryId,
  status: "pending",
  amountInPaise: 149900,
  expiresAt: "2099-01-01T12:00:00+00:00",
};

const response = {
  created: true,
  intentId,
  enquiryId,
  status: "pending",
  amountInPaise: 149900,
  currency: "INR",
  expiresAt: "2099-01-01T12:00:00+00:00",
};

describe("Membership enquiry request validation", () => {
  it("accepts a valid request", () => {
    expect(
      createMembershipEnquiryRequestSchema.safeParse(request).success
    ).toBe(true);
  });

  it("rejects an invalid intent ID", () => {
    expect(
      createMembershipEnquiryRequestSchema.safeParse({
        ...request,
        intentId: "invalid",
      }).success
    ).toBe(false);
  });

  it.each([
    0,
    -1,
    1499.5,
    Infinity,
    NaN,
    10000000000,
    "149900",
    null,
  ])("rejects invalid amount %s", (amount) => {
    expect(
      createMembershipEnquiryRequestSchema.safeParse({
        ...request,
        expectedAmountInPaise: amount,
      }).success
    ).toBe(false);
  });

  it.each([
    { userId: intentId },
    { role: "super_admin" },
    { status: "approved" },
    { paymentVerified: true },
    { currency: "USD" },
    { planId: enquiryId },
    { pharmacyId: enquiryId },
  ])("rejects unauthorized fields %j", (extra) => {
    expect(
      createMembershipEnquiryRequestSchema.safeParse({
        ...request,
        ...extra,
      }).success
    ).toBe(false);
  });

  it("rejects an incorrect action", () => {
    expect(
      createMembershipEnquiryRequestSchema.safeParse({
        ...request,
        action: "verify_onboarding_payment",
      }).success
    ).toBe(false);
  });
});

describe("Membership enquiry RPC response validation", () => {
  it("accepts a created enquiry", () => {
    expect(
      membershipEnquiryRpcResponseSchema.safeParse(rpcResponse).success
    ).toBe(true);
  });

  it("accepts an existing enquiry", () => {
    expect(
      membershipEnquiryRpcResponseSchema.safeParse({
        ...rpcResponse,
        outcome: "existing",
      }).success
    ).toBe(true);
  });

  it.each([
    "invalid_request",
    "not_found",
    "ineligible",
    "payment_attempt_exists",
    "invalid_status",
    "expired",
    "plan_unavailable",
    "pricing_unavailable",
    "price_changed",
    "existing_quote_conflict",
  ])("accepts documented failure %s", (outcome) => {
    expect(
      membershipEnquiryRpcResponseSchema.safeParse({
        outcome,
      }).success
    ).toBe(true);
  });

  it.each([
    { outcome: "unknown" },
    { enquiryId: "invalid" },
    { amountInPaise: -1 },
    { status: "paid" },
    { expiresAt: "invalid" },
    { paymentVerified: true },
  ])("rejects malformed RPC response %j", (extra) => {
    expect(
      membershipEnquiryRpcResponseSchema.safeParse({
        ...rpcResponse,
        ...extra,
      }).success
    ).toBe(false);
  });
});

describe("Membership enquiry public response validation", () => {
  it("accepts a valid public response", () => {
    expect(
      membershipEnquiryResponseSchema.safeParse(response).success
    ).toBe(true);
  });

  it.each([
    { currency: "USD" },
    { status: "payment_verified" },
    { created: "true" },
    { amountInPaise: 0 },
    { userId: intentId },
    { paymentVerified: true },
    { subscriptionActive: true },
  ])("rejects invalid public response %j", (extra) => {
    expect(
      membershipEnquiryResponseSchema.safeParse({
        ...response,
        ...extra,
      }).success
    ).toBe(false);
  });
});