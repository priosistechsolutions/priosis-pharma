import { z } from "zod";

import {
  expectedOnboardingPaymentSchema,
  validateOnboardingCapture,
} from "./onboardingCaptureValidation.js";

const credentialsSchema = z.object({
  keyId: z.string()
    .max(128)
    .regex(/^rzp_test_[A-Za-z0-9]+$/),
  keySecret: z.string()
    .min(1)
    .max(1024)
    .refine(value => value.trim() === value),
}).strict();

export function isValidOnboardingGatewayConfiguration(
  credentials: unknown
): boolean {
  return credentialsSchema.safeParse(credentials).success;
}

const orderRequestSchema = z.object({
  attemptId: z.string().uuid(),
  amountInPaise: z.number()
    .int()
    .positive()
    .max(9999999999),
  currency: z.literal("INR"),
  gatewayMode: z.literal("test"),
}).strict();

const orderResponseSchema = z.object({
  id: z.string()
    .max(128)
    .regex(/^order_[A-Za-z0-9]+$/),
  entity: z.literal("order"),
  amount: z.number().int().positive(),
  amount_paid: z.literal(0),
  amount_due: z.number().int().positive(),
  currency: z.literal("INR"),
  receipt: z.string(),
  status: z.literal("created"),
});

const discoveryRequestSchema = z.object({
  attemptId: z.string().uuid(),
  provider: z.literal("razorpay"),
  gatewayMode: z.literal("test"),
  providerOrderId: z.string()
    .max(128)
    .regex(/^order_[A-Za-z0-9]+$/),
  amountInPaise: z.number()
    .int()
    .positive()
    .max(9999999999),
  currency: z.literal("INR"),
}).strict();

const discoveryCollectionSchema = z.object({
  entity: z.literal("collection"),
  count: z.number().int().nonnegative().max(100),
  items: z.array(z.object({
    id: z.string()
      .max(128)
      .regex(/^pay_[A-Za-z0-9]+$/),
    entity: z.literal("payment"),
    order_id: z.string()
      .max(128)
      .regex(/^order_[A-Za-z0-9]+$/),
    status: z.enum([
      "created",
      "authorized",
      "captured",
      "refunded",
      "failed",
    ]),
    amount: z.number().int().positive(),
    currency: z.literal("INR"),
    captured: z.boolean(),
    amount_refunded: z.number().int().nonnegative(),
  })).max(100),
});

type GatewayTransport = (
  url: string,
  init: RequestInit
) => Promise<Response>;

const API_BASE = "https://api.razorpay.com/v1";

const unavailable = {
  ok: false,
  status: 503,
  message: "Payment gateway requires reconciliation.",
} as const;

