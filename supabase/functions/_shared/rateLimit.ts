import { createServiceRoleClient } from "./supabaseAdmin.ts";

export async function enforceRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<{ allowed: boolean; count: number }> {
  const admin = createServiceRoleClient();
  const now = new Date();
  const windowCutoff = new Date(now.getTime() - windowSeconds * 1000);

  const { data: existing } = await admin
    .from("rate_limit_buckets")
    .select("key, window_started_at, request_count")
    .eq("key", bucketKey)
    .maybeSingle();

  if (!existing || new Date(existing.window_started_at) < windowCutoff) {
    await admin.from("rate_limit_buckets").upsert({
      key: bucketKey,
      window_started_at: now.toISOString(),
      request_count: 1,
    });
    return { allowed: true, count: 1 };
  }

  const nextCount = existing.request_count + 1;
  await admin
    .from("rate_limit_buckets")
    .update({ request_count: nextCount })
    .eq("key", bucketKey);

  return { allowed: nextCount <= maxRequests, count: nextCount };
}
