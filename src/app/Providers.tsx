import React from "react";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { TenantProvider } from "@/contexts/TenantContext";
import { AuthProvider } from "@/modules/auth/AuthContext";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <BrowserRouter>
      <TenantProvider>
        <AuthProvider>
          {children}
          <Toaster position="top-right" richColors closeButton />
        </AuthProvider>
      </TenantProvider>
    </BrowserRouter>
  );
}
