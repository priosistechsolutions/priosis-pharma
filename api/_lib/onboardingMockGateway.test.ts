import { describe, expect, it, vi } from "vitest";

import {
  createMockOnboardingOrder,
  mockOnboardingOrderSchema,
} from "./onboardingMockGateway.js";

const ATTEMPT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const request = {
  attemptId: ATTEMPT_ID,
  amountInPaise: 176882,
  currency: "INR",
  gatewayMode: "test",
};

describe("Offline onboarding mock gateway", () => {
  it("creates a valid offline order", () => {
    const order = createMockOnboardingOrder(request);

    expect(order).toMatchObject({
      provider: "mock",
      gatewayMode: "test",
      attemptId: ATTEMPT_ID,
      amountInPaise: 176882,
      currency: "INR",
      status: "created",
    });

    expect(order.providerOrderId).toMatch(
      /^mock_order_[a-f0-9]{32}$/
    );

    expect(
      mockOnboardingOrderSchema.safeParse(order).success
    ).toBe(true);
  });

  it("generates a deterministic reservation receipt", () => {
    const order = createMockOnboardingOrder(request);

    expect(order.receipt).toBe(
      "onb_" + ATTEMPT_ID.replace(/-/g, "")
    );

    expect(order.receipt.length).toBe(36);
  });

  it("normalizes uppercase UUIDs in receipts", () => {
    const order = createMockOnboardingOrder({
      ...request,
      attemptId: ATTEMPT_ID.toUpperCase(),
    });

    expect(order.receipt).toBe(
      "onb_" + ATTEMPT_ID.replace(/-/g, "")
    );
  });

  it("generates distinct mock order IDs", () => {
    const first = createMockOnboardingOrder(request);
    const second = createMockOnboardingOrder(request);

    expect(first.providerOrderId).not.toBe(
      second.providerOrderId
    );

    expect(first.receipt).toBe(second.receipt);
  });

  it("does not call external payment APIs", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    try {
      createMockOnboardingOrder(request);

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it.each([
    1,
    149900,
    1768820,
    9999999999,
  ])("preserves valid integer amount %s", (amountInPaise) => {
    const order = createMockOnboardingOrder({
      ...request,
      amountInPaise,
    });

    expect(order.amountInPaise).toBe(amountInPaise);
  });

  it.each([
    ["attemptId", "invalid"],
    ["attemptId", null],
    ["attemptId", undefined],
    ["amountInPaise", 0],
    ["amountInPaise", -1],
    ["amountInPaise", 1.5],
    ["amountInPaise", "176882"],
    ["amountInPaise", NaN],
    ["amountInPaise", Infinity],
    ["amountInPaise", 10000000000],
    ["amountInPaise", null],
    ["amountInPaise", undefined],
    ["currency", "USD"],
    ["currency", "inr"],
    ["gatewayMode", "live"],
    ["gatewayMode", "unconfigured"],
    ["gatewayMode", undefined],
  ])("rejects invalid request field %s", (key, value) => {
    expect(() =>
      createMockOnboardingOrder({
        ...request,
        [key]: value,
      })
    ).toThrow("Invalid mock onboarding order request.");
  });

  it.each([
    ["provider", "razorpay"],
    ["status", "captured"],
    ["paymentStatus", "verified"],
    ["role", "super_admin"],
    ["providerOrderId", "order_external"],
    ["receipt", "custom_receipt"],
    ["paymentId", "pay_external"],
    ["discountAmount", 100],
  ])("rejects unauthorized field %s", (key, value) => {
    expect(() =>
      createMockOnboardingOrder({
        ...request,
        [key]: value,
      })
    ).toThrow("Invalid mock onboarding order request.");
  });

  it.each([
    null,
    undefined,
    {},
    [],
    "invalid",
  ])("rejects malformed request %j", (input) => {
    expect(() =>
      createMockOnboardingOrder(input)
    ).toThrow("Invalid mock onboarding order request.");
  });

  it.each([
    ["provider", "razorpay"],
    ["gatewayMode", "live"],
    ["status", "captured"],
    ["providerOrderId", "order_external"],
    ["receipt", "invalid"],
    ["amountInPaise", 0],
    ["currency", "USD"],
  ])("rejects invalid mock response field %s", (key, value) => {
    const order = createMockOnboardingOrder(request);

    expect(
      mockOnboardingOrderSchema.safeParse({
        ...order,
        [key]: value,
      }).success
    ).toBe(false);
  });
});
