import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  CheckCircle2,
  Code2,
  ExternalLink,
  FileCode2,
  Globe,
  RefreshCw,
  Save,
  Settings2,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canManagePharmacy, hasPermission } from "@/lib/rbac";
import {
  ALLOWED_ROBOTS_DIRECTIVES,
  ALLOWED_SCHEMA_TYPES,
  buildCanonicalUrl,
  buildPharmacyStructuredDataGraphs,
} from "@/lib/seoValidation";
import {
  getOwnerAnalyticsDashboard,
  type OwnerAnalyticsDashboardBundle,
  savePageSeoConfiguration,
  savePharmacySeoSettings,
} from "@/services/analyticsService";
import { buildDefaultBranding } from "@/modules/website-builder/defaultConfig";
import type { PharmacySeoSettingsConfig, PublicPharmacySite } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

export function OwnerSeoManagerPage() {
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

  // Global Technical SEO form state
  const [sitemapEnabled, setSitemapEnabled] = useState(true);
  const [includePharmacySchema, setIncludePharmacySchema] = useState(true);
  const [includeBreadcrumbSchema, setIncludeBreadcrumbSchema] = useState(true);
  const [schemaType, setSchemaType] = useState<"Pharmacy" | "MedicalBusiness" | "LocalBusiness">(
    "Pharmacy"
  );
  const [defaultRobots, setDefaultRobots] = useState("index,follow");
  const [disallowPathsText, setDisallowPathsText] = useState(
    "/portal, /admin, /login, /unauthorized"
  );
  const [twitterCardType, setTwitterCardType] = useState<"summary" | "summary_large_image">(
    "summary_large_image"
  );
  const [savingGlobal, setSavingGlobal] = useState(false);

  // Selected Page SEO form state
  const [selectedPageId, setSelectedPageId] = useState("");
  const [seoTitle, setSeoTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");
  const [canonicalUrl, setCanonicalUrl] = useState("");
  const [ogTitle, setOgTitle] = useState("");
  const [ogDescription, setOgDescription] = useState("");
  const [ogImageUrl, setOgImageUrl] = useState("");
  const [robotsDirective, setRobotsDirective] = useState("index,follow");
  const [includeInSitemap, setIncludeInSitemap] = useState(true);
  const [altTexts, setAltTexts] = useState<Record<string, string>>({});
  const [structuredDataJson, setStructuredDataJson] = useState("{}");
  const [savingPage, setSavingPage] = useState(false);

  const hydratePageFields = useCallback(
    (pageId: string, data: OwnerAnalyticsDashboardBundle) => {
      const page = data.pages.find((p) => p.id === pageId) ?? data.pages[0];
      if (!page) return;
      setSelectedPageId(page.id);
      setSeoTitle(page.seo_title ?? "");
      setMetaDescription(page.meta_description ?? "");
      setCanonicalUrl(page.canonical_url ?? "");
      setOgTitle(page.og_title ?? "");
      setOgDescription(page.og_description ?? "");
      setOgImageUrl(page.og_image_url ?? "");
      setRobotsDirective(page.robots_directive || "index,follow");
      setIncludeInSitemap(page.include_in_sitemap ?? true);

      const mergedAlts: Record<string, string> = { ...(page.image_alt_texts ?? {}) };
      for (const sec of [...page.draft_sections, ...page.published_sections]) {
        if (sec.content?.imageUrl && sec.content.imageAlt && !mergedAlts[sec.id]) {
          mergedAlts[sec.id] = String(sec.content.imageAlt);
        }
      }
      setAltTexts(mergedAlts);
      setStructuredDataJson(
        page.structured_data && Object.keys(page.structured_data).length > 0
          ? JSON.stringify(page.structured_data, null, 2)
          : "{}"
      );
    },
    []
  );

  const loadData = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getOwnerAnalyticsDashboard(targetPharmacyId);
      setBundle(data);
      const cfg = data.websiteSettings?.seo_config as PharmacySeoSettingsConfig | undefined;
      if (cfg) {
        setSitemapEnabled(cfg.sitemapEnabled ?? true);
        setIncludePharmacySchema(cfg.includePharmacySchema ?? true);
        setIncludeBreadcrumbSchema(cfg.includeBreadcrumbSchema ?? true);
        setSchemaType(cfg.schemaType ?? "Pharmacy");
        setDefaultRobots(cfg.defaultRobots || "index,follow");
        setDisallowPathsText((cfg.disallowPaths ?? []).join(", "));
        setTwitterCardType(cfg.twitterCardType ?? "summary_large_image");
      }
      if (data.pages.length > 0) {
        hydratePageFields(selectedPageId || data.pages[0]!.id, data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load SEO configuration.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId, hydratePageFields, selectedPageId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activePageObj = useMemo(
    () => bundle?.pages.find((p) => p.id === selectedPageId) ?? bundle?.pages[0] ?? null,
    [bundle, selectedPageId]
  );

  const imageSectionsForActivePage = useMemo(() => {
    if (!activePageObj) return [];
    const sections =
      activePageObj.draft_sections.length > 0
        ? activePageObj.draft_sections
        : activePageObj.published_sections;
    return sections.filter((s) => Boolean(s.content?.imageUrl));
  }, [activePageObj]);

  const computedCanonical = useMemo(() => {
    if (!activePageObj) return null;
    return buildCanonicalUrl({
      pageSlug: activePageObj.slug,
      isHome: activePageObj.is_home,
      primaryDomain: bundle?.primaryDomain ?? null,
      customCanonicalUrl: canonicalUrl.trim() || null,
    });
  }, [activePageObj, bundle?.primaryDomain, canonicalUrl]);

  const previewJsonLd = useMemo(() => {
    if (!bundle || !activePageObj) return "[]";
    const site: PublicPharmacySite = {
      pharmacy_id: bundle.pharmacy.id,
      slug: bundle.pharmacy.slug,
      pharmacy_name: bundle.pharmacy.pharmacy_name,
      pharmacy_type: bundle.pharmacy.pharmacy_type,
      organization_name: bundle.pharmacy.organization_name,
      public_email: bundle.pharmacy.public_email,
      public_phone: bundle.pharmacy.public_phone,
      address_line1: bundle.pharmacy.address_line1,
      address_line2: bundle.pharmacy.address_line2,
      city: bundle.pharmacy.city,
      state: bundle.pharmacy.state,
      postal_code: bundle.pharmacy.postal_code,
      country: bundle.pharmacy.country,
      platform_verification_status: bundle.pharmacy.platform_verification_status,
      regulatory_disclaimer: bundle.pharmacy.regulatory_disclaimer,
      compliance_module_config: bundle.pharmacy.compliance_module_config,
      primary_domain: bundle.primaryDomain,
    };
    const branding = {
      ...buildDefaultBranding(bundle.pharmacy),
      businessName: bundle.websiteSettings?.business_name || bundle.pharmacy.pharmacy_name,
      logoUrl: bundle.websiteSettings?.logo_url ?? null,
    };
    let parsedCustom: Record<string, unknown> = {};
    try {
      parsedCustom = JSON.parse(structuredDataJson) as Record<string, unknown>;
    } catch {
      parsedCustom = {};
    }

    return JSON.stringify(
      buildPharmacyStructuredDataGraphs({
        site,
        branding,
        pageTitle: activePageObj.title,
        pageSlug: activePageObj.slug,
        isHome: activePageObj.is_home,
        canonicalUrl: computedCanonical,
        schemaType,
        includePharmacySchema,
        includeBreadcrumbSchema,
        customStructuredData: parsedCustom,
      }),
      null,
      2
    );
  }, [
    bundle,
    activePageObj,
    computedCanonical,
    schemaType,
    includePharmacySchema,
    includeBreadcrumbSchema,
    structuredDataJson,
  ]);

  const handleSaveGlobalSettings = async () => {
    if (!targetPharmacyId || !canManage) return;
    setSavingGlobal(true);
    try {
      const disallowPaths = disallowPathsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      await savePharmacySeoSettings(targetPharmacyId, {
        sitemapEnabled,
        includePharmacySchema,
        includeBreadcrumbSchema,
        schemaType,
        defaultRobots,
        disallowPaths,
        twitterCardType,
      });
      toast.success("Technical SEO configuration saved cleanly.");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save SEO settings.");
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleSavePageSeo = async () => {
    if (!targetPharmacyId || !activePageObj || !canManage) return;
    let parsedStructured: Record<string, unknown> = {};
    try {
      parsedStructured = JSON.parse(structuredDataJson || "{}") as Record<string, unknown>;
    } catch {
      toast.error("Custom structured data JSON-LD contains invalid JSON syntax.");
      return;
    }

    setSavingPage(true);
    try {
      await savePageSeoConfiguration({
        pharmacyId: targetPharmacyId,
        pageId: activePageObj.id,
        seo_title: seoTitle.trim() || null,
        meta_description: metaDescription.trim() || null,
        canonical_url: canonicalUrl.trim() || null,
        og_title: ogTitle.trim() || null,
        og_description: ogDescription.trim() || null,
        og_image_url: ogImageUrl.trim() || null,
        robots_directive: robotsDirective,
        include_in_sitemap: includeInSitemap,
        image_alt_texts: altTexts,
        structured_data: parsedStructured,
      });
      toast.success(`Saved SEO configuration for /${activePageObj.slug}.`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save page SEO settings.");
    } finally {
      setSavingPage(false);
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId) {
    return (
      <EmptyState
        title="No Pharmacy Selected"
        description="Assign or select a pharmacy membership to manage SEO metadata."
      />
    );
  }

  if (error || !bundle) {
    return <ErrorState message={error || "Unable to load SEO Manager."} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pharmacy SEO Manager"
        description={`Configure page titles, meta descriptions, canonical URLs, Open Graph tags, robots rules, image alt text, and JSON-LD structured data for ${bundle.pharmacy.pharmacy_name}.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/portal/analytics">Open SEO &amp; Analytics Dashboard</Link>
            </Button>
            <Button variant="outline" size="sm" onClick={() => void loadData()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Refresh
            </Button>
          </div>
        }
      />

      {/* Indexing Status Indicators */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Canonical Primary Domain
            </p>
            <p className="mt-1 truncate font-mono text-sm font-semibold text-navy-900">
              {bundle.primaryDomain || "Not verified/active"}
            </p>
            <div className="mt-2">
              <StatusBadge status={bundle.primaryDomain ? "active" : "pending"} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Website Publication
            </p>
            <p className="mt-1 text-sm font-semibold text-navy-900">
              {bundle.pages.filter((p) => p.publication_status === "published").length} /{" "}
              {bundle.pages.length} page(s) published
            </p>
            <div className="mt-2">
              <StatusBadge status={bundle.websiteSettings?.publication_status ?? "draft"} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Search Console Indexing Link
            </p>
            <p className="mt-1 truncate font-mono text-xs font-semibold text-navy-900">
              {bundle.seoIntegration?.property_url || "No GSC property linked"}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <StatusBadge status={bundle.seoIntegration?.status ?? "disconnected"} />
              {bundle.seoIntegration?.ownership_verified && (
                <Badge variant="success">Verified</Badge>
              )}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              XML Sitemap &amp; Robots
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <StatusBadge status={bundle.seoIntegration?.sitemap_status ?? "not_submitted"} />
              {bundle.primaryDomain && (
                <>
                  <a
                    href={`https://${bundle.primaryDomain}/sitemap.xml`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
                  >
                    sitemap.xml <ExternalLink className="h-3 w-3" />
                  </a>
                  <a
                    href={`https://${bundle.primaryDomain}/robots.txt`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
                  >
                    robots.txt <ExternalLink className="h-3 w-3" />
                  </a>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Global Technical SEO Settings */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Settings2 className="h-5 w-5 text-teal-600" />
              <CardTitle className="text-lg">Technical SEO &amp; Automation</CardTitle>
            </div>
            <CardDescription>
              Controls dynamic XML sitemaps, <code>robots.txt</code> rules, and JSON-LD
              structured data templates.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
              <div>
                <p className="text-sm font-medium text-navy-900">Enable XML Sitemap</p>
                <p className="text-xs text-slate-500">
                  Publishes published non-noindex URLs at /sitemap.xml
                </p>
              </div>
              <Switch checked={sitemapEnabled} onCheckedChange={setSitemapEnabled} />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
              <div>
                <p className="text-sm font-medium text-navy-900">Pharmacy Business JSON-LD</p>
                <p className="text-xs text-slate-500">
                  Uses real verified address and public contact fields only
                </p>
              </div>
              <Switch
                checked={includePharmacySchema}
                onCheckedChange={setIncludePharmacySchema}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
              <div>
                <p className="text-sm font-medium text-navy-900">Breadcrumb JSON-LD</p>
                <p className="text-xs text-slate-500">Outputs hierarchical schema navigation</p>
              </div>
              <Switch
                checked={includeBreadcrumbSchema}
                onCheckedChange={setIncludeBreadcrumbSchema}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="seo-schema-type">Schema.org Entity Type</Label>
              <Select
                value={schemaType}
                onValueChange={(v) =>
                  setSchemaType(v as "Pharmacy" | "MedicalBusiness" | "LocalBusiness")
                }
              >
                <SelectTrigger id="seo-schema-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ALLOWED_SCHEMA_TYPES.map((st) => (
                    <SelectItem key={st} value={st}>
                      {st}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="seo-default-robots">Default Robots</Label>
                <Select value={defaultRobots} onValueChange={setDefaultRobots}>
                  <SelectTrigger id="seo-default-robots">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ALLOWED_ROBOTS_DIRECTIVES.map((dir) => (
                      <SelectItem key={dir} value={dir}>
                        {dir}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="seo-twitter-card">Twitter / Social Card</Label>
                <Select
                  value={twitterCardType}
                  onValueChange={(v) =>
                    setTwitterCardType(v as "summary" | "summary_large_image")
                  }
                >
                  <SelectTrigger id="seo-twitter-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="summary_large_image">summary_large_image</SelectItem>
                    <SelectItem value="summary">summary</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="seo-disallow-paths">Robots.txt Disallow Paths (comma-separated)</Label>
              <Input
                id="seo-disallow-paths"
                value={disallowPathsText}
                onChange={(e) => setDisallowPathsText(e.target.value)}
                placeholder="/portal, /admin, /login"
              />
            </div>

            {canManage && (
              <Button
                type="button"
                className="w-full"
                onClick={() => void handleSaveGlobalSettings()}
                disabled={savingGlobal}
              >
                <Save className="mr-2 h-4 w-4" />
                {savingGlobal ? "Saving..." : "Save Technical SEO Settings"}
              </Button>
            )}
          </CardContent>
        </Card>

        {/* Per-Page SEO Editor */}
        <Card className="lg:col-span-7">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg">Per-Page SEO &amp; Open Graph Metadata</CardTitle>
                <CardDescription>
                  Published websites output these exact page tags. Unpublished drafts never appear
                  in public views or sitemaps.
                </CardDescription>
              </div>
              {activePageObj && <StatusBadge status={activePageObj.publication_status} />}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {bundle.pages.length === 0 ? (
              <EmptyState
                title="No Website Pages Initialized"
                description="Open Website Builder first to initialize your pharmacy website pages."
              />
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="seo-page-select">Select Website Page</Label>
                  <Select
                    value={activePageObj?.id ?? ""}
                    onValueChange={(val) => hydratePageFields(val, bundle)}
                  >
                    <SelectTrigger id="seo-page-select">
                      <SelectValue placeholder="Choose page" />
                    </SelectTrigger>
                    <SelectContent>
                      {bundle.pages.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.is_home ? `Home (/${p.slug})` : `${p.title} (/${p.slug})`} —{" "}
                          {p.publication_status}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <Label htmlFor="page-seo-title">SEO Title</Label>
                    <span className={seoTitle.length > 65 ? "text-amber-700" : "text-slate-500"}>
                      {seoTitle.length}/120 chars (ideal 15–65)
                    </span>
                  </div>
                  <Input
                    id="page-seo-title"
                    value={seoTitle}
                    maxLength={120}
                    onChange={(e) => setSeoTitle(e.target.value)}
                    placeholder={`${bundle.pharmacy.pharmacy_name} | ${activePageObj?.title ?? "Home"}`}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <Label htmlFor="page-meta-desc">Meta Description</Label>
                    <span
                      className={
                        metaDescription.length > 165 ? "text-amber-700" : "text-slate-500"
                      }
                    >
                      {metaDescription.length}/320 chars (ideal 50–160)
                    </span>
                  </div>
                  <Textarea
                    id="page-meta-desc"
                    rows={2}
                    maxLength={320}
                    value={metaDescription}
                    onChange={(e) => setMetaDescription(e.target.value)}
                    placeholder="Accurate description of pharmacy services, address, and hours..."
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="page-robots-select">Meta Robots Directive</Label>
                    <Select value={robotsDirective} onValueChange={setRobotsDirective}>
                      <SelectTrigger id="page-robots-select">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ALLOWED_ROBOTS_DIRECTIVES.map((dir) => (
                          <SelectItem key={dir} value={dir}>
                            {dir}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2">
                    <div>
                      <p className="text-xs font-medium text-navy-900">Include in Sitemap</p>
                      <p className="text-[11px] text-slate-500">Excluded if draft or noindex</p>
                    </div>
                    <Switch checked={includeInSitemap} onCheckedChange={setIncludeInSitemap} />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="page-canonical-url">
                    Canonical URL Override (optional HTTPS)
                  </Label>
                  <Input
                    id="page-canonical-url"
                    value={canonicalUrl}
                    onChange={(e) => setCanonicalUrl(e.target.value)}
                    placeholder={
                      computedCanonical ?? "Auto-generated once a primary custom domain is active"
                    }
                  />
                  <p className="text-xs text-slate-500">
                    Resolved public canonical:{" "}
                    <code className="rounded bg-slate-100 px-1 py-0.5">
                      {computedCanonical || "Pending verified active custom domain"}
                    </code>
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="page-og-title">Open Graph Title</Label>
                    <Input
                      id="page-og-title"
                      value={ogTitle}
                      maxLength={120}
                      onChange={(e) => setOgTitle(e.target.value)}
                      placeholder="Defaults to SEO Title"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="page-og-image">Social Sharing Image (OG Image URL)</Label>
                    <Input
                      id="page-og-image"
                      value={ogImageUrl}
                      onChange={(e) => setOgImageUrl(e.target.value)}
                      placeholder="https://..."
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="page-og-desc">Open Graph Description</Label>
                  <Textarea
                    id="page-og-desc"
                    rows={2}
                    maxLength={320}
                    value={ogDescription}
                    onChange={(e) => setOgDescription(e.target.value)}
                    placeholder="Defaults to Meta Description"
                  />
                </div>

                {/* Image Alt Text Controls */}
                <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Image Alt Text Overrides
                  </p>
                  {imageSectionsForActivePage.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No custom section images configured on this page.
                    </p>
                  ) : (
                    imageSectionsForActivePage.map((sec) => (
                      <div key={sec.id} className="space-y-1">
                        <Label htmlFor={`alt-${sec.id}`} className="text-xs">
                          Alt text for section: {sec.title}
                        </Label>
                        <Input
                          id={`alt-${sec.id}`}
                          maxLength={200}
                          value={altTexts[sec.id] ?? ""}
                          onChange={(e) =>
                            setAltTexts((prev) => ({ ...prev, [sec.id]: e.target.value }))
                          }
                          placeholder={`Describe the image shown in ${sec.title}...`}
                        />
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="page-jsonld-override">
                    Additional Page JSON-LD Override (valid JSON object, no fake ratings)
                  </Label>
                  <Textarea
                    id="page-jsonld-override"
                    rows={3}
                    className="font-mono text-xs"
                    value={structuredDataJson}
                    onChange={(e) => setStructuredDataJson(e.target.value)}
                  />
                </div>

                {canManage && (
                  <Button
                    type="button"
                    onClick={() => void handleSavePageSeo()}
                    disabled={savingPage}
                  >
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                    {savingPage ? "Saving Page SEO..." : "Save Page SEO Settings"}
                  </Button>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Live JSON-LD Preview */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Code2 className="h-5 w-5 text-navy-900" />
            <CardTitle className="text-base">Generated Schema.org JSON-LD Preview</CardTitle>
          </div>
          <CardDescription>
            Automatically rendered in published pages using verified pharmacy details without any
            synthetic ratings, reviews, or unverified regulatory claims.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <pre className="max-h-64 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-100">
            <code>{previewJsonLd}</code>
          </pre>
        </CardContent>
      </Card>

      {bundle.primaryDomain && (
        <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          <Globe className="h-4 w-4 text-teal-600" />
          <span>
            Technical files served dynamically on <strong>{bundle.primaryDomain}</strong>:
          </span>
          <FileCode2 className="h-4 w-4 text-navy-900" />
          <code>https://{bundle.primaryDomain}/sitemap.xml</code>
          <code>https://{bundle.primaryDomain}/robots.txt</code>
        </div>
      )}
    </div>
  );
}
