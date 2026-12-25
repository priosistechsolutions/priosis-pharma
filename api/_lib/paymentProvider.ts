import crypto from "node:crypto";

export interface GatewayConfigStatus {
  provider: string;
  configured: boolean;
  webhookConfigured: boolean;
  mode: "test" | "live" | "unconfigured";
  missing: string[];
}

export interface CreateGatewayOrderInput {
  amountInr: number;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface CreatedGatewayOrder {
  providerOrderId: string;
  keyId: string;
  amountSubunits: number;
  currency: string;
  checkoutScriptUrl: string;
}

export interface FetchedGatewayPayment {
  id: string;
  orderId: string | null;
  status: string;
  amountInr: number;
  method?: string;
  errorDescription?: string | null;
}

export interface RefundGatewayResult {
  refundId: string;
  status: string;
  amountInr: number;
}

export interface PaymentGatewayAdapter {
  readonly providerCode: string;
  getConfigStatus(): GatewayConfigStatus;
  createOrder(input: CreateGatewayOrderInput): Promise<CreatedGatewayOrder>;
  verifyCheckoutSignature(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean;
  fetchPayment(paymentId: string): Promise<FetchedGatewayPayment>;
  verifyWebhookSignature(rawBody: Buffer | string, signatureHeader: string): boolean;
  createRefund(input: {
    paymentId: string;
    amountInr?: number;
    notes?: Record<string, string>;
  }): Promise<RefundGatewayResult>;
}

export class PaymentGatewayError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 502, code = "gateway_error") {
    super(message);
    this.name = "PaymentGatewayError";
    this.status = status;
    this.code = code;
  }
}

function safeHexHmacEquals(expectedHex: string, receivedSig: string): boolean {
  const cleanReceived = receivedSig.trim().toLowerCase();
  if (!cleanReceived || cleanReceived.length !== expectedHex.length) {
    return false;
  }
  return crypto.timingSafeEqual(
    Buffer.from(expectedHex, "utf8"),
    Buffer.from(cleanReceived, "utf8")
  );
}

export class RazorpayGatewayAdapter implements PaymentGatewayAdapter {
  readonly providerCode = "razorpay";
  private readonly apiBase = "https://api.razorpay.com/v1";

