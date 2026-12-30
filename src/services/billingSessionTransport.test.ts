import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { getSession } = vi.hoisted(() => ({
  getSession: vi.fn(),
}));

vi.mock("@/services/supabaseClient", () => ({
  requireSupabaseClient: () => ({
    auth: { getSession },
  }),
  getSupabaseClient: () => ({
    auth: { getSession },
  }),
}));

import {
  getOnboardingPaymentRecovery,
  createOnboardingCheckout,
  verifyOnboardingPayment,
  reconcileOnboardingPayment,
} from "./billingService";

import {
  createPaymentSessionGuard,
} from "@/lib/paymentSessionGuard";

const ACCOUNT =
  "11111111-1111-4111-8111-111111111111";

const INTENT =
  "22222222-2222-4222-8222-222222222222";

const SESSION =
  "33333333-3333-4333-8333-333333333333";

const NEXT_SESSION =
  "44444444-4444-4444-8444-444444444444";

const OTHER_ACCOUNT =
  "55555555-5555-4555-8555-555555555555";

const fetchMock = vi.fn();

const recovery = {
  intentId: INTENT,
  attempt: null,
  source: "database",
  checkoutAuthorized: false,
  activationAuthorized: false,
};

function encode(value: unknown): string {
  return btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function session(
  sessionId = SESSION,
  accountId = ACCOUNT,
  issuedAt = 100
) {
  const token = [
    encode({ alg: "HS256" }),
    encode({
      sub: accountId,
      session_id: sessionId,
      iat: issuedAt,
    }),
    "offline_fixture",
  ].join(".");

  return {
    data: {
      session: {
        user: { id: accountId },
        access_token: token,
      },
    },
    error: null,
  };
}

function response() {
  return {
    ok: true,
    status: 200,
    json: async () => recovery,
  };
}

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT, SESSION);

  const authorization = guard.capture(ACCOUNT);

  if (!authorization) {
    throw new Error("Missing fixture authorization.");
  }

  const request = () =>
    getOnboardingPaymentRecovery(
      INTENT,
      ACCOUNT,
      authorization
    );

  return { guard, authorization, request };
}

