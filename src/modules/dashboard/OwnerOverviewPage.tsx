import { useCallback, useEffect, useState } from "react";
import { Building2, CheckCircle2, ClipboardCheck, Globe, ShieldAlert } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getSupabaseClient } from "@/services/supabaseClient";
import { fetchRecentAuditLogs } from "@/services/auditService";
import type { AuditLog, Domain, Pharmacy } from "@/types/database";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/utils/formatting";

export function OwnerOverviewPage() {
  const { activePharmacyId, memberships } = useAuth();
  const [pharmacy, setPharmacy] = useState<Pharmacy | null>(null);
  const [primaryDomain, setPrimaryDomain] = useState<Domain | null>(null);
  const [complianceCount, setComplianceCount] = useState<number>(0);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const loadPharmacyOverview = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase || !targetPharmacyId) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const [pharmacyRes, domainRes, complianceRes, logs] = await Promise.all([
        supabase.from("pharmacies").select("*").eq("id", targetPharmacyId).maybeSingle(),
        supabase
          .from("domains")
          .select("*")
          .eq("pharmacy_id", targetPharmacyId)
          .is("archived_at", null)
          .order("is_primary", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("compliance_records")
          .select("id", { count: "exact", head: true })
          .eq("pharmacy_id", targetPharmacyId)
          .is("archived_at", null),
        fetchRecentAuditLogs(8, targetPharmacyId),
      ]);

      if (pharmacyRes.error) throw pharmacyRes.error;
      if (domainRes.error) throw domainRes.error;
      if (complianceRes.error) throw complianceRes.error;

      setPharmacy((pharmacyRes.data as Pharmacy | null) ?? null);
      setPrimaryDomain((domainRes.data as Domain | null) ?? null);
      setComplianceCount(complianceRes.count ?? 0);
      setAuditLogs(logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pharmacy overview.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadPharmacyOverview();
  }, [loadPharmacyOverview]);

  if (isLoading) {
    return <DashboardLoadingSkeleton />;
  }

  if (!targetPharmacyId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Pharmacy Dashboard Overview"
          description="Manage your pharmacy website, domain status, and compliance disclosures."
        />
        <EmptyState
          title="No pharmacy assigned to your account"
          description="Ask your PRIOSIS Master Administrator or Organization Admin to assign a pharmacy to your account."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={pharmacy?.pharmacy_name ?? "Pharmacy Overview"}
        description="Tenant-isolated workspace for your pharmacy website, domain, and FSDA disclosure records."
      />

      {error ? <ErrorState message={error} onRetry={() => void loadPharmacyOverview()} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Pharmacy Type"
          value={pharmacy?.pharmacy_type === "hospital" ? "Hospital" : "Retail"}
          subtitle={pharmacy?.pharmacy_code}
          icon={Building2}
          accent="navy"
        />
        <StatCard
          title="Website Status"
          value={pharmacy?.website_status ?? "draft"}
          icon={CheckCircle2}
          accent="teal"
        />
        <StatCard
          title="Primary Domain"
          value={primaryDomain?.hostname ?? "Unassigned"}
          subtitle={primaryDomain ? `Status: ${primaryDomain.status}` : "Configure in Phase 4"}
          icon={Globe}
          accent="navy"
        />
        <StatCard
          title="Compliance Records"
          value={complianceCount}
          subtitle={`Platform: ${pharmacy?.platform_verification_status ?? "unverified"}`}
          icon={ClipboardCheck}
          accent="teal"
        />
      </div>

      <Card className="border-amber-200 bg-amber-50/40">
        <CardContent className="flex items-start gap-3 p-4 text-sm text-amber-950">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Platform Verification vs Official Licensing</p>
            <p className="mt-1 text-xs text-amber-900">
              {pharmacy?.regulatory_disclaimer ??
                "Platform verification confirms domain and profile authenticity on PRIOSIS PHARMA only. Government drug licensing and FSDA regulatory approval remain solely with the respective licensing authority."}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent Pharmacy Update History</CardTitle>
          <CardDescription>Audit events scoped strictly to this pharmacy.</CardDescription>
        </CardHeader>
        <CardContent>
          {auditLogs.length === 0 ? (
            <EmptyState
              title="No updates recorded yet"
              description="Edits to website configuration, compliance records, and documents will appear here."
            />
          ) : (
            <ul className="divide-y divide-border text-sm">
              {auditLogs.map((log) => (
                <li key={log.id} className="flex items-center justify-between py-3">
                  <div>
                    <span className="font-mono text-xs font-medium text-navy-900">{log.action}</span>
                    <p className="text-xs text-muted-foreground">{log.resource_type}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    {log.actor_role ? <StatusBadge status={log.actor_role} /> : null}
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(log.created_at)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