  private getKeys() {
    const keyId = (process.env.RAZORPAY_KEY_ID ?? "").trim();
    const keySecret = (process.env.RAZORPAY_KEY_SECRET ?? "").trim();
    const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET ?? "").trim();
    return { keyId, keySecret, webhookSecret };
  }

  getConfigStatus(): GatewayConfigStatus {
    const { keyId, keySecret, webhookSecret } = this.getKeys();
    const missing: string[] = [];
    if (!keyId) missing.push("RAZORPAY_KEY_ID");
    if (!keySecret) missing.push("RAZORPAY_KEY_SECRET");
    if (!webhookSecret) missing.push("RAZORPAY_WEBHOOK_SECRET");

    const mode: GatewayConfigStatus["mode"] = !keyId
      ? "unconfigured"
      : keyId.startsWith("rzp_test_")
        ? "test"
        : keyId.startsWith("rzp_live_")
          ? "live"
          : "unconfigured";

    return {
      provider: this.providerCode,
      configured: Boolean(keyId && keySecret),
      webhookConfigured: Boolean(webhookSecret),
      mode,
      missing,
    };
  }

  private getBasicAuthHeader(): string {
    const { keyId, keySecret } = this.getKeys();
    if (!keyId || !keySecret) {
      throw new PaymentGatewayError(
        "Razorpay API credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured.",
        503,
        "missing_credentials"
      );
    }
    return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  }

  async createOrder(input: CreateGatewayOrderInput): Promise<CreatedGatewayOrder> {
    const { keyId } = this.getKeys();
    const authHeader = this.getBasicAuthHeader();
    const amountSubunits = Math.round(input.amountInr * 100);

    const response = await fetch(`${this.apiBase}/orders`, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amountSubunits,
        currency: input.currency || "INR",
        receipt: input.receipt,
        notes: input.notes ?? {},
      }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      amount?: number;
      currency?: string;
      error?: { description?: string };
    };

    if (!response.ok || !payload.id) {
      throw new PaymentGatewayError(
        payload.error?.description || `Razorpay order creation failed with HTTP ${response.status}.`,
        response.status || 502,
        "order_create_failed"
      );
    }

    return {
      providerOrderId: payload.id,
      keyId,
      amountSubunits: payload.amount ?? amountSubunits,
      currency: payload.currency || "INR",
      checkoutScriptUrl: "https://checkout.razorpay.com/v1/checkout.js",
    };
  }

  verifyCheckoutSignature(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean {
    const { keySecret } = this.getKeys();
    if (!keySecret) {
      throw new PaymentGatewayError(
        "RAZORPAY_KEY_SECRET is not configured for payment verification.",
        503,
        "missing_credentials"
      );
    }

    const expectedHex = crypto
      .createHmac("sha256", keySecret)
      .update(`${input.orderId.trim()}|${input.paymentId.trim()}`)
      .digest("hex")
      .toLowerCase();

    return safeHexHmacEquals(expectedHex, input.signature);
  }

  async fetchPayment(paymentId: string): Promise<FetchedGatewayPayment> {
    const authHeader = this.getBasicAuthHeader();
    const response = await fetch(
      `${this.apiBase}/payments/${encodeURIComponent(paymentId)}`,
      {
        headers: { Authorization: authHeader },
      }
    );

    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      order_id?: string | null;
      status?: string;
      amount?: number;
      method?: string;
      error_description?: string | null;
      error?: { description?: string };
    };

    if (!response.ok || !payload.id) {
      throw new PaymentGatewayError(
        payload.error?.description || `Unable to verify payment status from Razorpay (HTTP ${response.status}).`,
        response.status || 502,
        "fetch_payment_failed"
      );
    }

    return {
      id: payload.id,
      orderId: payload.order_id ?? null,
      status: payload.status ?? "unknown",
      amountInr: typeof payload.amount === "number" ? payload.amount / 100 : 0,
      method: payload.method,
      errorDescription: payload.error_description ?? null,
    };
  }

  verifyWebhookSignature(rawBody: Buffer | string, signatureHeader: string): boolean {
    const { webhookSecret } = this.getKeys();
    if (!webhookSecret) {
      throw new PaymentGatewayError(
        "RAZORPAY_WEBHOOK_SECRET is not configured.",
        503,
        "missing_webhook_secret"
      );
    }

    const expectedHex = crypto
      .createHmac("sha256", webhookSecret)
      .update(rawBody)
      .digest("hex")
      .toLowerCase();

    return safeHexHmacEquals(expectedHex, signatureHeader);
  }

  async createRefund(input: {
    paymentId: string;
    amountInr?: number;
    notes?: Record<string, string>;
  }): Promise<RefundGatewayResult> {
    const authHeader = this.getBasicAuthHeader();
    const bodyPayload: Record<string, unknown> = {
      notes: input.notes ?? {},
    };
    if (input.amountInr !== undefined) {
      bodyPayload.amount = Math.round(input.amountInr * 100);
    }

    const response = await fetch(
      `${this.apiBase}/payments/${encodeURIComponent(input.paymentId)}/refund`,
      {
        method: "POST",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(bodyPayload),
      }
    );

    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      status?: string;
      amount?: number;
      error?: { description?: string };
    };

    if (!response.ok || !payload.id) {
      throw new PaymentGatewayError(
        payload.error?.description || `Razorpay refund request failed with HTTP ${response.status}.`,
        response.status || 502,
        "refund_failed"
      );
    }

    return {
      refundId: payload.id,
      status: payload.status ?? "processed",
      amountInr: typeof payload.amount === "number" ? payload.amount / 100 : input.amountInr ?? 0,
    };
  }
}

export function getPaymentGatewayAdapter(
  provider = (process.env.PAYMENT_PROVIDER ?? "razorpay").trim().toLowerCase()
): PaymentGatewayAdapter {
  if (provider === "razorpay") {
    return new RazorpayGatewayAdapter();
  }
  throw new PaymentGatewayError(
    `Unsupported payment gateway adapter '${provider}'.`,
    501,
    "unsupported_provider"
  );
}
