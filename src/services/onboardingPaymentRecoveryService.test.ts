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
  getOnboardingPaymentRecovery,
} from "./billingService";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const response = {
  intentId: INTENT_ID,
  attempt: {
    id: ATTEMPT_ID,
    status: "pending",
  },
  source: "database",
  checkoutAuthorized: false,
  activationAuthorized: false,
};

const mockFetch = vi.fn();

function session(
  accountId = ACCOUNT_ID,
  token = "offline-fixture-token"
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

function recover() {
  return getOnboardingPaymentRecovery(
    INTENT_ID,
    ACCOUNT_ID
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mockFetch);

  mocks.getSession.mockResolvedValue(session());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Authenticated payment recovery service", () => {
  it("sends an exact read-only recovery request", async () => {
    respond(response);

    expect(await recover()).toEqual(response);

    expect(mockFetch).toHaveBeenCalledTimes(1);

    expect(mockFetch).toHaveBeenCalledWith(
      `/api/billing?action=onboarding_payment_status&intentId=${INTENT_ID}`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer offline-fixture-token",
        },
        body: undefined,
      }
    );

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
  });

  it.each(["", "invalid"])(
    "rejects invalid intent %s",
    async intentId => {
      await expect(
        getOnboardingPaymentRecovery(intentId, ACCOUNT_ID)
      ).rejects.toThrow();

      expect(mocks.getSession).not.toHaveBeenCalled();
      expect(mockFetch).not.toHaveBeenCalled();
    }
  );

  it.each(["", "invalid"])(
    "rejects invalid account %s",
    async accountId => {
      await expect(
        getOnboardingPaymentRecovery(INTENT_ID, accountId)
      ).rejects.toThrow();

      expect(mocks.getSession).not.toHaveBeenCalled();
      expect(mockFetch).not.toHaveBeenCalled();
    }
  );

  it("rejects a different authenticated account", async () => {
    mocks.getSession.mockResolvedValue(session(OTHER_ID));

    await expect(recover())
      .rejects.toThrow(/account has changed/i);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects missing authentication", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(recover()).rejects.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects session lookup errors", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: new Error("Offline fixture"),
    });

    await expect(recover()).rejects.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ])("returns stored status %s safely", async status => {
    const payload = {
      ...response,
      attempt: {
        ...response.attempt,
        status,
      },
    };

    respond(payload);

    const result = await recover();

    expect(result).toEqual(payload);
    expect(result.checkoutAuthorized).toBe(false);
    expect(result.activationAuthorized).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("accepts an absent payment attempt", async () => {
    respond({
      ...response,
      attempt: null,
    });

    expect(await recover()).toEqual({
      ...response,
      attempt: null,
    });
  });

  it.each([
    { intentId: OTHER_ID },
    { intentId: "invalid" },
    { checkoutAuthorized: true },
    { activationAuthorized: true },
    { source: "gateway" },
    { providerSecret: "fixture" },
    {
      attempt: {
        ...response.attempt,
        status: "unknown",
      },
    },
    {
      attempt: {
        ...response.attempt,
        providerSignature: "fixture",
      },
    },
  ])("rejects unsafe recovery response %j", async patch => {
    respond({
      ...response,
      ...patch,
    });

    await expect(recover())
      .rejects.toThrow(/payment status could not be verified/i);
  });

  it.each([401, 403, 404, 429, 503])(
    "rejects HTTP failure %s without retry",
    async status => {
      respond({
        error: "Payment status unavailable.",
      }, status);

      await expect(recover()).rejects.toThrow();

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

    await expect(recover()).rejects.toThrow();
  });

  it("does not retry network failures", async () => {
    mockFetch.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    await expect(recover()).rejects.toThrow();

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a response after account switching", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(session(OTHER_ID));

    respond(response);

    await expect(recover())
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

    await expect(recover())
      .rejects.toThrow(/authenticated session/i);

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects failed response-stage session validation", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce({
        data: { session: null },
        error: new Error("Session unavailable"),
      });

    respond(response);

    await expect(recover()).rejects.toThrow();
  });

  it("accepts a refreshed token for the same account", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(
        session(ACCOUNT_ID, "refreshed-fixture-token")
      );

    respond(response);

    expect(await recover()).toEqual(response);

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
  });

  it("rejects stale HTTP errors after account switching", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(session(OTHER_ID));

    respond({
      error: "Previous account error.",
    }, 409);

    await expect(recover())
      .rejects.toThrow(/account has changed/i);
  });

  it("does not reuse a previous recovery response", async () => {
    respond(response);

    respond({
      ...response,
      attempt: {
        ...response.attempt,
        status: "captured",
      },
    });

    expect((await recover()).attempt?.status)
      .toBe("pending");

    const latest = await recover();

    expect(latest.attempt?.status).toBe("captured");
    expect(latest.activationAuthorized).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
