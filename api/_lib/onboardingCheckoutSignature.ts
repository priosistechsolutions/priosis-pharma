import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const signatureInputSchema = z.object({
  providerOrderId: z.string()
    .max(128)
    .regex(/^order_[A-Za-z0-9]+$/),
  providerPaymentId: z.string()
    .max(128)
    .regex(/^pay_[A-Za-z0-9]+$/),
  providerSignature: z.string()
    .regex(/^[a-fA-F0-9]{64}$/),
}).strict();

const credentialsSchema = z.object({
  keyId: z.string()
    .max(128)
    .regex(/^rzp_test_[A-Za-z0-9]+$/),
  keySecret: z.string()
    .min(1)
    .max(1024)
    .refine(value => value.trim() === value),
}).strict();

export type CheckoutSignatureResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "invalid_input"
        | "invalid_configuration"
        | "invalid_signature"
        | "verification_unavailable";
    };

// The order ID must come from the stored reservation.
// Credentials must originate from trusted server configuration.
// Signature verification alone does not prove payment capture.
export function verifyOnboardingCheckoutSignature(
  input: unknown,
  credentials: unknown
): CheckoutSignatureResult {
  const parsed = signatureInputSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      reason: "invalid_input",
    };
  }

  const config = credentialsSchema.safeParse(credentials);

  if (!config.success) {
    return {
      ok: false,
      reason: "invalid_configuration",
    };
  }

  try {
    const {
      providerOrderId,
      providerPaymentId,
      providerSignature,
    } = parsed.data;

    const expected = createHmac(
      "sha256",
      config.data.keySecret
    )
      .update(
        `${providerOrderId}|${providerPaymentId}`,
        "utf8"
      )
      .digest();

    const received = Buffer.from(
      providerSignature,
      "hex"
    );

    if (
      received.length !== expected.length ||
      !timingSafeEqual(expected, received)
    ) {
      return {
        ok: false,
        reason: "invalid_signature",
      };
    }

    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: "verification_unavailable",
    };
  }
}
