import { requireSupabaseClient } from "@/services/supabaseClient";
import type { EvaluatedSubscriptionAccess } from "@/lib/billingValidation";
import type {
  BillingInvoice,
  BillingSettings,
  PaymentTransaction,
  Pharmacy,
  PharmacyType,
  PlanFeatureFlags,
  Subscription,
  SubscriptionEventNotification,
  SubscriptionPlan,
  SubscriptionStatus,
} from "@/types/database";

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
  usage: {
    domainsUsed: number;
    staffUsed: number;
    websitesUsed: number;
  };
  subscriptionHistory: Subscription[];
  transactions: PaymentTransaction[];
  invoices: BillingInvoice[];
  notifications: SubscriptionEventNotification[];
}

export interface MasterBillingOverviewBundle {
  gatewayStatus: PaymentGatewayConfigSummary;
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
    email: string;
  }>;
  plans: SubscriptionPlan[];
  subscriptions: Subscription[];
  transactions: PaymentTransaction[];
  invoices: BillingInvoice[];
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

async function getBearerToken(): Promise<string> {
  const supabase = requireSupabaseClient();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error || !session?.access_token) {
    throw new Error("Active authenticated session is required for billing operations.");
  }
  return session.access_token;
}

async function callBillingApi<T>(
  method: "GET" | "POST",
  queryOrBody: Record<string, unknown>
): Promise<T> {
  const token = await getBearerToken();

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

  const response = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body,
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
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
