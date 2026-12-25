import { AlertTriangle, Building2, ShieldCheck } from "lucide-react";
import type { TenantResolutionState } from "@/types/tenant";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export function TenantPublicPlaceholderPage({ resolution }: { resolution: TenantResolutionState }) {
  if (resolution.status !== "tenant_active" || !resolution.tenant) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <Card className="max-w-md border-border">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <CardTitle className="text-lg">Website Not Active</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-center text-sm text-muted-foreground">
            <p>
              The domain <code className="font-mono font-medium">{resolution.hostname}</code> is not
              currently mapped to an active verified pharmacy website.
            </p>
            {resolution.errorMessage ? <p className="text-xs">{resolution.errorMessage}</p> : null}
          </CardContent>
        </Card>
      </div>
    );
  }

  const { tenant } = resolution;

  // Independently branded pharmacy storefront (NO PRIOSIS branding displayed!)
  return (
    <div className="min-h-screen bg-white text-slate-900">
      <header
        className="border-b px-6 py-4 text-white"
        style={{ backgroundColor: tenant.primary_color }}
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <div className="flex items-center gap-3">
            {tenant.logo_url ? (
              <img
                src={tenant.logo_url}
                alt={tenant.business_name}
                className="h-10 w-10 rounded object-contain bg-white p-1"
              />
            ) : (
              <div
                className="flex h-10 w-10 items-center justify-center rounded text-white"
                style={{ backgroundColor: tenant.secondary_color }}
              >
                <Building2 className="h-5 w-5" />
              </div>
            )}
            <div>
              <h1 className="text-lg font-bold">{tenant.business_name}</h1>
              <p className="text-xs opacity-80">{tenant.organization_name}</p>
            </div>
          </div>
          <Badge variant="outline" className="border-white/40 bg-white/10 text-white capitalize">
            {tenant.pharmacy_type} Pharmacy
          </Badge>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-6 py-12">
        <Card>
          <CardHeader>
            <CardTitle>{tenant.business_name} — Public Website Ready</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>
              Resolved securely via <strong>{resolution.source}</strong> for domain{" "}
              <code className="font-mono">{tenant.primary_domain}</code>.
            </p>
            <p>
              Full modular website sections (Hero, About, Licence Info, Registered Pharmacist,
              Compliance Disclosures, Location) render in Phase 3.
            </p>
          </CardContent>
        </Card>

        <div className="flex items-start gap-2 rounded-lg border bg-slate-50 p-4 text-xs text-slate-700">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <p>{tenant.regulatory_disclaimer}</p>
        </div>
      </main>
    </div>
  );
}
