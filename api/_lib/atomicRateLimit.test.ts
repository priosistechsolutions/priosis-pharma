import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { consumeAtomicRateLimit } from "./atomicRateLimit.js";

const mockRpc = vi.fn();

const admin = {
  rpc: mockRpc,
} as unknown as SupabaseClient;

const BUCKET = "billing:onboarding_status:customer-1";

const unavailable = {
  allowed: false,
  status: 503,
  message: "Request verification is temporarily unavailable.",
};

describe("Atomic server-side rate limiter", () => {
  beforeEach(() => {
    mockRpc.mockReset();
  });

  it.each([1, 5, 10])(
    "allows a valid request with count %s",
    async (count) => {
      mockRpc.mockResolvedValueOnce({
        data: {
          allowed: true,
          count,
          retryAfterSeconds: 0,
        },
        error: null,
      });

      expect(
        await consumeAtomicRateLimit(admin, BUCKET, 10, 60)
      ).toEqual({
        allowed: true,
        count,
      });

      expect(mockRpc).toHaveBeenCalledExactlyOnceWith(
        "consume_rate_limit",
        {
          p_bucket_key: BUCKET,
          p_max_requests: 10,
          p_window_seconds: 60,
        }
      );
    }
  );

  it.each([1, 30, 60])(
    "returns HTTP 429 with retry delay %s",
    async (retryAfterSeconds) => {
      mockRpc.mockResolvedValueOnce({
        data: {
          allowed: false,
          count: 10,
          retryAfterSeconds,
        },
        error: null,
      });

      expect(
        await consumeAtomicRateLimit(admin, BUCKET, 10, 60)
      ).toEqual({
        allowed: false,
        status: 429,
        retryAfterSeconds,
        message: "Too many requests. Please try again later.",
      });
    }
  );

  it("fails closed on a database error", async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        message: "Internal database failure",
      },
    });

    expect(
      await consumeAtomicRateLimit(admin, BUCKET, 10, 60)
    ).toEqual(unavailable);
  });

  it("fails closed when the RPC rejects", async () => {
    mockRpc.mockRejectedValueOnce(
      new Error("Network connection failed")
    );

    expect(
      await consumeAtomicRateLimit(admin, BUCKET, 10, 60)
    ).toEqual(unavailable);
  });

  it("rejects an allowed response accompanied by an error", async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        allowed: true,
        count: 1,
        retryAfterSeconds: 0,
      },
      error: {
        message: "Database error",
      },
    });

    expect(
      await consumeAtomicRateLimit(admin, BUCKET, 10, 60)
    ).toEqual(unavailable);
  });

  it.each([
    null,
    undefined,
    {},
    [],
    true,
    "allowed",
    { allowed: true },
    { allowed: "true", count: 1, retryAfterSeconds: 0 },
    { allowed: true, count: 0, retryAfterSeconds: 0 },
    { allowed: true, count: -1, retryAfterSeconds: 0 },
    { allowed: true, count: 1.5, retryAfterSeconds: 0 },
    { allowed: true, count: "1", retryAfterSeconds: 0 },
    { allowed: true, count: 11, retryAfterSeconds: 0 },
    { allowed: true, count: 1, retryAfterSeconds: 1 },
    { allowed: false, count: 9, retryAfterSeconds: 30 },
    { allowed: false, count: 10, retryAfterSeconds: 0 },
    { allowed: false, count: 10, retryAfterSeconds: -1 },
    { allowed: false, count: 10, retryAfterSeconds: 61 },
    { allowed: false, count: 10, retryAfterSeconds: 1.5 },
    {
      allowed: true,
      count: 1,
      retryAfterSeconds: 0,
      unexpected: true,
    },
  ])(
    "rejects malformed RPC response %#",
    async (data) => {
      mockRpc.mockResolvedValueOnce({
        data,
        error: null,
      });

      expect(
        await consumeAtomicRateLimit(admin, BUCKET, 10, 60)
      ).toEqual(unavailable);
    }
  );

  it.each([
    ["", 10, 60],
    [" ", 10, 60],
    [" leading", 10, 60],
    ["trailing ", 10, 60],
    ["x".repeat(257), 10, 60],
    [BUCKET, 0, 60],
    [BUCKET, -1, 60],
    [BUCKET, 10001, 60],
    [BUCKET, 1.5, 60],
    [BUCKET, NaN, 60],
    [BUCKET, Infinity, 60],
    [BUCKET, 10, 0],
    [BUCKET, 10, -1],
    [BUCKET, 10, 86401],
    [BUCKET, 10, 1.5],
    [BUCKET, 10, NaN],
    [BUCKET, 10, Infinity],
  ] as const)(
    "rejects invalid parameters %# without calling RPC",
    async (bucketKey, maxRequests, windowSeconds) => {
      expect(
        await consumeAtomicRateLimit(
          admin,
          bucketKey,
          maxRequests,
          windowSeconds
        )
      ).toEqual(unavailable);

      expect(mockRpc).not.toHaveBeenCalled();
    }
  );

  it("accepts maximum supported parameter boundaries", async () => {
    const bucketKey = "x".repeat(256);

    mockRpc.mockResolvedValueOnce({
      data: {
        allowed: true,
        count: 10000,
        retryAfterSeconds: 0,
      },
      error: null,
    });

    expect(
      await consumeAtomicRateLimit(
        admin,
        bucketKey,
        10000,
        86400
      )
    ).toEqual({
      allowed: true,
      count: 10000,
    });
  });

  it("accepts minimum supported parameter boundaries", async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        allowed: true,
        count: 1,
        retryAfterSeconds: 0,
      },
      error: null,
    });

    expect(
      await consumeAtomicRateLimit(admin, "x", 1, 1)
    ).toEqual({
      allowed: true,
      count: 1,
    });
  });
});