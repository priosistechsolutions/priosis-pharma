import { createContext } from "react";
import type { TenantResolutionState } from "@/types/tenant";

export interface TenantContextValue extends TenantResolutionState {
  refreshTenant: () => Promise<void>;
}

export const TenantContext = createContext<TenantContextValue | null>(null);
