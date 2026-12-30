import { randomUUID } from "node:crypto";
import { z } from "zod";

const mockOrderRequestSchema = z.object({
  attemptId: z.string().uuid(),
  amountInPaise: z.number().int().positive().max(9999999999),
  currency: z.literal("INR"),
  gatewayMode: z.literal("test"),
}).strict();

export type MockOnboardingOrderRequest = z.infer<
  typeof mockOrderRequestSchema
>;

export const mockOnboardingOrderSchema = z.object({
  provider: z.literal("mock"),
  gatewayMode: z.literal("test"),
  attemptId: z.string().uuid(),
  providerOrderId: z.string().regex(/^mock_order_[a-f0-9]{32}$/),
  receipt: z.string().regex(/^onb_[a-f0-9]{32}$/),
  amountInPaise: z.number().int().positive().max(9999999999),
  currency: z.literal("INR"),
  status: z.literal("created"),
}).strict();

export type MockOnboardingOrder = z.infer<
  typeof mockOnboardingOrderSchema
>;

// Offline simulator only. Never use these orders as Razorpay orders.
export function createMockOnboardingOrder(
  input: unknown
): MockOnboardingOrder {
  const parsed = mockOrderRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new Error("Invalid mock onboarding order request.");
  }

  const request = parsed.data;

  const receipt =
    "onb_" + request.attemptId.toLowerCase().replace(/-/g, "");

  return mockOnboardingOrderSchema.parse({
    provider: "mock",
    gatewayMode: "test",
    attemptId: request.attemptId,
    providerOrderId:
      "mock_order_" + randomUUID().replace(/-/g, ""),
    receipt,
    amountInPaise: request.amountInPaise,
    currency: request.currency,
    status: "created",
  });
}
