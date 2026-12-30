import { describe, expect, it, vi } from "vitest";

import {
  createOnboardingPaymentDependencies,
} from "./onboardingPaymentDependencies";

import {
  createPaymentSessionGuard,
} from "@/lib/paymentSessionGuard";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

const SESSION_A = "33333333-3333-4333-8333-333333333333";
const SESSION_B = "44444444-4444-4444-8444-444444444444";

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_A, SESSION_A);

  const auth = {
    capturePaymentSession: vi.fn(
      (id: string) => guard.capture(id)
    ),
    canStartPayment: vi.fn().mockReturnValue(true),
  };

  const transport = {
    recover: vi.fn(async (intentId: string) => ({
      intentId,
      attempt: null,
      source: "database" as const,
      checkoutAuthorized: false as const,
      activationAuthorized: false as const,
    })),
    createCheckout: vi.fn(),
    verifyPayment: vi.fn(),
    now: vi.fn().mockReturnValue(Date.now()),
  };

  function create() {
    return createOnboardingPaymentDependencies(
      ACCOUNT_A,
      auth,
      transport
    );
  }

  return { guard, auth, transport, create };
}

describe("Session-bound payment dependencies", () => {
  it("creates dependencies for a verified account", () => {
    const s = setup();
    const dependencies = s.create();

    expect(dependencies).not.toBeNull();
    expect(dependencies!.isAccountCurrent(ACCOUNT_A)).toBe(true);
    expect(dependencies!.canStartPayment(ACCOUNT_A)).toBe(true);
    expect(Object.isFrozen(dependencies)).toBe(true);
  });

  it("does not initiate transport operations during creation", () => {
    const s = setup();

    s.create();

    expect(s.transport.createCheckout).not.toHaveBeenCalled();
    expect(s.transport.verifyPayment).not.toHaveBeenCalled();
  });

  it("rejects missing payment transport", () => {
    const s = setup();

    expect(
      createOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.auth,
        null
      )
    ).toBeNull();
  });

  it("rejects missing authentication callbacks", () => {
    const s = setup();

    expect(
      createOnboardingPaymentDependencies(
        ACCOUNT_A,
        {},
        s.transport
      )
    ).toBeNull();
  });

  it("rejects an unverified session", () => {
    const s = setup();

    s.guard.invalidate();

    expect(s.create()).toBeNull();
  });

  it("rejects pending authentication", () => {
    const s = setup();

    s.auth.canStartPayment.mockReturnValue(false);

    expect(s.create()).toBeNull();
  });

  it("rejects another account", () => {
    const s = setup();

    expect(
      createOnboardingPaymentDependencies(
        ACCOUNT_B,
        s.auth,
        s.transport
      )
    ).toBeNull();

    const dependencies = s.create()!;

    expect(dependencies.isAccountCurrent(ACCOUNT_B)).toBe(false);
    expect(dependencies.canStartPayment(ACCOUNT_B)).toBe(false);
  });

  it("preserves session continuity during revalidation", () => {
    const s = setup();
    const dependencies = s.create()!;

    s.auth.canStartPayment.mockReturnValue(false);

    expect(dependencies.isAccountCurrent(ACCOUNT_A)).toBe(true);
    expect(dependencies.canStartPayment(ACCOUNT_A)).toBe(false);

    s.auth.canStartPayment.mockReturnValue(true);

    expect(dependencies.canStartPayment(ACCOUNT_A)).toBe(true);
  });

  it("rejects old dependencies after logout", () => {
    const s = setup();
    const dependencies = s.create()!;

    s.guard.invalidate();

    expect(dependencies.isAccountCurrent(ACCOUNT_A)).toBe(false);
    expect(dependencies.canStartPayment(ACCOUNT_A)).toBe(false);
  });

  it("rejects old dependencies after same-account session replacement", () => {
    const s = setup();
    const previous = s.create()!;

    s.guard.authorize(ACCOUNT_A, SESSION_B);

    expect(previous.isAccountCurrent(ACCOUNT_A)).toBe(false);
    expect(previous.canStartPayment(ACCOUNT_A)).toBe(false);

    const current = s.create()!;

    expect(current.canStartPayment(ACCOUNT_A)).toBe(true);
  });

  it("preserves dependencies during normal session rotation", () => {
    const s = setup();
    const dependencies = s.create()!;

    s.guard.authorize(ACCOUNT_A, SESSION_A);

    expect(dependencies.isAccountCurrent(ACCOUNT_A)).toBe(true);
    expect(dependencies.canStartPayment(ACCOUNT_A)).toBe(true);
  });

  it("rejects stale dependencies after account switching", () => {
    const s = setup();
    const previous = s.create()!;

    s.guard.authorize(ACCOUNT_B, SESSION_B);
    s.guard.authorize(ACCOUNT_A, SESSION_A);

    expect(previous.isAccountCurrent(ACCOUNT_A)).toBe(false);
    expect(previous.canStartPayment(ACCOUNT_A)).toBe(false);
  });

  it("fails closed when session capture throws", () => {
    const s = setup();

    s.auth.capturePaymentSession.mockImplementation(() => {
      throw new Error("Offline capture failure");
    });

    expect(s.create()).toBeNull();
  });

  it("fails closed when readiness throws", () => {
    const s = setup();
    const dependencies = s.create()!;

    s.auth.canStartPayment.mockImplementation(() => {
      throw new Error("Offline readiness failure");
    });

    expect(dependencies.canStartPayment(ACCOUNT_A)).toBe(false);
    expect(s.create()).toBeNull();
  });

  it.each([
    undefined,
    null,
    1,
    "true",
    {},
  ])("rejects invalid readiness result %#", (invalid) => {
    const s = setup();
    const dependencies = s.create()!;

    s.auth.canStartPayment.mockReturnValue(invalid);

    expect(dependencies.canStartPayment(ACCOUNT_A)).toBe(false);
    expect(s.create()).toBeNull();
  });
});


