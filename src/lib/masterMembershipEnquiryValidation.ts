import { z } from "zod";
import {
  membershipEnquiryAmountSchema,
  membershipEnquiryStatusSchema,
} from "./membershipEnquiryValidation.js";

const dateTimeSchema = z.string().datetime({
  offset: true,
});

const pageSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,3}$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(1000));

const pageSizeSchema = z
  .enum(["10", "25", "50", "100"])
  .transform(Number);

export const masterMembershipEnquiryQuerySchema = z.object({
  action: z.literal("master_membership_enquiries"),

  page: pageSchema.optional().default("1"),

  pageSize: pageSizeSchema.optional().default("25"),

  status: z.union([
    z.literal("all"),
    membershipEnquiryStatusSchema,
  ]).optional().default("all"),

  planId: z.string().uuid().optional(),

  search: z.string()
    .trim()
    .max(100)
    .refine(
      // eslint-disable-next-line no-control-regex
      value => !/[\u0000-\u001f\u007f]/.test(value),
      "Invalid search text."
    )
    .optional(),

  createdFrom: dateTimeSchema.optional(),

  createdTo: dateTimeSchema.optional(),
}).strict().superRefine((value, ctx) => {
  if (
    value.createdFrom &&
    value.createdTo &&
    Date.parse(value.createdFrom) >
      Date.parse(value.createdTo)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["createdTo"],
      message: "Invalid date range.",
    });
  }
});

export const masterMembershipEnquiryRowSchema = z.object({
  enquiryId: z.string().uuid(),

  intentId: z.string().uuid(),

  pharmacyName: z.string().trim().min(2).max(140),

  pharmacyType: z.enum(["retail", "hospital"]),

  requestedSlug: z.string().min(2).max(80),

  planId: z.string().uuid(),

  currentPlanName: z.string().trim().min(1).max(140),

  billingCycle: z.enum(["monthly", "annual"]),

  amountInPaise: membershipEnquiryAmountSchema,

  currency: z.literal("INR"),

  status: membershipEnquiryStatusSchema,

  effectiveStatus: membershipEnquiryStatusSchema,

  createdAt: dateTimeSchema,

  updatedAt: dateTimeSchema,

  expiresAt: dateTimeSchema,

  reviewedAt: dateTimeSchema.nullable(),

  reviewNotes: z.string().max(1000).nullable().optional(),
}).strict();

const countSchema = z.number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER);

export const masterMembershipEnquiryCountsSchema = z.object({
  total: countSchema,
  pending: countSchema,
  under_review: countSchema,
  approved: countSchema,
  rejected: countSchema,
  expired: countSchema,
  cancelled: countSchema,
}).strict().refine(
  counts =>
    counts.total ===
      counts.pending +
      counts.under_review +
      counts.approved +
      counts.rejected +
      counts.expired +
      counts.cancelled,
  "Invalid enquiry totals."
);

export const masterMembershipEnquiryResponseSchema = z.object({
  enquiries: z.array(
    masterMembershipEnquiryRowSchema
  ).max(100),

  counts: masterMembershipEnquiryCountsSchema,

  pagination: z.object({
    page: z.number().int().min(1).max(1000),

    pageSize: z.union([
      z.literal(10),
      z.literal(25),
      z.literal(50),
      z.literal(100),
    ]),

    total: countSchema,
  }).strict(),

  asOf: dateTimeSchema,
}).strict().superRefine((value, ctx) => {
  if (
    value.enquiries.length >
    value.pagination.pageSize
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["enquiries"],
      message: "Invalid page size.",
    });
  }

  if (
    value.enquiries.length >
    value.pagination.total
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["pagination", "total"],
      message: "Invalid pagination total.",
    });
  }
});

export type MasterMembershipEnquiryQuery = z.infer<
  typeof masterMembershipEnquiryQuerySchema
>;

export type MasterMembershipEnquiryRow = z.infer<
  typeof masterMembershipEnquiryRowSchema
>;

export type MasterMembershipEnquiryResponse = z.infer<
  typeof masterMembershipEnquiryResponseSchema
>;