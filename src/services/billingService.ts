import {
  membershipReviewRequestSchema,
  membershipReviewResponseSchema,
  type MembershipReviewStatus,
  type MembershipReviewResponse,
} from "@/lib/membershipEnquiryReviewValidation";

import {
  masterMembershipEnquiryQuerySchema,
  masterMembershipEnquiryResponseSchema,
  type MasterMembershipEnquiryResponse,
} from "@/lib/masterMembershipEnquiryValidation";
import {
  createMembershipEnquiryRequestSchema,
  membershipEnquiryResponseSchema,
  type MembershipEnquiryResponse,
} from "@/lib/membershipEnquiryValidation";

import {
  assertBillingSessionCurrent,
  assertBillingSessionToken,
  type BillingSessionAuthorization,
} from "@/lib/billingSessionAuthorization";

import {
  onboardingPaymentReconciliationInputSchema,
  onboardingPaymentReconciliationRequestSchema,
  onboardingPaymentReconciliationResponseSchema,
  type OnboardingPaymentReconciliationInput,
  type OnboardingPaymentReconciliationResponse,
} from "../lib/onboardingPaymentReconciliation";
import { z as reconciliationZod } from "zod";

import {
  onboardingPaymentRecoveryRequestSchema,
  onboardingPaymentRecoveryResponseSchema,
  type OnboardingPaymentRecoveryResponse,
} from "@/lib/onboardingPaymentRecovery";
import { z as recoveryZod } from "zod";

import { z } from "zod";
import {
  onboardingQuoteResponseSchema,
  confirmedOnboardingCheckoutRequestSchema,
  confirmedOnboardingCheckoutResponseSchema,
  type ConfirmedOnboardingCheckoutResponse,
} from "@/lib/onboardingCheckoutValidation";

