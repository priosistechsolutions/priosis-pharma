import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  Globe,
  Link2Off,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canManagePharmacy, hasPermission } from "@/lib/rbac";
import {
  type SearchConsoleDatePreset,
  type SearchConsoleSearchType,
} from "@/lib/gscValidation";
import {
  associateGoogleSearchConsoleProperty,
  disconnectGoogleSearchConsole,
  type GscAnalyticsResponse,
  type GscPropertyCandidate,
  type GscStatusBundle,
  getPharmacySearchConsoleStatus,
  initiateGoogleSearchConsoleOAuth,
  listGoogleSearchConsoleProperties,
  queryGoogleSearchConsoleAnalytics,
  submitGoogleSearchConsoleSitemap,
  syncGoogleSearchConsoleSitemaps,
} from "@/services/gscService";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

function formatPercent(ctr: number): string {
  return `${(ctr * 100).toFixed(2)}%`;
}

function formatPosition(position: number): string {
  return position > 0 ? position.toFixed(1) : "—";
}

function permissionBadgeLabel(permissionLevel: string | null): string {
  switch (permissionLevel) {
    case "siteOwner":
      return "Verified Owner (siteOwner)";
    case "siteFullUser":
      return "Full User (siteFullUser)";
    case "siteRestrictedUser":
      return "Restricted User (siteRestrictedUser)";
    case "siteUnverifiedUser":
      return "Unverified (siteUnverifiedUser)";
    default:
      return permissionLevel || "Not Verified";
  }
}

