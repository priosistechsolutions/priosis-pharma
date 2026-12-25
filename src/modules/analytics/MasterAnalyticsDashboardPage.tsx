import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  ExternalLink,
  Gauge,
  Globe,
  MapPin,
  RefreshCw,
  Search,
} from "lucide-react";
import {
  getMasterAnalyticsOverview,
  type MasterAnalyticsOverviewBundle,
} from "@/services/analyticsService";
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

export function MasterAnalyticsDashboardPage() {
  const [overview, setOverview] = useState<MasterAnalyticsOverviewBundle | null>(null);
  const [search, setSearch] = useState("");
  const [orgFilter, setOrgFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getMasterAnalyticsOverview();
      setOverview(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load Master SEO & Analytics overview."
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredRows = useMemo(() => {
    if (!overview) return [];
    const term = search.trim().toLowerCase();

    return overview.rows.filter((row) => {
      if (orgFilter !== "all" && row.pharmacy.organization_id !== orgFilter) {
        return false;
      }

      if (statusFilter === "active_published") {
        if (
          row.pharmacy.website_status !== "active" ||
          row.websitePublicationStatus !== "published"
        ) {
          return false;
        }
      } else if (statusFilter === "with_errors" && !row.hasTechnicalErrors) {
        return false;
      } else if (statusFilter === "gsc_connected" && row.gsc?.status !== "connected") {
        return false;
      } else if (statusFilter === "gbp_connected" && row.gbp?.status !== "connected") {
        return false;
      }

      if (!term) return true;
      return (
        row.pharmacy.pharmacy_name.toLowerCase().includes(term) ||
        row.pharmacy.pharmacy_code.toLowerCase().includes(term) ||
        row.pharmacy.organization_name.toLowerCase().includes(term) ||
        (row.primaryDomain?.hostname ?? "").toLowerCase().includes(term)
      );
    });
  }, [overview, search, orgFilter, statusFilter]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (error || !overview) {
    return <ErrorState message={error || "Failed to load Master Platform Analytics."} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform SEO & Analytics Overview"
        description="Real database-derived telemetry covering active pharmacy websites, technical SEO configuration, Search Console, Google Business Profile, SEO audit findings, and PageSpeed checks."
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadData()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Active Published Websites"
          value={overview.summary.totalActiveWebsites}
          subtitle={`${overview.summary.websitesWithSeoConfig} with page SEO`}
          icon={Globe}
          accent="teal"
        />
        <StatCard
          title="Search Console Connected"
          value={overview.summary.websitesWithSearchConsole}
          subtitle={`${overview.summary.websitesWithGbp} GBP connected`}
          icon={Search}
          accent="navy"
        />
        <StatCard
          title="Open Audit Issues"
          value={overview.summary.totalAuditIssues}
          subtitle={`${overview.summary.websitesWithTechnicalErrors} tenant(s) with errors`}
          icon={AlertTriangle}
          accent={overview.summary.websitesWithTechnicalErrors > 0 ? "amber" : "teal"}
        />
        <StatCard
          title="PageSpeed Checks Completed"
          value={overview.summary.pagespeedChecksCompleted}
          subtitle={
            overview.pagespeedKeyConfigured
              ? "Server PSI API key configured"
              : "Shared unkeyed PSI quota"
          }
          icon={Gauge}
          accent="navy"
        />
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <Input
              className="max-w-sm"
              placeholder="Search pharmacy, organization, or domain..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Select value={orgFilter} onValueChange={setOrgFilter}>
                <SelectTrigger className="w-52">
                  <SelectValue placeholder="All organizations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Organizations</SelectItem>
                  {overview.organizations.map((org) => (
                    <SelectItem key={org.id} value={org.id}>
                      {org.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-52">
                  <SelectValue placeholder="All statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Pharmacies</SelectItem>
                  <SelectItem value="active_published">Active Published Sites</SelectItem>
                  <SelectItem value="gsc_connected">Search Console Connected</SelectItem>
                  <SelectItem value="gbp_connected">GBP Connected</SelectItem>
                  <SelectItem value="with_errors">Technical Errors / Critical</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {filteredRows.length === 0 ? (
            <EmptyState
              icon={BarChart3}
              title="No Matching Pharmacies"
              description="Adjust search, organization, or status filters."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pharmacy &amp; Organization</TableHead>
                  <TableHead>Primary Domain &amp; Publication</TableHead>
                  <TableHead>Page SEO</TableHead>
                  <TableHead>Google Integrations</TableHead>
                  <TableHead>SEO Audit</TableHead>
                  <TableHead>PageSpeed (M/D)</TableHead>
                  <TableHead className="text-right">Inspect</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRows.map((row) => (
                  <TableRow key={row.pharmacy.id}>
                    <TableCell>
                      <p className="font-medium text-navy-900">{row.pharmacy.pharmacy_name}</p>
                      <p className="text-xs text-slate-500">{row.pharmacy.organization_name}</p>
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <p className="font-mono text-xs">
                          {row.primaryDomain?.hostname || "No active domain"}
                        </p>
                        <StatusBadge status={row.websitePublicationStatus} />
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="font-medium text-navy-900">
                        {row.pagesWithSeo} / {row.totalPages}
                      </span>{" "}
                      pages configured
                    </TableCell>
                    <TableCell className="space-y-1 text-xs">
                      <div className="flex items-center gap-1.5">
                        <Search className="h-3 w-3 text-slate-500" />
                        <span>GSC:</span>
                        <StatusBadge status={row.gsc?.status ?? "disconnected"} />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3 w-3 text-slate-500" />
                        <span>GBP:</span>
                        <StatusBadge status={row.gbp?.status ?? "disconnected"} />
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {row.latestAudit ? (
                        <div className="space-y-1">
                          <Badge
                            variant={
                              (row.latestAudit.score ?? 0) >= 80
                                ? "success"
                                : row.latestAudit.critical_count > 0
                                  ? "destructive"
                                  : "warning"
                            }
                          >
                            {row.latestAudit.score ?? 0}/100
                          </Badge>
                          <p className="text-[11px] text-slate-500">
                            {row.latestAudit.critical_count} crit · {row.latestAudit.warning_count}{" "}
                            warn
                          </p>
                        </div>
                      ) : (
                        <span className="text-slate-400">Not audited</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {row.pagespeed ? (
                        <div className="space-y-0.5">
                          <span className="font-medium text-navy-900">
                            {row.pagespeed.mobile !== null && row.pagespeed.mobile !== undefined
                              ? `${Math.round(row.pagespeed.mobile)}`
                              : "—"}
                            {" / "}
                            {row.pagespeed.desktop !== null && row.pagespeed.desktop !== undefined
                              ? `${Math.round(row.pagespeed.desktop)}`
                              : "—"}
                          </span>
                          {row.pagespeed.lastCheckedAt && (
                            <p className="text-[11px] text-slate-400">
                              {formatDateTime(row.pagespeed.lastCheckedAt)}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button asChild size="sm" variant="ghost">
                        <Link to={`/admin/pharmacies/${row.pharmacy.id}`}>
                          <Activity className="mr-1 h-3.5 w-3.5" />
                          Details
                          <ExternalLink className="ml-1 h-3 w-3" />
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