// Server-only adapter.
// Transport must be supplied by trusted server code.
// No automatic retries or live-mode fallback.
export function createOnboardingRazorpayGateway(
  credentials: unknown,
  transport: GatewayTransport
) {
  const config = credentialsSchema.safeParse(credentials);

  async function request(
    path: string,
    method: "GET" | "POST",
    body?: Record<string, unknown>
  ): Promise<unknown> {
    if (!config.success) {
      throw new Error("Invalid gateway configuration.");
    }

    const authorization = Buffer.from(
      `${config.data.keyId}:${config.data.keySecret}`,
      "utf8"
    ).toString("base64");

    const controller = new AbortController();

    const timeout = setTimeout(
      () => controller.abort(),
      10000
    );

    try {
      const response = await transport(
        `${API_BASE}${path}`,
        {
          method,
          headers: {
            Authorization: `Basic ${authorization}`,
            Accept: "application/json",
            "Cache-Control": "no-store",
            "Content-Type": "application/json",
          },
          redirect: "error",
          signal: controller.signal,
          ...(body === undefined
            ? {}
            : { body: JSON.stringify(body) }),
        }
      );

      if (
        !response.ok ||
        response.redirected ||
        controller.signal.aborted
      ) {
        throw new Error("Gateway request failed.");
      }

      const payload: unknown = await response.json();

      if (controller.signal.aborted) {
        throw new Error("Gateway request timed out.");
      }

      return payload;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function createOrder(input: unknown) {
    const parsed = orderRequestSchema.safeParse(input);

    if (!parsed.success) {
      return {
        ok: false,
        status: 400,
        message: "Invalid payment order request.",
      } as const;
    }

    if (!config.success) {
      return unavailable;
    }

    const order = parsed.data;

    const receipt =
      "onb_" +
      order.attemptId.toLowerCase().replace(/-/g, "");

    try {
      const payload = await request(
        "/orders",
        "POST",
        {
          amount: order.amountInPaise,
          currency: order.currency,
          receipt,
        }
      );

      const result =
        orderResponseSchema.safeParse(payload);

      if (!result.success) {
        return unavailable;
      }

      const saved = result.data;

      if (
        saved.amount !== order.amountInPaise ||
        saved.amount_due !== order.amountInPaise ||
        saved.currency !== order.currency ||
        saved.receipt !== receipt
      ) {
        return unavailable;
      }

      return {
        ok: true,
        order: {
          provider: "razorpay",
          gatewayMode: "test",
          attemptId: order.attemptId,
          providerOrderId: saved.id,
          receipt,
          amountInPaise: saved.amount,
          currency: saved.currency,
          status: "created",
          keyId: config.data.keyId,
        },
      } as const;
    } catch {
      return unavailable;
    }
  }

  async function confirmCapturedPayment(input: unknown) {
    const parsed =
      expectedOnboardingPaymentSchema.safeParse(input);

    if (!parsed.success) {
      return {
        ok: false,
        status: 400,
        message: "Invalid payment verification request.",
      } as const;
    }

    if (!config.success) {
      return unavailable;
    }

    try {
      const expected = parsed.data;

      const payload = await request(
        "/payments/" +
          encodeURIComponent(expected.providerPaymentId),
        "GET"
      );

      const verified = validateOnboardingCapture(
        expected,
        payload
      );

      if (!verified.ok) {
        return {
          ok: false,
          status: 409,
          message: "Payment requires verification or reconciliation.",
        } as const;
      }

      return {
        ok: true,
        payment: {
          attemptId: verified.attemptId,
          provider: "razorpay",
          gatewayMode: "test",
          providerOrderId: verified.providerOrderId,
          providerPaymentId: verified.providerPaymentId,
          amountInPaise: verified.amountInPaise,
          currency: verified.currency,
        },
      } as const;
    } catch {
      return unavailable;
    }
  }

  async function discoverCapturedPayment(input: unknown) {
    const parsed = discoveryRequestSchema.safeParse(input);

    if (!parsed.success) {
      return {
        ok: false,
        status: 400,
        message: "Invalid payment discovery request.",
      } as const;
    }

    if (!config.success) {
      return unavailable;
    }

    const expected = parsed.data;

    const reconciliation = {
      ok: false,
      status: 409,
      message: "Payment requires reconciliation.",
    } as const;

    try {
      const payload = await request(
        "/orders/" +
          encodeURIComponent(expected.providerOrderId) +
          "/payments",
        "GET"
      );

      const collection =
        discoveryCollectionSchema.safeParse(payload);

      if (!collection.success) {
        return unavailable;
      }

      const { count, items } = collection.data;

      if (
        count !== items.length ||
        count >= 100 ||
        new Set(items.map(item => item.id)).size !== items.length
      ) {
        return reconciliation;
      }

      if (
        items.some(item =>
          item.order_id !== expected.providerOrderId ||
          item.amount !== expected.amountInPaise ||
          item.currency !== expected.currency ||
          item.amount_refunded !== 0 ||
          item.status === "refunded" ||
          item.captured !== (item.status === "captured")
        )
      ) {
        return reconciliation;
      }

      const candidates = items.filter(
        item => item.status === "captured"
      );

      if (candidates.length === 0) {
        return {
          ok: true,
          outcome: "capture_not_confirmed",
        } as const;
      }

      if (
        candidates.length !== 1 ||
        items.some(item => item.status === "authorized")
      ) {
        return reconciliation;
      }

      const candidate = candidates[0];

      const confirmed = await confirmCapturedPayment({
        ...expected,
        providerPaymentId: candidate.id,
      });

      if (!confirmed.ok) {
        return confirmed;
      }

      return {
        ok: true,
        outcome: "capture_confirmed",
        payment: confirmed.payment,
      } as const;
    } catch {
      return unavailable;
    }
  }

  return {
    createOrder,
    confirmCapturedPayment,
    discoverCapturedPayment,
  };
}
