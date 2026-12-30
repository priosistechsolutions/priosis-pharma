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

import {
  reconcileOnboardingPayment,
} from "./billingService";

const ACCOUNT_ID =
  "11111111-1111-4111-8111-111111111111";

const INTENT_ID =
  "22222222-2222-4222-8222-222222222222";

const OTHER_ID =
  "33333333-3333-4333-8333-333333333333";

const ATTEMPT_ID =
  "44444444-4444-4444-8444-444444444444";

const input = {
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
};

const response = {
  ...input,
  outcome: "settled",
  paymentRecorded: true,
  checkoutAuthorized: false,
  activationAuthorized: false,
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

function session(
  accountId = ACCOUNT_ID,
  token = fixtureToken(accountId)
) {
  return {
    data: {
      session: {
        access_token: token,
        user: { id: accountId },
      },
    },
    error: null,
  };
}

function respond(payload: unknown, status = 200) {
  mockFetch.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  });
}

function reconcile() {
  return reconcileOnboardingPayment(
    input,
    ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID)
  );
}

beforeEach(() => {
  sessionGuard.invalidate();
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mockFetch);

  mocks.getSession.mockResolvedValue(session());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Authenticated payment reconciliation service", () => {
  it("submits the exact authenticated request", async () => {
    respond(response);

    expect(await reconcile()).toEqual(response);

    expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
      "/api/billing",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fixtureToken()}`,
        },
        body: expect.any(String),
      }
    );

    expect(
      JSON.parse(mockFetch.mock.calls[0][1].body)
    ).toStrictEqual({
      ...input,
      action: "reconcile_onboarding_payment",
    });

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["capture_not_confirmed", false],
    ["settled", true],
    ["existing", true],
  ])(
    "accepts safe outcome %s",
    async (outcome, paymentRecorded) => {
      const payload = {
        ...response,
        outcome,
        paymentRecorded,
      };

      respond(payload);

      expect(await reconcile()).toEqual(payload);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    { intentId: "invalid" },
    { attemptId: "invalid" },
    { attemptId: undefined },
    { userId: OTHER_ID },
    { amountInPaise: 1 },
    { providerPaymentId: "pay_Fixture123" },
    { providerSignature: "a".repeat(64) },
    { activationAuthorized: true },
    { action: "create_onboarding_checkout" },
    { action: "reconcile_onboarding_payment" },
  ])("rejects unsafe input %#", async patch => {
    await expect(
      reconcileOnboardingPayment(
        { ...input, ...patch } as unknown as Parameters<
          typeof reconcileOnboardingPayment
        >[0],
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
        reconcileOnboardingPayment(input, accountId, fixtureAuthorization(ACCOUNT_ID))
      ).rejects.toThrow();

      expect(mocks.getSession).not.toHaveBeenCalled();
      expect(mockFetch).not.toHaveBeenCalled();
    }
  );

  it("rejects a different authenticated account", async () => {
    mocks.getSession.mockResolvedValue(
      session(OTHER_ID)
    );

    await expect(reconcile())
      .rejects.toThrow(/account has changed/i);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects missing authentication", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(reconcile()).rejects.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects session lookup failure", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: new Error("Offline fixture"),
    });

    await expect(reconcile()).rejects.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    { intentId: OTHER_ID },
    { attemptId: OTHER_ID },
    { intentId: "invalid" },
    { attemptId: "invalid" },
    { checkoutAuthorized: true },
    { activationAuthorized: true },
    { paymentRecorded: false },
    { outcome: "activated" },
    { outcome: "capture_not_confirmed" },
    { providerPaymentId: "pay_Fixture123" },
    { keySecret: "private-fixture" },
    { pharmacyId: OTHER_ID },
  ])("rejects unsafe response %#", async patch => {
    respond({
      ...response,
      ...patch,
    });

    await expect(reconcile())
      .rejects.toThrow(
        /payment reconciliation could not be verified/i
      );

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403, 404, 409, 429, 503])(
    "rejects HTTP failure %s without retry",
    async status => {
      respond({
        error: "Reconciliation unavailable.",
      }, status);

      await expect(reconcile())
        .rejects.toThrow("Reconciliation unavailable.");

      expect(mockFetch).toHaveBeenCalledTimes(1);
    }
  );

  it("rejects malformed JSON", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("Invalid JSON");
      },
    });

    await expect(reconcile()).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("does not retry uncertain network failures", async () => {
    mockFetch.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    await expect(reconcile()).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a response after account switching", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(session(OTHER_ID));

    respond(response);

    await expect(reconcile())
      .rejects.toThrow(/account has changed/i);

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a response after logout", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce({
        data: { session: null },
        error: null,
      });

    respond(response);

    await expect(reconcile())
      .rejects.toThrow(/authenticated session/i);

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects failed session revalidation", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce({
        data: { session: null },
        error: new Error("Session unavailable"),
      });

    respond(response);

    await expect(reconcile()).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("accepts a refreshed token for the same account", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(
        session(ACCOUNT_ID, fixtureToken(ACCOUNT_ID, 200))
      );

    respond(response);

    expect(await reconcile()).toEqual(response);
    expect(mocks.getSession).toHaveBeenCalledTimes(2);
  });

  it("rejects stale HTTP errors after account switching", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(session(OTHER_ID));

    respond({
      error: "Previous account error.",
    }, 409);

    await expect(reconcile())
      .rejects.toThrow(/account has changed/i);
  });

  it("does not reuse a previous reconciliation response", async () => {
    respond({
      ...response,
      outcome: "capture_not_confirmed",
      paymentRecorded: false,
    });

    respond(response);

    expect((await reconcile()).paymentRecorded)
      .toBe(false);

    expect((await reconcile()).paymentRecorded)
      .toBe(true);

    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
