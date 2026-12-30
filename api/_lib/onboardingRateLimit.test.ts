import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  enforceOnboardingRateLimit,
  type OnboardingRateLimitAction,
} from "./onboardingRateLimit.js";

const mockRpc = vi.fn();

const admin = {
  rpc: mockRpc,
} as unknown as SupabaseClient;

const ACCOUNT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const unavailable = {
  allowed: false,
  status: 503,
  message: "Request verification is temporarily unavailable.",
};

describe("Onboarding rate limit policy", () => {
  beforeEach(() => {
    mockRpc.mockReset();

    mockRpc.mockResolvedValue({
      data: {
        allowed: true,
        count: 1,
        retryAfterSeconds: 0,
      },
      error: null,
    });
  });

  it.each([
    ["onboarding_status", 60],
    ["onboarding_plans", 30],
    ["create_onboarding_intent", 10],
    ["expire_onboarding_draft", 10],
    ["onboarding_quote", 20],
    ["create_onboarding_checkout", 5],
    ["verify_onboarding_payment", 10],
    ["onboarding_payment_status", 30],
    ["reconcile_onboarding_payment", 5],
  ] as const)(
    "enforces the correct policy for %s",
    async (action, maxRequests) => {
      expect(
        await enforceOnboardingRateLimit(
          admin,
          ACCOUNT_A,
          action
        )
      ).toEqual({
        allowed: true,
        count: 1,
      });

      expect(mockRpc).toHaveBeenCalledExactlyOnceWith(
        "consume_rate_limit",
        {
          p_bucket_key: `billing:${action}:${ACCOUNT_A}`,
          p_max_requests: maxRequests,
          p_window_seconds: 60,
        }
      );
    }
  );

  it("normalizes uppercase account UUIDs", async () => {
    await enforceOnboardingRateLimit(
      admin,
      ACCOUNT_A.toUpperCase(),
      "onboarding_status"
    );

    expect(mockRpc).toHaveBeenCalledExactlyOnceWith(
      "consume_rate_limit",
      {
        p_bucket_key: `billing:onboarding_status:${ACCOUNT_A}`,
        p_max_requests: 60,
        p_window_seconds: 60,
      }
    );
  });

  it("isolates rate limit buckets between accounts", async () => {
    await enforceOnboardingRateLimit(
      admin,
      ACCOUNT_A,
      "onboarding_status"
    );

    await enforceOnboardingRateLimit(
      admin,
      ACCOUNT_B,
      "onboarding_status"
    );

    expect(mockRpc).toHaveBeenCalledTimes(2);

    expect(mockRpc.mock.calls[0][1].p_bucket_key).toBe(
      `billing:onboarding_status:${ACCOUNT_A}`
    );

    expect(mockRpc.mock.calls[1][1].p_bucket_key).toBe(
      `billing:onboarding_status:${ACCOUNT_B}`
    );
  });

  it("isolates rate limit buckets between actions", async () => {
    const actions = [
      "onboarding_status",
      "onboarding_plans",
      "create_onboarding_intent",
      "onboarding_quote",
      "create_onboarding_checkout",
    ] as const;

    for (const action of actions) {
      await enforceOnboardingRateLimit(
        admin,
        ACCOUNT_A,
        action
      );
    }

    const keys = mockRpc.mock.calls.map(
      (call) => call[1].p_bucket_key
    );

    expect(keys).toEqual(
      actions.map(
        (action) => `billing:${action}:${ACCOUNT_A}`
      )
    );

    expect(new Set(keys).size).toBe(5);
  });

  it.each([
    "",
    " ",
    "customer-1",
    "invalid-uuid",
    `${ACCOUNT_A} `,
    ` ${ACCOUNT_A}`,
    null,
    undefined,
    123,
  ])(
    "rejects invalid account identity %#",
    async (accountId) => {
      expect(
        await enforceOnboardingRateLimit(
          admin,
          accountId as unknown as string,
          "onboarding_status"
        )
      ).toEqual(unavailable);

      expect(mockRpc).not.toHaveBeenCalled();
    }
  );

  it.each([
    "",
    "owner_billing",
    "master_billing",
    "checkout",
    "ONBOARDING_STATUS",
    "__proto__",
    "constructor",
    null,
    undefined,
    123,
  ])(
    "rejects unsupported action %#",
    async (action) => {
      expect(
        await enforceOnboardingRateLimit(
          admin,
          ACCOUNT_A,
          action as unknown as OnboardingRateLimitAction
        )
      ).toEqual(unavailable);

      expect(mockRpc).not.toHaveBeenCalled();
    }
  );

  it("preserves HTTP 429 and retry delay", async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        allowed: false,
        count: 10,
        retryAfterSeconds: 25,
      },
      error: null,
    });

    expect(
      await enforceOnboardingRateLimit(
        admin,
        ACCOUNT_A,
        "create_onboarding_intent"
      )
    ).toEqual({
      allowed: false,
      status: 429,
      retryAfterSeconds: 25,
      message: "Too many requests. Please try again later.",
    });
  });

  it("fails closed when the database is unavailable", async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        message: "Internal database error",
      },
    });

    expect(
      await enforceOnboardingRateLimit(
        admin,
        ACCOUNT_A,
        "onboarding_status"
      )
    ).toEqual(unavailable);
  });

  it("fails closed when the RPC rejects", async () => {
    mockRpc.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    expect(
      await enforceOnboardingRateLimit(
        admin,
        ACCOUNT_A,
        "onboarding_plans"
      )
    ).toEqual(unavailable);
  });

  it("fails closed on a malformed RPC response", async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        allowed: true,
      },
      error: null,
    });

    expect(
      await enforceOnboardingRateLimit(
        admin,
        ACCOUNT_A,
        "create_onboarding_intent"
      )
    ).toEqual(unavailable);
  });

  it("isolates checkout limits between customer accounts", async () => {
    for (const account of [ACCOUNT_A, ACCOUNT_B]) {
      expect(
        await enforceOnboardingRateLimit(
          admin,
          account,
          "create_onboarding_checkout"
        )
      ).toEqual({
        allowed: true,
        count: 1,
      });
    }

    expect(mockRpc).toHaveBeenCalledTimes(2);

    for (const [index, account] of [ACCOUNT_A, ACCOUNT_B].entries()) {
      expect(mockRpc).toHaveBeenNthCalledWith(
        index + 1,
        "consume_rate_limit",
        {
          p_bucket_key: `billing:create_onboarding_checkout:${account}`,
          p_max_requests: 5,
          p_window_seconds: 60,
        }
      );
    }
  });

  it("accepts the fifth checkout request", async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        allowed: true,
        count: 5,
        retryAfterSeconds: 0,
      },
      error: null,
    });

    expect(
      await enforceOnboardingRateLimit(
        admin,
        ACCOUNT_A,
        "create_onboarding_checkout"
      )
    ).toEqual({
      allowed: true,
      count: 5,
    });
  });

  it("returns HTTP 429 when checkout quota is exhausted", async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        allowed: false,
        count: 5,
        retryAfterSeconds: 30,
      },
      error: null,
    });

    expect(
      await enforceOnboardingRateLimit(
        admin,
        ACCOUNT_A,
        "create_onboarding_checkout"
      )
    ).toEqual({
      allowed: false,
      status: 429,
      retryAfterSeconds: 30,
      message: "Too many requests. Please try again later.",
    });
  });

  it("fails closed when checkout rate limiting is unavailable", async () => {
    mockRpc.mockRejectedValueOnce(
      new Error("Database unavailable")
    );

    expect(
      await enforceOnboardingRateLimit(
        admin,
        ACCOUNT_A,
        "create_onboarding_checkout"
      )
    ).toEqual(unavailable);
  });

  it("rejects an inconsistent checkout rate limit response", async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        allowed: true,
        count: 6,
        retryAfterSeconds: 0,
      },
      error: null,
    });

    expect(
      await enforceOnboardingRateLimit(
        admin,
        ACCOUNT_A,
        "create_onboarding_checkout"
      )
    ).toEqual(unavailable);
  });

});
