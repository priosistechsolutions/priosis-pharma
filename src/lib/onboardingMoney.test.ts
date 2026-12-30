import { describe, expect, it } from "vitest";

import {
  calculateExactOnboardingTaxPaise,
  calculateExactOnboardingBreakdown,
} from "./onboardingMoney";

describe("Exact onboarding financial calculation", () => {
  it.each([
    [1499, 18, 26982],
    [0.15, 10, 2],
    [0.35, 10, 4],
    [10.05, 10, 101],
    [1.15, 10, 12],
    [1499.99, 18, 27000],
    [0.01, 50, 1],
    [0.01, 49.99, 0],
    [100, 18.25, 1825],
    [100, 0.01, 1],
    [1499, 0, 0],
    [99999999.99, 50, 5000000000],
  ])(
    "calculates exact tax for %s at %s percent",
    (amount, rate, expected) => {
      expect(
        calculateExactOnboardingTaxPaise(
          amount,
          true,
          rate
        )
      ).toBe(expected);
    }
  );

  it("preserves disabled tax configuration", () => {
    expect(
      calculateExactOnboardingTaxPaise(1499, false, 18)
    ).toBe(0);
  });

  it("calculates a consistent membership breakdown", () => {
    expect(
      calculateExactOnboardingBreakdown({
        baseAmount: 1499,
        taxEnabled: true,
        taxRatePercent: 18,
      })
    ).toEqual({
      subtotalAmount: 1499,
      discountAmount: 0,
      taxableAmount: 1499,
      taxAmount: 269.82,
      totalAmount: 1768.82,
    });
  });

  it("handles the floating-point rounding boundary", () => {
    expect(
      calculateExactOnboardingBreakdown({
        baseAmount: 10.05,
        taxEnabled: true,
        taxRatePercent: 10,
      })
    ).toEqual({
      subtotalAmount: 10.05,
      discountAmount: 0,
      taxableAmount: 10.05,
      taxAmount: 1.01,
      totalAmount: 11.06,
    });
  });

  it("calculates discounted pricing exactly", () => {
    expect(
      calculateExactOnboardingBreakdown({
        baseAmount: 1499,
        discountAmount: 499,
        taxEnabled: true,
        taxRatePercent: 18,
      })
    ).toEqual({
      subtotalAmount: 1499,
      discountAmount: 499,
      taxableAmount: 1000,
      taxAmount: 180,
      totalAmount: 1180,
    });
  });

  it.each([
    -1,
    NaN,
    Infinity,
    1.001,
    100000000,
  ])("rejects invalid money %s", (amount) => {
    expect(() =>
      calculateExactOnboardingTaxPaise(amount, true, 18)
    ).toThrow();
  });

  it.each([
    -1,
    50.01,
    NaN,
    Infinity,
    18.001,
  ])("rejects invalid tax rate %s", (rate) => {
    expect(() =>
      calculateExactOnboardingTaxPaise(1499, true, rate)
    ).toThrow();
  });

  it("rejects excessive discounts", () => {
    expect(() =>
      calculateExactOnboardingBreakdown({
        baseAmount: 100,
        discountAmount: 101,
        taxEnabled: true,
        taxRatePercent: 18,
      })
    ).toThrow();
  });

  it("rejects total amount overflow", () => {
    expect(() =>
      calculateExactOnboardingBreakdown({
        baseAmount: 99999999.99,
        taxEnabled: true,
        taxRatePercent: 50,
      })
    ).toThrow();
  });
});