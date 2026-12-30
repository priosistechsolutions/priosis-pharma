import { StrictMode } from "react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  useOnboardingPaymentDependencies,
} from "./useOnboardingPaymentDependencies";

import {
  createPaymentSessionGuard,
} from "@/lib/paymentSessionGuard";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: mocks.useAuth,
}));

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

const SESSION_A = "33333333-3333-4333-8333-333333333333";
const SESSION_B = "44444444-4444-4444-8444-444444444444";

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_A, SESSION_A);

  const authorization = guard.capture(ACCOUNT_A)!;

  const readiness = vi.fn().mockReturnValue(true);

  const auth = {
    isAuthenticated: true,
    paymentReady: true,
    userId: ACCOUNT_A,
    profile: {
      id: ACCOUNT_A,
      is_active: true,
    },
    capturePaymentSession: vi.fn((id: string) =>
      id === ACCOUNT_A && authorization.isCurrent()
        ? authorization
        : null
    ),
    canStartPayment: readiness,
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

  mocks.useAuth.mockReturnValue(auth);

  return { guard, auth, transport, readiness };
}

describe("Payment dependency lifecycle", () => {
  it("disables payment by default", () => {
    setup();

    const { result } = renderHook(() =>
      useOnboardingPaymentDependencies(ACCOUNT_A)
    );

    expect(result.current).toBeNull();
  });

  it("creates dependencies for a verified session", () => {
    const s = setup();

    const { result } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    expect(result.current).not.toBeNull();

    expect(
      result.current!.canStartPayment(ACCOUNT_A)
    ).toBe(true);

    expect(s.transport.createCheckout).not.toHaveBeenCalled();
    expect(s.transport.verifyPayment).not.toHaveBeenCalled();
  });

  it("preserves dependencies across equivalent rerenders", () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    const previous = result.current;

    rerender();

    expect(result.current).toBe(previous);
  });

  it("preserves dependencies during normal session rotation", () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    const previous = result.current;

    s.guard.authorize(ACCOUNT_A, SESSION_A);

    rerender();

    expect(result.current).toBe(previous);

    expect(
      result.current!.isAccountCurrent(ACCOUNT_A)
    ).toBe(true);
  });

  it("blocks checkout during revalidation without recreating dependencies", () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    const previous = result.current;

    s.readiness.mockReturnValue(false);

    rerender();

    expect(result.current).toBe(previous);

    expect(
      result.current!.isAccountCurrent(ACCOUNT_A)
    ).toBe(true);

    expect(
      result.current!.canStartPayment(ACCOUNT_A)
    ).toBe(false);

    s.readiness.mockReturnValue(true);

    rerender();

    expect(result.current).toBe(previous);

    expect(
      result.current!.canStartPayment(ACCOUNT_A)
    ).toBe(true);
  });

  it("rejects another account", () => {
    const s = setup();

    const { result } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_B,
        s.transport
      )
    );

    expect(result.current).toBeNull();
  });

  it("rejects an inactive profile", () => {
    const s = setup();

    s.auth.profile.is_active = false;

    const { result } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    expect(result.current).toBeNull();
  });

  it("clears dependencies after logout", () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    const previous = result.current!;

    s.guard.invalidate();
    s.auth.isAuthenticated = false;

    rerender();

    expect(result.current).toBeNull();

    expect(
      previous.canStartPayment(ACCOUNT_A)
    ).toBe(false);
  });

  it("rejects old authorization after session replacement", () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    const previous = result.current!;

    s.guard.authorize(ACCOUNT_A, SESSION_B);

    const authorization = s.guard.capture(ACCOUNT_A)!;

    s.auth.capturePaymentSession = vi.fn(
      (id: string) =>
        id === ACCOUNT_A && authorization.isCurrent()
          ? authorization
          : null
    );

    rerender();

    expect(result.current).not.toBe(previous);

    expect(
      previous.canStartPayment(ACCOUNT_A)
    ).toBe(false);

    expect(
      result.current!.canStartPayment(ACCOUNT_A)
    ).toBe(true);
  });

  it("rejects initially pending authentication", () => {
    const s = setup();

    s.readiness.mockReturnValue(false);

    const { result } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    expect(result.current).toBeNull();
    expect(s.transport.createCheckout).not.toHaveBeenCalled();
  });
});

