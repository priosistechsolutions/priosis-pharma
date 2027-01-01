import { describe, expect, it } from "vitest";

import {
  masterMembershipEnquiryQuerySchema,
  masterMembershipEnquiryRowSchema,
  masterMembershipEnquiryCountsSchema,
  masterMembershipEnquiryResponseSchema,
} from "./masterMembershipEnquiryValidation";

const query = {
  action: "master_membership_enquiries",
};

const row = {
  enquiryId: "11111111-1111-4111-8111-111111111111",
  intentId: "22222222-2222-4222-8222-222222222222",
  pharmacyName: "Demo Pharmacy",
  pharmacyType: "retail",
  requestedSlug: "demo-pharmacy",
  planId: "33333333-3333-4333-8333-333333333333",
  currentPlanName: "Starter",
  billingCycle: "monthly",
  amountInPaise: 149900,
  currency: "INR",
  status: "pending",
  effectiveStatus: "pending",
  createdAt: "2027-01-01T00:00:00Z",
  updatedAt: "2027-01-01T00:00:00Z",
  expiresAt: "2027-01-02T00:00:00Z",
  reviewedAt: null,
};

const counts = {
  total: 1,
  pending: 1,
  under_review: 0,
  approved: 0,
  rejected: 0,
  expired: 0,
  cancelled: 0,
};

const response = {
  enquiries: [row],
  counts,
  pagination: {
    page: 1,
    pageSize: 25,
    total: 1,
  },
  asOf: "2027-01-01T01:00:00Z",
};

describe("Master membership enquiry query", () => {
  it("applies safe pagination defaults", () => {
    expect(
      masterMembershipEnquiryQuerySchema.parse(query)
    ).toEqual({
      action: "master_membership_enquiries",
      page: 1,
      pageSize: 25,
      status: "all",
    });
  });

  it.each(["10", "25", "50", "100"])(
    "accepts page size %s",
    pageSize => {
      expect(
        masterMembershipEnquiryQuerySchema.parse({
          ...query,
          pageSize,
        }).pageSize
      ).toBe(Number(pageSize));
    }
  );

  it.each([
    "0", "-1", "1001", "1.5", "01", "abc",
    1, ["1", "2"], null,
  ])("rejects invalid page %j", page => {
    expect(
      masterMembershipEnquiryQuerySchema.safeParse({
        ...query,
        page,
      }).success
    ).toBe(false);
  });

  it.each(["0", "101", "1000", "20", "abc", 25])(
    "rejects invalid page size %j",
    pageSize => {
      expect(
        masterMembershipEnquiryQuerySchema.safeParse({
          ...query,
          pageSize,
        }).success
      ).toBe(false);
    }
  );

  it.each([
    "all", "pending", "under_review", "approved",
    "rejected", "expired", "cancelled",
  ])("accepts status %s", status => {
    expect(
      masterMembershipEnquiryQuerySchema.safeParse({
        ...query,
        status,
      }).success
    ).toBe(true);
  });

  it.each([
    { status: "paid" },
    { status: "active" },
    { planId: "invalid" },
    { search: "x".repeat(101) },
    { search: "Demo\nPharmacy" },
    { search: ["Demo", "Other"] },
    { role: "super_admin" },
    { userId: row.intentId },
    { action: "unknown" },
    { createdFrom: "invalid" },
    {
      createdFrom: "2027-01-02T00:00:00Z",
      createdTo: "2027-01-01T00:00:00Z",
    },
  ])("rejects invalid query %j", fields => {
    expect(
      masterMembershipEnquiryQuerySchema.safeParse({
        ...query,
        ...fields,
      }).success
    ).toBe(false);
  });

  it("trims search text", () => {
    expect(
      masterMembershipEnquiryQuerySchema.parse({
        ...query,
        search: "  Demo Pharmacy  ",
      }).search
    ).toBe("Demo Pharmacy");
  });

  it("accepts a valid date range", () => {
    expect(
      masterMembershipEnquiryQuerySchema.safeParse({
        ...query,
        createdFrom: "2027-01-01T00:00:00Z",
        createdTo: "2027-01-02T00:00:00Z",
      }).success
    ).toBe(true);
  });
});

describe("Master membership enquiry row", () => {
  it("accepts a valid enquiry", () => {
    expect(
      masterMembershipEnquiryRowSchema.safeParse(row).success
    ).toBe(true);
  });

  it.each([
    { amountInPaise: 0 },
    { amountInPaise: -1 },
    { amountInPaise: 1499.5 },
    { amountInPaise: "149900" },
    { amountInPaise: 10000000000 },
    { currency: "USD" },
    { status: "paid" },
    { effectiveStatus: "active" },
    { pharmacyType: "unknown" },
    { billingCycle: "weekly" },
    { pharmacyName: "" },
    { enquiryId: "invalid" },
    { expiresAt: "invalid" },
    { ownerEmail: "demo@example.com" },
    { accessToken: "test-only" },
    { pharmacyDetails: {} },
  ])("rejects invalid or extra row fields %j", fields => {
    expect(
      masterMembershipEnquiryRowSchema.safeParse({
        ...row,
        ...fields,
      }).success
    ).toBe(false);
  });

  it("supports effective expiry without changing stored status", () => {
    expect(
      masterMembershipEnquiryRowSchema.safeParse({
        ...row,
        effectiveStatus: "expired",
      }).success
    ).toBe(true);
  });
});

describe("Master membership enquiry counts", () => {
  it("accepts consistent counts", () => {
    expect(
      masterMembershipEnquiryCountsSchema.safeParse(counts).success
    ).toBe(true);
  });

  it.each([
    { total: 2 },
    { pending: -1 },
    { pending: 1.5 },
    { pending: "1" },
    { paid: 1 },
  ])("rejects invalid counts %j", fields => {
    expect(
      masterMembershipEnquiryCountsSchema.safeParse({
        ...counts,
        ...fields,
      }).success
    ).toBe(false);
  });
});

describe("Master membership enquiry response", () => {
  it("accepts a valid response", () => {
    expect(
      masterMembershipEnquiryResponseSchema.safeParse(response).success
    ).toBe(true);
  });

  it("accepts an empty filtered page", () => {
    expect(
      masterMembershipEnquiryResponseSchema.safeParse({
        ...response,
        enquiries: [],
        pagination: {
          page: 1,
          pageSize: 25,
          total: 0,
        },
      }).success
    ).toBe(true);
  });

  it.each([
    { enquiries: Array(26).fill(row) },
    { enquiries: Array(101).fill(row) },
    {
      pagination: {
        page: 1,
        pageSize: 25,
        total: 0,
      },
    },
    {
      pagination: {
        page: 0,
        pageSize: 25,
        total: 1,
      },
    },
    {
      pagination: {
        page: 1,
        pageSize: 200,
        total: 1,
      },
    },
    { asOf: "invalid" },
    { privateData: {} },
  ])("rejects invalid response %j", fields => {
    expect(
      masterMembershipEnquiryResponseSchema.safeParse({
        ...response,
        ...fields,
      }).success
    ).toBe(false);
  });
});