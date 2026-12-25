import { useContext } from "react";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";

export function useTenant(): TenantContextValue {
  const ctx = useContext(TenantContext);
  if (!ctx) {
    throw new Error("useTenant must be used inside <TenantProvider />.");
  }
  return ctx;
}
