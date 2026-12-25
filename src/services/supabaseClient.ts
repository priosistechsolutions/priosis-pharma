import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { appEnv, isSupabaseConfigured } from "@/lib/env";

let clientInstance: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured || !appEnv.VITE_SUPABASE_URL || !appEnv.VITE_SUPABASE_ANON_KEY) {
    return null;
  }

  if (!clientInstance) {
    clientInstance = createClient(appEnv.VITE_SUPABASE_URL, appEnv.VITE_SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }

  return clientInstance;
}

export function requireSupabaseClient(): SupabaseClient {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      "Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local."
    );
  }
  return client;
}
