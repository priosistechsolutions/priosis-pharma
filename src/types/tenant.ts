import type { ResolvedPublicTenant } from "./database.js";

export type HostClassification = "platform" | "tenant";

export interface TenantResolutionState {
  status: "loading" | "platform" | "tenant_active" | "tenant_not_found" | "error";
  hostname: string;
  classification: HostClassification;
  tenant: ResolvedPublicTenant | null;
  source: "server_api" | "supabase_rpc" | "hostname_classifier";
  errorMessage: string | null;
}
