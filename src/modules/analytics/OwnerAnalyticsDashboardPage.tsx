import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Gauge,
  Globe,
  Info,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canManagePharmacy, hasPermission } from "@/lib/rbac";
import type { SearchConsoleDatePreset, SearchConsoleSearchType } from "@/lib/gscValidation";
import {
  getOwnerAnalyticsDashboard,
  type OwnerAnalyticsDashboardBundle,
  runPharmacyPageSpeedRequest,
  runPharmacySeoAuditRequest,
} from "@/services/analyticsService";
import {
  type GscAnalyticsResponse,
  queryGoogleSearchConsoleAnalytics,
} from "@/services/gscService";
import type { PageSpeedSnapshot, SeoAuditIssue } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function severityBadge(severity: SeoAuditIssue["severity"]) {
  switch (severity) {
    case "critical":
      return <Badge variant="destructive">Critical</Badge>;
    case "warning":
      return <Badge variant="warning">Warning</Badge>;
    case "passed":
      return <Badge variant="success">Passed</Badge>;
    default:
      return <Badge variant="secondary">Informational</Badge>;
  }
}

function ScorePill({ label, score }: { label: string; score: number | null }) {
  const variant =
    score === null
      ? "secondary"
      : score >= 90
        ? "success"
        : score >= 50
          ? "warning"
          : "destructive";

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-center">
      <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">{label}</p>
      <div className="mt-1.5 flex justify-center">
        <Badge variant={variant} className="text-sm font-bold">
          {score !== null ? `${Math.round(score)}` : "N/A"}
        </Badge>
      </div>
    </div>
  );
}

function StrategyPanel({ snapshot }: { snapshot: PageSpeedSnapshot | undefined }) {
  if (!snapshot) {
    return (
      <p className="text-xs text-slate-500">
        No PageSpeed Insights check recorded for this device strategy yet.
      </p>
    );
  }

  if (snapshot.api_status !== "ok") {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
        <p className="font-semibold">PageSpeed Check Error ({snapshot.api_status})</p>
        <p className="mt-1">{snapshot.error_message || "Unable to fetch Lighthouse scores."}</p>
        <p className="mt-1 text-[11px] text-red-700">
          Checked: {formatDateTime(snapshot.fetched_at)}
        </p>
      </div>
    );
  }

  const cwv = snapshot.core_web_vitals ?? {};
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <ScorePill label="Performance" score={snapshot.performance_score} />
        <ScorePill label="Accessibility" score={snapshot.accessibility_score} />
        <ScorePill label="Best Practices" score={snapshot.best_practices_score} />
        <ScorePill label="SEO" score={snapshot.seo_score} />
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 p-3 text-xs sm:grid-cols-3">
        <div>
          <span className="text-slate-500">LCP:</span>{" "}
          <strong className="text-navy-900">{cwv.lcpDisplay || "Unavailable"}</strong>
        </div>
        <div>
          <span className="text-slate-500">FCP:</span>{" "}
          <strong className="text-navy-900">{cwv.fcpDisplay || "Unavailable"}</strong>
        </div>
        <div>
          <span className="text-slate-500">CLS:</span>{" "}
          <strong className="text-navy-900">{cwv.clsDisplay || "Unavailable"}</strong>
        </div>
        <div>
          <span className="text-slate-500">TBT:</span>{" "}
          <strong className="text-navy-900">{cwv.tbtDisplay || "Unavailable"}</strong>
        </div>
        <div>
          <span className="text-slate-500">Speed Index:</span>{" "}
          <strong className="text-navy-900">{cwv.speedIndexDisplay || "Unavailable"}</strong>
        </div>
        <div>
          <span className="text-slate-500">CrUX INP (Field):</span>{" "}
          <strong className="text-navy-900">
            {cwv.cruxAvailable ? cwv.inpDisplay || "Reported" : "Insufficient Field Data"}
          </strong>
        </div>
      </div>

      <p className="text-[11px] text-slate-500">
        Target: <code>{snapshot.target_url}</code> · Checked {formatDateTime(snapshot.fetched_at)}
      </p>
    </div>
  );
}

