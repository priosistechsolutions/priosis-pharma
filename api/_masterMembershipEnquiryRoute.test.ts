import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type {
  VercelRequest,
  VercelResponse,
} from "@vercel/node";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  eligibility: vi.fn(),
  recover: vi.fn(),
  gateway: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: mocks.getUser,
    },
    from: mocks.from,
    rpc: mocks.rpc,
  }),
}));

vi.mock("./_lib/onboardingEligibility.js", () => ({
  checkOnboardingEligibility: mocks.eligibility,
}));

vi.mock("./_lib/onboardingIntentRecovery.js", () => ({
  recoverActiveOnboardingIntent: mocks.recover,
}));

vi.mock("./_lib/paymentProvider.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("./_lib/paymentProvider.js")>();

  return {
    ...original,
    getPaymentGatewayAdapter: mocks.gateway,
  };
});

import billingHandler from "./billing";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_USER = "44444444-4444-4444-8444-444444444444";

const profile = {
  id: USER_ID,
  role: "pharmacy_staff",
  organization_id: null,
  is_active: true,
};

const intent = {
  id: INTENT_ID,
  user_id: USER_ID,
  plan_id: PLAN_ID,
  pharmacy_type: "retail",
  billing_cycle: "monthly",
  requested_slug: "city-pharmacy",
  pharmacy_details: {
    pharmacy_name: "City Pharmacy",
  },
  status: "draft",
  created_at: "2026-01-01T10:00:00Z",
  expires_at: "2026-01-01T10:30:00Z",
};

function mockProfile(data: unknown) {
  mocks.from.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data,
      error: null,
    }),
  });
}

