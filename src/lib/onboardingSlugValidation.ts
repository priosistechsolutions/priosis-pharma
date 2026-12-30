import { z } from "zod";
import { SLUG_REGEX } from "./domainValidation.js";

export const RESERVED_ONBOARDING_SLUGS = [
  "www",
  "admin",
  "app",
  "priosispharma",
  "api",
  "auth",
  "login",
  "dashboard",
  "portal",
  "mail",
  "smtp",
  "ftp",
  "cdn",
  "static",
  "assets",
  "support",
  "billing",
  "status",
  "localhost",
] as const;

const reservedSlugs = new Set<string>(
  RESERVED_ONBOARDING_SLUGS
);

export const onboardingSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Slug must contain at least 2 characters.")
  .max(63, "Slug cannot exceed 63 characters.")
  .regex(
    SLUG_REGEX,
    "Use lowercase letters, numbers, and single hyphens."
  )
  .refine(
    (slug) => !reservedSlugs.has(slug),
    "This subdomain is reserved by PRIOSIS PHARMA."
  );