import {
  onboardingPriceConsentSchema,
  type OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

import {
  onboardingPaymentVerificationInputSchema,
  onboardingPaymentVerificationRequestSchema,
  onboardingPaymentVerificationResponseSchema,
  type OnboardingPaymentVerificationResponse,
} from "@/lib/onboardingPaymentVerificationValidation";

import { requireSupabaseClient } from "@/services/supabaseClient";
import {
  createOnboardingIntentSchema,
  type CreateOnboardingIntentInput,
} from "@/lib/onboardingIntentValidation";

import {
  onboardingIntentResponseSchema,
  onboardingStatusResponseSchema,
  type OnboardingIntentResponse,
  type OnboardingStatusResponse,
} from "@/lib/onboardingIntentResponse";
import type { OnboardingPlansResponse } from "@/types/onboarding";
import type {
  EvaluatedMembershipEntitlements,
  EvaluatedSubscriptionAccess,
} from "@/lib/billingValidation";
import type {
  BillingDuration,
  DurationPlanDefinition,
  ServerPricingBreakdown,
} from "@/lib/membershipPricing";
import type { PharmacyOnboardingDetails } from "@/lib/validation";
import type {
  BillingInvoice,
  BillingSettings,
  FeatureEntitlementMatrix,
  MembershipStatusHistoryEntry,
  PaymentTransaction,
  Pharmacy,
  PharmacyType,
  PlanFeatureFlags,
  Subscription,
  SubscriptionEventNotification,
  SubscriptionPlan,
  SubscriptionStatus,
} from "@/types/database";

export interface PharmacyMembershipEnquiryRecord {
  id: string;
  enquiry_code: string | null;
  pharmacy_id: string | null;
  pharmacy_account_id: string | null;
  billing_duration: string | null;
  pricing_snapshot: Record<string, unknown>;
  quoted_amount_paise: number;
  currency: string;
  status: string;
  whatsapp_opened_at: string | null;
  payment_transaction_id: string | null;
  review_notes: string | null;
  reviewed_at: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface PaymentGatewayConfigSummary {
  provider: string;
  configured: boolean;
  webhookConfigured: boolean;
  mode: "test" | "live" | "unconfigured";
  missing: string[];
}

export interface OwnerBillingBundle {
  gatewayStatus: PaymentGatewayConfigSummary;
  billingSettings: BillingSettings;
  pharmacy: Pharmacy;
  plans: SubscriptionPlan[];
  currentSubscription: Subscription | null;
  currentPlan: SubscriptionPlan | null;
  access: EvaluatedSubscriptionAccess;
  entitlements?: EvaluatedMembershipEntitlements;
  razorpayActive?: boolean;
  usage: {
    domainsUsed: number;
    staffUsed: number;
    websitesUsed: number;
  };
  subscriptionHistory: Subscription[];
  transactions: PaymentTransaction[];
  invoices: BillingInvoice[];
  notifications: SubscriptionEventNotification[];
  membershipEnquiries?: PharmacyMembershipEnquiryRecord[];
  statusHistory?: MembershipStatusHistoryEntry[];
  membershipContacts?: {
    whatsappEnabled: boolean;
    whatsappNumber: string;
    whatsappTemplate: string;
    emailEnabled: boolean;
    email: string;
    displayOnPricingPages: boolean;
  } | null;
  pricingCatalog?: Record<BillingDuration, DurationPlanDefinition>;
}

export interface MasterBillingOverviewBundle {
  gatewayStatus: PaymentGatewayConfigSummary;
  razorpayActive?: boolean;
  billingSettings: BillingSettings;
  metrics: {
    totalSubscriptions: number;
    activeSubscriptions: number;
    trialSubscriptions: number;
    expiredSubscriptions: number;
    canceledSubscriptions: number;
    pastDueSubscriptions: number;
    paymentFailures: number;
    grossCollected: number;
    totalRefunds: number;
    netCollected: number;
    totalPharmacies?: number;
    activeFreeTrials?: number;
    monthlyMembers?: number;
    sixMonthMembers?: number;
    yearlyMembers?: number;
    suspendedAccounts?: number;
    complimentaryAccounts?: number;
    pendingEnquiries?: number;
    verifiedPaymentsCount?: number;
    upcomingExpirations?: number;
    trialToPaidConversionPercent?: number;
  };
  planCounts: Array<{
    planId: string;
    planName: string;
    code: string;
    count: number;
  }>;
  organizations: Array<{ id: string; name: string }>;
  pharmacies: Array<{
    id: string;
    pharmacy_code: string;
    pharmacy_name: string;
    pharmacy_type: PharmacyType;
    organization_id: string | null;
    organization_name: string;
    owner_name?: string;
    email: string;
    phone?: string;
    city?: string;
    state?: string;
    slug?: string;
    website_status?: string;
    account_status?: string;
    created_at?: string;
    trial_consumed_at?: string | null;
  }>;
  plans: SubscriptionPlan[];
  subscriptions: Subscription[];
  transactions: PaymentTransaction[];
  invoices: BillingInvoice[];
  pharmacyEnquiries?: PharmacyMembershipEnquiryRecord[];
  statusHistory?: MembershipStatusHistoryEntry[];
  pricingCatalog?: Record<BillingDuration, DurationPlanDefinition>;
}

export interface CreatedCheckoutOrderResponse {
  transactionId: string;
  provider: string;
  providerOrderId: string;
  keyId: string;
  amountSubunits: number;
  currency: string;
  checkoutScriptUrl: string;
  breakdown: {
    subtotalAmount: number;
    discountAmount: number;
    taxableAmount: number;
    taxAmount: number;
    totalAmount: number;
  };
}

async function getBearerToken(
  expectedAccountId?: string,
  authorization?: BillingSessionAuthorization
): Promise<string> {
  if (authorization !== undefined) {
    assertBillingSessionCurrent(
      authorization,
      expectedAccountId ?? ""
    );
  }

  const supabase = requireSupabaseClient();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error || !session?.access_token) {
    throw new Error("Active authenticated session is required for billing operations.");
  }
  if (
    expectedAccountId !== undefined &&
    (
      !expectedAccountId.trim() ||
      session.user?.id !== expectedAccountId
    )
  ) {
    throw new Error(
      "The authenticated account has changed. Please sign in again."
    );
  }

  if (authorization !== undefined) {
    assertBillingSessionToken(
      authorization,
      expectedAccountId ?? "",
      session.access_token
    );
  }

  return session.access_token;
}

async function callBillingApi<T>(
  method: "GET" | "POST",
  queryOrBody: Record<string, unknown>,
  expectedAccountId?: string,
  authorization?: BillingSessionAuthorization
): Promise<T> {
  const token = await getBearerToken(
    expectedAccountId,
    authorization
  );

  let url = "/api/billing";
  let body: string | undefined;

  if (method === "GET") {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(queryOrBody)) {
      if (v !== undefined && v !== null) {
        params.set(k, String(v));
      }
    }
    url = `/api/billing?${params.toString()}`;
  } else {
    body = JSON.stringify(queryOrBody);
  }

  if (authorization !== undefined) {
    assertBillingSessionToken(
      authorization,
      expectedAccountId ?? "",
      token
    );
  }

  const response = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body,
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;

  // Reject responses belonging to a previous account or session.
  if (
    expectedAccountId !== undefined ||
    authorization !== undefined
  ) {
    await getBearerToken(
      expectedAccountId,
      authorization
    );
  }

  if (authorization !== undefined) {
    assertBillingSessionCurrent(
      authorization,
      expectedAccountId ?? ""
    );
  }

  if (!response.ok) {
    throw new Error(payload.error || `Billing API failed with HTTP ${response.status}.`);
  }
  return payload;
}

