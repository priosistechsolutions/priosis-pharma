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

import {
  getMasterMembershipEnquiries,
  type MasterMembershipEnquiryFilters,
} from "./billingService";

const ACCOUNT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER_ACCOUNT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SESSION_ID = "66666666-6666-4666-8666-666666666666";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";

const row = {
  enquiryId: "11111111-1111-4111-8111-111111111111",
  intentId: "22222222-2222-4222-8222-222222222222",
  pharmacyName: "Demo Pharmacy",
  pharmacyType: "retail",
  requestedSlug: "demo-pharmacy",
  planId: PLAN_ID,
  currentPlanName: "Starter",
  billingCycle: "monthly",
  amountInPaise: 149900,
  currency: "INR",
  status: "pending",
  effectiveStatus: "pending",
  createdAt: "2027-01-01T00:00:00Z",
  updatedAt: "2027-01-01T00:00:00Z",
  expiresAt: "2027-01-02T00:00:00Z",
  reviewedAt: null,
};

const response = {
  enquiries: [row],
  counts: {
    total: 1,
    pending: 1,
    under_review: 0,
    approved: 0,
    rejected: 0,
    expired: 0,
    cancelled: 0,
  },
  pagination: {
    page: 1,
    pageSize: 25,
    total: 1,
  },
  asOf: "2027-01-01T01:00:00Z",
};

function session(
  accountId = ACCOUNT_ID,
  token = "test-access-token"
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

function mockResponse(payload: unknown, status = 200) {
  mocks.fetch.mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  });
}

function list(
  filters: MasterMembershipEnquiryFilters = {}
) {
  return getMasterMembershipEnquiries(
    filters,
    ACCOUNT_ID
  );
}

