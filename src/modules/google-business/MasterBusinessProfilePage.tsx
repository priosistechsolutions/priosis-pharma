import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Link2Off,
  MapPin,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import {
  getMasterBusinessProfileOverview,
  type MasterGbpOverviewBundle,
} from "@/services/gbpService";
import type {
  GbpApiAccessState,
  GoogleBusinessConnection,
  IntegrationStatus,
} from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

function accessStateLabel(state: GbpApiAccessState): string {
  switch (state) {
    case "available":
      return "API Active";
    case "access_pending_or_denied":
      return "Approval Pending / Denied";
    case "quota_zero":
      return "0 QPM Quota Pending";
    case "api_disabled":
      return "API Disabled in GCP";
    default:
      return "Not Checked";
  }
}

export function MasterBusinessProfilePage() {
  const [overview, setOverview] = useState<MasterGbpOverviewBundle | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<IntegrationStatus | "all">("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getMasterBusinessProfileOverview();
      setOverview(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load Master Google Business Profile overview."
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const rows = useMemo(() => {
    if (!overview) return [];
    const connByPharmacy = new Map<string, GoogleBusinessConnection>(
      overview.connections.map((c) => [c.pharmacy_id, c])
    );
    const domainByPharmacy = new Map(
      overview.primaryDomains.map((d) => [d.pharmacy_id, d])
    );

    const combined = overview.pharmacies.map((pharmacy) => {
      const connection = connByPharmacy.get(pharmacy.id) ?? null;
      const primaryDomain = domainByPharmacy.get(pharmacy.id) ?? null;
      const effectiveStatus: IntegrationStatus = connection?.status ?? "disconnected";
      return { pharmacy, connection, primaryDomain, effectiveStatus };
    });

    const term = search.trim().toLowerCase();
    return combined.filter(({ pharmacy, connection, primaryDomain, effectiveStatus }) => {
      if (statusFilter !== "all" && effectiveStatus !== statusFilter) {
        return false;
      }
      if (!term) return true;
      return (
        pharmacy.pharmacy_name.toLowerCase().includes(term) ||
        pharmacy.pharmacy_code.toLowerCase().includes(term) ||
        (primaryDomain?.hostname ?? "").toLowerCase().includes(term) ||
        (connection?.location_title ?? "").toLowerCase().includes(term) ||
        (connection?.location_resource_name ?? "").toLowerCase().includes(term) ||
        (connection?.google_account_email ?? "").toLowerCase().includes(term)
      );
    });
  }, [overview, search, statusFilter]);

  const stats = useMemo(() => {
    const totalPharmacies = overview?.pharmacies.length ?? 0;
    const connections = overview?.connections ?? [];
    const connected = connections.filter((c) => c.status === "connected").length;
    const associatedLocations = connections.filter(
      (c) => c.status === "connected" && Boolean(c.location_resource_name)
    ).length;
    const authIssues = connections.filter(
      (c) =>
        c.status === "error" ||
        c.status === "expired" ||
        c.status === "revoked" ||
        c.api_access_state === "quota_zero" ||
        c.api_access_state === "api_disabled" ||
        c.api_access_state === "access_pending_or_denied" ||
        Boolean(c.last_error)
    ).length;
    const disconnected = Math.max(0, totalPharmacies - connected - authIssues);

    return {
      totalPharmacies,
      connected,
      associatedLocations,
      authIssues,
      disconnected,
    };
  }, [overview]);

  if (isLoading) {
    return <DashboardLoadingSkeleton />;
  }

  if (error || !overview) {
    return <ErrorState message={error || "Unable to load Google Business Profile overview."} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Google Business Profile Integrations"
        description="Inspect tenant Google Business Profile OAuth connections, verified location associations, website synchronization, and API access status without exposing private OAuth credentials."
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadOverview()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
        }
      />

      {!overview.oauthConfig.configured && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Google OAuth Server Configuration Pending</p>
            <p className="mt-1 text-amber-800">
              Missing environment variables:{" "}
              <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">
                {overview.oauthConfig.missing.join(", ")}
              </code>
              . Tenants cannot authorize Google Business Profile accounts until server OAuth
              credentials and Google Cloud Basic API Access approval are configured.
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          title="Total Pharmacies"
          value={stats.totalPharmacies}
          icon={MapPin}
          accent="navy"
        />
        <StatCard
          title="Connected"
          value={stats.connected}
          icon={CheckCircle2}
          accent="teal"
        />
        <StatCard
          title="Associated Locations"
          value={stats.associatedLocations}
          icon={MapPin}
          accent="teal"
        />
        <StatCard
          title="Disconnected"
          value={stats.disconnected}
          icon={Link2Off}
          accent="slate"
        />
        <StatCard
          title="Authorization Issues"
          value={stats.authIssues}
          icon={ShieldAlert}
          accent="amber"
        />
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Input
              className="max-w-sm"
              placeholder="Search pharmacy, location, domain, or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as IntegrationStatus | "all")}
            >
              <SelectTrigger className="w-48">
                <SelectValue placeholder="Filter status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Integration States</SelectItem>
                <SelectItem value="connected">Connected</SelectItem>
                <SelectItem value="disconnected">Disconnected</SelectItem>
                <SelectItem value="error">Error</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
                <SelectItem value="revoked">Revoked</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {rows.length === 0 ? (
            <EmptyState
              title="No Matching Pharmacies"
              description="Adjust your search filters or create a pharmacy record to inspect Google Business Profile integrations."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pharmacy</TableHead>
                  <TableHead>OAuth Status</TableHead>
                  <TableHead>Associated GBP Location</TableHead>
                  <TableHead>Configured Website</TableHead>
                  <TableHead>API Access</TableHead>
                  <TableHead>Last Sync & Errors</TableHead>
                  <TableHead className="text-right">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ pharmacy, connection, primaryDomain, effectiveStatus }) => (
                  <TableRow key={pharmacy.id}>
                    <TableCell>
                      <p className="font-medium text-navy-900">{pharmacy.pharmacy_name}</p>
                      <p className="text-xs text-slate-500">
                        {pharmacy.pharmacy_code} · {pharmacy.city}, {pharmacy.state}
                      </p>
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <StatusBadge status={effectiveStatus} />
                        {connection?.google_account_email && (
                          <p className="text-xs text-slate-600">
                            {connection.google_account_email}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {connection?.location_resource_name ? (
                        <div className="space-y-1">
                          <p className="font-medium text-navy-900">
                            {connection.location_title || "Untitled Location"}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {connection.location_resource_name}
                          </p>
                          {connection.verification_state && (
                            <StatusBadge status={connection.verification_state} />
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Not associated</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-xs text-xs">
                      {connection?.configured_website_url ? (
                        <span className="break-all font-mono text-navy-900">
                          {connection.configured_website_url}
                        </span>
                      ) : primaryDomain ? (
                        <span className="text-slate-500">
                          Tenant domain: {primaryDomain.hostname}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {connection ? (
                        <Badge
                          variant={
                            connection.api_access_state === "available"
                              ? "success"
                              : connection.api_access_state === "unknown"
                                ? "secondary"
                                : "destructive"
                          }
                        >
                          {accessStateLabel(connection.api_access_state)}
                        </Badge>
                      ) : (
                        <Badge variant="secondary">Not Checked</Badge>
                      )}
                    </TableCell>
                    <TableCell className="max-w-xs text-xs">
                      <p className="text-slate-600">
                        {connection?.last_synced_at
                          ? formatDateTime(connection.last_synced_at)
                          : "—"}
                      </p>
                      {connection?.last_error && (
                        <p
                          className="mt-1 truncate font-medium text-red-700"
                          title={connection.last_error}
                        >
                          {connection.last_error}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button asChild size="sm" variant="ghost">
                        <Link to={`/admin/pharmacies/${pharmacy.id}`}>
                          Inspect
                          <ExternalLink className="ml-1 h-3.5 w-3.5" />
                        </Link>
                      </Button>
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