describe("Integrated recovery protection", () => {
  const consent = {
    intentId: "55555555-5555-4555-8555-555555555555",
    planId: "66666666-6666-4666-8666-666666666666",
    billingCycle: "monthly" as const,
    currency: "INR" as const,
    acceptedAmountInPaise: 176882,
  };

  it("checks recovery before creating checkout", async () => {
    const s = setup();
    const dependencies = s.create()!;

    await dependencies.createCheckout(
      consent,
      ACCOUNT_A
    );

    expect(s.transport.recover)
      .toHaveBeenCalledTimes(1);

    expect(s.transport.createCheckout)
      .toHaveBeenCalledTimes(1);

    expect(
      s.transport.recover.mock.invocationCallOrder[0]
    ).toBeLessThan(
      s.transport.createCheckout.mock.invocationCallOrder[0]
    );
  });

  it("blocks checkout without recovery transport", async () => {
    const s = setup();

    const dependencies =
      createOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.auth,
        {
          ...s.transport,
          recover: undefined,
        }
      )!;

    await expect(
      dependencies.createCheckout(consent, ACCOUNT_A)
    ).rejects.toThrow();

    expect(s.transport.createCheckout)
      .not.toHaveBeenCalled();
  });

  it.each([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ] as const)("blocks existing attempt %s", async status => {
    const s = setup();

    const transport = {
      ...s.transport,
      recover: vi.fn().mockResolvedValue({
        intentId: consent.intentId,
        attempt: {
          id: "77777777-7777-4777-8777-777777777777",
          status,
        },
        source: "database",
        checkoutAuthorized: false,
        activationAuthorized: false,
      }),
    };

    const dependencies =
      createOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.auth,
        transport
      )!;

    await expect(
      dependencies.createCheckout(consent, ACCOUNT_A)
    ).rejects.toThrow();

    expect(s.transport.createCheckout)
      .not.toHaveBeenCalled();
  });

  it("blocks checkout when recovery transport fails", async () => {
    const s = setup();

    s.transport.recover.mockRejectedValueOnce(
      new Error("Offline recovery failure")
    );

    await expect(
      s.create()!.createCheckout(consent, ACCOUNT_A)
    ).rejects.toThrow();

    expect(s.transport.createCheckout)
      .not.toHaveBeenCalled();
  });

  it("blocks checkout when recovery returns another intent", async () => {
    const s = setup();

    s.transport.recover.mockResolvedValueOnce({
      intentId: ACCOUNT_B,
      attempt: null,
      source: "database",
      checkoutAuthorized: false,
      activationAuthorized: false,
    });

    await expect(
      s.create()!.createCheckout(consent, ACCOUNT_A)
    ).rejects.toThrow();

    expect(s.transport.createCheckout)
      .not.toHaveBeenCalled();
  });

  it("blocks checkout after logout during recovery", async () => {
    const s = setup();
    const dependencies = s.create()!;

    s.transport.recover.mockImplementationOnce(
      async intentId => {
        s.guard.invalidate();

        return {
          intentId,
          attempt: null,
          source: "database" as const,
          checkoutAuthorized: false as const,
          activationAuthorized: false as const,
        };
      }
    );

    await expect(
      dependencies.createCheckout(consent, ACCOUNT_A)
    ).rejects.toThrow();

    expect(s.transport.createCheckout)
      .not.toHaveBeenCalled();
  });

  it("blocks checkout after session replacement during recovery", async () => {
    const s = setup();
    const dependencies = s.create()!;

    s.transport.recover.mockImplementationOnce(
      async intentId => {
        s.guard.authorize(ACCOUNT_A, SESSION_B);

        return {
          intentId,
          attempt: null,
          source: "database" as const,
          checkoutAuthorized: false as const,
          activationAuthorized: false as const,
        };
      }
    );

    await expect(
      dependencies.createCheckout(consent, ACCOUNT_A)
    ).rejects.toThrow();

    expect(s.transport.createCheckout)
      .not.toHaveBeenCalled();
  });

  it("rechecks payment readiness after recovery", async () => {
    const s = setup();
    const dependencies = s.create()!;

    s.transport.recover.mockImplementationOnce(
      async intentId => {
        s.auth.canStartPayment.mockReturnValue(false);

        return {
          intentId,
          attempt: null,
          source: "database" as const,
          checkoutAuthorized: false as const,
          activationAuthorized: false as const,
        };
      }
    );

    await expect(
      dependencies.createCheckout(consent, ACCOUNT_A)
    ).rejects.toThrow();

    expect(s.transport.createCheckout)
      .not.toHaveBeenCalled();
  });
});
