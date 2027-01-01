import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import type { TenantResolutionState } from "@/types/tenant";
import { getSupabaseClient } from "@/services/supabaseClient";
import {
  fetchPublishedWebsiteBundle,
  type PublicPharmacyWebsiteBundle,
} from "@/services/websiteService";
import { PharmacyTemplateRenderer } from "@/modules/website-builder/PharmacyTemplateRenderer";
import type { PublicPageKey } from "@/modules/website-builder/publicNav";
import { buildCanonicalUrl, buildPharmacyStructuredDataGraphs } from "@/lib/seoValidation";
import { DashboardLoadingSkeleton } from "@/components/common/States";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function resolveActivePageKey(splat: string | undefined): PublicPageKey {
  const clean = (splat ?? "").replace(/^\/+|\/+$/g, "").toLowerCase();
  switch (clean) {
    case "":
    case "home":
      return "home";
    case "about":
      return "about";
    case "pharmacy-details":
      return "pharmacy-details";
    case "services":
      return "services";
    case "licence-information":
      return "licence-information";
    case "pharmacist-information":
      return "pharmacist-information";
    case "contact":
      return "contact";
    case "privacy-policy":
      return "privacy-policy";
    default:
      return "home";
  }
}

export function PublicPharmacySitePage({
  resolution,
  slugOverride,
}: {
  resolution?: TenantResolutionState;
  slugOverride?: string;
}) {
  const params = useParams<{ slug?: string; "*": string }>();
  const targetSlug = slugOverride ?? params.slug ?? null;
  const activePage = resolveActivePageKey(params["*"]);

  const [bundle, setBundle] = useState<PublicPharmacyWebsiteBundle | null>(null);
  const [availability, setAvailability] = useState<"active" | "expired_notice" | "offline">("active");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadPublicSite() {
      if (resolution && resolution.classification === "tenant") {
        if (resolution.status !== "tenant_active" || !resolution.tenant) {
          setIsLoading(false);
          return;
        }
      }

      const lookup = targetSlug
        ? ({ type: "slug", value: targetSlug } as const)
        : resolution?.tenant?.pharmacy_id
          ? ({ type: "pharmacy_id", value: resolution.tenant.pharmacy_id } as const)
          : null;

      if (!lookup) {
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setError(null);
      try {
        const result = await fetchPublishedWebsiteBundle(lookup);
        let siteAvailability: "active" | "expired_notice" | "offline" = "active";
        if (result?.site.pharmacy_id) {
          try {
            const client = getSupabaseClient();
            if (client) {
              const { data } = await client.rpc("get_pharmacy_public_site_availability", {
                p_pharmacy_id: result.site.pharmacy_id,
              });
              if (data === "offline" || data === "expired_notice") {
                siteAvailability = data;
              }
            }
          } catch {
            // Preserve live display if helper RPC is unavailable
          }
        }
        if (active) {
          setBundle(result);
          setAvailability(siteAvailability);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load pharmacy website.");
        }
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void loadPublicSite();
    return () => {
      active = false;
    };
  }, [resolution, targetSlug]);

  // Apply independent SEO title, description, canonical, Open Graph, robots, and JSON-LD without leaking PRIOSIS branding.
  useEffect(() => {
    if (!bundle) return;
    const prevTitle = document.title;
    const pageMeta =
      bundle.pages.find((p) => p.page_slug === (activePage === "home" ? "home" : activePage)) ??
      bundle.pages[0];

    const resolvedTitle =
      pageMeta?.seo_title || `${bundle.branding.businessName} | ${pageMeta?.page_title ?? "Home"}`;
    const resolvedDesc = pageMeta?.meta_description || bundle.branding.tagline || "";
    const resolvedCanonical = buildCanonicalUrl({
      pageSlug: activePage,
      isHome: activePage === "home",
      primaryDomain: bundle.site.primary_domain,
      customCanonicalUrl: pageMeta?.canonical_url,
    });
    const resolvedRobots = targetSlug
      ? "noindex,nofollow"
      : pageMeta?.robots_directive || bundle.seoConfig?.defaultRobots || "index,follow";

    document.title = resolvedTitle;

    const createdNodes: HTMLElement[] = [];
    const upsertMeta = (attr: "name" | "property", key: string, content: string | null) => {
      if (!content) return;
      let el = document.querySelector(`meta[${attr}="${key}"]`);
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute(attr, key);
        document.head.appendChild(el);
        createdNodes.push(el as HTMLElement);
      }
      el.setAttribute("content", content);
    };

    let metaDescEl = document.querySelector('meta[name="description"]');
    const prevDesc = metaDescEl?.getAttribute("content") ?? "";
    if (!metaDescEl) {
      metaDescEl = document.createElement("meta");
      metaDescEl.setAttribute("name", "description");
      document.head.appendChild(metaDescEl);
      createdNodes.push(metaDescEl as HTMLElement);
    }
    if (resolvedDesc) {
      metaDescEl.setAttribute("content", resolvedDesc);
    }

    const effectiveSocialImage =
      pageMeta?.og_image_url || bundle.branding.ogImageUrl || bundle.branding.logoUrl || null;
    const effectiveOgTitle = pageMeta?.og_title || resolvedTitle;
    const effectiveOgDescription = pageMeta?.og_description || resolvedDesc;

    upsertMeta("name", "robots", resolvedRobots);
    upsertMeta("property", "og:title", effectiveOgTitle);
    upsertMeta("property", "og:description", effectiveOgDescription);
    upsertMeta("property", "og:type", "website");
    upsertMeta("property", "og:locale", "en_IN");
    upsertMeta("property", "og:site_name", bundle.branding.businessName);
    if (resolvedCanonical) {
      upsertMeta("property", "og:url", resolvedCanonical);
    }
    if (effectiveSocialImage) {
      upsertMeta("property", "og:image", effectiveSocialImage);
      upsertMeta("property", "og:image:alt", `${bundle.branding.businessName}`);
      upsertMeta("name", "twitter:image", effectiveSocialImage);
    }
    upsertMeta("name", "twitter:card", bundle.seoConfig?.twitterCardType ?? "summary_large_image");
    upsertMeta("name", "twitter:title", effectiveOgTitle);
    upsertMeta("name", "twitter:description", effectiveOgDescription);

    let canonicalEl = document.querySelector('link[rel="canonical"]');
    const prevCanonical = canonicalEl?.getAttribute("href") ?? "";
    if (resolvedCanonical) {
      if (!canonicalEl) {
        canonicalEl = document.createElement("link");
        canonicalEl.setAttribute("rel", "canonical");
        document.head.appendChild(canonicalEl);
        createdNodes.push(canonicalEl as HTMLElement);
      }
      canonicalEl.setAttribute("href", resolvedCanonical);
    }

    // Isolate tenant favicon & Apple Touch Icon so PRIOSIS favicon never bleeds onto customer websites
    let faviconEl = document.querySelector('link[rel="icon"]');
    const prevFavicon = faviconEl?.getAttribute("href") ?? "";
    if (bundle.branding.faviconUrl) {
      if (!faviconEl) {
        faviconEl = document.createElement("link");
        faviconEl.setAttribute("rel", "icon");
        document.head.appendChild(faviconEl);
        createdNodes.push(faviconEl as HTMLElement);
      }
      faviconEl.setAttribute("href", bundle.branding.faviconUrl);
    }

    const appleTouchEl = document.querySelector('link[rel="apple-touch-icon"]');
    const prevAppleTouch = appleTouchEl?.getAttribute("href") ?? "";
    if (appleTouchEl && (bundle.branding.faviconUrl || bundle.branding.logoUrl)) {
      appleTouchEl.setAttribute("href", bundle.branding.faviconUrl || bundle.branding.logoUrl || "");
    }

    const graphs = buildPharmacyStructuredDataGraphs({
      site: bundle.site,
      branding: bundle.branding,
      pageTitle: pageMeta?.page_title ?? "Home",
      pageSlug: activePage,
      isHome: activePage === "home",
      canonicalUrl: resolvedCanonical,
      schemaType: bundle.seoConfig?.schemaType ?? "Pharmacy",
      includePharmacySchema: bundle.seoConfig?.includePharmacySchema ?? true,
      includeBreadcrumbSchema: bundle.seoConfig?.includeBreadcrumbSchema ?? true,
      customStructuredData: pageMeta?.structured_data,
    });

    const jsonLdEl = document.createElement("script");
    jsonLdEl.setAttribute("type", "application/ld+json");
    jsonLdEl.setAttribute("data-priosis-seo", "true");
    jsonLdEl.textContent = JSON.stringify(graphs).replace(/</g, "\\u003c");
    document.head.appendChild(jsonLdEl);
    createdNodes.push(jsonLdEl);

    return () => {
      document.title = prevTitle;
      if (metaDescEl && prevDesc) metaDescEl.setAttribute("content", prevDesc);
      if (canonicalEl && prevCanonical) canonicalEl.setAttribute("href", prevCanonical);
      if (faviconEl && prevFavicon) faviconEl.setAttribute("href", prevFavicon);
      if (appleTouchEl && prevAppleTouch) appleTouchEl.setAttribute("href", prevAppleTouch);
      for (const node of createdNodes) {
        node.remove();
      }
    };
  }, [bundle, activePage, targetSlug]);

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl p-8">
        <DashboardLoadingSkeleton />
      </div>
    );
  }

  if (
    error ||
    availability === "offline" ||
    (resolution?.classification === "tenant" && resolution.status !== "tenant_active") ||
    !bundle
  ) {
    const labelHost = targetSlug ? `/site/${targetSlug}` : resolution?.hostname ?? "this domain";
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <Card className="max-w-md border-border">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <CardTitle className="text-lg">Website Unavailable</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-center text-sm text-muted-foreground">
            <p>
              {availability === "offline"
                ? `This pharmacy website (${labelHost}) is temporarily paused pending membership renewal.`
                : (
                  <>
                    No published active pharmacy website was found for{" "}
                    <code className="font-mono font-medium">{labelHost}</code>.
                  </>
                )}
            </p>
            {error ? <p className="text-xs text-red-700">{error}</p> : null}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div>
      {availability === "expired_notice" && (
        <div
          role="status"
          className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900"
        >
          Site Notice: Membership renewal is pending for {bundle.branding.businessName}. Contact the pharmacy directly for latest updates.
        </div>
      )}
      <PharmacyTemplateRenderer
        site={bundle.site}
        branding={bundle.branding}
        sections={bundle.sections}
        disclosures={bundle.disclosures}
        legalNotices={bundle.legalNotices ?? []}
        activePage={activePage}
        basePath={targetSlug ? `/site/${targetSlug}` : ""}
      />
    </div>
  );
}
