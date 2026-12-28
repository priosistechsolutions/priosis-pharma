import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createServiceClient } from "./_lib/googleOAuth.js";
import {
  confirmCapturedPaymentAndActivateSubscription,
  getOrDefaultBillingSettings,
  recordSubscriptionNotification,
} from "./_lib/billingSettlement.js";
import { getPaymentGatewayAdapter } from "./_lib/paymentProvider.js";
import type { PaymentTransaction } from "../src/types/database.js";

export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_WEBHOOK_BYTES = 1024 * 1024; // 1 MB cap to prevent body-buffer DoS

class WebhookPayloadTooLargeError extends Error {
  constructor() {
    super("Webhook payload exceeds 1 MB limit.");
  }
}

async function readRawWebhookBody(req: VercelRequest): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.byteLength > MAX_WEBHOOK_BYTES) throw new WebhookPayloadTooLargeError();
    return req.body;
  }
  if (typeof req.body === "string") {
    const buf = Buffer.from(req.body, "utf8");
    if (buf.byteLength > MAX_WEBHOOK_BYTES) throw new WebhookPayloadTooLargeError();
    return buf;
  }
  if (req.body && typeof req.body === "object" && Object.keys(req.body).length > 0) {
    const buf = Buffer.from(JSON.stringify(req.body), "utf8");
    if (buf.byteLength > MAX_WEBHOOK_BYTES) throw new WebhookPayloadTooLargeError();
    return buf;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req as AsyncIterable<Buffer | string>) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_WEBHOOK_BYTES) {
      throw new WebhookPayloadTooLargeError();
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  let admin;
  try {
    admin = createServiceClient();
  } catch (err) {
    return res.status(503).json({
      error: err instanceof Error ? err.message : "Server backend not configured.",
    });
  }

  const gateway = getPaymentGatewayAdapter();
  const gatewayStatus = gateway.getConfigStatus();
  if (!gatewayStatus.webhookConfigured) {
    return res.status(503).json({
      error: "Payment webhook secret (RAZORPAY_WEBHOOK_SECRET) is not configured.",
    });
  }

  const signature =
    typeof req.headers["x-razorpay-signature"] === "string"
      ? req.headers["x-razorpay-signature"].trim()
      : "";
  const eventId =
    typeof req.headers["x-razorpay-event-id"] === "string"
      ? req.headers["x-razorpay-event-id"].trim()
      : "";

  if (!signature || !eventId) {
    return res.status(400).json({
      error: "Missing required X-Razorpay-Signature or X-Razorpay-Event-Id header.",
    });
  }

  let rawBody: Buffer;
  try {
    rawBody = await readRawWebhookBody(req);
  } catch (err) {
    if (err instanceof WebhookPayloadTooLargeError) {
      return res.status(413).json({ error: err.message });
    }
    return res.status(400).json({ error: "Unable to read webhook request body." });
  }
  let sigValid = false;
  try {
    sigValid = gateway.verifyWebhookSignature(rawBody, signature);
  } catch {
    sigValid = false;
  }

  if (!sigValid) {
    return res.status(401).json({ error: "Invalid payment webhook signature." });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
  } catch {
    return res.status(400).json({ error: "Invalid JSON webhook payload." });
  }

  const eventType = typeof payload.event === "string" ? payload.event : "unknown";

  // Idempotent event deduplication check
  const { data: existingEvent } = await admin
    .from("billing_webhook_events")
    .select("id, processing_status")
    .eq("provider", gateway.providerCode)
    .eq("provider_event_id", eventId)
    .maybeSingle();

  if (existingEvent) {
    return res.status(200).json({
      received: true,
      duplicate: true,
      eventId,
    });
  }

  const { error: insertEventErr } = await admin.from("billing_webhook_events").insert({
    provider: gateway.providerCode,
    provider_event_id: eventId,
    event_type: eventType,
    signature_verified: true,
    processing_status: "processed",
    payload_summary: { event: eventType, account_id: payload.account_id ?? null },
  });

  if (insertEventErr) {
    // Unique constraint race safety (concurrent webhook retry)
    if (insertEventErr.code === "23505") {
      return res.status(200).json({ received: true, duplicate: true, eventId });
    }
    return res.status(500).json({ error: "Failed to record webhook idempotency ledger." });
  }

  try {
    const innerPayload = (payload.payload ?? {}) as {
      payment?: { entity?: Record<string, unknown> };
      order?: { entity?: Record<string, unknown> };
      refund?: { entity?: Record<string, unknown> };
    };
    const paymentEntity = innerPayload.payment?.entity;
    const orderEntity = innerPayload.order?.entity;
    const refundEntity = innerPayload.refund?.entity;

    if (eventType === "payment.captured" || eventType === "order.paid") {
      const orderId =
        (paymentEntity?.order_id as string | undefined) ||
        (orderEntity?.id as string | undefined) ||
        null;
      const paymentId = (paymentEntity?.id as string | undefined) || null;

      if (orderId && paymentId) {
        const { data: tx } = await admin
          .from("payment_transactions")
          .select("*")
          .eq("provider_order_id", orderId)
          .maybeSingle();

        if (tx) {
          await confirmCapturedPaymentAndActivateSubscription(admin, {
            transaction: tx as PaymentTransaction,
            providerPaymentId: paymentId,
            verifiedSource: "webhook",
          });
        }
      }
    } else if (eventType === "payment.failed") {
      const orderId = (paymentEntity?.order_id as string | undefined) || null;
      const paymentId = (paymentEntity?.id as string | undefined) || null;
      const reason =
        (paymentEntity?.error_description as string | undefined) ||
        "Payment failed at payment gateway.";

      if (orderId) {
        const { data: tx } = await admin
          .from("payment_transactions")
          .select("*")
          .eq("provider_order_id", orderId)
          .maybeSingle();

        if (tx && tx.status !== "captured") {
          await admin
            .from("payment_transactions")
            .update({
              status: "failed",
              provider_payment_id: paymentId ?? tx.provider_payment_id,
              failure_reason: reason,
            })
            .eq("id", tx.id);

          const billingSettings = await getOrDefaultBillingSettings(admin);
          const graceEnds = new Date(
            Date.now() + billingSettings.grace_period_days * 86_400_000
          ).toISOString();

          await admin
            .from("subscriptions")
            .update({
              status: "past_due",
              payment_status: "failed",
              grace_period_ends_at: graceEnds,
            })
            .eq("pharmacy_id", tx.pharmacy_id)
            .eq("is_current", true);

          await recordSubscriptionNotification(admin, {
            pharmacyId: tx.pharmacy_id,
            subscriptionId: tx.subscription_id,
            eventType: "payment_failed",
            title: "Subscription Payment Failed",
            message: `${reason} Grace period active until ${graceEnds.slice(0, 10)}.`,
            severity: "error",
            metadata: { orderId, paymentId },
          });
        }
      }
    } else if (eventType === "refund.processed") {
      const paymentId = (refundEntity?.payment_id as string | undefined) || null;
      const refundId = (refundEntity?.id as string | undefined) || null;
      const refundAmountSubunits =
        typeof refundEntity?.amount === "number" ? refundEntity.amount : 0;
      const refundAmountInr = Math.round(refundAmountSubunits) / 100;

      if (paymentId) {
        const { data: tx } = await admin
          .from("payment_transactions")
          .select("*")
          .eq("provider_payment_id", paymentId)
          .maybeSingle();

        if (tx) {
          const typedTx = tx as PaymentTransaction;
          const totalRefunded = Math.min(
            Number(typedTx.total_amount),
            refundAmountInr > 0 ? refundAmountInr : Number(typedTx.total_amount)
          );
          const isFull = totalRefunded >= Number(typedTx.total_amount);

          await admin
            .from("payment_transactions")
            .update({
              provider_refund_id: refundId,
              refunded_amount: totalRefunded,
              status: isFull ? "refunded" : "partially_refunded",
              refunded_at: new Date().toISOString(),
            })
            .eq("id", typedTx.id);

          if (isFull) {
            await admin
              .from("billing_invoices")
              .update({ payment_status: "refunded" })
              .eq("transaction_id", typedTx.id);
          }

          await recordSubscriptionNotification(admin, {
            pharmacyId: typedTx.pharmacy_id,
            subscriptionId: typedTx.subscription_id,
            eventType: "refund_recorded",
            title: isFull ? "Full Refund Processed" : "Partial Refund Processed",
            message: `Refund of INR ${totalRefunded.toFixed(2)} recorded (${refundId ?? paymentId}).`,
            severity: "info",
          });
        }
      }
    }

    await admin
      .from("billing_webhook_events")
      .update({ processed_at: new Date().toISOString() })
      .eq("provider", gateway.providerCode)
      .eq("provider_event_id", eventId);

    return res.status(200).json({ received: true, eventId, eventType });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed processing webhook event.";
    await admin
      .from("billing_webhook_events")
      .update({ processing_status: "failed", error_message: message })
      .eq("provider", gateway.providerCode)
      .eq("provider_event_id", eventId);

    return res.status(500).json({ error: message });
  }
}
