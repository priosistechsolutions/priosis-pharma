import { appEnv } from "@/lib/env";
import { getSupabaseClient } from "@/services/supabaseClient";
import type { ResolvedPublicTenant } from "@/types/database";
import type { TenantResolutionState } from "@/types/tenant";
import { classifyHostname, normalizeHostname } from "@/utils/hostname";

interface ServerResolvePayload {
  mode: "platform" | "tenant" | "not_found";
  hostname: string;
  tenant: ResolvedPublicTenant | null;
  error?: string;
}

export async function resolveCurrentTenant(rawHostname?: string): Promise<TenantResolutionState> {
  const targetHost = normalizeHostname(
    rawHostname ?? (typeof window !== "undefined" ? window.location.hostname : "")
  );

  const { hostname, classification } = classifyHostname(targetHost, appEnv.VITE_PRIMARY_DOMAIN);

  if (classification === "platform") {
    return {
      status: "platform",
      hostname,
      classification: "platform",
      tenant: null,
      source: "hostname_classifier",
      errorMessage: null,
    };
  }

  // On custom tenant domains, always consult server-side resolution first.
  try {
    const response = await fetch(`/api/resolve-tenant?host=${encodeURIComponent(hostname)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (response.ok) {
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        const payload = (await response.json()) as ServerResolvePayload;
        if (payload.mode === "tenant" && payload.tenant) {
          return {
            status: "tenant_active",
            hostname,
            classification: "tenant",
            tenant: payload.tenant,
            source: "server_api",
            errorMessage: null,
          };
        }
        return {
          status: "tenant_not_found",
          hostname,
          classification: "tenant",
          tenant: null,
          source: "server_api",
          errorMessage: payload.error ?? "No active verified pharmacy website is mapped to this domain.",
        };
      }
    }
  } catch {
    // Expected in pure local `vite dev` without Vercel API runtime; continue to Supabase RPC fallback.
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      status: "tenant_not_found",
      hostname,
      classification: "tenant",
      tenant: null,
      source: "hostname_classifier",
      errorMessage:
        "Tenant resolution backend is not configured yet. Connect Supabase and verify this domain first.",
    };
  }

  const { data, error } = await supabase.rpc("resolve_public_site_by_host", {
    p_hostname: hostname,
  });

  if (error) {
    return {
      status: "error",
      hostname,
      classification: "tenant",
      tenant: null,
      source: "supabase_rpc",
      errorMessage: error.message,
    };
  }

  const tenant = Array.isArray(data) ? (data[0] as ResolvedPublicTenant | undefined) : undefined;
  if (!tenant) {
    return {
      status: "tenant_not_found",
      hostname,
      classification: "tenant",
      tenant: null,
      source: "supabase_rpc",
      errorMessage: "No verified active pharmacy website is associated with this custom domain.",
    };
  }

  return {
    status: "tenant_active",
    hostname,
    classification: "tenant",
    tenant,
    source: "supabase_rpc",
    errorMessage: null,
  };
}
