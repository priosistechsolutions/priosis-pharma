import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addCalendarMonthsUtc, getMonthsForBillingDuration } from "../../src/lib/membershipPricing.js";
import type {
  BillingSettings,
  PaymentTransaction,
  Pharmacy,
  Subscription,
  SubscriptionPlan,
} from "../../src/types/database.js";

export function generateUniqueInvoiceNumber(prefix = "INV", now = new Date()): string {
  const datePart = now.toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${datePart}-${suffix}`;
}

export function addBillingPeriod(
  startDate: Date,
  cycle: "monthly" | "half_yearly" | "yearly" | "annual"
): Date {
  return addCalendarMonthsUtc(startDate, getMonthsForBillingDuration(cycle));
}

export async function getOrDefaultBillingSettings(
  admin: SupabaseClient
): Promise<BillingSettings> {
  const { data } = await admin
    .from("billing_settings")
    .select("*")
    .eq("setting_key", "default")
    .maybeSingle();

  if (data) return data as BillingSettings;

  return {
    id: "default",
    setting_key: "default",
    currency: "INR",
    grace_period_days: 7,
    tax_enabled: false,
    tax_label: "Tax (Configurable)",
    tax_rate_percent: 0,
    tax_registration_number: null,
    seller_legal_name: "PRIOSIS PHARMA",
    seller_address: null,
    invoice_prefix: "INV",
    notes: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export async function recordSubscriptionNotification(
  admin: SupabaseClient,
  params: {
    pharmacyId: string;
    subscriptionId?: string | null;
    eventType:
      | "trial_started"
      | "trial_ending"
      | "upcoming_renewal"
      | "payment_succeeded"
      | "payment_failed"
      | "invoice_generated"
      | "subscription_upgraded"
      | "subscription_downgraded"
      | "cancellation_confirmed"
      | "subscription_expired"
      | "refund_recorded"
      | "subscription_renewed"
      | "grace_period_started";
    title: string;
    message: string;
    severity?: "info" | "success" | "warning" | "error";
    metadata?: Record<string, unknown>;
  }
) {
  await admin.from("subscription_events").insert({
    pharmacy_id: params.pharmacyId,
    subscription_id: params.subscriptionId ?? null,
    event_type: params.eventType,
    title: params.title,
    message: params.message,
    severity: params.severity ?? "info",
    metadata: params.metadata ?? {},
  });
}

/**
 * Idempotently marks a payment transaction captured, activates/upgrades/renews the pharmacy's
 * current subscription, generates a unique invoice from verified billing figures, and records
 * audit & notification events.
 */
export async function confirmCapturedPaymentAndActivateSubscription(
  admin: SupabaseClient,
  params: {
    transaction: PaymentTransaction;
    providerPaymentId: string;
    actorUserId?: string | null;
    verifiedSource: "checkout_verify" | "webhook";
  }
) {
  const tx = params.transaction;

  // Idempotency guard: if transaction already captured & invoiced, never double-apply!
  if (tx.status === "captured") {
    const { data: existingInvoice } = await admin
      .from("billing_invoices")
      .select("*")
      .eq("transaction_id", tx.id)
      .maybeSingle();

    const { data: currentSub } = await admin
      .from("subscriptions")
      .select("*")
      .eq("pharmacy_id", tx.pharmacy_id)
      .eq("is_current", true)
      .maybeSingle();

    if (existingInvoice) {
      return {
        alreadyConfirmed: true,
        transaction: tx,
        subscription: currentSub,
        invoice: existingInvoice,
      };
    }
  }

  const now = new Date();
  const nowIso = now.toISOString();

  const { data: updatedTx, error: txErr } = await admin
    .from("payment_transactions")
    .update({
      status: "captured",
      provider_payment_id: params.providerPaymentId,
      verified_at: nowIso,
      failure_reason: null,
    })
    .eq("id", tx.id)
    .select("*")
    .single();

  if (txErr) {
    throw new Error(txErr.message);
  }

  const [{ data: pharmacy }, { data: plan }, { data: prevSub }, billingSettings] =
    await Promise.all([
      admin.from("pharmacies").select("*").eq("id", tx.pharmacy_id).maybeSingle(),
      admin.from("subscription_plans").select("*").eq("id", tx.plan_id).maybeSingle(),
      admin
        .from("subscriptions")
        .select("*")
        .eq("pharmacy_id", tx.pharmacy_id)
        .eq("is_current", true)
        .maybeSingle(),
      getOrDefaultBillingSettings(admin),
    ]);

  const typedPlan = (plan as SubscriptionPlan | null) ?? null;
  const typedPrevSub = (prevSub as Subscription | null) ?? null;
  const typedPharmacy = (pharmacy as Pharmacy | null) ?? null;

  const periodStart = now;
  const periodEnd = addBillingPeriod(periodStart, tx.billing_cycle);
  const periodStartIso = periodStart.toISOString();
  const periodEndIso = periodEnd.toISOString();

  const isUpgrade = Boolean(
    typedPrevSub && tx.plan_id && typedPrevSub.plan_id !== tx.plan_id
  );
  const isRenewal = Boolean(
    typedPrevSub && tx.plan_id && typedPrevSub.plan_id === tx.plan_id
  );

  let activeSubscription: Subscription;

  if (typedPrevSub && !isUpgrade) {
    const historyEntry = {
      type: "payment_captured",
      transactionId: tx.id,
      amount: tx.total_amount,
      at: nowIso,
      source: params.verifiedSource,
    };
    const nextHistory = [...(typedPrevSub.billing_history ?? []), historyEntry].slice(-50);

    const { data: renewed, error: renewErr } = await admin
      .from("subscriptions")
      .update({
        status: "active",
        billing_cycle: tx.billing_cycle,
        current_period_start: periodStartIso,
        current_period_end: periodEndIso,
        renewal_date: periodEndIso,
        grace_period_ends_at: null,
        cancel_at_period_end: false,
        canceled_at: null,
        payment_status: "paid",
        provider: tx.provider,
        last_payment_at: nowIso,
        pending_plan_id: null,
        billing_history: nextHistory,
      })
      .eq("id", typedPrevSub.id)
      .select("*")
      .single();

    if (renewErr) throw new Error(renewErr.message);
    activeSubscription = renewed as Subscription;
  } else {
    if (typedPrevSub) {
      await admin
        .from("subscriptions")
        .update({ is_current: false })
        .eq("id", typedPrevSub.id);
    }

    const { data: createdSub, error: createSubErr } = await admin
      .from("subscriptions")
      .insert({
        pharmacy_id: tx.pharmacy_id,
        plan_id: tx.plan_id,
        status: "active",
        billing_cycle: tx.billing_cycle,
        start_date: periodStartIso,
        current_period_start: periodStartIso,
        current_period_end: periodEndIso,
        renewal_date: periodEndIso,
        payment_status: "paid",
        provider: tx.provider,
        last_payment_at: nowIso,
        is_current: true,
        billing_history: [
          {
            type: isUpgrade ? "plan_upgraded" : "subscription_started",
            transactionId: tx.id,
            amount: tx.total_amount,
            at: nowIso,
            source: params.verifiedSource,
          },
        ],
      })
      .select("*")
      .single();

    if (createSubErr) throw new Error(createSubErr.message);
    activeSubscription = createdSub as Subscription;
  }

  // Link subscription_id cleanly back onto payment_transactions if missing
  if (!tx.subscription_id) {
    await admin
      .from("payment_transactions")
      .update({ subscription_id: activeSubscription.id })
      .eq("id", tx.id);
  }

  // Generate Invoice ONLY from verified transaction & settings (never duplicate!)
  const { data: priorInv } = await admin
    .from("billing_invoices")
    .select("*")
    .eq("transaction_id", tx.id)
    .maybeSingle();

  let invoice = priorInv;
  if (!invoice) {
    const invoiceNumber = generateUniqueInvoiceNumber(billingSettings.invoice_prefix, now);
    const planLabel = typedPlan?.name ?? "Subscription Plan";
    const { data: insertedInvoice, error: invErr } = await admin
      .from("billing_invoices")
      .insert({
        invoice_number: invoiceNumber,
        pharmacy_id: tx.pharmacy_id,
        subscription_id: activeSubscription.id,
        transaction_id: tx.id,
        plan_name: planLabel,
        billing_cycle: tx.billing_cycle,
        period_start: periodStartIso,
        period_end: periodEndIso,
        invoice_date: nowIso,
        due_date: periodStartIso,
        currency: tx.currency,
        line_items: [
          {
            description: `${planLabel} (${tx.billing_cycle} subscription)`,
            quantity: 1,
            unitAmount: tx.subtotal_amount,
            amount: tx.subtotal_amount,
          },
        ],
        subtotal_amount: tx.subtotal_amount,
        discount_amount: tx.discount_amount,
        tax_label: billingSettings.tax_enabled ? billingSettings.tax_label : null,
        tax_rate_percent: billingSettings.tax_enabled ? billingSettings.tax_rate_percent : 0,
        tax_amount: tx.tax_amount,
        total_amount: tx.total_amount,
        payment_status: "paid",
        provider_transaction_ref: params.providerPaymentId,
        billing_snapshot: typedPharmacy
          ? {
              pharmacy_name: typedPharmacy.pharmacy_name,
              organization_name: typedPharmacy.organization_name,
              email: typedPharmacy.email,
              address_line1: typedPharmacy.address_line1,
              city: typedPharmacy.city,
              state: typedPharmacy.state,
              postal_code: typedPharmacy.postal_code,
              country: typedPharmacy.country,
            }
          : {},
        tax_snapshot: {
          seller_legal_name: billingSettings.seller_legal_name,
          seller_address: billingSettings.seller_address,
          tax_registration_number: billingSettings.tax_registration_number,
          tax_enabled: billingSettings.tax_enabled,
        },
      })
      .select("*")
      .single();

    if (invErr) throw new Error(invErr.message);
    if (
      !insertedInvoice ||
      typeof insertedInvoice.invoice_number !== "string" ||
      !insertedInvoice.invoice_number.trim()
    ) {
      throw new Error("Database did not return a valid invoice number.");
    }

    invoice = insertedInvoice;
    const issuedInvoiceNumber = insertedInvoice.invoice_number;

    await recordSubscriptionNotification(admin, {
      pharmacyId: tx.pharmacy_id,
      subscriptionId: activeSubscription.id,
      eventType: "invoice_generated",
      title: `Invoice ${issuedInvoiceNumber} Issued`,
      message: `Paid invoice ${issuedInvoiceNumber} for INR ${Number(tx.total_amount).toFixed(2)} is ready for download.`,
      severity: "info",
      metadata: { invoice_id: invoice.id, invoice_number: issuedInvoiceNumber },
    });
  }

  await recordSubscriptionNotification(admin, {
    pharmacyId: tx.pharmacy_id,
    subscriptionId: activeSubscription.id,
    eventType: "payment_succeeded",
    title: "Subscription Payment Confirmed",
    message: `Payment of INR ${Number(tx.total_amount).toFixed(2)} verified via ${tx.provider} (${params.providerPaymentId}).`,
    severity: "success",
    metadata: { transaction_id: tx.id, provider_payment_id: params.providerPaymentId },
  });

  if (isUpgrade || isRenewal) {
    await recordSubscriptionNotification(admin, {
      pharmacyId: tx.pharmacy_id,
      subscriptionId: activeSubscription.id,
      eventType: isUpgrade ? "subscription_upgraded" : "subscription_renewed",
      title: isUpgrade ? `Upgraded to ${typedPlan?.name ?? "Plan"}` : "Subscription Renewed",
      message: `Active coverage runs through ${periodEndIso.slice(0, 10)}.`,
      severity: "success",
    });
  }

  await admin.from("audit_logs").insert({
    pharmacy_id: tx.pharmacy_id,
    actor_user_id: params.actorUserId ?? tx.initiated_by ?? null,
    action: "billing.payment_verified",
    resource_type: "payment_transaction",
    resource_id: tx.id,
    metadata: {
      provider_payment_id: params.providerPaymentId,
      total_amount: tx.total_amount,
      plan_id: tx.plan_id,
      source: params.verifiedSource,
    },
  });

  return {
    alreadyConfirmed: false,
    transaction: updatedTx,
    subscription: activeSubscription,
    invoice,
  };
}
