import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  OnboardingPaymentStatus,
} from "./OnboardingPaymentStatus";

afterEach(cleanup);

describe("Onboarding payment status", () => {
  const cases = [
    ["idle", true, "Ready for checkout"],
    ["idle", false, "Checkout unavailable"],
    ["creating_checkout", false, "Preparing checkout"],
    ["awaiting_payment", false, "Payment pending"],
    ["verifying_payment", false, "Verifying payment"],
    ["payment_recorded", false, "Payment recorded"],
    ["reconciliation_required", false, "Payment status requires review"],
    ["disposed", false, "Payment unavailable"],
    ["unavailable", false, "Payment unavailable"],
  ] as const;

  it.each(cases)(
    "renders %s with checkout availability %s",
    (state, checkoutEnabled, heading) => {
      render(
        <OnboardingPaymentStatus
          state={state}
          checkoutEnabled={checkoutEnabled}
        />
      );

      expect(
        screen.getByRole("region", {
          name: "Membership payment status",
        })
      ).toBeTruthy();

      expect(
        screen.getByRole("heading", { name: heading })
      ).toBeTruthy();

      expect(
        screen.queryByRole("button")
      ).toBeNull();
    }
  );

  it("announces reconciliation warnings assertively", () => {
    render(
      <OnboardingPaymentStatus
        state="reconciliation_required"
        checkoutEnabled={false}
      />
    );

    const alert = screen.getByRole("alert");

    expect(alert.getAttribute("aria-live")).toBe("assertive");

    expect(alert.textContent).toContain(
      "Check the existing payment status before attempting another checkout."
    );
  });

  it("announces normal status updates politely", () => {
    render(
      <OnboardingPaymentStatus
        state="verifying_payment"
        checkoutEnabled={false}
      />
    );

    expect(
      screen.getByRole("status").getAttribute("aria-live")
    ).toBe("polite");
  });

  it("does not claim pharmacy activation after payment recording", () => {
    render(
      <OnboardingPaymentStatus
        state="payment_recorded"
        checkoutEnabled={false}
      />
    );

    expect(
      screen.getByRole("status").textContent
    ).toContain(
      "Pharmacy activation requires separate confirmation."
    );

    expect(
      screen.queryByText("Pharmacy activated")
    ).toBeNull();
  });

  it("updates the interface as workflow state changes", () => {
    const { rerender } = render(
      <OnboardingPaymentStatus
        state="idle"
        checkoutEnabled={true}
      />
    );

    expect(
      screen.getByText("Ready for checkout")
    ).toBeTruthy();

    rerender(
      <OnboardingPaymentStatus
        state="creating_checkout"
        checkoutEnabled={false}
      />
    );

    expect(
      screen.queryByText("Ready for checkout")
    ).toBeNull();

    expect(
      screen.getByText("Preparing checkout")
    ).toBeTruthy();

    rerender(
      <OnboardingPaymentStatus
        state="reconciliation_required"
        checkoutEnabled={false}
      />
    );

    expect(
      screen.getByRole("alert")
    ).toBeTruthy();

    expect(
      screen.queryByRole("button")
    ).toBeNull();
  });
});