function DailyTrendChart({
  rows,
}: {
  rows: Array<{ keys: string[]; clicks: number; impressions: number }>;
}) {
  if (rows.length === 0) {
    return null;
  }

  const maxImpressions = Math.max(1, ...rows.map((r) => r.impressions));
  const maxClicks = Math.max(1, ...rows.map((r) => r.clicks));
  const recentRows = rows.slice(-28);

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span className="font-semibold text-navy-900">
          Daily Performance Trend ({recentRows.length} data points)
        </span>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-teal-600" /> Clicks (peak {maxClicks})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-navy-900/25" /> Impressions (peak{" "}
            {maxImpressions})
          </span>
        </div>
      </div>

      <div
        className="flex h-36 items-end gap-1 overflow-x-auto pt-2"
        role="img"
        aria-label="Daily Google Search Console clicks and impressions bar chart"
      >
        {recentRows.map((row) => {
          const dateLabel = row.keys[0] ?? "";
          const impressionHeight = Math.max(
            6,
            Math.round((row.impressions / maxImpressions) * 100)
          );
          const clickHeight =
            row.clicks > 0 ? Math.max(4, Math.round((row.clicks / maxClicks) * 100)) : 0;

          return (
            <div
              key={dateLabel}
              className="group flex min-w-[14px] flex-1 flex-col items-center justify-end gap-1"
              title={`${dateLabel}: ${row.clicks} clicks, ${row.impressions} impressions`}
            >
              <div className="relative flex h-28 w-full items-end justify-center">
                <div
                  className="w-full rounded-t bg-navy-900/20"
                  style={{ height: `${impressionHeight}%` }}
                />
                {clickHeight > 0 && (
                  <div
                    className="absolute bottom-0 w-3/5 rounded-t bg-teal-600"
                    style={{ height: `${clickHeight}%` }}
                  />
                )}
              </div>
              <span className="hidden text-[9px] text-slate-400 sm:block">
                {dateLabel.slice(5)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function OwnerSearchConsolePage() {
  const { activePharmacyId, memberships, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeMembership =
    memberships.find((m) => m.pharmacy_id === activePharmacyId) ?? memberships[0];
  const targetPharmacyId = activeMembership?.pharmacy_id ?? null;
  const targetOrgId = activeMembership?.pharmacy?.organization_id ?? null;

  const canManage =
    Boolean(targetPharmacyId) &&
    hasPermission(profile?.role, "seo:manage") &&
    canManagePharmacy(profile, memberships, targetPharmacyId!, targetOrgId);

  const [bundle, setBundle] = useState<GscStatusBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [connecting, setConnecting] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [properties, setProperties] = useState<GscPropertyCandidate[] | null>(null);
  const [loadingProperties, setLoadingProperties] = useState(false);
  const [associatingUrl, setAssociatingUrl] = useState<string | null>(null);

  const [sitemapInput, setSitemapInput] = useState("");
  const [submittingSitemap, setSubmittingSitemap] = useState(false);
  const [syncingSitemaps, setSyncingSitemaps] = useState(false);

  const [preset, setPreset] = useState<SearchConsoleDatePreset>("28d");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [searchType, setSearchType] = useState<SearchConsoleSearchType>("web");
  const [analytics, setAnalytics] = useState<GscAnalyticsResponse | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getPharmacySearchConsoleStatus(targetPharmacyId);
      setBundle(data);
      if (data.integration?.sitemap_url) {
        setSitemapInput(data.integration.sitemap_url);
      } else if (data.primaryDomain) {
        setSitemapInput(`https://${data.primaryDomain}/sitemap.xml`);
      } else {
        setSitemapInput("");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load Google Search Console status."
      );
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    const gscStatus = searchParams.get("gsc_status");
    const reason = searchParams.get("reason");
    if (!gscStatus) return;

    if (gscStatus === "connected") {
      toast.success(
        "Google account authorized. Select and verify your pharmacy's Search Console property below."
      );
    } else if (gscStatus === "error") {
      toast.error(
        reason
          ? `Google OAuth authorization failed (${reason.replace(/_/g, " ")}).`
          : "Google OAuth authorization was cancelled or failed."
      );
    }

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("gsc_status");
    nextParams.delete("reason");
    nextParams.delete("pharmacyId");
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleConnectGoogle = async () => {
    if (!targetPharmacyId || !canManage) return;
    setConnecting(true);
    try {
      const { authorizeUrl } = await initiateGoogleSearchConsoleOAuth(
        targetPharmacyId,
        "/portal/google-search-console"
      );
      window.location.assign(authorizeUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to initiate Google OAuth.");
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!targetPharmacyId || !canManage) return;
    setDisconnecting(true);
    try {
      const result = await disconnectGoogleSearchConsole(targetPharmacyId);
      setDisconnectOpen(false);
      setProperties(null);
      setAnalytics(null);
      toast.success(
        result.googleRevoked
          ? "Google Search Console disconnected and OAuth token revoked with Google."
          : "Local Google Search Console connection and encrypted tokens removed."
      );
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to disconnect Search Console.");
    } finally {
      setDisconnecting(false);
    }
  };

  const handleFetchProperties = async () => {
    if (!targetPharmacyId) return;
    setLoadingProperties(true);
    try {
      const result = await listGoogleSearchConsoleProperties(targetPharmacyId);
      setProperties(result.properties);
      if (result.properties.length === 0) {
        toast.info("No Search Console properties were returned for this Google account.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to load Search Console properties.");
    } finally {
      setLoadingProperties(false);
    }
  };

  const handleAssociateProperty = async (propertyUrl: string) => {
    if (!targetPharmacyId || !canManage) return;
    setAssociatingUrl(propertyUrl);
    try {
      await associateGoogleSearchConsoleProperty(targetPharmacyId, propertyUrl);
      toast.success(`Associated verified property ${propertyUrl}.`);
      setAnalytics(null);
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Property association failed.");
    } finally {
      setAssociatingUrl(null);
    }
  };

  const handleSyncSitemaps = async () => {
    if (!targetPharmacyId) return;
    setSyncingSitemaps(true);
    try {
      await syncGoogleSearchConsoleSitemaps(targetPharmacyId);
      toast.success("Synchronized sitemaps from Google Search Console.");
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to sync sitemaps.");
    } finally {
      setSyncingSitemaps(false);
    }
  };

  const handleSubmitSitemap = async (overrideUrl?: string) => {
    if (!targetPharmacyId || !canManage) return;
    setSubmittingSitemap(true);
    try {
      const targetUrl = (overrideUrl ?? sitemapInput).trim() || undefined;
      const result = await submitGoogleSearchConsoleSitemap(targetPharmacyId, targetUrl);
      toast.success(
        `Submitted ${result.sitemapUrl} to Google Search Console. Note: sitemap submission does not guarantee indexing.`
      );
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit sitemap.");
    } finally {
      setSubmittingSitemap(false);
    }
  };

  const handleLoadAnalytics = useCallback(
    async (forceRefresh = false) => {
      if (!targetPharmacyId) return;
      if (preset === "custom" && (!customStart || !customEnd)) {
        toast.error("Select both a start date and end date for custom ranges.");
        return;
      }

      setLoadingAnalytics(true);
      setAnalyticsError(null);
      try {
        const result = await queryGoogleSearchConsoleAnalytics({
          pharmacyId: targetPharmacyId,
          preset,
          startDate: preset === "custom" ? customStart : undefined,
          endDate: preset === "custom" ? customEnd : undefined,
          searchType,
          forceRefresh,
        });
        setAnalytics(result);
        if (forceRefresh) {
          toast.success("Retrieved fresh Search Analytics data from Google.");
          await loadStatus();
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Failed to load Google Search Analytics.";
        setAnalyticsError(msg);
        toast.error(msg);
      } finally {
        setLoadingAnalytics(false);
      }
    },
    [targetPharmacyId, preset, customStart, customEnd, searchType, loadStatus]
  );

  const integration = bundle?.integration ?? null;
  const isConnected = integration?.status === "connected";
  const hasVerifiedProperty = Boolean(
    isConnected && integration?.property_url && integration?.ownership_verified
  );

  const sortedProperties = useMemo(() => {
    if (!properties) return [];
    return [...properties].sort(
      (a, b) => Number(b.matchesPharmacyDomain) - Number(a.matchesPharmacyDomain)
    );
  }, [properties]);

  if (isLoading) {
    return <DashboardLoadingSkeleton />;
  }

  if (!targetPharmacyId) {
    return (
      <EmptyState
        title="No Pharmacy Selected"
        description="Assign or select an active pharmacy membership to manage Google Search Console."
      />
    );
  }

  if (error || !bundle) {
    return <ErrorState message={error || "Unable to load Search Console workspace."} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Google Search Console"
        description={`Connect an authorized Google account, associate your verified property, submit XML sitemaps, and review Search Analytics for ${bundle.pharmacy.pharmacy_name}.`}
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadStatus()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh Status
          </Button>
        }
      />

      {!bundle.oauthConfig.configured && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Google OAuth Credentials Not Configured on Server</p>
            <p className="mt-1 text-amber-800">
              Live Google OAuth handshakes, property verification, and Search Analytics calls
              require server environment variables:{" "}
              <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">
                {bundle.oauthConfig.missing.join(", ")}
              </code>
              . Client tokens are encrypted server-side and never exposed to browsers.
            </p>
          </div>
        </div>
      )}

      {integration?.last_error && (
        <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
          <div>
            <p className="font-semibold">Google Search Console Integration Notice</p>
            <p className="mt-1">{integration.last_error}</p>
          </div>
        </div>
      )}

      {/* Connection & Property Overview */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg">1. Google Account Connection</CardTitle>
                <CardDescription>
                  Dedicated OAuth connection scoped solely to this pharmacy tenant.
                </CardDescription>
              </div>
              <StatusBadge status={integration?.status ?? "disconnected"} />
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Authorized Google Account
                </p>
                <p className="mt-1 font-medium text-navy-900">
                  {integration?.google_account_email || "Not connected"}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Last Synchronization
                </p>
                <p className="mt-1 text-slate-700">
                  {integration?.last_synced_at
                    ? formatDateTime(integration.last_synced_at)
                    : "Never synchronized"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {canManage && (
                <Button
                  type="button"
                  onClick={() => void handleConnectGoogle()}
                  disabled={connecting || !bundle.oauthConfig.configured}
                >
                  <Search className="mr-2 h-4 w-4" />
                  {connecting
                    ? "Redirecting to Google..."
                    : isConnected
                      ? "Reconnect Google Account"
                      : "Connect Google Account"}
                </Button>
              )}
              {canManage && (isConnected || integration?.status === "error" || integration?.status === "expired" || integration?.status === "revoked") && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDisconnectOpen(true)}
                  disabled={disconnecting}
                >
                  <Link2Off className="mr-2 h-4 w-4" />
                  Disconnect
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg">2. Associated Property & Ownership</CardTitle>
                <CardDescription>
                  Verified strictly via live Google Search Console API responses.
                </CardDescription>
              </div>
              {hasVerifiedProperty ? (
                <Badge variant="success">Verified Access</Badge>
              ) : (
                <Badge variant="secondary">Property Unlinked</Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Associated Property
                </span>
                {integration?.property_type && (
                  <Badge variant="outline">
                    {integration.property_type === "domain"
                      ? "Domain Property"
                      : "URL-Prefix Property"}
                  </Badge>
                )}
              </div>
              <p className="break-all font-mono text-sm font-semibold text-navy-900">
                {integration?.property_url || "No Search Console property associated"}
              </p>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-teal-600" />
                  {permissionBadgeLabel(integration?.permission_level ?? null)}
                </span>
                {integration?.verification_checked_at && (
                  <span>Checked {formatDateTime(integration.verification_checked_at)}</span>
                )}
              </div>
            </div>

            <div className="space-y-1 text-xs text-slate-600">
              <p className="font-medium text-slate-700">Verified Domains Eligible for Matching:</p>
              {bundle.allowedHostnames.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {bundle.allowedHostnames.map((host) => (
                    <Badge key={host} variant="secondary">
                      {host}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-amber-700">
                  No verified custom domains are attached to this pharmacy yet. Verify a custom
                  domain in Domain Status first.
                </p>
              )}
            </div>

            {isConnected && canManage && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleFetchProperties()}
                disabled={loadingProperties}
              >
                <Globe className="mr-2 h-4 w-4" />
                {loadingProperties
                  ? "Fetching Google Properties..."
                  : properties
                    ? "Refresh Google Properties"
                    : "Fetch Accessible Properties"}
              </Button>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Accessible Google Properties Table */}
      {properties && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Accessible Search Console Properties</CardTitle>
            <CardDescription>
              Only properties matching this pharmacy&apos;s verified domains and holding verified
              Google permission (siteOwner, siteFullUser, or siteRestrictedUser) can be linked.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {sortedProperties.length === 0 ? (
              <EmptyState
                title="No Search Console Properties Found"
                description="Add and verify this pharmacy's domain property in Google Search Console with the connected Google account, then refresh."
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Property URL</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Google Permission</TableHead>
                    <TableHead>Domain Match</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedProperties.map((prop) => {
                    const isCurrent = integration?.property_url === prop.siteUrl;
                    const eligible = prop.ownershipVerified && prop.matchesPharmacyDomain;
                    return (
                      <TableRow key={prop.siteUrl}>
                        <TableCell className="font-mono text-xs font-semibold text-navy-900">
                          {prop.siteUrl}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">
                            {prop.propertyType === "domain" ? "sc-domain" : "URL prefix"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={prop.ownershipVerified ? "success" : "destructive"}>
                            {prop.permissionLevel}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {prop.matchesPharmacyDomain ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Matches Pharmacy Domain
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500">
                              Does not match verified pharmacy domains
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant={isCurrent ? "secondary" : "default"}
                            disabled={!eligible || associatingUrl === prop.siteUrl}
                            onClick={() => void handleAssociateProperty(prop.siteUrl)}
                          >
                            {associatingUrl === prop.siteUrl
                              ? "Verifying..."
                              : isCurrent
                                ? "Re-verify & Link"
                                : "Associate Property"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Sitemap Management */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">3. XML Sitemap Management</CardTitle>
              <CardDescription>
                Submit your verified primary domain sitemap to Google Search Console. Submission
                requires an active, published website and does not guarantee indexing.
              </CardDescription>
            </div>
            {integration && <StatusBadge status={integration.sitemap_status} />}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!hasVerifiedProperty ? (
            <EmptyState
              title="Connect & Verify a Property First"
              description="Link a verified Google Search Console property matching your custom domain to submit or inspect sitemaps."
            />
          ) : (
            <>
              {(!bundle.primaryDomain || !bundle.hasPublishedWebsite) && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <strong>Submission Prerequisite:</strong>{" "}
                  {!bundle.primaryDomain
                    ? "Activate and verify a primary custom domain first."
                    : "Activate and publish at least one page on your pharmacy website before submitting sitemaps."}
                </div>
              )}

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="gsc-sitemap-url">XML Sitemap URL</Label>
                  <Input
                    id="gsc-sitemap-url"
                    value={sitemapInput}
                    onChange={(e) => setSitemapInput(e.target.value)}
                    placeholder={
                      bundle.primaryDomain
                        ? `https://${bundle.primaryDomain}/sitemap.xml`
                        : "https://yourpharmacy.in/sitemap.xml"
                    }
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {canManage && (
                    <Button
                      type="button"
                      onClick={() => void handleSubmitSitemap()}
                      disabled={
                        submittingSitemap ||
                        !bundle.primaryDomain ||
                        !bundle.hasPublishedWebsite ||
                        !sitemapInput.trim()
                      }
                    >
                      <FileCode2 className="mr-2 h-4 w-4" />
                      {submittingSitemap ? "Submitting..." : "Submit Sitemap"}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleSyncSitemaps()}
                    disabled={syncingSitemaps}
                  >
                    <RefreshCw className="mr-2 h-4 w-4" />
                    {syncingSitemaps ? "Syncing..." : "Sync Sitemaps"}
                  </Button>
                  {bundle.primaryDomain && (
                    <Button asChild type="button" variant="ghost" size="sm">
                      <a
                        href={`https://${bundle.primaryDomain}/sitemap.xml`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open XML
                        <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                      </a>
                    </Button>
                  )}
                </div>
              </div>

              {integration?.last_sitemap_error && (
                <p className="text-xs font-medium text-red-700">
                  Last sitemap error: {integration.last_sitemap_error}
                </p>
              )}

              {bundle.sitemaps.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No sitemaps currently recorded for this property.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Sitemap Feedpath</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Last Submitted</TableHead>
                      <TableHead>Last Downloaded</TableHead>
                      <TableHead>Errors / Warnings</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {bundle.sitemaps.map((sm) => (
                      <TableRow key={sm.id}>
                        <TableCell className="font-mono text-xs">{sm.feedpath}</TableCell>
                        <TableCell>
                          <StatusBadge status={sm.is_pending ? "pending" : sm.submission_status} />
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          {sm.last_submitted_at ? formatDateTime(sm.last_submitted_at) : "—"}
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          {sm.last_downloaded_at ? formatDateTime(sm.last_downloaded_at) : "—"}
                        </TableCell>
                        <TableCell className="text-xs">
                          <span className={sm.errors_count > 0 ? "font-semibold text-red-600" : ""}>
                            {sm.errors_count} err
                          </span>{" "}
                          /{" "}
                          <span
                            className={sm.warnings_count > 0 ? "font-semibold text-amber-600" : ""}
                          >
                            {sm.warnings_count} warn
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          {canManage && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={
                                submittingSitemap ||
                                !bundle.primaryDomain ||
                                !bundle.hasPublishedWebsite
                              }
                              onClick={() => void handleSubmitSitemap(sm.feedpath)}
                            >
                              Resubmit
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Search Analytics Dashboard */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">4. Search Performance Analytics</CardTitle>
              <CardDescription>
                Real Google Search Analytics data with 15-minute server snapshot caching.
                Google typically has a 1–3 day reporting lag and omits low-volume anonymized queries.
              </CardDescription>
            </div>
            {analytics && (
              <Badge variant={analytics.source === "live" ? "success" : "secondary"}>
                {analytics.source === "live" ? "Live Google API" : "Cached Snapshot"}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {!hasVerifiedProperty ? (
            <EmptyState
              title="Analytics Unavailable Until Property Linked"
              description="Connect your Google account and associate a verified Search Console property to inspect Search Analytics."
            />
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="w-40 space-y-1">
                  <Label htmlFor="gsc-date-preset" className="text-xs">
                    Date Range
                  </Label>
                  <Select
                    value={preset}
                    onValueChange={(v) => setPreset(v as SearchConsoleDatePreset)}
                  >
                    <SelectTrigger id="gsc-date-preset">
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
                </div>

                {preset === "custom" && (
                  <>
                    <div className="space-y-1">
                      <Label htmlFor="gsc-start-date" className="text-xs">
                        Start Date
                      </Label>
                      <Input
                        id="gsc-start-date"
                        type="date"
                        value={customStart}
                        onChange={(e) => setCustomStart(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="gsc-end-date" className="text-xs">
                        End Date
                      </Label>
                      <Input
                        id="gsc-end-date"
                        type="date"
                        value={customEnd}
                        onChange={(e) => setCustomEnd(e.target.value)}
                      />
                    </div>
                  </>
                )}

                <div className="w-36 space-y-1">
                  <Label htmlFor="gsc-search-type" className="text-xs">
                    Search Type
                  </Label>
                  <Select
                    value={searchType}
                    onValueChange={(v) => setSearchType(v as SearchConsoleSearchType)}
                  >
                    <SelectTrigger id="gsc-search-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="web">Web</SelectItem>
                      <SelectItem value="image">Image</SelectItem>
                      <SelectItem value="video">Video</SelectItem>
                      <SelectItem value="news">News</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => void handleLoadAnalytics(false)}
                    disabled={loadingAnalytics}
                  >
                    <BarChart3 className="mr-2 h-4 w-4" />
                    {loadingAnalytics ? "Loading..." : "Load Analytics"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleLoadAnalytics(true)}
                    disabled={loadingAnalytics}
                  >
                    <RefreshCw className="mr-2 h-4 w-4" />
                    Refresh from Google
                  </Button>
                </div>
              </div>

              {analyticsError && <ErrorState message={analyticsError} />}

              {!analytics && !loadingAnalytics && !analyticsError && (
                <EmptyState
                  title="Ready to Query Search Console"
                  description="Click 'Load Analytics' to fetch cached or live Search Console performance metrics for the selected date range."
                />
              )}

              {analytics && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span>
                      Period:{" "}
                      <strong className="text-navy-900">
                        {analytics.range.startDate} to {analytics.range.endDate}
                      </strong>{" "}
                      ({analytics.searchType})
                    </span>
                    <span>Snapshot fetched: {formatDateTime(analytics.fetchedAt)}</span>
                  </div>

                  {!analytics.hasData ? (
                    <EmptyState
                      title="No Search Console Metrics Recorded Yet"
                      description="Google returned zero clicks and impressions for this filter window. Newly connected domains or recent launches can experience Google processing delays before impressions appear."
                    />
                  ) : (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <StatCard
                          title="Total Clicks"
                          value={(analytics.totals?.clicks ?? 0).toLocaleString()}
                          icon={TrendingUp}
                          accent="teal"
                        />
                        <StatCard
                          title="Total Impressions"
                          value={(analytics.totals?.impressions ?? 0).toLocaleString()}
                          icon={Search}
                          accent="navy"
                        />
                        <StatCard
                          title="Average CTR"
                          value={formatPercent(analytics.totals?.ctr ?? 0)}
                          icon={BarChart3}
                          accent="teal"
                        />
                        <StatCard
                          title="Average Position"
                          value={formatPosition(analytics.totals?.position ?? 0)}
                          icon={ShieldCheck}
                          accent="slate"
                        />
                      </div>

                      <DailyTrendChart rows={analytics.dimensions.date} />

                      <Tabs defaultValue="query" className="w-full">
                        <TabsList className="flex flex-wrap">
                          <TabsTrigger value="query">
                            Top Queries ({analytics.dimensions.query.length})
                          </TabsTrigger>
                          <TabsTrigger value="page">
                            Top Pages ({analytics.dimensions.page.length})
                          </TabsTrigger>
                          <TabsTrigger value="country">
                            Countries ({analytics.dimensions.country.length})
                          </TabsTrigger>
                          <TabsTrigger value="device">
                            Devices ({analytics.dimensions.device.length})
                          </TabsTrigger>
                          <TabsTrigger value="searchAppearance">
                            Search Appearance ({analytics.dimensions.searchAppearance.length})
                          </TabsTrigger>
                        </TabsList>

                        {(
                          [
                            { key: "query", heading: "Search Query" },
                            { key: "page", heading: "Landing Page URL" },
                            { key: "country", heading: "Country Code" },
                            { key: "device", heading: "Device" },
                            { key: "searchAppearance", heading: "Search Appearance" },
                          ] as const
                        ).map(({ key, heading }) => {
                          const rows = analytics.dimensions[key];
                          return (
                            <TabsContent key={key} value={key} className="pt-3">
                              {rows.length === 0 ? (
                                <p className="text-sm text-slate-500">
                                  No {heading.toLowerCase()} rows returned by Google for this range.
                                </p>
                              ) : (
                                <Table>
                                  <TableHeader>
                                    <TableRow>
                                      <TableHead>{heading}</TableHead>
                                      <TableHead className="text-right">Clicks</TableHead>
                                      <TableHead className="text-right">Impressions</TableHead>
                                      <TableHead className="text-right">CTR</TableHead>
                                      <TableHead className="text-right">Position</TableHead>
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {rows.map((row, idx) => (
                                      <TableRow key={`${key}-${row.keys[0] ?? idx}`}>
                                        <TableCell className="max-w-xs truncate font-medium text-navy-900">
                                          {row.keys[0] || "—"}
                                        </TableCell>
                                        <TableCell className="text-right">
                                          {row.clicks.toLocaleString()}
                                        </TableCell>
                                        <TableCell className="text-right">
                                          {row.impressions.toLocaleString()}
                                        </TableCell>
                                        <TableCell className="text-right">
                                          {formatPercent(row.ctr)}
                                        </TableCell>
                                        <TableCell className="text-right">
                                          {formatPosition(row.position)}
                                        </TableCell>
                                      </TableRow>
                                    ))}
                                  </TableBody>
                                </Table>
                              )}
                            </TabsContent>
                          );
                        })}
                      </Tabs>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
        title="Disconnect Google Search Console?"
        description="This revokes the stored Google OAuth token where supported, purges encrypted tokens from the server token vault, and clears cached sitemaps and analytics snapshots for this pharmacy."
        confirmLabel={disconnecting ? "Disconnecting..." : "Disconnect"}
        destructive
        onConfirm={() => void handleDisconnect()}
      />
    </div>
  );
}