function encodeBase64Url(value: unknown): string {
  return btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function mockToken(sessionId = SESSION_ID) {
  return [
    encodeBase64Url({ alg: "HS256", typ: "JWT" }),
    encodeBase64Url({
      sub: ACCOUNT_ID,
      session_id: sessionId,
    }),
    "offline_fixture",
  ].join(".");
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

describe("Master membership enquiry frontend service", () => {
  it("loads an authenticated read-only listing", async () => {
    expect(await list()).toEqual(response);

    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/billing?action=master_membership_enquiries&page=1&pageSize=25&status=all",
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-access-token",
        },
        body: undefined,
      }
    );
  });

  it("encodes search and filter parameters", async () => {
    await list({
      status: "pending",
      planId: PLAN_ID,
      search: " Demo & Pharmacy ",
      createdFrom: "2026-12-31T00:00:00Z",
      createdTo: "2027-01-02T00:00:00Z",
    });

    const url = new URL(
      mocks.fetch.mock.calls[0][0],
      "https://example.test"
    );

    expect(url.searchParams.get("search"))
      .toBe("Demo & Pharmacy");

    expect(url.searchParams.get("status"))
      .toBe("pending");

    expect(url.searchParams.get("planId"))
      .toBe(PLAN_ID);

    expect(url.searchParams.get("createdFrom"))
      .toBe("2026-12-31T00:00:00Z");

    expect(url.searchParams.get("createdTo"))
      .toBe("2027-01-02T00:00:00Z");

    expect(url.searchParams.has("actorId")).toBe(false);
    expect(url.searchParams.has("userId")).toBe(false);
  });

  it("accepts an empty paginated result", async () => {
    const empty = {
      ...response,
      enquiries: [],
      pagination: {
        page: 2,
        pageSize: 10,
        total: 1,
      },
    };

    mockResponse(empty);

    expect(await list({
      page: 2,
      pageSize: 10,
    })).toEqual(empty);
  });

  it.each([
    { page: 0 },
    { page: -1 },
    { page: 1001 },
    { page: 1.5 },
    { page: Infinity },
    { pageSize: 500 },
    { status: "unknown" },
    { planId: "invalid" },
    { search: "a".repeat(101) },
    { search: "hello\nworld" },
    {
      createdFrom: "2027-02-01T00:00:00Z",
      createdTo: "2027-01-01T00:00:00Z",
    },
  ])("rejects invalid filters %j", async filters => {
    await expect(
      list(filters as MasterMembershipEnquiryFilters)
    ).rejects.toThrow();

    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects an invalid administrator account", async () => {
    await expect(
      getMasterMembershipEnquiries({}, "invalid")
    ).rejects.toThrow();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects a missing authenticated session", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(list()).rejects.toThrow();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects a different account", async () => {
    mocks.getSession.mockResolvedValue(
      session(OTHER_ACCOUNT)
    );

    await expect(list()).rejects.toThrow();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects account switching during listing", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(session(OTHER_ACCOUNT));

    await expect(list()).rejects.toThrow();

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects sign-out during listing", async () => {
    mocks.getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce({
        data: { session: null },
        error: null,
      });

    await expect(list()).rejects.toThrow();
  });

  it("rejects stale session authorization", async () => {
    await expect(
      getMasterMembershipEnquiries({}, ACCOUNT_ID, {
        accountId: ACCOUNT_ID,
        sessionId: SESSION_ID,
        isCurrent: () => false,
      })
    ).rejects.toThrow();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("accepts matching session-bound authorization", async () => {
    mocks.getSession.mockResolvedValue(
      session(ACCOUNT_ID, mockToken())
    );

    expect(await getMasterMembershipEnquiries(
      {},
      ACCOUNT_ID,
      {
        accountId: ACCOUNT_ID,
        sessionId: SESSION_ID,
        isCurrent: () => true,
      }
    )).toEqual(response);
  });

  it("rejects a mismatched session token", async () => {
    mocks.getSession.mockResolvedValue(
      session(
        ACCOUNT_ID,
        mockToken(OTHER_ACCOUNT)
      )
    );

    await expect(
      getMasterMembershipEnquiries({}, ACCOUNT_ID, {
        accountId: ACCOUNT_ID,
        sessionId: SESSION_ID,
        isCurrent: () => true,
      })
    ).rejects.toThrow();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects same-account session replacement", async () => {
    mocks.getSession
      .mockResolvedValueOnce(
        session(ACCOUNT_ID, mockToken())
      )
      .mockResolvedValueOnce(
        session(
          ACCOUNT_ID,
          mockToken(OTHER_ACCOUNT)
        )
      );

    await expect(
      getMasterMembershipEnquiries({}, ACCOUNT_ID, {
        accountId: ACCOUNT_ID,
        sessionId: SESSION_ID,
        isCurrent: () => true,
      })
    ).rejects.toThrow();

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("discards responses after authorization invalidation", async () => {
    let current = true;

    mocks.getSession.mockResolvedValue(
      session(ACCOUNT_ID, mockToken())
    );

    mocks.fetch.mockImplementation(async () => {
      current = false;

      return {
        ok: true,
        status: 200,
        json: async () => response,
      };
    });

    await expect(
      getMasterMembershipEnquiries({}, ACCOUNT_ID, {
        accountId: ACCOUNT_ID,
        sessionId: SESSION_ID,
        isCurrent: () => current,
      })
    ).rejects.toThrow();
  });

  it.each([
    null,
    {},
    {
      ...response,
      enquiries: [
        { ...row, ownerEmail: "private@example.test" },
      ],
    },
    {
      ...response,
      enquiries: [
        { ...row, amountInPaise: -1 },
      ],
    },
    {
      ...response,
      pagination: {
        ...response.pagination,
        page: 2,
      },
    },
    {
      ...response,
      pagination: {
        ...response.pagination,
        pageSize: 50,
      },
    },
    {
      ...response,
      pagination: {
        ...response.pagination,
        total: 2,
      },
    },
    {
      ...response,
      enquiries: [row, row],
      counts: {
        ...response.counts,
        total: 2,
        pending: 2,
      },
      pagination: {
        ...response.pagination,
        total: 2,
      },
    },
  ])("rejects invalid response %j", async data => {
    mockResponse(data);

    await expect(list()).rejects.toThrow();
  });

  it.each([
    { status: "approved" },
    { planId: OTHER_ACCOUNT },
    { createdFrom: "2027-01-02T00:00:00Z" },
    { createdTo: "2026-12-31T00:00:00Z" },
  ])("rejects mismatched records %j", async filters => {
    await expect(
      list(filters as MasterMembershipEnquiryFilters)
    ).rejects.toThrow();
  });

  it.each([401, 403, 429, 503])(
    "handles HTTP %s without automatic retry",
    async status => {
      mockResponse({
        error: "Request unavailable.",
      }, status);

      await expect(list())
        .rejects.toThrow("Request unavailable.");

      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    }
  );

  it("handles network failure without automatic retry", async () => {
    mocks.fetch.mockRejectedValue(
      new Error("Network unavailable")
    );

    await expect(list()).rejects.toThrow();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
});