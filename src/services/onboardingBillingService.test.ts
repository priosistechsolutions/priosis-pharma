import { getOnboardingMembershipPlans } from "@/services/billingService";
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
  createOnboardingIntent,
  expireOnboardingDraft,
  getOnboardingStatus,
} from "./billingService";

const ACCOUNT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PLAN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";

const request = {
  planId: PLAN_ID,
  billingCycle: "monthly" as const,
  pharmacyDetails: {
    pharmacy_name: "City Pharmacy",
    pharmacy_type: "retail" as const,
    organization_name: "City Healthcare",
    owner_name: "Test Customer",
    email: "customer@example.com",
    phone: "+919876543210",
    address_line1: "12 Main Road",
    city: "Lucknow",
    district: "Lucknow",
    state: "Uttar Pradesh",
    postal_code: "226001",
    country: "India" as const,
    slug: "city-pharmacy",
  },
};

const response = {
  created: true,
  intent: {
    id: INTENT_ID,
    planId: PLAN_ID,
    pharmacyType: "retail",
    billingCycle: "monthly",
    requestedSlug: "city-pharmacy",
    status: "draft",
    expiresAt: "2026-01-01T10:30:00Z",
  },
};

function mockResponse(payload: unknown, status = 201) {
  mocks.fetch.mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);

  mocks.getSession.mockResolvedValue({
    data: {
      session: {
        access_token: "test-access-token",
        user: { id: ACCOUNT_ID },
      },
    },
    error: null,
  });

  mockResponse(response);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Onboarding Billing Service", () => {
  it("sends an authenticated onboarding request", async () => {
    const result = await createOnboardingIntent(request, ACCOUNT_ID);

    expect(result).toEqual(response);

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
          action: "create_onboarding_intent",
          pharmacyDetails: request.pharmacyDetails,
          planId: PLAN_ID,
          billingCycle: "monthly",
        }),
      }
    );
  });

  it("accepts a recovered onboarding intent", async () => {
    mockResponse({
      ...response,
      created: false,
    }, 200);

    const result = await createOnboardingIntent(request, ACCOUNT_ID);

    expect(result.created).toBe(false);
    expect(result.intent.id).toBe(INTENT_ID);
  });

  it("rejects invalid input before authentication or fetch", async () => {
    await expect(
      createOnboardingIntent({
        ...request,
        planId: "invalid-plan",
      }, ACCOUNT_ID)
    ).rejects.toThrow("Invalid onboarding request.");

    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects client-supplied pricing fields", async () => {
    const invalid = {
      ...request,
      totalAmount: 1,
    };

    await expect(
      createOnboardingIntent(invalid, ACCOUNT_ID)
    ).rejects.toThrow("Invalid onboarding request.");

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("blocks membership fetch for a different account", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "different-account-token",
          user: { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
        },
      },
      error: null,
    });

    await expect(
      getOnboardingMembershipPlans("retail", ACCOUNT_ID)
    ).rejects.toThrow("The authenticated account has changed.");

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each(["", "   ", undefined])(
    "rejects missing membership account identity %j",
    async (accountId) => {
      await expect(
        getOnboardingMembershipPlans(
          "retail",
          accountId as string
        )
      ).rejects.toThrow("An onboarding account is required.");

      expect(mocks.getSession).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  );

  it("blocks membership fetch without session user identity", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "test-access-token",
        },
      },
      error: null,
    });

    await expect(
      getOnboardingMembershipPlans("hospital", ACCOUNT_ID)
    ).rejects.toThrow("The authenticated account has changed.");

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("allows membership fetch with a refreshed same-account token", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "refreshed-access-token",
          user: { id: ACCOUNT_ID },
        },
      },
      error: null,
    });

    const plansResponse = {
      pharmacyType: "retail",
      plans: [],
    };

    mocks.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => plansResponse,
    });

    await expect(
      getOnboardingMembershipPlans("retail", ACCOUNT_ID)
    ).resolves.toEqual(plansResponse);

    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    expect(mocks.fetch).toHaveBeenCalledWith(
      expect.stringContaining("action=onboarding_plans"),
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          Authorization: "Bearer refreshed-access-token",
        }),
      })
    );

    const requestUrl = String(mocks.fetch.mock.calls[0][0]);

    expect(requestUrl).not.toContain(ACCOUNT_ID);
    expect(requestUrl).toContain("pharmacyType=retail");
  });

  it("rejects a different authenticated account before fetch", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "different-account-token",
          user: { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
        },
      },
      error: null,
    });

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow("The authenticated account has changed.");

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects sessions without a user identity", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "test-access-token",
        },
      },
      error: null,
    });

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow("The authenticated account has changed.");

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each(["", "   "])(
    "rejects an empty expected account ID %j",
    async (accountId) => {
      await expect(
        createOnboardingIntent(request, accountId)
      ).rejects.toThrow("An onboarding account is required.");

      expect(mocks.getSession).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  );

  it("rejects a missing expected account ID at runtime", async () => {
    await expect(
      createOnboardingIntent(
        request,
        undefined as unknown as string
      )
    ).rejects.toThrow("An onboarding account is required.");

    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("accepts a refreshed token for the same account", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "refreshed-access-token",
          user: { id: ACCOUNT_ID },
        },
      },
      error: null,
    });

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).resolves.toEqual(response);

    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/billing",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer refreshed-access-token",
        }),
      })
    );
  });

  it("blocks retry when the authenticated account changes", async () => {
    mocks.fetch.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow("Network unavailable");

    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "another-account-token",
          user: { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
        },
      },
      error: null,
    });

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow("The authenticated account has changed.");

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects missing authenticated sessions", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow("Active authenticated session");

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects session lookup errors", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: { message: "Session unavailable" },
    });

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow("Active authenticated session");

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    { planId: INTENT_ID },
    { pharmacyType: "hospital" },
    { billingCycle: "annual" },
    { requestedSlug: "another-pharmacy" },
  ])("rejects mismatched response %j", async (patch) => {
    mockResponse({
      ...response,
      intent: {
        ...response.intent,
        ...patch,
      },
    });

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow(
      "The onboarding response does not match your request."
    );
  });

  it("accepts equivalent UUID casing", async () => {
    mockResponse({
      ...response,
      intent: {
        ...response.intent,
        planId: PLAN_ID.toUpperCase(),
      },
    });

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).resolves.toMatchObject({
      intent: {
        planId: PLAN_ID.toUpperCase(),
      },
    });
  });

  it.each([
    null,
    {},
    { created: true },
    { ...response, internalMetadata: {} },
    {
      ...response,
      intent: {
        ...response.intent,
        status: "completed",
      },
    },
  ])("rejects malformed API response %j", async (payload) => {
    mockResponse(payload);

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow(
      "Unable to verify the onboarding response."
    );
  });

  it.each([400, 401, 403, 409, 503])(
    "preserves API error for HTTP %s",
    async (status) => {
      mockResponse({
        error: "Onboarding request rejected.",
      }, status);

      await expect(
        createOnboardingIntent(request, ACCOUNT_ID)
      ).rejects.toThrow("Onboarding request rejected.");
    }
  );

  it("rejects invalid JSON responses", async () => {
    mocks.fetch.mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => {
        throw new Error("Invalid JSON");
      },
    });

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow(
      "Unable to verify the onboarding response."
    );
  });

  it("handles network failures without automatic retries", async () => {
    mocks.fetch.mockRejectedValue(
      new Error("Network unavailable")
    );

    await expect(
      createOnboardingIntent(request, ACCOUNT_ID)
    ).rejects.toThrow("Network unavailable");

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("preserves expired recovered drafts for reconciliation", async () => {
    mockResponse({
      created: false,
      intent: {
        ...response.intent,
        expiresAt: "2020-01-01T10:30:00Z",
      },
    }, 200);

    const result = await createOnboardingIntent(request, ACCOUNT_ID);

    expect(result.created).toBe(false);
    expect(result.intent.status).toBe("draft");
    expect(result.intent.expiresAt)
      .toBe("2020-01-01T10:30:00Z");
  });
});

