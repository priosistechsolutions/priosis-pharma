import { describe, expect, it } from "vitest";

import {
  validateOnboardingCapture,
} from "./onboardingCaptureValidation.js";

const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const expected = {
  attemptId: ATTEMPT_ID,
  provider: "razorpay",
  gatewayMode: "test",
  providerOrderId: "order_TestFixture123",
  providerPaymentId: "pay_TestFixture123",
  amountInPaise: 176882,
  currency: "INR",
};

const captured = {
  id: expected.providerPaymentId,
  entity: "payment",
  order_id: expected.providerOrderId,
  amount: 176882,
  currency: "INR",
  status: "captured",
  captured: true,
  amount_refunded: 0,
  refund_status: null,
};

describe("Strict onboarding capture validation", () => {
  it("accepts an exact captured payment", () => {
    expect(
      validateOnboardingCapture(expected, captured)
    ).toEqual({
      ok: true,
      attemptId: ATTEMPT_ID,
      providerOrderId: expected.providerOrderId,
      providerPaymentId: expected.providerPaymentId,
      amountInPaise: 176882,
      currency: "INR",
    });
  });

  it("allows unrelated gateway metadata without returning it", () => {
    expect(
      validateOnboardingCapture(expected, {
        ...captured,
        method: "upi",
        notes: {},
        email: "fixture@example.com",
      })
    ).toEqual({
      ok: true,
      attemptId: ATTEMPT_ID,
      providerOrderId: expected.providerOrderId,
      providerPaymentId: expected.providerPaymentId,
      amountInPaise: 176882,
      currency: "INR",
    });
  });

  it.each([
    ["id", "pay_OtherPayment"],
    ["order_id", "order_OtherOrder"],
    ["amount", 176881],
    ["amount", 176883],
    ["amount", 1],
  ])("rejects mismatched payment field %s", (key, value) => {
    expect(
      validateOnboardingCapture(expected, {
        ...captured,
        [key]: value,
      })
    ).toEqual({
      ok: false,
      reason: "payment_mismatch",
    });
  });

  it.each([
    ["id", undefined],
    ["id", "invalid"],
    ["id", "mock_payment_123"],
    ["entity", "order"],
    ["entity", undefined],
    ["order_id", null],
    ["order_id", undefined],
    ["order_id", "invalid"],
    ["amount", 0],
    ["amount", -1],
    ["amount", 176882.5],
    ["amount", "176882"],
    ["amount", NaN],
    ["amount", Infinity],
    ["amount", 10000000000],
    ["amount", undefined],
    ["currency", "USD"],
    ["currency", "inr"],
    ["currency", undefined],
    ["status", "authorized"],
    ["status", "created"],
    ["status", "failed"],
    ["status", "refunded"],
    ["status", undefined],
    ["captured", false],
    ["captured", "true"],
    ["captured", undefined],
    ["amount_refunded", 1],
    ["amount_refunded", 176882],
    ["amount_refunded", undefined],
    ["refund_status", "partial"],
    ["refund_status", "full"],
    ["refund_status", undefined],
  ])("rejects invalid gateway field %s", (key, value) => {
    expect(
      validateOnboardingCapture(expected, {
        ...captured,
        [key]: value,
      })
    ).toEqual({
      ok: false,
      reason: "invalid_gateway_response",
    });
  });

  it.each([
    ["attemptId", "invalid"],
    ["provider", "mock"],
    ["provider", "unknown"],
    ["gatewayMode", "live"],
    ["gatewayMode", undefined],
    ["providerOrderId", "invalid"],
    ["providerPaymentId", "invalid"],
    ["amountInPaise", 0],
    ["amountInPaise", -1],
    ["amountInPaise", 1.5],
    ["amountInPaise", "176882"],
    ["amountInPaise", 10000000000],
    ["currency", "USD"],
    ["currency", undefined],
  ])("rejects invalid reservation field %s", (key, value) => {
    expect(
      validateOnboardingCapture({
        ...expected,
        [key]: value,
      }, captured)
    ).toEqual({
      ok: false,
      reason: "invalid_reservation",
    });
  });

  it.each([
    ["status", "captured"],
    ["verified", true],
    ["verifiedAt", "2026-12-29T00:00:00Z"],
    ["role", "super_admin"],
    ["paymentTransactionId", ATTEMPT_ID],
  ])("rejects unauthorized reservation field %s", (key, value) => {
    expect(
      validateOnboardingCapture({
        ...expected,
        [key]: value,
      }, captured)
    ).toEqual({
      ok: false,
      reason: "invalid_reservation",
    });
  });

  it.each([
    null,
    undefined,
    {},
    [],
    "invalid",
  ])("rejects malformed gateway response %j", (value) => {
    expect(
      validateOnboardingCapture(expected, value)
    ).toEqual({
      ok: false,
      reason: "invalid_gateway_response",
    });
  });

  it.each([
    null,
    undefined,
    {},
    [],
    "invalid",
  ])("rejects malformed reservation %j", (value) => {
    expect(
      validateOnboardingCapture(value, captured)
    ).toEqual({
      ok: false,
      reason: "invalid_reservation",
    });
  });

  it.each([
    1,
    9999999999,
  ])("accepts valid amount boundary %s", (amount) => {
    expect(
      validateOnboardingCapture({
        ...expected,
        amountInPaise: amount,
      }, {
        ...captured,
        amount,
      })
    ).toMatchObject({
      ok: true,
      amountInPaise: amount,
    });
  });
});
