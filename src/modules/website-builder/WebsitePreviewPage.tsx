import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Monitor, Smartphone, Tablet } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import {
  extractBrandingFromSettings,
  getWebsiteBuilderBundle,
  type WebsiteBuilderBundle,
} from "@/services/websiteService";
import { PharmacyTemplateRenderer } from "@/modules/website-builder/PharmacyTemplateRenderer";
import type { PublicPageKey } from "@/modules/website-builder/publicNav";
import type { PublicPharmacySite } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function WebsitePreviewPage() {
  const { pharmacyId: routePharmacyId } = useParams<{ pharmacyId: string }>();
  const { activePharmacyId, memberships } = useAuth();
  const targetPharmacyId = routePharmacyId ?? activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<WebsiteBuilderBundle | null>(null);
  const [viewport, setViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [versionMode, setVersionMode] = useState<"draft" | "published">("draft");
  const [activePage, setActivePage] = useState<PublicPageKey>("home");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPreview = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getWebsiteBuilderBundle(targetPharmacyId);
      setBundle(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load preview.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId || !bundle) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Authenticated Website Preview"
          description="Draft previews are accessible exclusively to authenticated pharmacy and platform administrators."
        />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadPreview()} />
        ) : (
          <EmptyState
            title="No pharmacy selected"
            description="Select a pharmacy to preview its draft or published website."
          />
        )}
      </div>
    );
  }

  const homePage = bundle.pages.find((p) => p.is_home) ?? bundle.pages[0];
  const hasPublishedVersion =
    bundle.settings.publication_status === "published" &&
    Array.isArray(homePage?.published_sections) &&
    homePage.published_sections.length > 0;

  const branding = extractBrandingFromSettings(bundle.settings, bundle.pharmacy, versionMode);
  const sections =
    versionMode === "published" && hasPublishedVersion
      ? homePage.published_sections
      : homePage?.draft_sections ?? [];

  const siteSummary: PublicPharmacySite = {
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
    primary_domain: null,
  };

  const frameWidthClass =
    viewport === "mobile"
      ? "max-w-[390px]"
      : viewport === "tablet"
        ? "max-w-[768px]"
        : "max-w-full";

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Website Preview — ${bundle.pharmacy.pharmacy_name}`}
        description="Responsive preview rendered with the shared template engine."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={versionMode === "draft" ? "warning" : "success"}>
              Previewing: {versionMode === "draft" ? "Draft Changes" : "Published Version"}
            </Badge>
            <StatusBadge status={bundle.settings.publication_status} />
          </div>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-white p-3">
        <Tabs value={versionMode} onValueChange={(v) => setVersionMode(v as "draft" | "published")}>
          <TabsList>
            <TabsTrigger value="draft">Draft Preview</TabsTrigger>
            <TabsTrigger value="published" disabled={!hasPublishedVersion}>
              Published Version
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex items-center gap-1 rounded-md border border-border p-1">
          <Button
            type="button"
            size="sm"
            variant={viewport === "desktop" ? "default" : "ghost"}
            onClick={() => setViewport("desktop")}
            aria-label="Desktop preview"
          >
            <Monitor className="h-4 w-4" />
            Desktop
          </Button>
          <Button
            type="button"
            size="sm"
            variant={viewport === "tablet" ? "default" : "ghost"}
            onClick={() => setViewport("tablet")}
            aria-label="Tablet preview"
          >
            <Tablet className="h-4 w-4" />
            Tablet
          </Button>
          <Button
            type="button"
            size="sm"
            variant={viewport === "mobile" ? "default" : "ghost"}
            onClick={() => setViewport("mobile")}
            aria-label="Mobile preview"
          >
            <Smartphone className="h-4 w-4" />
            Mobile
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-slate-100 p-4">
        <div
          className={`mx-auto overflow-hidden rounded-lg border border-border bg-white shadow-lg transition-all ${frameWidthClass}`}
        >
          <PharmacyTemplateRenderer
            site={siteSummary}
            branding={branding}
            sections={sections}
            disclosures={[]}
            activePage={activePage}
            previewMode
            onPreviewNavigate={setActivePage}
          />
        </div>
      </div>
    </div>
  );
}