export async function getMasterBillingOverview(): Promise<MasterBillingOverviewBundle> {
  return callBillingApi<MasterBillingOverviewBundle>("GET", { action: "master_overview" });
}

export async function getOwnerBillingBundle(pharmacyId: string): Promise<OwnerBillingBundle> {
  return callBillingApi<OwnerBillingBundle>("GET", {
    action: "owner_billing",
    pharmacyId,
  });
}

export async function upsertSubscriptionPlan(
  plan: {
    code: string;
    name: string;
    description?: string | null;
    monthly_price_inr: number;
    annual_price_inr: number;
    trial_days: number;
    max_custom_domains: number;
    max_staff_members: number;
    max_websites: number;
    max_storage_mb: number;
    support_level: "community" | "standard" | "priority" | "dedicated";
    supported_pharmacy_types: PharmacyType[];
    feature_flags: PlanFeatureFlags;
    features: string[];
    is_active: boolean;
    sort_order: number;
  },
  planId?: string
): Promise<{ plan: SubscriptionPlan }> {
  return callBillingApi("POST", {
    action: "upsert_plan",
    planId,
    plan,
  });
}

export async function updatePlatformBillingSettings(
  settings: Partial<BillingSettings>
): Promise<{ billingSettings: BillingSettings }> {
  return callBillingApi("POST", {
    action: "update_billing_settings",
    settings,
  });
}

export async function assignOrAdjustSubscription(params: {
  pharmacyId: string;
  planId: string;
  status: SubscriptionStatus;
  billingCycle: "monthly" | "annual";
  notes?: string;
}): Promise<{ subscription: Subscription }> {
  return callBillingApi("POST", {
    action: "assign_or_adjust_subscription",
    ...params,
  });
}

export async function issueTransactionRefund(params: {
  pharmacyId: string;
  transactionId: string;
  amountInr?: number;
  reason: string;
}): Promise<{ transaction: PaymentTransaction }> {
  return callBillingApi("POST", {
    action: "issue_refund",
    ...params,
  });
}

export async function startPharmacyTrial(
  pharmacyId: string,
  planId: string
): Promise<{ subscription: Subscription }> {
  return callBillingApi("POST", {
    action: "start_trial",
    pharmacyId,
    planId,
  });
}

export async function createCheckoutOrder(params: {
  pharmacyId: string;
  planId: string;
  billingCycle: "monthly" | "annual";
}): Promise<CreatedCheckoutOrderResponse> {
  return callBillingApi("POST", {
    action: "create_checkout_order",
    ...params,
  });
}

