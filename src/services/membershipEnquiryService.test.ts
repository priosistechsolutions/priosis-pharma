import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@/services/supabaseClient", () => ({
  requireSupabaseClient: () => ({
    auth: {
      getSession: mocks.getSession,
    },
  }),
}));

import { createMembershipEnquiry } from "./billingService";

const ACCOUNT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER_ACCOUNT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ENQUIRY_ID = "55555555-5555-4555-8555-555555555555";
const SESSION_ID = "66666666-6666-4666-8666-666666666666";

const response = {
  created: true,
  intentId: INTENT_ID,
  enquiryId: ENQUIRY_ID,
  status: "pending",
  amountInPaise: 149900,
  currency: "INR",
  expiresAt: "2099-01-01T12:00:00Z",
};

function session(accountId = ACCOUNT_ID) {
  return {
    data: {
      session: {
        access_token: "test-access-token",
        user: { id: accountId },
      },
    },
    error: null,
  };
}

function mockResponse(payload: unknown, status = 201) {
  mocks.fetch.mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  });
}

function submit() {
  return createMembershipEnquiry(
    INTENT_ID,
    149900,
    ACCOUNT_ID
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.getSession.mockResolvedValue(session());
  mockResponse(response);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Membership enquiry frontend service", () => {
  it("submits an authenticated enquiry", async () => {
    expect(await submit()).toEqual(response);

    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/billing",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-access-token",
        },
        body: JSON.stringify({
          action: "create_membership_enquiry",
          intentId: INTENT_ID,
          expectedAmountInPaise: 149900,
        }),
      }
    );
  });

  it.each(["pending", "under_review", "approved"])(
    "accepts existing enquiry status %s",
    async status => {
      mockResponse({
        ...response,
        created: false,
        status,
      }, 200);

      const result = await submit();

      expect(result.created).toBe(false);
      expect(result.status).toBe(status);
    }
  );

  it.each([
    ["invalid", 149900, ACCOUNT_ID],
    [INTENT_ID, 0, ACCOUNT_ID],
    [INTENT_ID, -1, ACCOUNT_ID],
    [INTENT_ID, 1.5, ACCOUNT_ID],
    [INTENT_ID, Infinity, ACCOUNT_ID],
    [INTENT_ID, 10000000000, ACCOUNT_ID],
    [INTENT_ID, 149900, "invalid"],
  ] as const)(
    "rejects invalid request arguments",
    async (intentId, amount, accountId) => {
      await expect(
        createMembershipEnquiry(intentId, amount, accountId)
      ).rejects.toThrow("Invalid membership enquiry request.");

      expect(mocks.getSession).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  );

  it("rejects missing authenticated session", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(submit()).rejects.toThrow();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects a different authenticated account", async () => {
    mocks.getSession.mockResolvedValue(
      session(OTHER_ACCOUNT)
    );

    await expect(submit()).rejects.toThrow();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects account switching during submission", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(session(OTHER_ACCOUNT));

    await expect(submit()).rejects.toThrow();

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects sign-out during submission", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce({
        data: { session: null },
        error: null,
      });

    await expect(submit()).rejects.toThrow();
  });

  it("rejects stale session authorization", async () => {
    await expect(
      createMembershipEnquiry(
        INTENT_ID,
        149900,
        ACCOUNT_ID,
        {
          accountId: ACCOUNT_ID,
          sessionId: SESSION_ID,
          isCurrent: () => false,
        }
      )
    ).rejects.toThrow();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects an invalid session-bound token", async () => {
    await expect(
      createMembershipEnquiry(
        INTENT_ID,
        149900,
        ACCOUNT_ID,
        {
          accountId: ACCOUNT_ID,
          sessionId: SESSION_ID,
          isCurrent: () => true,
        }
      )
    ).rejects.toThrow();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    { intentId: OTHER_ACCOUNT },
    { enquiryId: "invalid" },
    { amountInPaise: 100 },
    { currency: "USD" },
    { status: "paid" },
    { status: "approved" },
    { status: "under_review" },
    { created: "true" },
    { expiresAt: "invalid" },
    { expiresAt: "2020-01-01T00:00:00Z" },
    { paymentVerified: true },
    { subscriptionActive: true },
  ])("rejects invalid response %j", async extra => {
    mockResponse({
      ...response,
      ...extra,
    });

    await expect(submit()).rejects.toThrow(
      "Membership enquiry could not be verified."
    );
  });

  it.each(["expired", "rejected", "cancelled"])(
    "rejects inactive existing enquiry %s",
    async status => {
      mockResponse({
        ...response,
        created: false,
        status,
      }, 200);

      await expect(submit()).rejects.toThrow();
    }
  );

  it.each([400, 401, 403, 404, 409, 429, 503])(
    "rejects API failure HTTP %s",
    async status => {
      mockResponse({
        error: "Membership enquiry unavailable.",
      }, status);

      await expect(submit()).rejects.toThrow(
        "Membership enquiry unavailable."
      );

      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    }
  );

  it("does not retry automatically after network failure", async () => {
    mocks.fetch.mockRejectedValue(
      new Error("Network unavailable")
    );

    await expect(submit()).rejects.toThrow();

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
});