export const ONBOARDING_DRAFT_TTL_MS =
  30 * 60 * 1000;

export const ACTIVE_ONBOARDING_INTENT_STATUSES = [
  "draft",
  "pending_payment",
  "payment_verified",
  "provisioning",
  "payment_failed",
  "provisioning_failed",
] as const;

export const TERMINAL_ONBOARDING_INTENT_STATUSES = [
  "completed",
  "expired",
] as const;

export type ActiveOnboardingIntentStatus =
  typeof ACTIVE_ONBOARDING_INTENT_STATUSES[number];

export function calculateOnboardingDraftExpiry(
  now: Date = new Date()
): string {
  return new Date(
    now.getTime() + ONBOARDING_DRAFT_TTL_MS
  ).toISOString();
}

export function isActiveOnboardingIntentStatus(
  status: unknown
): status is ActiveOnboardingIntentStatus {
  return ACTIVE_ONBOARDING_INTENT_STATUSES.some(
    (activeStatus) => activeStatus === status
  );
}