describe("Reactive payment readiness", () => {
  it("recovers dependencies after initial authentication completes", () => {
    const s = setup();

    s.auth.paymentReady = false;
    s.readiness.mockReturnValue(false);

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    expect(result.current).toBeNull();

    s.auth.paymentReady = true;
    s.readiness.mockReturnValue(true);

    rerender();

    expect(result.current).not.toBeNull();
    expect(
      result.current!.canStartPayment(ACCOUNT_A)
    ).toBe(true);

    expect(s.transport.createCheckout).not.toHaveBeenCalled();
    expect(s.transport.verifyPayment).not.toHaveBeenCalled();
  });

  it("preserves dependencies throughout reactive revalidation", () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    const previous = result.current!;

    s.auth.paymentReady = false;
    s.readiness.mockReturnValue(false);

    rerender();

    expect(result.current).toBe(previous);
    expect(previous.isAccountCurrent(ACCOUNT_A)).toBe(true);
    expect(previous.canStartPayment(ACCOUNT_A)).toBe(false);

    s.auth.paymentReady = true;
    s.readiness.mockReturnValue(true);

    rerender();

    expect(result.current).toBe(previous);
    expect(previous.canStartPayment(ACCOUNT_A)).toBe(true);
  });

  it("does not treat reactive readiness as authorization", () => {
    const s = setup();

    s.auth.paymentReady = true;
    s.readiness.mockReturnValue(false);

    const { result } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    expect(result.current).toBeNull();
  });

  it("blocks dependency creation while reactive readiness is false", () => {
    const s = setup();

    s.auth.paymentReady = false;

    const { result } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    expect(result.current).toBeNull();
    expect(s.transport.createCheckout).not.toHaveBeenCalled();
  });

  it("does not restore invalidated session dependencies", () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentDependencies(
        ACCOUNT_A,
        s.transport
      )
    );

    const previous = result.current!;

    s.guard.invalidate();
    s.auth.paymentReady = false;

    rerender();

    expect(result.current).toBeNull();
    expect(previous.isAccountCurrent(ACCOUNT_A)).toBe(false);

    s.auth.paymentReady = true;

    rerender();

    expect(result.current).toBeNull();
    expect(previous.canStartPayment(ACCOUNT_A)).toBe(false);
  });

  it("keeps missing transport disabled after readiness recovery", () => {
    const s = setup();

    s.auth.paymentReady = false;

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentDependencies(ACCOUNT_A)
    );

    expect(result.current).toBeNull();

    s.auth.paymentReady = true;

    rerender();

    expect(result.current).toBeNull();
  });
});

describe("Strict Mode dependency lifecycle", () => {
  it("creates stable dependencies without initiating payment", () => {
    const s = setup();

    const { result, rerender } = renderHook(
      () =>
        useOnboardingPaymentDependencies(
          ACCOUNT_A,
          s.transport
        ),
      { wrapper: StrictMode }
    );

    expect(result.current).not.toBeNull();

    const previous = result.current;

    rerender();
    rerender();

    expect(result.current).toBe(previous);

    expect(
      result.current!.canStartPayment(ACCOUNT_A)
    ).toBe(true);

    expect(s.transport.createCheckout).not.toHaveBeenCalled();
    expect(s.transport.verifyPayment).not.toHaveBeenCalled();
  });

  it("recovers pending authentication in Strict Mode", () => {
    const s = setup();

    s.auth.paymentReady = false;
    s.readiness.mockReturnValue(false);

    const { result, rerender } = renderHook(
      () =>
        useOnboardingPaymentDependencies(
          ACCOUNT_A,
          s.transport
        ),
      { wrapper: StrictMode }
    );

    expect(result.current).toBeNull();

    s.auth.paymentReady = true;
    s.readiness.mockReturnValue(true);

    rerender();

    expect(result.current).not.toBeNull();

    const previous = result.current;

    rerender();

    expect(result.current).toBe(previous);
    expect(s.transport.createCheckout).not.toHaveBeenCalled();
  });

  it("preserves continuity during Strict Mode revalidation", () => {
    const s = setup();

    const { result, rerender } = renderHook(
      () =>
        useOnboardingPaymentDependencies(
          ACCOUNT_A,
          s.transport
        ),
      { wrapper: StrictMode }
    );

    const previous = result.current!;

    s.auth.paymentReady = false;
    s.readiness.mockReturnValue(false);

    rerender();

    expect(result.current).toBe(previous);
    expect(previous.isAccountCurrent(ACCOUNT_A)).toBe(true);
    expect(previous.canStartPayment(ACCOUNT_A)).toBe(false);

    s.auth.paymentReady = true;
    s.readiness.mockReturnValue(true);

    rerender();

    expect(result.current).toBe(previous);
    expect(previous.canStartPayment(ACCOUNT_A)).toBe(true);
  });

  it("rejects invalidated authorization in Strict Mode", () => {
    const s = setup();

    const { result, rerender } = renderHook(
      () =>
        useOnboardingPaymentDependencies(
          ACCOUNT_A,
          s.transport
        ),
      { wrapper: StrictMode }
    );

    const previous = result.current!;

    s.guard.invalidate();
    s.auth.paymentReady = false;

    rerender();

    expect(result.current).toBeNull();
    expect(previous.isAccountCurrent(ACCOUNT_A)).toBe(false);
    expect(previous.canStartPayment(ACCOUNT_A)).toBe(false);

    s.auth.paymentReady = true;

    rerender();

    expect(result.current).toBeNull();

    expect(s.transport.createCheckout).not.toHaveBeenCalled();
    expect(s.transport.verifyPayment).not.toHaveBeenCalled();
  });
});
