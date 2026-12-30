import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const rateLimitInputSchema = z.object({
  bucketKey: z.string()
    .min(1)
    .max(256)
    .refine((value) => value.trim() === value),
  maxRequests: z.number().int().min(1).max(10000),
  windowSeconds: z.number().int().min(1).max(86400),
}).strict();

const rateLimitResponseSchema = z.object({
  allowed: z.boolean(),
  count: z.number().int().min(1).max(2147483647),
  retryAfterSeconds: z.number().int().min(0).max(86400),
}).strict();

export type AtomicRateLimitResult =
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

export async function consumeAtomicRateLimit(
  admin: SupabaseClient,
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<AtomicRateLimitResult> {
  const unavailable = {
    allowed: false,
    status: 503,
    message: "Request verification is temporarily unavailable.",
  } as const;

  const input = rateLimitInputSchema.safeParse({
    bucketKey,
    maxRequests,
    windowSeconds,
  });

  if (!input.success) {
    return unavailable;
  }

  try {
    const { data, error } = await admin.rpc(
      "consume_rate_limit",
      {
        p_bucket_key: input.data.bucketKey,
        p_max_requests: input.data.maxRequests,
        p_window_seconds: input.data.windowSeconds,
      }
    );

    if (error) {
      return unavailable;
    }

    const parsed = rateLimitResponseSchema.safeParse(data);

    if (!parsed.success) {
      return unavailable;
    }

    const result = parsed.data;

    if (result.allowed) {
      if (
        result.count > maxRequests ||
        result.retryAfterSeconds !== 0
      ) {
        return unavailable;
      }

      return {
        allowed: true,
        count: result.count,
      };
    }

    if (
      result.count < maxRequests ||
      result.retryAfterSeconds < 1 ||
      result.retryAfterSeconds > windowSeconds
    ) {
      return unavailable;
    }

    return {
      allowed: false,
      status: 429,
      retryAfterSeconds: result.retryAfterSeconds,
      message: "Too many requests. Please try again later.",
    };
  } catch {
    return unavailable;
  }
}