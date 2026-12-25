import { z } from "zod";

export const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const HOSTNAME_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function isReservedPlatformDomain(
  hostname: string,
  primaryDomain =
    (typeof process !== "undefined" ? process.env.VITE_PRIMARY_DOMAIN : undefined) || "priosis.online"
): boolean {
  const normalized = hostname.trim().toLowerCase();
  const base = primaryDomain.trim().toLowerCase();
  return (
    normalized === base ||
    normalized === `www.${base}` ||
    normalized.endsWith(`.${base}`) ||
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".vercel.app") ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(normalized)
  );
}

export const customDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(HOSTNAME_REGEX, "Enter a valid domain hostname (e.g., medicalstore1.in).")
  .refine((val) => !val.includes("://") && !val.includes("/"), {
    message: "Enter a bare domain hostname without http:// or paths (e.g., citypharmacy.in).",
  })
  .refine((val) => !isReservedPlatformDomain(val), {
    message: "Platform, localhost, IP, and preview domains cannot be registered as pharmacy custom domains.",
  });

export const domainRequestSchema = z.object({
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  hostname: customDomainSchema,
  isPrimary: z.boolean().default(false),
  wwwRedirectMode: z.enum(["none", "redirect_to_apex", "redirect_to_www"]).default("none"),
});