export async function verifyCheckoutPayment(params: {
  pharmacyId: string;
  transactionId: string;
  providerOrderId: string;
  providerPaymentId: string;
  providerSignature: string;
}): Promise<{
  verified: boolean;
  transaction: PaymentTransaction;
  subscription: Subscription;
  invoice: BillingInvoice | null;
}> {
  return callBillingApi("POST", {
    action: "verify_payment",
    ...params,
  });
}

export async function changePharmacyPlan(
  pharmacyId: string,
  planId: string
): Promise<{ subscription: Subscription }> {
  return callBillingApi("POST", {
    action: "change_plan",
    pharmacyId,
    planId,
  });
}

export async function cancelPharmacySubscription(params: {
  pharmacyId: string;
  immediate?: boolean;
  reason?: string;
}): Promise<{ subscription: Subscription }> {
  return callBillingApi("POST", {
    action: "cancel_subscription",
    ...params,
  });
}

export async function markBillingNotificationsRead(pharmacyId: string): Promise<void> {
  await callBillingApi("POST", {
    action: "mark_notifications_read",
    pharmacyId,
  });
}

export async function checkOnboardingSlugAvailability(slug: string): Promise<{
  available: boolean;
  slug?: string;
  reason?: string;
  message?: string;
}> {
  return callBillingApi("GET", { action: "check_slug", slug });
}

export async function completeTrialOnboarding(
  pharmacyDetails: PharmacyOnboardingDetails
): Promise<{
  created: boolean;
  alreadyOnboarded?: boolean;
  pharmacyId: string;
  pharmacyCode: string;
  pharmacyName: string;
  pharmacyType: PharmacyType;
  slug: string;
  subscriptionId: string;
  subscriptionStatus: string;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  trialDays?: number;
}> {
  return callBillingApi("POST", {
    action: "complete_trial_onboarding",
    pharmacyDetails,
  });
}

export async function createPharmacyMembershipEnquiry(params: {
  pharmacyId: string;
  billingDuration: BillingDuration;
  legalAcknowledgementAccepted?: boolean;
}): Promise<{
  created: boolean;
  reused: boolean;
  enquiry: {
    id: string;
    enquiryCode: string;
    pharmacyId: string;
    pharmacyAccountId: string;
    pharmacyName: string;
    billingDuration: BillingDuration;
    status: string;
    quotedAmountPaise: number;
    payableAmountInr: number;
    expiresAt: string;
    createdAt: string;
  };
  pricing: ServerPricingBreakdown;
  formattedMessage: string;
  whatsappUrl: string | null;
  mailtoUrl: string | null;
  contactAvailable: boolean;
}> {
  return callBillingApi("POST", {
    action: "create_pharmacy_membership_enquiry",
    ...params,
  });
}

export async function updatePharmacyEnquiryStatus(params: {
  enquiryId: string;
  status: "pending" | "under_review" | "payment_verified" | "cancelled";
  reviewNotes?: string;
}): Promise<{ enquiry: PharmacyMembershipEnquiryRecord }> {
  return callBillingApi("POST", {
    action: "update_pharmacy_enquiry_status",
    ...params,
  });
}

export async function verifyManualPayment(params: {
  pharmacyId: string;
  billingDuration: BillingDuration;
  amountReceivedInr: number;
  paymentMethod: "upi" | "qr" | "bank_transfer" | "cash" | "other";
  utrReference: string;
  verifiedAt?: string;
  enquiryId?: string | null;
  adminNotes?: string;
  preserveRemainingTime?: boolean;
  customExpiresAt?: string | null;
  overrideReason?: string;
}): Promise<{
  outcome: string;
  pharmacyId: string;
  subscriptionId: string;
  transactionId: string;
  invoiceId: string;
  invoiceNumber: string;
  periodStart: string;
  periodEnd: string;
}> {
  return callBillingApi("POST", {
    action: "verify_manual_payment",
    ...params,
  });
}

export async function manageMembershipLifecycle(params: {
  pharmacyId: string;
  operation:
    | "extend_trial"
    | "extend_membership"
    | "adjust_expiry"
    | "grant_complimentary"
    | "suspend"
    | "reactivate";
  reason: string;
  days?: number | null;
  targetExpiresAt?: string | null;
  billingDuration?: BillingDuration | null;
}): Promise<{
  outcome: string;
  subscriptionId: string;
  status: string;
  expiresAt: string;
  isComplimentary: boolean;
}> {
  return callBillingApi("POST", {
    action: "manage_membership_lifecycle",
    ...params,
  });
}

