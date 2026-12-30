import { describe, expect, it } from "vitest";

import {
  resolveOnboardingPaymentRuntime,
} from "./onboardingPaymentRuntime";

import {
  createOnboardingCheckout,
  verifyOnboardingPayment,
  getOnboardingPaymentRecovery,
  reconcileOnboardingPayment,
} from "./billingService";

import {
  loadOnboardingRazorpayScript,
} from "./onboardingRazorpayScript";

describe("Controlled onboarding payment runtime", () => {
  const disabled = {
    paymentTransport: null,
    checkoutLoader: null,
    reconciliationTransport: null,
  };

  it.each([
    undefined,
    null,
    false,
    true,
    "",
    "false",
    "TRUE",
    "1",
    " true ",
  ])("rejects invalid opt-in: %s", (value) => {
    expect(
      resolveOnboardingPaymentRuntime(value, true)
    ).toEqual(disabled);
  });

  it.each([
    false,
    undefined,
    null,
    "true",
    1,
  ])("rejects non-development mode: %s", (mode) => {
    expect(
      resolveOnboardingPaymentRuntime("true", mode)
    ).toEqual(disabled);
  });

  it("connects existing transports in opted-in development", () => {
    const runtime =
      resolveOnboardingPaymentRuntime("true", true);

    expect(runtime.paymentTransport).toEqual({
      createCheckout: createOnboardingCheckout,
      verifyPayment: verifyOnboardingPayment,
      recover: getOnboardingPaymentRecovery,
      now: Date.now,
    });

    expect(runtime.checkoutLoader)
      .toBe(loadOnboardingRazorpayScript);

    expect(runtime.reconciliationTransport)
      .toBe(reconcileOnboardingPayment);
  });

  it("preserves stable runtime identity", () => {
    expect(
      resolveOnboardingPaymentRuntime("true", true)
    ).toBe(
      resolveOnboardingPaymentRuntime("true", true)
    );
  });

  it("preserves stable disabled identity", () => {
    expect(
      resolveOnboardingPaymentRuntime(undefined, true)
    ).toBe(
      resolveOnboardingPaymentRuntime("true", false)
    );
  });

  it("freezes the enabled configuration", () => {
    const runtime =
      resolveOnboardingPaymentRuntime("true", true);

    expect(Object.isFrozen(runtime)).toBe(true);

    expect(
      Object.isFrozen(runtime.paymentTransport)
    ).toBe(true);
  });

  it("freezes the disabled configuration", () => {
    expect(
      Object.isFrozen(
        resolveOnboardingPaymentRuntime(undefined, false)
      )
    ).toBe(true);
  });
});