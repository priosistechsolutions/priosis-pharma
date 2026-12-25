import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  Link2Off,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import {
  getMasterSearchConsoleOverview,
  type MasterGscOverviewBundle,
} from "@/services/gscService";
import type { IntegrationStatus, SeoIntegration } from "@/types/database";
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

export function MasterSearchConsolePage() {
  const [overview, setOverview] = useState<MasterGscOverviewBundle | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<IntegrationStatus | "all">("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getMasterSearchConsoleOverview();
      setOverview(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load Master Google Search Console health overview."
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
    const integrationByPharmacy = new Map<string, SeoIntegration>(
      overview.integrations.map((i) => [i.pharmacy_id, i])
    );
    const domainByPharmacy = new Map(
      overview.primaryDomains.map((d) => [d.pharmacy_id, d])
    );

    const combined = overview.pharmacies.map((pharmacy) => {
      const integration = integrationByPharmacy.get(pharmacy.id) ?? null;
      const primaryDomain = domainByPharmacy.get(pharmacy.id) ?? null;
      const effectiveStatus: IntegrationStatus = integration?.status ?? "disconnected";
      return { pharmacy, integration, primaryDomain, effectiveStatus };
    });

    const term = search.trim().toLowerCase();
    return combined.filter(({ pharmacy, integration, primaryDomain, effectiveStatus }) => {
      if (statusFilter !== "all" && effectiveStatus !== statusFilter) {
        return false;
      }
      if (!term) return true;
      return (
        pharmacy.pharmacy_name.toLowerCase().includes(term) ||
        pharmacy.pharmacy_code.toLowerCase().includes(term) ||
        (primaryDomain?.hostname ?? "").toLowerCase().includes(term) ||
        (integration?.property_url ?? "").toLowerCase().includes(term) ||
        (integration?.google_account_email ?? "").toLowerCase().includes(term)
      );
    });
  }, [overview, search, statusFilter]);

  const stats = useMemo(() => {
    const allCount = overview?.pharmacies.length ?? 0;
    const integrations = overview?.integrations ?? [];
    const connected = integrations.filter((i) => i.status === "connected").length;
    const verifiedProps = integrations.filter(
      (i) => i.status === "connected" && i.ownership_verified
    ).length;
    const sitemapsSubmitted = integrations.filter(
      (i) => i.sitemap_status === "submitted"
    ).length;
    const withErrors = integrations.filter(
      (i) =>
        i.status === "error" ||
        i.status === "expired" ||
        i.status === "revoked" ||
        Boolean(i.last_error) ||
        Boolean(i.last_sitemap_error)
    ).length;
    const disconnected = Math.max(0, allCount - connected - withErrors);

    return {
      allCount,
      connected,
      verifiedProps,
      sitemapsSubmitted,
      withErrors,
      disconnected,
    };
  }, [overview]);

  if (isLoading) {
    return <DashboardLoadingSkeleton />;
  }

  if (error || !overview) {
    return <ErrorState message={error || "Failed to load Search Console overview."} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Google Search Console Integrations"
        description="Inspect tenant Search Console connections, property ownership verification, sitemap submissions, and API health across pharmacies without exposing OAuth tokens."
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
            <p className="font-semibold">Google Search Console Server Configuration Pending</p>
            <p className="mt-1 text-amber-800">
              Missing environment variables:{" "}
              <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">
                {overview.oauthConfig.missing.join(", ")}
              </code>
              . Tenants cannot initiate live Google OAuth until these server secrets are provided.
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          title="Total Pharmacies"
          value={stats.allCount}
          icon={Search}
          accent="navy"
        />
        <StatCard
          title="Connected"
          value={stats.connected}
          icon={CheckCircle2}
          accent="teal"
        />
        <StatCard
          title="Verified Properties"
          value={stats.verifiedProps}
          icon={ShieldCheck}
          accent="teal"
        />
        <StatCard
          title="Sitemaps Submitted"
          value={stats.sitemapsSubmitted}
          icon={FileCode2}
          accent="navy"
        />
        <StatCard
          title="Disconnected / Issues"
          value={`${stats.disconnected} / ${stats.withErrors}`}
          icon={Link2Off}
          accent="amber"
        />
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Input
              className="max-w-sm"
              placeholder="Search pharmacy, domain, property, or email..."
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
              description="Adjust your search filter or create a pharmacy to inspect Search Console status."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pharmacy</TableHead>
                  <TableHead>Primary Domain</TableHead>
                  <TableHead>OAuth Status</TableHead>
                  <TableHead>Property & Verification</TableHead>
                  <TableHead>Sitemap</TableHead>
                  <TableHead>Last Sync & Errors</TableHead>
                  <TableHead className="text-right">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ pharmacy, integration, primaryDomain, effectiveStatus }) => (
                  <TableRow key={pharmacy.id}>
                    <TableCell>
                      <p className="font-medium text-navy-900">{pharmacy.pharmacy_name}</p>
                      <p className="text-xs text-slate-500">
                        {pharmacy.pharmacy_code} · {pharmacy.pharmacy_type}
                      </p>
                    </TableCell>
                    <TableCell>
                      {primaryDomain ? (
                        <div className="space-y-1">
                          <p className="font-mono text-xs">{primaryDomain.hostname}</p>
                          <StatusBadge status={primaryDomain.status} />
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">No primary domain</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <StatusBadge status={effectiveStatus} />
                        {integration?.google_account_email && (
                          <p className="text-xs text-slate-600">
                            {integration.google_account_email}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {integration?.property_url ? (
                        <div className="space-y-1">
                          <p className="font-mono text-xs text-navy-900">
                            {integration.property_url}
                          </p>
                          <div className="flex flex-wrap gap-1">
                            <Badge
                              variant={integration.ownership_verified ? "success" : "warning"}
                            >
                              {integration.ownership_verified ? "Verified" : "Unverified"}
                            </Badge>
                            {integration.permission_level && (
                              <Badge variant="outline">{integration.permission_level}</Badge>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Not associated</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <StatusBadge status={integration?.sitemap_status ?? "not_submitted"} />
                        {integration?.last_sitemap_submitted_at && (
                          <p className="text-[11px] text-slate-500">
                            {formatDateTime(integration.last_sitemap_submitted_at)}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-xs text-xs">
                      <p className="text-slate-600">
                        {integration?.last_synced_at
                          ? formatDateTime(integration.last_synced_at)
                          : "—"}
                      </p>
                      {(integration?.last_error || integration?.last_sitemap_error) && (
                        <p className="mt-1 truncate font-medium text-red-700" title={integration.last_error || integration.last_sitemap_error || ""}>
                          {integration.last_error || integration.last_sitemap_error}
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