export async function updateEntitlementPolicy(params: {
  trial_entitlements: FeatureEntitlementMatrix;
  premium_entitlements: FeatureEntitlementMatrix;
  expired_public_site_mode: "keep_live_read_only" | "show_expired_notice" | "take_offline";
  expired_allow_editing: boolean;
  manual_upi_id?: string | null;
  manual_payment_instructions?: string | null;
  razorpay_active: boolean;
}): Promise<{ billingSettings: BillingSettings }> {
  return callBillingApi("POST", {
    action: "update_entitlement_policy",
    ...params,
  });
}

export function loadRazorpayCheckoutScript(scriptUrl: string): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  const existing = document.querySelector(`script[src="${scriptUrl}"]`);
  if (existing) return Promise.resolve(true);

  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}


export async function expireOnboardingDraft(
  expectedAccountId: string,
  intentId: string
): Promise<{ expired: boolean }> {
  if (
    typeof expectedAccountId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      expectedAccountId
    )
  ) {
    throw new Error("A valid onboarding account is required.");
  }

  if (
    typeof intentId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(intentId)
  ) {
    throw new Error("A valid onboarding reservation is required.");
  }

  const payload = await callBillingApi<unknown>(
    "POST",
    {
      action: "expire_onboarding_draft",
      intentId,
    },
    expectedAccountId
  );

  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload) ||
    Object.keys(payload).length !== 1 ||
    !("expired" in payload) ||
    typeof payload.expired !== "boolean"
  ) {
    throw new Error(
      "Unable to verify onboarding reservation expiry."
    );
  }

  return {
    expired: payload.expired,
  };
}

export async function getOnboardingStatus(
  expectedAccountId: string
): Promise<OnboardingStatusResponse> {
  if (
    typeof expectedAccountId !== "string" ||
    !expectedAccountId.trim()
  ) {
    throw new Error("An onboarding account is required.");
  }

  const payload = await callBillingApi<unknown>(
    "GET",
    {
      action: "onboarding_status",
    },
    expectedAccountId
  );

  const response =
    onboardingStatusResponseSchema.safeParse(payload);

  if (!response.success) {
    throw new Error(
      "Unable to verify the existing onboarding status. Please try again."
    );
  }

  return response.data;
}

export async function getOnboardingMembershipPlans(
  pharmacyType: PharmacyType,
  expectedAccountId: string
): Promise<OnboardingPlansResponse> {
  if (
    typeof expectedAccountId !== "string" ||
    !expectedAccountId.trim()
  ) {
    throw new Error("An onboarding account is required.");
  }

  return callBillingApi<OnboardingPlansResponse>("GET", {
    action: "onboarding_plans",
    pharmacyType,
  }, expectedAccountId);
}

export async function createOnboardingIntent(
  input: CreateOnboardingIntentInput,
  expectedAccountId: string
): Promise<OnboardingIntentResponse> {
  const request = createOnboardingIntentSchema.safeParse(input);

  if (!request.success) {
    throw new Error("Invalid onboarding request.");
  }

  if (
    typeof expectedAccountId !== "string" ||
    !expectedAccountId.trim()
  ) {
    throw new Error("An onboarding account is required.");
  }

  const payload = await callBillingApi<unknown>("POST", {
    action: "create_onboarding_intent",
    ...request.data,
  }, expectedAccountId);

  const response =
    onboardingIntentResponseSchema.safeParse(payload);

  if (!response.success) {
    throw new Error(
      "Unable to verify the onboarding response. Please try again."
    );
  }

  const { intent } = response.data;

  if (
    intent.planId.toLowerCase() !==
      request.data.planId.toLowerCase() ||
    intent.billingCycle !== request.data.billingCycle ||
    intent.pharmacyType !==
      request.data.pharmacyDetails.pharmacy_type ||
    intent.requestedSlug !==
      request.data.pharmacyDetails.slug
  ) {
    throw new Error(
      "The onboarding response does not match your request."
    );
  }

  return response.data;
}


