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

import { verifyOnboardingPayment } from "./billingService";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const input = {
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  providerPaymentId: "pay_OfflineFixture123",
  providerSignature: "a".repeat(64),
};

const settlement = {
  outcome: "settled",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  paymentRecorded: true,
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

function respond(payload: unknown, status = 200) {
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

describe("Authenticated onboarding payment verification service", () => {
  it("submits the exact verification request", async () => {
    respond(settlement);

    expect(
      await verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).toEqual(settlement);

    expect(mockFetch).toHaveBeenCalledTimes(1);

    expect(mockFetch).toHaveBeenCalledWith(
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

    const requestBody = mockFetch.mock.calls[0][1].body;

    expect(JSON.parse(requestBody)).toStrictEqual({
      action: "verify_onboarding_payment",
      ...input,
    });
  });

  it("accepts an existing verified settlement", async () => {
    const existing = {
      ...settlement,
      outcome: "existing",
    };

    respond(existing);

    expect(
      await verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).toEqual(existing);

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { intentId: "invalid" },
    { attemptId: "invalid" },
    { providerPaymentId: "invalid" },
    { providerPaymentId: "" },
    { providerSignature: "" },
    { providerSignature: "a".repeat(63) },
    { providerSignature: "a".repeat(65) },
    { providerSignature: "z".repeat(64) },
    { paymentRecorded: true },
    { pharmacyActivated: true },
  ])("rejects invalid verification input %#", async patch => {
    await expect(
      verifyOnboardingPayment(
        { ...input, ...patch },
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
        verifyOnboardingPayment(input, accountId, fixtureAuthorization(ACCOUNT_ID))
      ).rejects.toThrow();

      expect(mockFetch).not.toHaveBeenCalled();
    }
  );

  it("rejects a changed authenticated account", async () => {
    await expect(
      verifyOnboardingPayment(input, OTHER_ID, fixtureAuthorization(OTHER_ID))
    ).rejects.toThrow(/account has changed/i);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects missing authentication", async () => {
    mocks.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });

    await expect(
      verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects session lookup failure", async () => {
    mocks.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: new Error("Offline fixture"),
    });

    await expect(
      verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    { intentId: OTHER_ID },
    { attemptId: OTHER_ID },
    { paymentRecorded: false },
    { outcome: "activated" },
    { outcome: "failed" },
    { pharmacyActivated: true },
    { subscriptionActivated: true },
    { providerSignature: "a".repeat(64) },
  ])("rejects invalid settlement response %#", async patch => {
    respond({
      ...settlement,
      ...patch,
    });

    await expect(
      verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow(/verify the payment response/i);

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403, 404, 409, 429, 503])(
    "rejects HTTP failure %s without retry",
    async status => {
      respond({
        error: "Verification unavailable.",
      }, status);

      await expect(
        verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
      ).rejects.toThrow("Verification unavailable.");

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

    await expect(
      verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow();

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("does not retry an uncertain network failure", async () => {
    mockFetch.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    await expect(
      verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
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
        json: async () => settlement,
      };
    });

    await expect(
      verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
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
        json: async () => settlement,
      };
    });

    await expect(
      verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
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
        json: async () => settlement,
      };
    });

    await expect(
      verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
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
        json: async () => settlement,
      };
    });

    expect(
      await verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).toEqual(settlement);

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
      verifyOnboardingPayment(input, ACCOUNT_ID, fixtureAuthorization(ACCOUNT_ID))
    ).rejects.toThrow(/account has changed/i);

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
