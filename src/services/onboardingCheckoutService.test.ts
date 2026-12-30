import { createPaymentSessionGuard } from "@/lib/paymentSessionGuard";
import {
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
}));

vi.mock("@/services/supabaseClient", () => ({
  requireSupabaseClient: () => ({
    auth: {
      getSession: mocks.getSession,
    },
  }),
}));

import { createOnboardingCheckout } from "./billingService";
import type { OnboardingPriceConsent } from "@/lib/onboardingPriceConsent";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const consent: OnboardingPriceConsent = {
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly",
  currency: "INR",
  acceptedAmountInPaise: 176882,
};

const order = {
  outcome: "order_created",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  checkout: {
    provider: "razorpay",
    gatewayMode: "test",
    providerOrderId: "order_OfflineFixture123",
    keyId: "rzp_test_OfflineFixture123",
    amountInPaise: 176882,
    currency: "INR",
  },
};


const SESSION_FIXTURE_ID =
  "99999999-9999-4999-8999-999999999999";

const sessionGuard = createPaymentSessionGuard();

function fixtureAuthorization(accountId = ACCOUNT_ID) {
  sessionGuard.authorize(accountId, SESSION_FIXTURE_ID);

  const authorization = sessionGuard.capture(accountId);

  if (!authorization) {
    throw new Error("Missing offline authorization fixture.");
  }

  return authorization;
}

function fixtureToken(accountId = ACCOUNT_ID, issuedAt = 100) {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

  return [
    encode({ alg: "HS256" }),
    encode({
      sub: accountId,
      session_id: SESSION_FIXTURE_ID,
      iat: issuedAt,
    }),
    "offline_fixture",
  ].join(".");
}

const mockFetch = vi.fn();

function respond(payload: unknown, status = 201) {
  mockFetch.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  });
}

beforeEach(() => {
  sessionGuard.invalidate();
  vi.resetAllMocks();

  vi.stubGlobal("fetch", mockFetch);

  mocks.getSession.mockResolvedValue({
    data: {
      session: {
        access_token: fixtureToken(),
        user: { id: ACCOUNT_ID },
      },
    },
    error: null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Authenticated onboarding checkout service", () => {
  it("submits the exact accepted membership price", async () => {
    respond(order);

    expect(
      await createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).toEqual(order);

    expect(mockFetch).toHaveBeenCalledTimes(1);

    expect(mockFetch).toHaveBeenCalledWith(
      "/api/billing",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fixtureToken()}`,
        },
        body: JSON.stringify({
          action: "create_onboarding_checkout",
          ...consent,
        }),
      }
    );
  });

  it.each([
    { intentId: "invalid" },
    { planId: "invalid" },
    { billingCycle: "weekly" },
    { currency: "USD" },
    { acceptedAmountInPaise: 0 },
    { acceptedAmountInPaise: -1 },
    { acceptedAmountInPaise: 1.5 },
    { paymentRecorded: true },
  ])("rejects invalid consent %#", async patch => {
    await expect(
      createOnboardingCheckout(
        { ...consent, ...patch } as OnboardingPriceConsent,
        ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID)
      )
    ).rejects.toThrow();

    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(["", "invalid"])(
    "rejects invalid account %s",
    async accountId => {
      await expect(
        createOnboardingCheckout(consent, accountId, fixtureAuthorization(ACCOUNT_ID))
      ).rejects.toThrow();

      expect(mockFetch).not.toHaveBeenCalled();
    }
  );

  it("rejects a changed authenticated account", async () => {
    await expect(
      createOnboardingCheckout(consent, PLAN_ID, fixtureAuthorization(PLAN_ID))
    ).rejects.toThrow(/account has changed/i);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects missing authentication", async () => {
    mocks.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects session lookup failure", async () => {
    mocks.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: new Error("Offline fixture"),
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects mismatched intent identity", async () => {
    respond({
      ...order,
      intentId: PLAN_ID,
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow(/verify the checkout response/i);
  });

  it.each([
    { amountInPaise: 176883 },
    { currency: "USD" },
    { gatewayMode: "live" },
    { keyId: "rzp_live_OfflineFixture" },
    { providerOrderId: "invalid" },
    { provider: "unknown" },
    { keySecret: "unexpected-fixture-secret" },
  ])("rejects invalid checkout response %#", async patch => {
    respond({
      ...order,
      checkout: {
        ...order.checkout,
        ...patch,
      },
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow(/verify the checkout response/i);
  });

  it.each([401, 403, 409, 429, 503])(
    "rejects HTTP failure %s without retry",
    async status => {
      respond({ error: "Checkout unavailable." }, status);

      await expect(
        createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
      ).rejects.toThrow("Checkout unavailable.");

      expect(mockFetch).toHaveBeenCalledTimes(1);
    }
  );

  it("rejects unexpected activation fields", async () => {
    respond({
      ...order,
      pharmacyActivated: true,
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow();
  });

  it("rejects malformed JSON without retry", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => {
        throw new Error("Invalid JSON");
      },
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow();

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("does not retry an uncertain network failure", async () => {
    mockFetch.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow();

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});


describe("Response-stage account protection", () => {
  it("rejects a response after the account changes", async () => {
    mockFetch.mockImplementationOnce(async () => {
      mocks.getSession.mockResolvedValue({
        data: {
          session: {
            access_token: fixtureToken(INTENT_ID),
            user: { id: INTENT_ID },
          },
        },
        error: null,
      });

      return {
        ok: true,
        status: 200,
        json: async () => order,
      };
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow(/account has changed/i);

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a response after logout", async () => {
    mockFetch.mockImplementationOnce(async () => {
      mocks.getSession.mockResolvedValue({
        data: { session: null },
        error: null,
      });

      return {
        ok: true,
        status: 200,
        json: async () => order,
      };
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow(/authenticated session/i);

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a response if session revalidation fails", async () => {
    mockFetch.mockImplementationOnce(async () => {
      mocks.getSession.mockResolvedValue({
        data: { session: null },
        error: new Error("Offline session failure"),
      });

      return {
        ok: true,
        status: 200,
        json: async () => order,
      };
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow();

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("accepts a refreshed token for the same account", async () => {
    mockFetch.mockImplementationOnce(async () => {
      mocks.getSession.mockResolvedValue({
        data: {
          session: {
            access_token: fixtureToken(ACCOUNT_ID, 200),
            user: { id: ACCOUNT_ID },
          },
        },
        error: null,
      });

      return {
        ok: true,
        status: 200,
        json: async () => order,
      };
    });

    expect(
      await createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).toEqual(order);

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects stale HTTP errors from another account", async () => {
    mockFetch.mockImplementationOnce(async () => {
      mocks.getSession.mockResolvedValue({
        data: {
          session: {
            access_token: fixtureToken(INTENT_ID),
            user: { id: INTENT_ID },
          },
        },
        error: null,
      });

      return {
        ok: false,
        status: 409,
        json: async () => ({
          error: "Previous account request failed.",
        }),
      };
    });

    await expect(
      createOnboardingCheckout(consent, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow(/account has changed/i);

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