// Submit an unpaid membership enquiry.
// This does not verify payment or activate a subscription.
export async function createMembershipEnquiry(
  intentId: string,
  expectedAmountInPaise: number,
  expectedAccountId: string,
  authorization?: BillingSessionAuthorization
): Promise<MembershipEnquiryResponse> {
  const account = z.string().uuid().safeParse(expectedAccountId);

  const request =
    createMembershipEnquiryRequestSchema.safeParse({
      action: "create_membership_enquiry",
      intentId,
      expectedAmountInPaise,
    });

  if (!account.success || !request.success) {
    throw new Error("Invalid membership enquiry request.");
  }

  if (authorization !== undefined) {
    assertBillingSessionCurrent(
      authorization,
      account.data
    );
  }

  const payload = await callBillingApi<unknown>(
    "POST",
    request.data,
    account.data,
    authorization
  );

  const response =
    membershipEnquiryResponseSchema.safeParse(payload);

  if (!response.success) {
    throw new Error(
      "Membership enquiry could not be verified."
    );
  }

  const enquiry = response.data;

  if (
    enquiry.intentId.toLowerCase() !==
      request.data.intentId.toLowerCase() ||
    enquiry.amountInPaise !==
      request.data.expectedAmountInPaise ||
    !Number.isFinite(Date.parse(enquiry.expiresAt)) ||
    Date.parse(enquiry.expiresAt) <= Date.now() ||
    !["pending", "under_review", "approved"].includes(
      enquiry.status
    ) ||
    (enquiry.created && enquiry.status !== "pending")
  ) {
    throw new Error(
      "Membership enquiry could not be verified."
    );
  }

  if (authorization !== undefined) {
    assertBillingSessionCurrent(
      authorization,
      account.data
    );
  }

  return enquiry;
}

export async function getOnboardingQuote(
  intentId: string,
  expectedAccountId: string,
  authorization?: BillingSessionAuthorization
): Promise<z.infer<typeof onboardingQuoteResponseSchema>> {
  const uuidSchema = z.string().uuid();

  if (
    !uuidSchema.safeParse(intentId).success ||
    !uuidSchema.safeParse(expectedAccountId).success
  ) {
    throw new Error("Invalid onboarding quote request.");
  }

  const payload = await callBillingApi<unknown>(
    "GET",
    {
      action: "onboarding_quote",
      intentId,
    },
    expectedAccountId,
    authorization
  );

  const response =
    onboardingQuoteResponseSchema.safeParse(payload);

  if (
    !response.success ||
    response.data.intentId.toLowerCase() !==
      intentId.toLowerCase()
  ) {
    throw new Error(
      "Unable to verify membership pricing."
    );
  }

  if (authorization !== undefined) {
    assertBillingSessionCurrent(
      authorization,
      expectedAccountId
    );
  }

  return response.data;
}


export async function createOnboardingCheckout(
  consent: OnboardingPriceConsent,
  expectedAccountId: string,
  authorization: BillingSessionAuthorization
): Promise<ConfirmedOnboardingCheckoutResponse> {

  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );
  const accepted =
    onboardingPriceConsentSchema.safeParse(consent);

  if (
    !accepted.success ||
    !z.string().uuid().safeParse(expectedAccountId).success
  ) {
    throw new Error("Invalid onboarding checkout request.");
  }

  const request =
    confirmedOnboardingCheckoutRequestSchema.safeParse({
      action: "create_onboarding_checkout",
      ...accepted.data,
    });

  if (!request.success) {
    throw new Error("Invalid onboarding checkout request.");
  }

  const payload = await callBillingApi<unknown>(
    "POST",
    request.data,
    expectedAccountId,
    authorization
  );

  const response =
    confirmedOnboardingCheckoutResponseSchema.safeParse(payload);

  if (
    !response.success ||
    response.data.intentId.toLowerCase() !==
      accepted.data.intentId.toLowerCase() ||
    response.data.checkout.amountInPaise !==
      accepted.data.acceptedAmountInPaise ||
    response.data.checkout.currency !==
      accepted.data.currency
  ) {
    throw new Error(
      "Unable to verify the checkout response. Refresh your onboarding status before continuing."
    );
  }

  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );

  return response.data;
}

