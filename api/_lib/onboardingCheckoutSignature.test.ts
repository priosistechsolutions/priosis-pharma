import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  verifyOnboardingCheckoutSignature,
} from "./onboardingCheckoutSignature.js";

const credentials = {
  keyId: "rzp_test_Fixture123",
  keySecret: "offline-test-fixture-secret",
};

const orderId = "order_TestFixture123";
const paymentId = "pay_TestFixture123";

const signature = createHmac(
  "sha256",
  credentials.keySecret
)
  .update(`${orderId}|${paymentId}`, "utf8")
  .digest("hex");

const input = {
  providerOrderId: orderId,
  providerPaymentId: paymentId,
  providerSignature: signature,
};

describe("Onboarding checkout signature verification", () => {
  it("accepts a valid HMAC signature", () => {
    expect(
      verifyOnboardingCheckoutSignature(input, credentials)
    ).toEqual({ ok: true });
  });

  it("accepts uppercase hexadecimal signatures", () => {
    expect(
      verifyOnboardingCheckoutSignature({
        ...input,
        providerSignature: signature.toUpperCase(),
      }, credentials)
    ).toEqual({ ok: true });
  });

  it.each([
    ["providerOrderId", "order_OtherOrder"],
    ["providerPaymentId", "pay_OtherPayment"],
    ["providerSignature", "0".repeat(64)],
    [
      "providerSignature",
      (signature[0] === "a" ? "b" : "a") + signature.slice(1),
    ],
  ])("rejects tampered field %s", (key, value) => {
    expect(
      verifyOnboardingCheckoutSignature({
        ...input,
        [key]: value,
      }, credentials)
    ).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
  });

  it("rejects an incorrect secret", () => {
    expect(
      verifyOnboardingCheckoutSignature(input, {
        ...credentials,
        keySecret: "incorrect-fixture-secret",
      })
    ).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
  });

  it.each([
    ["providerOrderId", undefined],
    ["providerOrderId", null],
    ["providerOrderId", "order_"],
    ["providerOrderId", "mock_order_123"],
    ["providerOrderId", "order_invalid-value"],
    ["providerOrderId", "order_" + "a".repeat(129)],
    ["providerPaymentId", undefined],
    ["providerPaymentId", null],
    ["providerPaymentId", "pay_"],
    ["providerPaymentId", "mock_payment_123"],
    ["providerPaymentId", "pay_invalid-value"],
    ["providerPaymentId", "pay_" + "a".repeat(129)],
    ["providerSignature", undefined],
    ["providerSignature", null],
    ["providerSignature", ""],
    ["providerSignature", "a".repeat(63)],
    ["providerSignature", "a".repeat(65)],
    ["providerSignature", "g".repeat(64)],
    ["providerSignature", "é".repeat(64)],
    ["providerSignature", " " + signature],
    ["providerSignature", signature + " "],
    ["providerSignature", 123],
  ])("rejects invalid input field %s", (key, value) => {
    expect(
      verifyOnboardingCheckoutSignature({
        ...input,
        [key]: value,
      }, credentials)
    ).toEqual({
      ok: false,
      reason: "invalid_input",
    });
  });

  it.each([
    ["keyId", "rzp_live_Fixture123"],
    ["keyId", "rzp_test_"],
    ["keyId", "invalid"],
    ["keyId", undefined],
    ["keyId", null],
    ["keyId", "rzp_test_" + "a".repeat(129)],
    ["keySecret", ""],
    ["keySecret", " "],
    ["keySecret", undefined],
    ["keySecret", null],
    ["keySecret", " secret"],
    ["keySecret", "secret "],
    ["keySecret", "a".repeat(1025)],
    ["keySecret", 123],
  ])("rejects invalid configuration field %s", (key, value) => {
    expect(
      verifyOnboardingCheckoutSignature(input, {
        ...credentials,
        [key]: value,
      })
    ).toEqual({
      ok: false,
      reason: "invalid_configuration",
    });
  });

  it.each([
    ["verified", true],
    ["status", "captured"],
    ["amountInPaise", 176882],
    ["role", "super_admin"],
    ["gatewayMode", "live"],
  ])("rejects unexpected input field %s", (key, value) => {
    expect(
      verifyOnboardingCheckoutSignature({
        ...input,
        [key]: value,
      }, credentials)
    ).toEqual({
      ok: false,
      reason: "invalid_input",
    });
  });

  it.each([null, undefined, {}, [], "invalid"])(
    "rejects malformed input %j",
    (value) => {
      expect(
        verifyOnboardingCheckoutSignature(value, credentials)
      ).toEqual({
        ok: false,
        reason: "invalid_input",
      });
    }
  );

  it.each([null, undefined, {}, [], "invalid"])(
    "rejects malformed credentials %j",
    (value) => {
      expect(
        verifyOnboardingCheckoutSignature(input, value)
      ).toEqual({
        ok: false,
        reason: "invalid_configuration",
      });
    }
  );

  it("rejects unexpected credential fields", () => {
    expect(
      verifyOnboardingCheckoutSignature(input, {
        ...credentials,
        gatewayMode: "live",
      })
    ).toEqual({
      ok: false,
      reason: "invalid_configuration",
    });
  });

  it("rejects a signature generated with reversed identifiers", () => {
    const reversedSignature = createHmac(
      "sha256",
      credentials.keySecret
    )
      .update(`${paymentId}|${orderId}`, "utf8")
      .digest("hex");

    expect(
      verifyOnboardingCheckoutSignature({
        ...input,
        providerSignature: reversedSignature,
      }, credentials)
    ).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
  });
});
