import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Building2,
  CheckCircle2,
  Clock,
  FileWarning,
  Globe,
  Hospital,
  PlusCircle,
  PowerOff,
  Store,
} from "lucide-react";
import { getSupabaseClient } from "@/services/supabaseClient";
import { fetchRecentAuditLogs } from "@/services/auditService";
import type { AuditLog } from "@/types/database";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/utils/formatting";
import { isSupabaseConfigured } from "@/lib/env";

interface MasterOverviewCounts {
  totalPharmacies: number;
  retailPharmacies: number;
  hospitalPharmacies: number;
  activeWebsites: number;
  inactiveWebsites: number;
  pendingDomains: number;
  verifiedDomains: number;
  pendingComplianceUpdates: number;
}

const ZERO_COUNTS: MasterOverviewCounts = {
  totalPharmacies: 0,
  retailPharmacies: 0,
  hospitalPharmacies: 0,
  activeWebsites: 0,
  inactiveWebsites: 0,
  pendingDomains: 0,
  verifiedDomains: 0,
  pendingComplianceUpdates: 0,
};

export function MasterOverviewPage() {
  const [counts, setCounts] = useState<MasterOverviewCounts>(ZERO_COUNTS);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const [pharmaciesRes, domainsRes, complianceRes, logs] = await Promise.all([
        supabase
          .from("pharmacies")
          .select("id, pharmacy_type, website_status, archived_at")
          .is("archived_at", null),
        supabase
          .from("domains")
          .select("id, status, archived_at")
          .is("archived_at", null),
        supabase
          .from("compliance_records")
          .select("id, verification_status, publication_status, archived_at")
          .is("archived_at", null),
        fetchRecentAuditLogs(10),
      ]);

      if (pharmaciesRes.error) throw pharmaciesRes.error;
      if (domainsRes.error) throw domainsRes.error;
      if (complianceRes.error) throw complianceRes.error;

      const pharmacies = pharmaciesRes.data ?? [];
      const domains = domainsRes.data ?? [];
      const compliance = complianceRes.data ?? [];

      setCounts({
        totalPharmacies: pharmacies.length,
        retailPharmacies: pharmacies.filter((p) => p.pharmacy_type === "retail").length,
        hospitalPharmacies: pharmacies.filter((p) => p.pharmacy_type === "hospital").length,
        activeWebsites: pharmacies.filter((p) => p.website_status === "active").length,
        inactiveWebsites: pharmacies.filter((p) => p.website_status !== "active").length,
        pendingDomains: domains.filter((d) =>
          ["pending_dns", "verifying"].includes(d.status)
        ).length,
        verifiedDomains: domains.filter((d) =>
          ["verified", "active"].includes(d.status)
        ).length,
        pendingComplianceUpdates: compliance.filter(
          (c) => c.verification_status === "pending" || c.publication_status === "pending_review"
        ).length,
      });
      setAuditLogs(logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Master Admin metrics.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  if (isLoading) {
    return <DashboardLoadingSkeleton />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Master Admin Overview"
        description="Real-time governance metrics across all PRIOSIS PHARMA tenants, domains, and compliance queues."
        actions={
          <Button asChild variant="teal">
            <Link to="/admin/pharmacies/new">
              <PlusCircle className="h-4 w-4" />
              Add Pharmacy
            </Link>
          </Button>
        }
      />

      {!isSupabaseConfigured ? (
        <EmptyState
          title="Connect Supabase to Load Live Platform Data"
          description="Phase 1 schema and security policies are ready. Provide VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local to view live database metrics."
        />
      ) : null}

      {error ? <ErrorState message={error} onRetry={() => void loadOverview()} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Total Pharmacies" value={counts.totalPharmacies} icon={Building2} accent="navy" />
        <StatCard title="Retail Pharmacies" value={counts.retailPharmacies} icon={Store} accent="teal" />
        <StatCard title="Hospital Pharmacies" value={counts.hospitalPharmacies} icon={Hospital} accent="navy" />
        <StatCard title="Active Websites" value={counts.activeWebsites} icon={CheckCircle2} accent="teal" />
        <StatCard title="Inactive Websites" value={counts.inactiveWebsites} icon={PowerOff} accent="slate" />
        <StatCard title="Pending Domains" value={counts.pendingDomains} icon={Clock} accent="amber" />
        <StatCard title="Verified Domains" value={counts.verifiedDomains} icon={Globe} accent="teal" />
        <StatCard
          title="Pending Compliance Updates"
          value={counts.pendingComplianceUpdates}
          icon={FileWarning}
          accent="amber"
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent Platform Audit Activity</CardTitle>
          <CardDescription>
            Immutable server-recorded events across tenant provisioning, authentication, and compliance actions.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {auditLogs.length === 0 ? (
            <EmptyState
              title="No audit activity recorded yet"
              description="Administrative actions, logins, and tenant mutations will appear here automatically."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Action</TableHead>
                  <TableHead>Resource</TableHead>
                  <TableHead>Actor Role</TableHead>
                  <TableHead>Timestamp</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {auditLogs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-mono text-xs">{log.action}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {log.resource_type}
                      {log.resource_id ? ` • ${log.resource_id.slice(0, 8)}` : ""}
                    </TableCell>
                    <TableCell>
                      {log.actor_role ? <StatusBadge status={log.actor_role} /> : "system"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(log.created_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