export async function verifyOnboardingPayment(
  input: z.infer<typeof onboardingPaymentVerificationInputSchema>,
  expectedAccountId: string,
  authorization: BillingSessionAuthorization
): Promise<OnboardingPaymentVerificationResponse> {

  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );
  const parsed =
    onboardingPaymentVerificationInputSchema.safeParse(input);

  if (
    !parsed.success ||
    !z.string().uuid().safeParse(expectedAccountId).success
  ) {
    throw new Error("Invalid payment verification request.");
  }

  const request =
    onboardingPaymentVerificationRequestSchema.safeParse({
      action: "verify_onboarding_payment",
      ...parsed.data,
    });

  if (!request.success) {
    throw new Error("Invalid payment verification request.");
  }

  const payload = await callBillingApi<unknown>(
    "POST",
    request.data,
    expectedAccountId,
    authorization
  );

  const response =
    onboardingPaymentVerificationResponseSchema.safeParse(payload);

  if (
    !response.success ||
    response.data.intentId.toLowerCase() !==
      parsed.data.intentId.toLowerCase() ||
    response.data.attemptId.toLowerCase() !==
      parsed.data.attemptId.toLowerCase()
  ) {
    throw new Error(
      "Unable to verify the payment response. Refresh your onboarding status before continuing."
    );
  }

  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );

  return response.data;
}

// Read-only recovery of the authenticated customer's stored payment status.
// This response does not authorize checkout or pharmacy activation.
export async function getOnboardingPaymentRecovery(
  intentId: string,
  expectedAccountId: string,
  authorization?: BillingSessionAuthorization
): Promise<OnboardingPaymentRecoveryResponse> {
  const account =
    recoveryZod.string().uuid().safeParse(expectedAccountId);

  const request =
    onboardingPaymentRecoveryRequestSchema.safeParse({
      action: "onboarding_payment_status",
      intentId,
    });

  if (!account.success || !request.success) {
    throw new Error("Invalid payment recovery request.");
  }

  const payload = await callBillingApi<unknown>(
    "GET",
    request.data,
    account.data,
    authorization
  );

  const response =
    onboardingPaymentRecoveryResponseSchema.safeParse(payload);

  if (
    !response.success ||
    response.data.intentId.toLowerCase() !==
      request.data.intentId.toLowerCase()
  ) {
    throw new Error("Payment status could not be verified.");
  }

  if (authorization !== undefined) {
    assertBillingSessionCurrent(
      authorization,
      expectedAccountId
    );
  }

  return response.data;
}

export async function reconcileOnboardingPayment(
  input: OnboardingPaymentReconciliationInput,
  expectedAccountId: string,
  authorization: BillingSessionAuthorization
): Promise<OnboardingPaymentReconciliationResponse> {

  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );
  if (
    !reconciliationZod.string().uuid()
      .safeParse(expectedAccountId).success
  ) {
    throw new Error(
      "Payment reconciliation is not authorized."
    );
  }

  const validatedInput =
    onboardingPaymentReconciliationInputSchema
      .safeParse(input);

  if (!validatedInput.success) {
    throw new Error(
      "Invalid payment reconciliation request."
    );
  }

  const request =
    onboardingPaymentReconciliationRequestSchema
      .safeParse({
        ...validatedInput.data,
        action: "reconcile_onboarding_payment",
      });

  if (!request.success) {
    throw new Error(
      "Invalid payment reconciliation request."
    );
  }

  const payload = await callBillingApi(
    "POST",
    request.data,
    expectedAccountId,
    authorization
  );

  const response =
    onboardingPaymentReconciliationResponseSchema
      .safeParse(payload);

  if (
    !response.success ||
    response.data.intentId.toLowerCase() !==
      request.data.intentId.toLowerCase() ||
    response.data.attemptId.toLowerCase() !==
      request.data.attemptId.toLowerCase()
  ) {
    throw new Error(
      "Payment reconciliation could not be verified."
    );
  }

  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );

  return response.data;
}


