import { createServiceRoleClient } from "./supabaseAdmin.ts";

export type EdgeRateLimitResult =
  | {
      allowed: true;
      count: number;
    }
  | {
      allowed: false;
      status: 429;
      retryAfterSeconds: number;
      message: string;
    }
  | {
      allowed: false;
      status: 503;
      message: string;
    };

export async function enforceRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<EdgeRateLimitResult> {
  const unavailable = {
    allowed: false,
    status: 503,
    message: "Request verification is temporarily unavailable.",
  } as const;

  if (
    typeof bucketKey !== "string" ||
    bucketKey.length < 1 ||
    bucketKey.length > 256 ||
    bucketKey.trim() !== bucketKey ||
    !Number.isInteger(maxRequests) ||
    maxRequests < 1 ||
    maxRequests > 10000 ||
    !Number.isInteger(windowSeconds) ||
    windowSeconds < 1 ||
    windowSeconds > 86400
  ) {
    return unavailable;
  }

  try {
    const admin = createServiceRoleClient();

    const { data, error } = await admin.rpc(
      "consume_rate_limit",
      {
        p_bucket_key: bucketKey,
        p_max_requests: maxRequests,
        p_window_seconds: windowSeconds,
      }
    );

    if (
      error ||
      !data ||
      typeof data !== "object" ||
      Array.isArray(data)
    ) {
      return unavailable;
    }

    const result = data as Record<string, unknown>;

    const allowed = result.allowed;
    const count = result.count;
    const retryAfterSeconds = result.retryAfterSeconds;

    if (
      Object.keys(result).length !== 3 ||
      typeof allowed !== "boolean" ||
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 2147483647 ||
      typeof retryAfterSeconds !== "number" ||
      !Number.isInteger(retryAfterSeconds) ||
      retryAfterSeconds < 0 ||
      retryAfterSeconds > windowSeconds
    ) {
      return unavailable;
    }

    if (allowed) {
      if (
        count > maxRequests ||
        retryAfterSeconds !== 0
      ) {
        return unavailable;
      }

      return {
        allowed: true,
        count,
      };
    }

    if (
      count < maxRequests ||
      retryAfterSeconds < 1
    ) {
      return unavailable;
    }

    return {
      allowed: false,
      status: 429,
      retryAfterSeconds,
      message: "Too many requests. Please try again later.",
    };
  } catch {
    return unavailable;
  }
}