/// <reference types="vite/client" />

import { z } from "zod";

const envSchema = z.object({
  VITE_APP_NAME: z.string().default("PRIOSIS PHARMA"),
  VITE_PRIMARY_DOMAIN: z.string().default("priosis.online"),
  VITE_APP_ENV: z.enum(["development", "staging", "production", "test"]).default("development"),
  VITE_SUPABASE_URL: z.string().url().optional().or(z.literal("")),
  VITE_SUPABASE_ANON_KEY: z.string().min(20).optional().or(z.literal("")),
});

function readRawEnv() {
  const metaEnv = import.meta.env ?? {};
  return {
    VITE_APP_NAME: metaEnv.VITE_APP_NAME || "PRIOSIS PHARMA",
    VITE_PRIMARY_DOMAIN: metaEnv.VITE_PRIMARY_DOMAIN || "priosis.online",
    VITE_APP_ENV: metaEnv.VITE_APP_ENV || (metaEnv.MODE === "test" ? "test" : "development"),
    VITE_SUPABASE_URL: metaEnv.VITE_SUPABASE_URL || "",
    VITE_SUPABASE_ANON_KEY: metaEnv.VITE_SUPABASE_ANON_KEY || "",
  };
}

const parsed = envSchema.safeParse(readRawEnv());

export const appEnv = parsed.success
  ? parsed.data
  : {
      VITE_APP_NAME: "PRIOSIS PHARMA",
      VITE_PRIMARY_DOMAIN: "priosis.online",
      VITE_APP_ENV: "development" as const,
      VITE_SUPABASE_URL: "",
      VITE_SUPABASE_ANON_KEY: "",
    };

export const missingPublicEnvVars: string[] = [];
if (!appEnv.VITE_SUPABASE_URL) {
  missingPublicEnvVars.push("VITE_SUPABASE_URL");
}
if (!appEnv.VITE_SUPABASE_ANON_KEY) {
  missingPublicEnvVars.push("VITE_SUPABASE_ANON_KEY");
}

export const isSupabaseConfigured = missingPublicEnvVars.length === 0;