describe("Onboarding Recovery Service Security", () => {
  it("sends an authenticated read-only recovery request", async () => {
    mockResponse({ intent: response.intent }, 200);

    const result = await getOnboardingStatus(ACCOUNT_ID);

    expect(result).toEqual({
      intent: response.intent,
    });

    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/billing?action=onboarding_status",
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

  it("accepts an explicit empty onboarding status", async () => {
    mockResponse({ intent: null }, 200);

    expect(
      await getOnboardingStatus(ACCOUNT_ID)
    ).toEqual({ intent: null });
  });

  it.each([
    "draft",
    "pending_payment",
    "payment_verified",
    "provisioning",
    "payment_failed",
    "provisioning_failed",
  ])("preserves recovered status %s", async (status) => {
    mockResponse({
      intent: {
        ...response.intent,
        status,
      },
    }, 200);

    const result = await getOnboardingStatus(ACCOUNT_ID);

    expect(result.intent?.status).toBe(status);
  });

  it("preserves expired drafts for reconciliation", async () => {
    mockResponse({
      intent: {
        ...response.intent,
        expiresAt: "2020-01-01T10:30:00Z",
      },
    }, 200);

    const result = await getOnboardingStatus(ACCOUNT_ID);

    expect(result.intent?.status).toBe("draft");
    expect(result.intent?.expiresAt)
      .toBe("2020-01-01T10:30:00Z");
  });

  it.each([
    "",
    " ",
    undefined,
    null,
  ])("rejects invalid expected account %j", async (account) => {
    await expect(
      getOnboardingStatus(account as string)
    ).rejects.toThrow("An onboarding account is required.");

    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("blocks recovery for a different authenticated account", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "other-account-token",
          user: {
            id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          },
        },
      },
      error: null,
    });

    await expect(
      getOnboardingStatus(ACCOUNT_ID)
    ).rejects.toThrow("The authenticated account has changed.");

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("blocks recovery when session identity is missing", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "test-token",
        },
      },
      error: null,
    });

    await expect(
      getOnboardingStatus(ACCOUNT_ID)
    ).rejects.toThrow();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("blocks recovery without an authenticated session", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(
      getOnboardingStatus(ACCOUNT_ID)
    ).rejects.toThrow();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("accepts a refreshed token for the same account", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "refreshed-token",
          user: { id: ACCOUNT_ID },
        },
      },
      error: null,
    });

    mockResponse({ intent: null }, 200);

    await getOnboardingStatus(ACCOUNT_ID);

    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/billing?action=onboarding_status",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          Authorization: "Bearer refreshed-token",
        }),
      })
    );
  });

  it.each([
    null,
    {},
    { intent: {} },
    { intent: false },
    { intent: null, created: false },
    { intent: null, userId: ACCOUNT_ID },
    {
      intent: {
        ...response.intent,
        status: "completed",
      },
    },
    {
      intent: {
        ...response.intent,
        providerOrderId: "private-order",
      },
    },
  ])("rejects malformed recovery response %j", async (payload) => {
    mockResponse(payload, 200);

    await expect(
      getOnboardingStatus(ACCOUNT_ID)
    ).rejects.toThrow(
      "Unable to verify the existing onboarding status."
    );
  });

  it.each([400, 401, 403, 429, 500, 503])(
    "does not treat HTTP %s as an empty onboarding status",
    async (status) => {
      mockResponse({
        error: "Recovery unavailable.",
      }, status);

      await expect(
        getOnboardingStatus(ACCOUNT_ID)
      ).rejects.toThrow();
    }
  );

  it("rejects invalid JSON instead of allowing new onboarding", async () => {
    mocks.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("Invalid JSON");
      },
    });

    await expect(
      getOnboardingStatus(ACCOUNT_ID)
    ).rejects.toThrow(
      "Unable to verify the existing onboarding status."
    );
  });

  it("rejects network failures", async () => {
    mocks.fetch.mockRejectedValue(
      new Error("Network unavailable")
    );

    await expect(
      getOnboardingStatus(ACCOUNT_ID)
    ).rejects.toThrow("Network unavailable");
  });
});