beforeEach(() => {
  getSession.mockReset();
  fetchMock.mockReset();

  getSession.mockResolvedValue(session());
  fetchMock.mockResolvedValue(response());

  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Session-bound billing transport", () => {
  it("accepts a matching authenticated session", async () => {
    const { request } = setup();

    await expect(request()).resolves.toEqual(recovery);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it("sends the matching bearer token", async () => {
    const { request } = setup();

    await request();

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/billing?action=onboarding_payment_status&intentId=${INTENT}`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization:
            `Bearer ${session().data.session.access_token}`,
        },
        body: undefined,
      }
    );
  });

  it("accepts token refresh within the same session", async () => {
    const { request } = setup();

    getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(
        session(SESSION, ACCOUNT, 200)
      );

    await expect(request()).resolves.toEqual(recovery);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects invalidated authorization before token retrieval", async () => {
    const { guard, request } = setup();

    guard.invalidate();

    await expect(request()).rejects.toThrow();

    expect(getSession).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects replacement session before dispatch", async () => {
    const { request } = setup();

    getSession.mockResolvedValue(
      session(NEXT_SESSION)
    );

    await expect(request()).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects another account before dispatch", async () => {
    const { request } = setup();

    getSession.mockResolvedValue(
      session(SESSION, OTHER_ACCOUNT)
    );

    await expect(request()).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects logout during token retrieval", async () => {
    const { guard, request } = setup();

    getSession.mockImplementationOnce(async () => {
      guard.invalidate();
      return session();
    });

    await expect(request()).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects session replacement during token retrieval", async () => {
    const { guard, request } = setup();

    getSession.mockImplementationOnce(async () => {
      guard.authorize(ACCOUNT, NEXT_SESSION);
      return session(NEXT_SESSION);
    });

    await expect(request()).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects logout while HTTP request is pending", async () => {
    const { guard, request } = setup();

    fetchMock.mockImplementationOnce(async () => {
      guard.invalidate();
      return response();
    });

    await expect(request()).rejects.toThrow();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects replacement session after HTTP response", async () => {
    const { request } = setup();

    getSession
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(
        session(NEXT_SESSION)
      );

    await expect(request()).rejects.toThrow();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects logout during response parsing", async () => {
    const { guard, request } = setup();

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        guard.invalidate();
        return recovery;
      },
    });

    await expect(request()).rejects.toThrow();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects invalidation during final session retrieval", async () => {
    const { guard, request } = setup();

    getSession
      .mockResolvedValueOnce(session())
      .mockImplementationOnce(async () => {
        guard.invalidate();
        return session();
      });

    await expect(request()).rejects.toThrow();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry failed HTTP requests", async () => {
    const { request } = setup();

    fetchMock.mockRejectedValueOnce(
      new Error("Offline network fixture")
    );

    await expect(request()).rejects.toThrow();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not revive stale authorization after relogin", async () => {
    const { guard, request } = setup();

    guard.invalidate();
    guard.authorize(ACCOUNT, SESSION);

    await expect(request()).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects malformed session token", async () => {
    const { request } = setup();

    const invalid = session();

    invalid.data.session.access_token =
      "invalid-token";

    getSession.mockResolvedValue(invalid);

    await expect(request()).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects stale HTTP error responses", async () => {
    const { guard, request } = setup();

    fetchMock.mockImplementationOnce(async () => {
      guard.invalidate();

      return {
        ok: false,
        status: 409,
        json: async () => ({
          error: "STALE_SERVER_ERROR_FIXTURE",
        }),
      };
    });

    await expect(request()).rejects.toThrow(
      "The authenticated payment session has changed."
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

const PLAN =
  "66666666-6666-4666-8666-666666666666";

const ATTEMPT =
  "77777777-7777-4777-8777-777777777777";

const consent = {
  intentId: INTENT,
  planId: PLAN,
  billingCycle: "monthly" as const,
  currency: "INR" as const,
  acceptedAmountInPaise: 176882,
};

const verification = {
  intentId: INTENT,
  attemptId: ATTEMPT,
  providerPaymentId: "pay_OfflineFixture123",
  providerSignature: "a".repeat(64),
};

const reconciliation = {
  intentId: INTENT,
  attemptId: ATTEMPT,
};

const order = {
  outcome: "order_created",
  intentId: INTENT,
  attemptId: ATTEMPT,
  checkout: {
    provider: "razorpay",
    gatewayMode: "test",
    providerOrderId: "order_OfflineFixture123",
    keyId: "rzp_test_OfflineFixture123",
    amountInPaise: 176882,
    currency: "INR",
  },
};

const settlement = {
  outcome: "settled",
  intentId: INTENT,
  attemptId: ATTEMPT,
  paymentRecorded: true,
};

const reconciled = {
  ...settlement,
  checkoutAuthorized: false,
  activationAuthorized: false,
};

type Authorization =
  ReturnType<typeof setup>["authorization"];

const operations = [
  {
    name: "checkout",
    action: "create_onboarding_checkout",
    input: consent,
    result: order,
    run: (auth: Authorization) =>
      createOnboardingCheckout(
        consent,
        ACCOUNT,
        auth
      ),
  },
  {
    name: "verification",
    action: "verify_onboarding_payment",
    input: verification,
    result: settlement,
    run: (auth: Authorization) =>
      verifyOnboardingPayment(
        verification,
        ACCOUNT,
        auth
      ),
  },
  {
    name: "reconciliation",
    action: "reconcile_onboarding_payment",
    input: reconciliation,
    result: reconciled,
    run: (auth: Authorization) =>
      reconcileOnboardingPayment(
        reconciliation,
        ACCOUNT,
        auth
      ),
  },
];

function mutationResponse(result: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => result,
  };
}

describe.each(operations)(
  "Payment mutation session security: $name",
  operation => {
    it("accepts a matching authenticated session", async () => {
      const { authorization } = setup();

      fetchMock.mockResolvedValueOnce(
        mutationResponse(operation.result)
      );

      await expect(
        operation.run(authorization)
      ).resolves.toEqual(operation.result);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getSession).toHaveBeenCalledTimes(2);

      const [url, options] =
        fetchMock.mock.calls[0];

      expect(url).toBe("/api/billing");
      expect(options.method).toBe("POST");

      expect(options.headers.Authorization).toBe(
        `Bearer ${session().data.session.access_token}`
      );

      expect(JSON.parse(options.body)).toEqual({
        action: operation.action,
        ...operation.input,
      });
    });

    it("blocks invalidated authorization before dispatch", async () => {
      const { guard, authorization } = setup();

      guard.invalidate();

      await expect(
        operation.run(authorization)
      ).rejects.toThrow();

      expect(getSession).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("blocks a replacement session token", async () => {
      const { authorization } = setup();

      getSession.mockResolvedValue(
        session(NEXT_SESSION)
      );

      await expect(
        operation.run(authorization)
      ).rejects.toThrow();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("blocks another account token", async () => {
      const { authorization } = setup();

      getSession.mockResolvedValue(
        session(SESSION, OTHER_ACCOUNT)
      );

      await expect(
        operation.run(authorization)
      ).rejects.toThrow();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("blocks logout during token retrieval", async () => {
      const { guard, authorization } = setup();

      getSession.mockImplementationOnce(async () => {
        guard.invalidate();
        return session();
      });

      await expect(
        operation.run(authorization)
      ).rejects.toThrow();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("accepts same-session token refresh", async () => {
      const { authorization } = setup();

      getSession
        .mockResolvedValueOnce(session())
        .mockResolvedValueOnce(
          session(SESSION, ACCOUNT, 200)
        );

      fetchMock.mockResolvedValueOnce(
        mutationResponse(operation.result)
      );

      await expect(
        operation.run(authorization)
      ).resolves.toEqual(operation.result);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("rejects response after session invalidation", async () => {
      const { guard, authorization } = setup();

      fetchMock.mockImplementationOnce(async () => {
        guard.invalidate();

        return mutationResponse(
          operation.result
        );
      });

      await expect(
        operation.run(authorization)
      ).rejects.toThrow();

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("rejects replacement session after dispatch", async () => {
      const { authorization } = setup();

      getSession
        .mockResolvedValueOnce(session())
        .mockResolvedValueOnce(
          session(NEXT_SESSION)
        );

      fetchMock.mockResolvedValueOnce(
        mutationResponse(operation.result)
      );

      await expect(
        operation.run(authorization)
      ).rejects.toThrow();

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("never retries uncertain network failures", async () => {
      const { authorization } = setup();

      fetchMock.mockRejectedValueOnce(
        new Error("Offline network fixture")
      );

      await expect(
        operation.run(authorization)
      ).rejects.toThrow();

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("rejects stale server error responses", async () => {
      const { guard, authorization } = setup();

      fetchMock.mockImplementationOnce(async () => {
        guard.invalidate();

        return {
          ok: false,
          status: 409,
          json: async () => ({
            error: "STALE_MUTATION_ERROR",
          }),
        };
      });

      await expect(
        operation.run(authorization)
      ).rejects.toThrow(
        "The authenticated payment session has changed."
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  }
);

describe.each(operations)(
  "Mandatory authorization enforcement: $name",
  operation => {
    it.each([
      undefined,
      null,
      {},
      false,
      "",
    ])("rejects missing or malformed authorization: %j", async value => {
      await expect(
        operation.run(value as unknown as Authorization)
      ).rejects.toThrow(
        "The authenticated payment session has changed."
      );

      expect(getSession).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects authorization belonging to another account", async () => {
      const { authorization } = setup();

      const invalid = {
        ...authorization,
        accountId: OTHER_ACCOUNT,
      };

      await expect(
        operation.run(invalid)
      ).rejects.toThrow();

      expect(getSession).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects invalid session identity", async () => {
      const { authorization } = setup();

      const invalid = {
        ...authorization,
        sessionId: "invalid-session",
      };

      await expect(
        operation.run(invalid)
      ).rejects.toThrow();

      expect(getSession).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects non-callable authorization guard", async () => {
      const { authorization } = setup();

      const invalid = {
        ...authorization,
        isCurrent: undefined,
      };

      await expect(
        operation.run(invalid as unknown as Authorization)
      ).rejects.toThrow();

      expect(getSession).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects authorization guard exceptions", async () => {
      const { authorization } = setup();

      const invalid = {
        ...authorization,
        isCurrent: () => {
          throw new Error("Offline guard fixture");
        },
      };

      await expect(
        operation.run(invalid)
      ).rejects.toThrow(
        "The authenticated payment session has changed."
      );

      expect(getSession).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects non-boolean authorization results", async () => {
      const { authorization } = setup();

      const invalid = {
        ...authorization,
        isCurrent: () => 1,
      };

      await expect(
        operation.run(invalid as unknown as Authorization)
      ).rejects.toThrow();

      expect(getSession).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  }
);
