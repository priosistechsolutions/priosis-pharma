import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("../supabase/functions/_shared/supabaseAdmin.ts", () => ({
  createServiceRoleClient: mocks.createClient,
}));

import {
  enforceRateLimit,
} from "../supabase/functions/_shared/rateLimit.ts";

const BUCKET = "admin-users:test-account";

const unavailable = {
  allowed: false,
  status: 503,
  message: "Request verification is temporarily unavailable.",
};

beforeEach(() => {
  vi.resetAllMocks();

  mocks.createClient.mockReturnValue({
    rpc: mocks.rpc,
  });

  mocks.rpc.mockResolvedValue({
    data: {
      allowed: true,
      count: 1,
      retryAfterSeconds: 0,
    },
    error: null,
  });
});

describe("Edge atomic rate limiting", () => {
  it.each([1, 20, 40])(
    "accepts valid allowed count %i",
    async (count) => {
      mocks.rpc.mockResolvedValueOnce({
        data: {
          allowed: true,
          count,
          retryAfterSeconds: 0,
        },
        error: null,
      });

      expect(
        await enforceRateLimit(BUCKET, 40, 60)
      ).toEqual({
        allowed: true,
        count,
      });

      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
        "consume_rate_limit",
        {
          p_bucket_key: BUCKET,
          p_max_requests: 40,
          p_window_seconds: 60,
        }
      );
    }
  );

  it("preserves the tenant resolution rate limit", async () => {
    await enforceRateLimit(
      "tenant-resolve:test-client",
      120,
      60
    );

    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      "consume_rate_limit",
      {
        p_bucket_key: "tenant-resolve:test-client",
        p_max_requests: 120,
        p_window_seconds: 60,
      }
    );
  });

  it.each([1, 30, 60])(
    "returns HTTP 429 with retry duration %i",
    async (retryAfterSeconds) => {
      mocks.rpc.mockResolvedValueOnce({
        data: {
          allowed: false,
          count: 40,
          retryAfterSeconds,
        },
        error: null,
      });

      expect(
        await enforceRateLimit(BUCKET, 40, 60)
      ).toEqual({
        allowed: false,
        status: 429,
        retryAfterSeconds,
        message: "Too many requests. Please try again later.",
      });
    }
  );

  it("fails closed on database errors", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Internal database error" },
    });

    expect(
      await enforceRateLimit(BUCKET, 40, 60)
    ).toEqual(unavailable);
  });

  it("fails closed on RPC rejection", async () => {
    mocks.rpc.mockRejectedValueOnce(
      new Error("Network failure")
    );

    expect(
      await enforceRateLimit(BUCKET, 40, 60)
    ).toEqual(unavailable);
  });

  it("fails closed when service client creation fails", async () => {
    mocks.createClient.mockImplementationOnce(() => {
      throw new Error("Missing configuration");
    });

    expect(
      await enforceRateLimit(BUCKET, 40, 60)
    ).toEqual(unavailable);

    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    null,
    {},
    [],
    true,
    "invalid",
    { allowed: true, count: 0, retryAfterSeconds: 0 },
    { allowed: true, count: 41, retryAfterSeconds: 0 },
    { allowed: true, count: 1, retryAfterSeconds: 1 },
    { allowed: true, count: 1.5, retryAfterSeconds: 0 },
    { allowed: true, count: "1", retryAfterSeconds: 0 },
    { allowed: false, count: 39, retryAfterSeconds: 1 },
    { allowed: false, count: 40, retryAfterSeconds: 0 },
    { allowed: false, count: 40, retryAfterSeconds: 61 },
    { allowed: false, count: 40, retryAfterSeconds: -1 },
    { allowed: "true", count: 1, retryAfterSeconds: 0 },
    { allowed: true, count: 1, retryAfterSeconds: 0, extra: true },
  ])("rejects malformed RPC data: %j", async (data) => {
    mocks.rpc.mockResolvedValueOnce({
      data,
      error: null,
    });

    expect(
      await enforceRateLimit(BUCKET, 40, 60)
    ).toEqual(unavailable);
  });

  it.each([
    ["", 40, 60],
    [" leading-space", 40, 60],
    ["trailing-space ", 40, 60],
    ["x".repeat(257), 40, 60],
    [BUCKET, 0, 60],
    [BUCKET, -1, 60],
    [BUCKET, 1.5, 60],
    [BUCKET, 10001, 60],
    [BUCKET, 40, 0],
    [BUCKET, 40, -1],
    [BUCKET, 40, 1.5],
    [BUCKET, 40, 86401],
  ] as const)(
    "rejects invalid input: %s / %i / %i",
    async (key, limit, window) => {
      expect(
        await enforceRateLimit(key, limit, window)
      ).toEqual(unavailable);

      expect(mocks.createClient).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );
});