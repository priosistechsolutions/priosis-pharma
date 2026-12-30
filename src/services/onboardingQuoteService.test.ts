import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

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

import { getOnboardingQuote } from "./billingService";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";

const quote = {
  intentId: INTENT_ID,
  pricing: {
    planId: PLAN_ID,
    planCode: "starter",
    planName: "Starter",
    billingCycle: "monthly",
    currency: "INR",
    taxEnabled: true,
    taxRatePercent: 18,
    subtotalAmount: 1499,
    discountAmount: 0,
    taxableAmount: 1499,
    taxAmount: 269.82,
    totalAmount: 1768.82,
    amountInPaise: 176882,
  },
};

const mockFetch = vi.fn();

function respond(payload: unknown, status = 200) {
  mockFetch.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mockFetch);

  mocks.getSession.mockResolvedValue({
    data: {
      session: {
        access_token: "offline-fixture-token",
        user: { id: ACCOUNT_ID },
      },
    },
    error: null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Authenticated onboarding quote service", () => {
  it("returns authoritative membership pricing", async () => {
    respond(quote);

    expect(
      await getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).toEqual(quote);

    expect(mockFetch).toHaveBeenCalledTimes(1);

    expect(mockFetch).toHaveBeenCalledWith(
      `/api/billing?action=onboarding_quote&intentId=${INTENT_ID}`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer offline-fixture-token",
        },
        body: undefined,
      }
    );
  });

  it.each(["", "invalid", "123"])(
    "rejects invalid intent %s",
    async intentId => {
      await expect(
        getOnboardingQuote(intentId, ACCOUNT_ID)
      ).rejects.toThrow();

      expect(mocks.getSession).not.toHaveBeenCalled();
      expect(mockFetch).not.toHaveBeenCalled();
    }
  );

  it.each(["", "invalid", "123"])(
    "rejects invalid account %s",
    async accountId => {
      await expect(
        getOnboardingQuote(INTENT_ID, accountId)
      ).rejects.toThrow();

      expect(mockFetch).not.toHaveBeenCalled();
    }
  );

  it("rejects a changed authenticated account", async () => {
    await expect(
      getOnboardingQuote(INTENT_ID, PLAN_ID)
    ).rejects.toThrow(/account has changed/i);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects missing authentication", async () => {
    mocks.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).rejects.toThrow();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects session lookup failure", async () => {
    mocks.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: new Error("Offline fixture"),
    });

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).rejects.toThrow();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects mismatched intent identity", async () => {
    respond({
      ...quote,
      intentId: PLAN_ID,
    });

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).rejects.toThrow(/verify membership pricing/i);
  });

  it.each([
    { currency: "USD" },
    { amountInPaise: 1 },
    { totalAmount: 1 },
    { taxAmount: 0 },
    { subtotalAmount: -1 },
    { planId: "invalid" },
    { billingCycle: "weekly" },
    { gatewayMode: "live" },
  ])("rejects invalid pricing", async patch => {
    respond({
      ...quote,
      pricing: {
        ...quote.pricing,
        ...patch,
      },
    });

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).rejects.toThrow(/verify membership pricing/i);
  });

  it.each([401, 403, 404, 409, 429, 503])(
    "rejects HTTP failure %s",
    async status => {
      respond({ error: "Quote unavailable." }, status);

      await expect(
        getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
      ).rejects.toThrow("Quote unavailable.");

      expect(mockFetch).toHaveBeenCalledTimes(1);
    }
  );

  it("rejects unexpected response fields", async () => {
    respond({
      ...quote,
      paymentRecorded: true,
    });

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).rejects.toThrow();
  });

  it("rejects malformed JSON", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("Invalid JSON");
      },
    });

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).rejects.toThrow();
  });

  it("does not automatically retry network failures", async () => {
    mockFetch.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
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
            access_token: "other-account-fixture-token",
            user: { id: INTENT_ID },
          },
        },
        error: null,
      });

      return {
        ok: true,
        status: 200,
        json: async () => quote,
      };
    });

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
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
        json: async () => quote,
      };
    });

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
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
        json: async () => quote,
      };
    });

    await expect(
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).rejects.toThrow();

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("accepts a refreshed token for the same account", async () => {
    mockFetch.mockImplementationOnce(async () => {
      mocks.getSession.mockResolvedValue({
        data: {
          session: {
            access_token: "refreshed-fixture-token",
            user: { id: ACCOUNT_ID },
          },
        },
        error: null,
      });

      return {
        ok: true,
        status: 200,
        json: async () => quote,
      };
    });

    expect(
      await getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).toEqual(quote);

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects stale HTTP errors from another account", async () => {
    mockFetch.mockImplementationOnce(async () => {
      mocks.getSession.mockResolvedValue({
        data: {
          session: {
            access_token: "other-account-fixture-token",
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
      getOnboardingQuote(INTENT_ID, ACCOUNT_ID)
    ).rejects.toThrow(/account has changed/i);

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
