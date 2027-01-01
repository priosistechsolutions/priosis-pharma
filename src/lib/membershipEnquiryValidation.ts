import { z } from "zod";

export const membershipEnquiryAmountSchema = z
  .number()
  .int()
  .min(1)
  .max(9999999999);

export const createMembershipEnquiryRequestSchema = z.object({
  action: z.literal("create_membership_enquiry"),
  intentId: z.string().uuid(),
  expectedAmountInPaise: membershipEnquiryAmountSchema,
}).strict();

export const membershipEnquiryStatusSchema = z.enum([
  "pending",
  "under_review",
  "approved",
  "rejected",
  "expired",
  "cancelled",
]);

export const membershipEnquiryRpcSuccessSchema = z.object({
  outcome: z.enum(["created", "existing"]),
  enquiryId: z.string().uuid(),
  status: membershipEnquiryStatusSchema,
  amountInPaise: membershipEnquiryAmountSchema,
  expiresAt: z.string().datetime({ offset: true }),
}).strict();

export const membershipEnquiryRpcFailureSchema = z.object({
  outcome: z.enum([
    "invalid_request",
    "not_found",
    "ineligible",
    "payment_attempt_exists",
    "invalid_status",
    "expired",
    "plan_unavailable",
    "pricing_unavailable",
    "price_changed",
    "existing_quote_conflict",
  ]),
}).strict();

export const membershipEnquiryRpcResponseSchema = z.union([
  membershipEnquiryRpcSuccessSchema,
  membershipEnquiryRpcFailureSchema,
]);

export const membershipEnquiryResponseSchema = z.object({
  created: z.boolean(),
  intentId: z.string().uuid(),
  enquiryId: z.string().uuid(),
  status: membershipEnquiryStatusSchema,
  amountInPaise: membershipEnquiryAmountSchema,
  currency: z.literal("INR"),
  expiresAt: z.string().datetime({ offset: true }),
}).strict();

export type CreateMembershipEnquiryRequest = z.infer<
  typeof createMembershipEnquiryRequestSchema
>;

export type MembershipEnquiryResponse = z.infer<
  typeof membershipEnquiryResponseSchema
>;