export function OwnerAnalyticsDashboardPage() {
  const { activePharmacyId, memberships, profile } = useAuth();
  const activeMembership =
    memberships.find((m) => m.pharmacy_id === activePharmacyId) ?? memberships[0];
  const targetPharmacyId = activeMembership?.pharmacy_id ?? null;
  const targetOrgId = activeMembership?.pharmacy?.organization_id ?? null;

  const canManage =
    Boolean(targetPharmacyId) &&
    hasPermission(profile?.role, "seo:manage") &&
    canManagePharmacy(profile, memberships, targetPharmacyId!, targetOrgId);

  const [bundle, setBundle] = useState<OwnerAnalyticsDashboardBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [runningAudit, setRunningAudit] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<"all" | SeoAuditIssue["severity"]>("all");
  const [runningPsi, setRunningPsi] = useState(false);

  const [preset, setPreset] = useState<SearchConsoleDatePreset>("28d");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [searchType, setSearchType] = useState<SearchConsoleSearchType>("web");
  const [gscAnalytics, setGscAnalytics] = useState<GscAnalyticsResponse | null>(null);
  const [loadingGsc, setLoadingGsc] = useState(false);

  const loadDashboard = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getOwnerAnalyticsDashboard(targetPharmacyId);
      setBundle(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load SEO & Website Analytics dashboard."
      );
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleRunAudit = async () => {
    if (!targetPharmacyId || !canManage) return;
    setRunningAudit(true);
    try {
      await runPharmacySeoAuditRequest(targetPharmacyId);
      toast.success("SEO audit completed against current website configuration and domain state.");
      await loadDashboard();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to run SEO audit.");
    } finally {
      setRunningAudit(false);
    }
  };

  const handleRunPageSpeed = async (forceRefresh = false) => {
    if (!targetPharmacyId || !canManage) return;
    setRunningPsi(true);
    try {
      const res = await runPharmacyPageSpeedRequest(targetPharmacyId, "both", forceRefresh);
      toast.success(
        res.source === "cache"
          ? "Loaded recent PageSpeed Insights snapshot from cache."
          : "Completed live PageSpeed Insights checks."
      );
      await loadDashboard();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "PageSpeed Insights check failed.");
    } finally {
      setRunningPsi(false);
    }
  };

  const handleLoadGscAnalytics = async (forceRefresh = false) => {
    if (!targetPharmacyId) return;
    if (preset === "custom" && (!customStart || !customEnd)) {
      toast.error("Select both start and end dates for custom GSC range.");
      return;
    }
    setLoadingGsc(true);
    try {
      const result = await queryGoogleSearchConsoleAnalytics({
        pharmacyId: targetPharmacyId,
        preset,
        startDate: preset === "custom" ? customStart : undefined,
        endDate: preset === "custom" ? customEnd : undefined,
        searchType,
        forceRefresh,
      });
      setGscAnalytics(result);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to load Search Console data.");
    } finally {
      setLoadingGsc(false);
    }
  };

  const latestAudit = bundle?.latestAudit ?? null;
  const filteredIssues = useMemo(() => {
    const items = latestAudit?.issues ?? [];
    if (severityFilter === "all") return items;
    return items.filter((i) => i.severity === severityFilter);
  }, [latestAudit, severityFilter]);

  const mobileSnapshot = bundle?.pageSpeedSnapshots.find((s) => s.strategy === "mobile");
  const desktopSnapshot = bundle?.pageSpeedSnapshots.find((s) => s.strategy === "desktop");

  const gscClicks = useMemo(() => {
    if (gscAnalytics?.totals) return gscAnalytics.totals.clicks;
    const cachedSummary = bundle?.gscSnapshots.find((s) => s.dimension_key === "summary");
    return cachedSummary?.totals?.clicks ?? null;
  }, [gscAnalytics, bundle?.gscSnapshots]);

  const gscImpressions = useMemo(() => {
    if (gscAnalytics?.totals) return gscAnalytics.totals.impressions;
    const cachedSummary = bundle?.gscSnapshots.find((s) => s.dimension_key === "summary");
    return cachedSummary?.totals?.impressions ?? null;
  }, [gscAnalytics, bundle?.gscSnapshots]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId) {
    return (
      <EmptyState
        title="No Pharmacy Selected"
        description="Assign or select a pharmacy membership to inspect SEO & website analytics."
      />
    );
  }

  if (error || !bundle) {
    return <ErrorState message={error || "Unable to load SEO & Website Analytics."} />;
  }

  const gscConnected =
    bundle.seoIntegration?.status === "connected" && bundle.seoIntegration.ownership_verified;

  return (
    <div className="space-y-6">
      <PageHeader
        title="SEO & Website Analytics"
        description={`Real-time SEO health checks, PageSpeed Core Web Vitals, Google Search Console performance, and Business Profile sync state for ${bundle.pharmacy.pharmacy_name}.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/portal/seo">Configure Page SEO</Link>
            </Button>
            <Button variant="outline" size="sm" onClick={() => void loadDashboard()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Refresh
            </Button>
          </div>
        }
      />

      {/* Top Real-Data KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Website SEO Health"
          value={latestAudit?.score !== null && latestAudit?.score !== undefined ? `${latestAudit.score}/100` : "Not Audited"}
          subtitle={
            latestAudit
              ? `${latestAudit.critical_count} critical · ${latestAudit.warning_count} warning`
              : "Run SEO audit below"
          }
          icon={ShieldCheck}
          accent={latestAudit && (latestAudit.score ?? 0) >= 80 ? "teal" : "amber"}
        />
        <StatCard
          title="Mobile Performance"
          value={
            mobileSnapshot?.api_status === "ok" && mobileSnapshot.performance_score !== null
              ? `${Math.round(mobileSnapshot.performance_score)}/100`
              : "Unavailable"
          }
          subtitle={
            mobileSnapshot ? `Checked ${formatDateTime(mobileSnapshot.fetched_at)}` : "PageSpeed Insights v5"
          }
          icon={Gauge}
          accent="navy"
        />
        <StatCard
          title="Search Console Clicks"
          value={gscClicks !== null ? gscClicks.toLocaleString() : "—"}
          subtitle={
            gscImpressions !== null
              ? `${gscImpressions.toLocaleString()} impressions`
              : gscConnected
                ? "Click Load Search Analytics"
                : "GSC not connected/verified"
          }
          icon={TrendingUp}
          accent="teal"
        />
        <StatCard
          title="Google Business Profile"
          value={bundle.gbpConnection?.status === "connected" ? "Connected" : "Disconnected"}
          subtitle={bundle.gbpConnection?.location_title || "No GBP location linked"}
          icon={MapPin}
          accent="slate"
        />
      </div>

      {/* 1. Per-Pharmacy SEO Audit Engine */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">1. SEO Audit Engine</CardTitle>
              <CardDescription>
                Inspects active domains, page titles/descriptions, duplicate tags, canonicals,
                internal links, alt attributes, robots directives, sitemaps, and JSON-LD schema.
              </CardDescription>
            </div>
            {canManage && (
              <Button type="button" onClick={() => void handleRunAudit()} disabled={runningAudit}>
                <Activity className="mr-2 h-4 w-4" />
                {runningAudit ? "Auditing Website..." : "Run SEO Audit"}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!latestAudit ? (
            <EmptyState
              title="No SEO Audit Executed Yet"
              description="Click 'Run SEO Audit' to evaluate every configured page, domain, sitemap, and structured data record."
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold text-navy-900">
                    Audit Score: {latestAudit.score ?? 0}/100
                  </span>
                  <Badge variant="destructive">{latestAudit.critical_count} Critical</Badge>
                  <Badge variant="warning">{latestAudit.warning_count} Warning</Badge>
                  <Badge variant="secondary">{latestAudit.info_count} Info</Badge>
                  <Badge variant="success">{latestAudit.passed_count} Passed</Badge>
                </div>
                <span className="text-slate-500">
                  Last run:{" "}
                  {latestAudit.completed_at ? formatDateTime(latestAudit.completed_at) : "—"} (
                  {latestAudit.pages_checked} page(s) checked)
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {(["all", "critical", "warning", "info", "passed"] as const).map((sev) => (
                  <Button
                    key={sev}
                    size="sm"
                    variant={severityFilter === sev ? "default" : "outline"}
                    onClick={() => setSeverityFilter(sev)}
                  >
                    {sev === "all" ? "All Findings" : sev.charAt(0).toUpperCase() + sev.slice(1)}
                  </Button>
                ))}
              </div>

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Severity</TableHead>
                    <TableHead>Affected Page</TableHead>
                    <TableHead>Issue &amp; Why It Matters</TableHead>
                    <TableHead>Recommended Correction</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredIssues.map((issue) => (
                    <TableRow key={issue.id}>
                      <TableCell>{severityBadge(issue.severity)}</TableCell>
                      <TableCell className="font-medium text-navy-900">
                        {issue.affectedPage}
                      </TableCell>
                      <TableCell className="max-w-md text-xs">
                        <p className="font-semibold text-navy-900">{issue.description}</p>
                        <p className="mt-1 text-slate-600">{issue.whyItMatters}</p>
                      </TableCell>
                      <TableCell className="max-w-sm text-xs text-slate-700">
                        {issue.recommendedCorrection}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </CardContent>
      </Card>

      {/* 2. PageSpeed Insights v5 Performance Monitoring */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">
                2. Google PageSpeed Insights v5 Performance Monitor
              </CardTitle>
              <CardDescription>
                Queries Google Lighthouse &amp; CrUX field metrics for the pharmacy&apos;s verified
                active custom domain (1-hour cache with 2-minute quota guard).
              </CardDescription>
            </div>
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={runningPsi || !bundle.primaryDomain}
                  onClick={() => void handleRunPageSpeed(false)}
                >
                  <Gauge className="mr-2 h-4 w-4" />
                  {runningPsi ? "Checking PageSpeed..." : "Run Mobile & Desktop"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={runningPsi || !bundle.primaryDomain}
                  onClick={() => void handleRunPageSpeed(true)}
                >
                  Force Refresh
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!bundle.pagespeedKeyConfigured && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>
                Server environment variable <code>PAGESPEED_INSIGHTS_API_KEY</code> is optional;
                unauthenticated requests use shared Google quotas and may be rate-limited. API
                failures or missing CrUX traffic are reported without estimating scores.
              </span>
            </div>
          )}

          {!bundle.primaryDomain ? (
            <EmptyState
              title="Verified Active Custom Domain Required"
              description="PageSpeed Insights analyzes live public HTTPS domains. Activate a verified custom pharmacy domain and publish your site first."
            />
          ) : (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-2">
                <h4 className="font-semibold text-navy-900">Mobile Strategy</h4>
                <StrategyPanel snapshot={mobileSnapshot} />
              </div>
              <div className="space-y-2">
                <h4 className="font-semibold text-navy-900">Desktop Strategy</h4>
                <StrategyPanel snapshot={desktopSnapshot} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Search Console Performance Reuse */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">
                3. Google Search Console Search Performance
              </CardTitle>
              <CardDescription>
                Reuses Phase 6 Search Console integration and snapshot cache. Sitemap submission
                does not guarantee Google indexing or rankings.
              </CardDescription>
            </div>
            {gscAnalytics && (
              <Badge variant={gscAnalytics.source === "live" ? "success" : "secondary"}>
                {gscAnalytics.source === "live" ? "Live Google API" : "Cached Snapshot"}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!gscConnected ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
              <span className="text-slate-600">
                Google Search Console is not connected or property ownership is unverified for this
                pharmacy.
              </span>
              <Button asChild size="sm" variant="outline">
                <Link to="/portal/google-search-console">Manage Search Console</Link>
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <Select
                  value={preset}
                  onValueChange={(v) => setPreset(v as SearchConsoleDatePreset)}
                >
                  <SelectTrigger className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="7d">Last 7 days</SelectItem>
                    <SelectItem value="28d">Last 28 days</SelectItem>
                    <SelectItem value="3m">Last 3 months</SelectItem>
                    <SelectItem value="6m">Last 6 months</SelectItem>
                    <SelectItem value="custom">Custom range</SelectItem>
                  </SelectContent>
                </Select>

                {preset === "custom" && (
                  <>
                    <Input
                      type="date"
                      className="w-40"
                      value={customStart}
                      onChange={(e) => setCustomStart(e.target.value)}
                    />
                    <Input
                      type="date"
                      className="w-40"
                      value={customEnd}
                      onChange={(e) => setCustomEnd(e.target.value)}
                    />
                  </>
                )}

                <Select
                  value={searchType}
                  onValueChange={(v) => setSearchType(v as SearchConsoleSearchType)}
                >
                  <SelectTrigger className="w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="web">Web</SelectItem>
                    <SelectItem value="image">Image</SelectItem>
                    <SelectItem value="video">Video</SelectItem>
                    <SelectItem value="news">News</SelectItem>
                  </SelectContent>
                </Select>

                <Button
                  type="button"
                  onClick={() => void handleLoadGscAnalytics(false)}
                  disabled={loadingGsc}
                >
                  <BarChart3 className="mr-2 h-4 w-4" />
                  {loadingGsc ? "Loading..." : "Load Search Analytics"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleLoadGscAnalytics(true)}
                  disabled={loadingGsc}
                >
                  Refresh Live
                </Button>
              </div>

              {gscAnalytics && !gscAnalytics.hasData ? (
                <EmptyState
                  title="No Search Console Impressions Recorded Yet"
                  description="Google Search Console returned zero metrics for this window (reporting delay or low traffic)."
                />
              ) : gscAnalytics ? (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-4">
                    <StatCard
                      title="Clicks"
                      value={(gscAnalytics.totals?.clicks ?? 0).toLocaleString()}
                      icon={TrendingUp}
                      accent="teal"
                    />
                    <StatCard
                      title="Impressions"
                      value={(gscAnalytics.totals?.impressions ?? 0).toLocaleString()}
                      icon={Search}
                      accent="navy"
                    />
                    <StatCard
                      title="Average CTR"
                      value={`${((gscAnalytics.totals?.ctr ?? 0) * 100).toFixed(2)}%`}
                      icon={CheckCircle2}
                      accent="teal"
                    />
                    <StatCard
                      title="Avg Position"
                      value={
                        gscAnalytics.totals?.position
                          ? gscAnalytics.totals.position.toFixed(1)
                          : "—"
                      }
                      icon={Globe}
                      accent="slate"
                    />
                  </div>

                  <Tabs defaultValue="query">
                    <TabsList>
                      <TabsTrigger value="query">
                        Top Queries ({gscAnalytics.dimensions.query.length})
                      </TabsTrigger>
                      <TabsTrigger value="page">
                        Top Pages ({gscAnalytics.dimensions.page.length})
                      </TabsTrigger>
                      <TabsTrigger value="country">
                        Countries ({gscAnalytics.dimensions.country.length})
                      </TabsTrigger>
                      <TabsTrigger value="device">
                        Devices ({gscAnalytics.dimensions.device.length})
                      </TabsTrigger>
                    </TabsList>

                    {(["query", "page", "country", "device"] as const).map((key) => (
                      <TabsContent key={key} value={key} className="pt-3">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead className="capitalize">{key}</TableHead>
                              <TableHead className="text-right">Clicks</TableHead>
                              <TableHead className="text-right">Impressions</TableHead>
                              <TableHead className="text-right">CTR</TableHead>
                              <TableHead className="text-right">Position</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {gscAnalytics.dimensions[key].map((row, i) => (
                              <TableRow key={`${key}-${i}`}>
                                <TableCell className="max-w-xs truncate font-medium">
                                  {row.keys[0] || "—"}
                                </TableCell>
                                <TableCell className="text-right">{row.clicks}</TableCell>
                                <TableCell className="text-right">{row.impressions}</TableCell>
                                <TableCell className="text-right">
                                  {(row.ctr * 100).toFixed(2)}%
                                </TableCell>
                                <TableCell className="text-right">
                                  {row.position.toFixed(1)}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </TabsContent>
                    ))}
                  </Tabs>
                </div>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      {/* 4. Google Business Profile Status Summary (Reuse Phase 7) */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">
                4. Google Business Profile Connection &amp; Sync Summary
              </CardTitle>
              <CardDescription>
                Reuses Phase 7 integration records. GBP customer call/direction insights require
                separate Business Profile Performance API access and are not estimated.
              </CardDescription>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link to="/portal/google-business-profile">Manage Business Profile</Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {!bundle.gbpConnection || bundle.gbpConnection.status === "disconnected" ? (
            <EmptyState
              title="Google Business Profile Not Connected"
              description="Connect your authorized Google Business account to inspect location status and website alignment."
            />
          ) : (
            <div className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-xs uppercase text-slate-500">Connection Status</p>
                <div className="mt-1">
                  <StatusBadge status={bundle.gbpConnection.status} />
                </div>
              </div>
              <div>
                <p className="text-xs uppercase text-slate-500">Associated Location</p>
                <p className="mt-1 font-medium text-navy-900">
                  {bundle.gbpConnection.location_title || "Unlinked"}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase text-slate-500">Profile Website URL</p>
                <p className="mt-1 truncate font-mono text-xs text-navy-900">
                  {bundle.gbpConnection.configured_website_url || "—"}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase text-slate-500">Insights Metrics</p>
                <p className="mt-1 inline-flex items-center gap-1 text-xs text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                  Performance Insights API not integrated (Unavailable)
                </p>
              </div>
            </div>
          )}

          {bundle.gbpConnection?.last_error && (
            <div className="mt-3 flex items-center gap-2 text-xs text-red-700">
              <AlertCircle className="h-4 w-4" />
              <span>{bundle.gbpConnection.last_error}</span>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
