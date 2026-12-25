import React, { useCallback, useEffect, useMemo, useState } from "react";
import { resolveCurrentTenant } from "@/services/tenantService";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import type { TenantResolutionState } from "@/types/tenant";

const initialState: TenantResolutionState = {
  status: "loading",
  hostname: typeof window !== "undefined" ? window.location.hostname : "",
  classification: "platform",
  tenant: null,
  source: "hostname_classifier",
  errorMessage: null,
};

export function TenantProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<TenantResolutionState>(initialState);

  const refreshTenant = useCallback(async () => {
    setState((prev) => ({ ...prev, status: "loading", errorMessage: null }));
    const resolved = await resolveCurrentTenant();
    setState(resolved);
  }, []);

  useEffect(() => {
    void refreshTenant();
  }, [refreshTenant]);

  const value = useMemo<TenantContextValue>(
    () => ({
      ...state,
      refreshTenant,
    }),
    [state, refreshTenant]
  );

  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}
