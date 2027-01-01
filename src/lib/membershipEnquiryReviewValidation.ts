import { z } from "zod";

export const membershipReviewStatusSchema = z.enum([
  "under_review",
  "approved",
  "rejected",
]);

export const membershipReviewRequestSchema = z.object({
  action: z.literal("review_membership_enquiry"),
  enquiryId: z.string().uuid(),
  status: membershipReviewStatusSchema,
  notes: z.string().trim().max(1000).optional(),
}).strict();

export const membershipReviewResponseSchema = z.object({
  outcome: z.literal("updated"),
  enquiryId: z.string().uuid(),
  status: membershipReviewStatusSchema,
  reviewedAt: z.string().datetime({ offset: true }),
}).strict();

export type MembershipReviewStatus =
  z.infer<typeof membershipReviewStatusSchema>;

export type MembershipReviewResponse =
  z.infer<typeof membershipReviewResponseSchema>;