async function sendRequest(
  query: Record<string, unknown> = {
    ...{},
  },
  authenticated = true,
  method = "POST",
  requestBody: unknown = {
    action: "create_membership_enquiry",
    intentId: INTENT_ID,
    expectedAmountInPaise: 149900,
  }
) {
  let status = 200;
  let body: unknown;

  const headers: Record<string, string> = {};

  const res = {
    setHeader(key: string, value: string) {
      headers[key.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      status = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as VercelResponse;

  await billingHandler(
    {
      method,
      body: requestBody,
      headers: authenticated
        ? { authorization: "Bearer test-token" }
        : {},
      query,
    } as unknown as VercelRequest,
    res
  );

  return { status, body, headers };
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.rpc.mockResolvedValue({
    data: {
      allowed: true,
      count: 1,
      retryAfterSeconds: 0,
    },
    error: null,
  });

  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  vi.stubEnv("RAZORPAY_KEY_ID", "");
  vi.stubEnv("RAZORPAY_KEY_SECRET", "");

  mocks.getUser.mockResolvedValue({
    data: { user: { id: USER_ID } },
    error: null,
  });

  mockProfile(profile);

  mocks.eligibility.mockResolvedValue({
    eligible: true,
  });

  mocks.recover.mockResolvedValue({
    ok: true,
    intent,
  });

  mocks.gateway.mockImplementation(() => {
    throw new Error("Gateway must not be initialized.");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});





const query = {
  action: "master_membership_enquiries",
};

const adminProfile = {
  ...profile,
  role: "super_admin",
};

const row = {
  enquiryId: "55555555-5555-4555-8555-555555555555",
  intentId: INTENT_ID,
  pharmacyName: "City Pharmacy",
  pharmacyType: "retail",
  requestedSlug: "city-pharmacy",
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

const validResponse = {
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

function mockListing(data: unknown = validResponse) {
  mocks.rpc.mockImplementation(async (name: string) => {
    if (name === "consume_rate_limit") {
      return {
        data: {
          allowed: true,
          count: 1,
          retryAfterSeconds: 0,
        },
        error: null,
      };
    }

    if (name === "list_master_membership_enquiries") {
      return { data, error: null };
    }

    throw new Error("Unexpected RPC");
  });
}

function list(
  filters: Record<string, unknown> = {},
  authenticated = true,
  method = "GET",
  body: unknown = null
) {
  return sendRequest(
    { ...query, ...filters },
    authenticated,
    method,
    body
  );
}

const rateAllowed = {
  data: {
    allowed: true,
    count: 1,
    retryAfterSeconds: 0,
  },
  error: null,
};

describe("Master Membership Enquiry API", () => {
  beforeEach(() => {
    mockProfile(adminProfile);
    mockListing();
  });

  it("returns verified listing without payment gateway", async () => {
    const result = await list();

    expect(result.status).toBe(200);
    expect(result.body).toEqual(validResponse);
    expect(mocks.gateway).not.toHaveBeenCalled();

    expect(mocks.rpc).toHaveBeenCalledWith(
      "list_master_membership_enquiries",
      {
        p_actor_id: USER_ID,
        p_page: 1,
        p_page_size: 25,
        p_status: "all",
        p_plan_id: null,
        p_search: null,
        p_created_from: null,
        p_created_to: null,
      }
    );

    expect(result.headers["cache-control"])
      .toContain("no-store");
  });

  it("rejects unauthenticated requests", async () => {
    expect((await list({}, false)).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid sessions", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid token" },
    });

    expect((await list()).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    "pharmacy_staff",
    "pharmacy_admin",
    "organization_admin",
  ])("rejects role %s", async role => {
    mockProfile({ ...profile, role });

    expect((await list()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects inactive super admin", async () => {
    mockProfile({
      ...adminProfile,
      is_active: false,
    });

    expect((await list()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects missing profile", async () => {
    mockProfile(null);

    expect((await list()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "rejects HTTP method %s",
    async method => {
      const result = await list({}, true, method);

      expect(result.status).toBe(405);
      expect(result.headers.allow).toBe("GET");
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it.each([
    { page: "0" },
    { page: "1001" },
    { pageSize: "500" },
    { status: "unknown" },
    { planId: "invalid" },
    { search: "a".repeat(101) },
    { search: "hello\nworld" },
    { actorId: OTHER_USER },
    { userId: OTHER_USER },
    { page: ["1", "2"] },
    {
      createdFrom: "2027-02-01T00:00:00Z",
      createdTo: "2027-01-01T00:00:00Z",
    },
  ])("rejects invalid filters %j", async filters => {
    expect((await list(filters)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [],
    "invalid",
    { actorId: OTHER_USER },
    { role: "super_admin" },
  ])("rejects unexpected body %j", async body => {
    expect(
      (await list({}, true, "GET", body)).status
    ).toBe(400);

    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("accepts valid filters", async () => {
    const result = await list({
      status: "pending",
      planId: PLAN_ID,
      search: "City",
      createdFrom: "2026-12-31T00:00:00Z",
      createdTo: "2027-01-02T00:00:00Z",
    });

    expect(result.status).toBe(200);

    expect(mocks.rpc).toHaveBeenCalledWith(
      "list_master_membership_enquiries",
      expect.objectContaining({
        p_actor_id: USER_ID,
        p_status: "pending",
        p_plan_id: PLAN_ID,
        p_search: "City",
        p_created_from: "2026-12-31T00:00:00Z",
        p_created_to: "2027-01-02T00:00:00Z",
      })
    );
  });

  it("handles database authorization rejection", async () => {
    mocks.rpc.mockResolvedValueOnce(rateAllowed).mockResolvedValueOnce({
      data: null,
      error: {
        code: "42501",
        message: "Private database details",
      },
    });

    const result = await list();

    expect(result.status).toBe(403);
    expect(JSON.stringify(result.body))
      .not.toContain("Private database details");
  });

  it("hides database errors", async () => {
    mocks.rpc.mockResolvedValueOnce(rateAllowed).mockResolvedValueOnce({
      data: null,
      error: {
        code: "XX000",
        message: "Private database details",
      },
    });

    const result = await list();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("Private database details");
  });

  it("handles unexpected RPC rejection", async () => {
    mocks.rpc.mockResolvedValueOnce(rateAllowed).mockRejectedValueOnce(
      new Error("Private database details")
    );

    const result = await list();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("Private database details");
  });

  it.each([
    null,
    {},
    {
      ...validResponse,
      enquiries: [
        { ...row, ownerEmail: "private@example.test" },
      ],
    },
    {
      ...validResponse,
      enquiries: [
        { ...row, amountInPaise: -1 },
      ],
    },
    {
      ...validResponse,
      pagination: {
        ...validResponse.pagination,
        page: 2,
      },
    },
    {
      ...validResponse,
      pagination: {
        ...validResponse.pagination,
        pageSize: 50,
      },
    },
    {
      ...validResponse,
      pagination: {
        ...validResponse.pagination,
        total: 2,
      },
    },
    {
      ...validResponse,
      enquiries: [row, row],
      counts: {
        ...validResponse.counts,
        total: 2,
        pending: 2,
      },
      pagination: {
        ...validResponse.pagination,
        total: 2,
      },
    },
  ])("rejects invalid RPC response %j", async data => {
    mockListing(data);

    expect((await list()).status).toBe(503);
  });

  it.each([
    { status: "approved" },
    { planId: OTHER_USER },
    { createdFrom: "2027-01-02T00:00:00Z" },
    { createdTo: "2026-12-31T00:00:00Z" },
  ])("rejects mismatched response filters %j", async filters => {
    expect((await list(filters)).status).toBe(503);
  });

  it("returns empty filtered page with global counts", async () => {
    const empty = {
      ...validResponse,
      enquiries: [],
      pagination: {
        page: 2,
        pageSize: 10,
        total: 1,
      },
    };

    mockListing(empty);

    const result = await list({
      page: "2",
      pageSize: "10",
    });

    expect(result.status).toBe(200);
    expect(result.body).toEqual(empty);
  });
});

describe("Master enquiry rate limit integration", () => {
  beforeEach(() => {
    mockProfile(adminProfile);
    mockListing();
  });

  it("uses the verified administrator bucket before listing", async () => {
    expect((await list()).status).toBe(200);

    expect(mocks.rpc).toHaveBeenCalledTimes(2);

    expect(mocks.rpc).toHaveBeenNthCalledWith(
      1,
      "consume_rate_limit",
      {
        p_bucket_key: `billing:master_membership_enquiries:${USER_ID}`,
        p_max_requests: 60,
        p_window_seconds: 60,
      }
    );

    expect(mocks.rpc.mock.calls[1][0])
      .toBe("list_master_membership_enquiries");
  });

  it("returns 429 and Retry-After without listing", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        allowed: false,
        count: 60,
        retryAfterSeconds: 25,
      },
      error: null,
    });

    const result = await list();

    expect(result.status).toBe(429);
    expect(result.headers["retry-after"]).toBe("25");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("fails closed when rate limit RPC returns an error", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Private database error" },
    });

    const result = await list();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("Private database error");

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("fails closed when rate limit RPC throws", async () => {
    mocks.rpc.mockRejectedValueOnce(
      new Error("Private backend error")
    );

    const result = await list();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("Private backend error");

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    {},
    { allowed: true, count: 61, retryAfterSeconds: 0 },
    { allowed: true, count: 1, retryAfterSeconds: 10 },
    { allowed: false, count: 59, retryAfterSeconds: 20 },
    { allowed: false, count: 60, retryAfterSeconds: 0 },
    { allowed: false, count: 60, retryAfterSeconds: 61 },
  ])("rejects invalid rate limit response %j", async data => {
    mocks.rpc.mockResolvedValueOnce({
      data,
      error: null,
    });

    expect((await list()).status).toBe(503);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("isolates rate limit buckets between administrators", async () => {
    expect((await list()).status).toBe(200);

    mocks.getUser.mockResolvedValue({
      data: { user: { id: OTHER_USER } },
      error: null,
    });

    mockProfile({
      ...adminProfile,
      id: OTHER_USER,
    });

    expect((await list()).status).toBe(200);

    const rateCalls = mocks.rpc.mock.calls.filter(
      call => call[0] === "consume_rate_limit"
    );

    expect(rateCalls).toHaveLength(2);

    expect(rateCalls[0][1].p_bucket_key)
      .toBe(`billing:master_membership_enquiries:${USER_ID}`);

    expect(rateCalls[1][1].p_bucket_key)
      .toBe(`billing:master_membership_enquiries:${OTHER_USER}`);
  });
});