describe("Onboarding Draft Expiry Transport", () => {
  it.each([true, false])(
    "accepts verified expiry response %s",
    async expired => {
      mockResponse({ expired }, 200);

      expect(
        await expireOnboardingDraft(ACCOUNT_ID, INTENT_ID)
      ).toEqual({ expired });

      expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(
        "/api/billing",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer test-access-token",
          },
          body: JSON.stringify({
            action: "expire_onboarding_draft",
            intentId: INTENT_ID,
          }),
        }
      );
    }
  );

  it.each([
    null,
    undefined,
    [],
    {},
    true,
    { expired: "true" },
    { expired: 1 },
    { expired: null },
    { expired: true, activationAuthorized: true },
    { expired: false, userId: ACCOUNT_ID },
  ])("rejects malformed response %j", async payload => {
    mockResponse(payload, 200);

    await expect(
      expireOnboardingDraft(ACCOUNT_ID, INTENT_ID)
    ).rejects.toThrow(
      "Unable to verify onboarding reservation expiry."
    );
  });

  it.each([
    "",
    " ",
    "invalid-account",
    null,
    undefined,
  ])("rejects invalid account %j", async account => {
    await expect(
      expireOnboardingDraft(account as string, INTENT_ID)
    ).rejects.toThrow();

    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each(["", " ", "invalid", null, undefined, 123])(
    "rejects invalid reservation ID %j",
    async intentId => {
      await expect(
        expireOnboardingDraft(
          ACCOUNT_ID,
          intentId as string
        )
      ).rejects.toThrow(
        "A valid onboarding reservation is required."
      );

      expect(mocks.getSession).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  );

  it("blocks expiry for a different account", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "other-account-token",
          user: {
            id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          },
        },
      },
      error: null,
    });

    await expect(
      expireOnboardingDraft(ACCOUNT_ID, INTENT_ID)
    ).rejects.toThrow();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("blocks expiry without authentication", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(
      expireOnboardingDraft(ACCOUNT_ID, INTENT_ID)
    ).rejects.toThrow();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects a response after account switching", async () => {
    mocks.getSession.mockResolvedValueOnce({
      data: {
        session: {
          access_token: "test-access-token",
          user: { id: ACCOUNT_ID },
        },
      },
      error: null,
    });

    mocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "other-account-token",
          user: {
            id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          },
        },
      },
      error: null,
    });

    mockResponse({ expired: true }, 200);

    await expect(
      expireOnboardingDraft(ACCOUNT_ID, INTENT_ID)
    ).rejects.toThrow();

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403, 429, 503])(
    "rejects unsuccessful HTTP response %s",
    async status => {
      mockResponse({
        error: "Expiry verification failed.",
      }, status);

      await expect(
        expireOnboardingDraft(ACCOUNT_ID, INTENT_ID)
      ).rejects.toThrow();
    }
  );
});