export type MasterMembershipEnquiryFilters = {
  page?: number;
  pageSize?: 10 | 25 | 50 | 100;
  status?:
    | "all"
    | "pending"
    | "under_review"
    | "approved"
    | "rejected"
    | "expired"
    | "cancelled";
  planId?: string;
  search?: string;
  createdFrom?: string;
  createdTo?: string;
};

export async function getMasterMembershipEnquiries(
  filters: MasterMembershipEnquiryFilters,
  expectedAccountId: string,
  authorization?: BillingSessionAuthorization
): Promise<MasterMembershipEnquiryResponse> {
  const request = {
    action: "master_membership_enquiries",
    page: String(filters.page ?? 1),
    pageSize: String(filters.pageSize ?? 25),
    status: filters.status ?? "all",
    planId: filters.planId,
    search: filters.search,
    createdFrom: filters.createdFrom,
    createdTo: filters.createdTo,
  };

  const parsed =
    masterMembershipEnquiryQuerySchema.safeParse(request);

  if (!parsed.success) {
    throw new Error("Invalid membership enquiry filters.");
  }

  if (
    typeof expectedAccountId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(expectedAccountId)
  ) {
    throw new Error("Invalid administrator account.");
  }

  if (authorization) {
    assertBillingSessionCurrent(
      authorization,
      expectedAccountId
    );
  }

  const raw = await callBillingApi<unknown>(
    "GET",
    {
      ...request,
      search: parsed.data.search,
    },
    expectedAccountId,
    authorization
  );

  if (authorization) {
    assertBillingSessionCurrent(
      authorization,
      expectedAccountId
    );
  }

  const response =
    masterMembershipEnquiryResponseSchema.safeParse(raw);

  if (!response.success) {
    throw new Error("Invalid membership enquiry response.");
  }

  const result = response.data;

  if (
    result.pagination.page !== parsed.data.page ||
    result.pagination.pageSize !== parsed.data.pageSize ||
    result.pagination.total > result.counts.total
  ) {
    throw new Error("Invalid membership enquiry pagination.");
  }

  const invalidRow = result.enquiries.some(row =>
    (
      parsed.data.status !== "all" &&
      row.effectiveStatus !== parsed.data.status
    ) ||
    (
      parsed.data.planId !== undefined &&
      row.planId.toLowerCase() !==
        parsed.data.planId.toLowerCase()
    ) ||
    (
      parsed.data.createdFrom !== undefined &&
      Date.parse(row.createdAt) <
        Date.parse(parsed.data.createdFrom)
    ) ||
    (
      parsed.data.createdTo !== undefined &&
      Date.parse(row.createdAt) >
        Date.parse(parsed.data.createdTo)
    )
  );

  const uniqueIds = new Set(
    result.enquiries.map(row =>
      row.enquiryId.toLowerCase()
    )
  );

  if (
    invalidRow ||
    uniqueIds.size !== result.enquiries.length
  ) {
    throw new Error("Invalid membership enquiry records.");
  }

  return result;
}

export async function reviewMembershipEnquiry(
  enquiryId: string,
  status: MembershipReviewStatus,
  notes: string,
  expectedAccountId: string,
  authorization: BillingSessionAuthorization
): Promise<MembershipReviewResponse> {
  const parsed = membershipReviewRequestSchema.safeParse({
    action: "review_membership_enquiry",
    enquiryId,
    status,
    notes,
  });

  if (!parsed.success) {
    throw new Error("Invalid membership review request.");
  }

  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );

  const raw = await callBillingApi<unknown>(
    "POST",
    parsed.data,
    expectedAccountId,
    authorization
  );

  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );

  const response =
    membershipReviewResponseSchema.safeParse(raw);

  if (
    !response.success ||
    response.data.enquiryId.toLowerCase() !==
      enquiryId.toLowerCase() ||
    response.data.status !== status
  ) {
    throw new Error("Invalid membership review response.");
  }

  return response.data;
}
