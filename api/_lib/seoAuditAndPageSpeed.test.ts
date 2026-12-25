import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCanonicalUrl,
  buildPharmacyStructuredDataGraphs,
  isValidCustomCanonicalUrl,
  validateStructuredDataObject,
} from "../../src/lib/seoValidation";
import { runPharmacySeoAudit } from "./seoAuditEngine";
import { runGooglePageSpeedCheck } from "./pagespeed";
import type {
  Domain,
  Pharmacy,
  PublicPharmacySite,
  WebsiteBrandingConfig,
  WebsitePage,
  WebsiteSettings,
} from "../../src/types/database";

const sampleSite: PublicPharmacySite = {
  pharmacy_id: "pharm-1",
  slug: "city-pharmacy",
  pharmacy_name: "City Pharmacy",
  pharmacy_type: "retail",
  organization_name: "City Healthcare Pvt Ltd",
  public_email: "care@citypharmacy.in",
  public_phone: "+91 20 2555 0100",
  address_line1: "22 Station Road",
  address_line2: null,
  city: "Pune",
  state: "Maharashtra",
  postal_code: "411001",
  country: "India",
  platform_verification_status: "platform_verified",
  regulatory_disclaimer: "Official licensing rests with state authorities.",
  compliance_module_config: { ptrPtcEnabled: false, stockDisclosureEnabled: true },
  primary_domain: "citypharmacy.in",
};

describe("Phase 8 SEO Metadata Validation & JSON-LD Generation", () => {
  it("validates custom canonical URLs strictly against verified pharmacy domains", () => {
    expect(
      isValidCustomCanonicalUrl("https://citypharmacy.in/about/", ["citypharmacy.in"])
    ).toEqual({
      valid: true,
      normalized: "https://citypharmacy.in/about",
    });

    expect(
      isValidCustomCanonicalUrl("http://citypharmacy.in/about", ["citypharmacy.in"]).valid
    ).toBe(false);
    expect(
      isValidCustomCanonicalUrl("https://otherpharmacy.in/about", ["citypharmacy.in"]).valid
    ).toBe(false);
    expect(
      isValidCustomCanonicalUrl("https://priosis.online/site/city", ["citypharmacy.in"]).valid
    ).toBe(false);

    expect(
      buildCanonicalUrl({
        pageSlug: "about",
        isHome: false,
        primaryDomain: "citypharmacy.in",
      })
    ).toBe("https://citypharmacy.in/about");
    expect(
      buildCanonicalUrl({
        pageSlug: "home",
        isHome: true,
        primaryDomain: "citypharmacy.in",
      })
    ).toBe("https://citypharmacy.in/");
  });

  it("blocks script markup or fabricated review/rating fields in custom JSON-LD", () => {
    expect(
      validateStructuredDataObject({
        "@type": "Pharmacy",
        name: "City Pharmacy",
      }).valid
    ).toBe(true);

    expect(
      validateStructuredDataObject({
        "@type": "Pharmacy",
        aggregateRating: { ratingValue: "4.9", reviewCount: 120 },
      }).valid
    ).toBe(false);

    expect(
      validateStructuredDataObject({
        "@type": "Pharmacy",
        description: "<script>alert(1)</script>",
      }).valid
    ).toBe(false);
  });

  it("generates authentic Pharmacy and BreadcrumbList JSON-LD without fake ratings or licences", () => {
    const branding: WebsiteBrandingConfig = {
      designPreset: "clinical-modern",
      businessName: sampleSite.pharmacy_name,
      tagline: "Trusted Pharmacy",
      logoUrl: null,
      faviconUrl: null,
      primaryColor: "#0B1F3A",
      secondaryColor: "#0D9488",
      accentColor: "#0284C7",
      backgroundColor: "#FFFFFF",
      textColor: "#0F172A",
      headingFont: "Inter",
      bodyFont: "Inter",
      headerStyle: "standard",
      footerStyle: "detailed",
      buttonStyle: "rounded",
      layoutDensity: "comfortable",
      showContactInHeader: true,
      ctaLabel: "Contact",
      copyrightText: "",
    };
    const graphs = buildPharmacyStructuredDataGraphs({
      site: sampleSite,
      branding,
      pageTitle: "About Us",
      pageSlug: "about",
      isHome: false,
      canonicalUrl: "https://citypharmacy.in/about",
    });

    expect(graphs).toHaveLength(2);
    expect(graphs[0]).toMatchObject({
      "@type": "Pharmacy",
      name: "City Pharmacy",
      url: "https://citypharmacy.in",
      telephone: "+91 20 2555 0100",
    });
    expect(JSON.stringify(graphs)).not.toContain("aggregateRating");
    expect(graphs[1]).toMatchObject({
      "@type": "BreadcrumbList",
    });
  });
});

describe("Phase 8 Deterministic SEO Audit Engine", () => {
  const basePharmacy: Pick<Pharmacy, "id" | "pharmacy_name" | "website_status" | "account_status" | "slug"> = {
    id: "pharm-1",
    pharmacy_name: "City Pharmacy",
    website_status: "active",
    account_status: "active",
    slug: "city-pharmacy",
  };

  const activeDomain: Array<Pick<Domain, "hostname" | "status" | "is_primary" | "verified_at" | "ssl_status">> = [
    {
      hostname: "citypharmacy.in",
      status: "active",
      is_primary: true,
      verified_at: "2026-06-01T00:00:00Z",
      ssl_status: "active",
    },
  ];

  const settings: Pick<
    WebsiteSettings,
    "business_name" | "logo_url" | "publication_status" | "header_config" | "footer_config" | "seo_config"
  > = {
    business_name: "City Pharmacy",
    logo_url: "https://cdn.example.com/logo.png",
    publication_status: "published",
    header_config: {},
    footer_config: {},
    seo_config: {
      sitemapEnabled: true,
      includeBreadcrumbSchema: true,
      includePharmacySchema: true,
      schemaType: "Pharmacy",
      defaultRobots: "index,follow",
      disallowPaths: ["/portal", "/admin"],
      twitterCardType: "summary_large_image",
      lastAuditAt: null,
    },
  };

  it("detects missing/duplicate titles & descriptions, broken internal links, missing image alt text, and homepage noindex", () => {
    const pages: Array<
      Pick<
        WebsitePage,
        | "id"
        | "slug"
        | "title"
        | "is_home"
        | "publication_status"
        | "draft_sections"
        | "published_sections"
        | "seo_title"
        | "meta_description"
        | "canonical_url"
        | "og_image_url"
        | "robots_directive"
        | "include_in_sitemap"
        | "image_alt_texts"
        | "structured_data"
      >
    > = [
      {
        id: "p1",
        slug: "home",
        title: "Home",
        is_home: true,
        publication_status: "published",
        draft_sections: [],
        published_sections: [
          {
            id: "hero-1",
            type: "hero",
            enabled: true,
            order: 0,
            title: "Hero",
            content: {
              imageUrl: "https://cdn.example.com/hero.jpg",
              ctaPath: "/missing-broken-route",
            },
          },
        ],
        seo_title: "Duplicate Title",
        meta_description: null,
        canonical_url: "https://evil-domain.in/",
        og_image_url: null,
        robots_directive: "noindex,follow",
        include_in_sitemap: true,
        image_alt_texts: {},
        structured_data: {},
      },
      {
        id: "p2",
        slug: "about",
        title: "About",
        is_home: false,
        publication_status: "published",
        draft_sections: [],
        published_sections: [],
        seo_title: "Duplicate Title",
        meta_description: "Valid description explaining our community pharmacy services in Pune clearly.",
        canonical_url: null,
        og_image_url: null,
        robots_directive: "index,follow",
        include_in_sitemap: true,
        image_alt_texts: {},
        structured_data: {},
      },
    ];

    const audit = runPharmacySeoAudit({
      pharmacy: basePharmacy,
      domains: activeDomain,
      settings,
      pages,
      seoIntegration: { status: "disconnected", ownership_verified: false, sitemap_status: "not_submitted", property_url: null },
    });

    const codes = audit.issues.map((i) => i.ruleCode);
    expect(codes).toContain("INVALID_CANONICAL_URL");
    expect(codes).toContain("HOME_PAGE_NOINDEX");
    expect(codes).toContain("DUPLICATE_SEO_TITLE");
    expect(codes).toContain("MISSING_META_DESCRIPTION");
    expect(codes).toContain("MISSING_IMAGE_ALT_TEXT");
    expect(codes).toContain("BROKEN_INTERNAL_LINK");
    expect(audit.criticalCount).toBeGreaterThanOrEqual(2);
    expect(audit.score).toBeLessThan(80);
  });

  it("scores cleanly and isolates unpublished draft pages when metadata is properly configured", () => {
    const pages: Array<
      Pick<
        WebsitePage,
        | "id"
        | "slug"
        | "title"
        | "is_home"
        | "publication_status"
        | "draft_sections"
        | "published_sections"
        | "seo_title"
        | "meta_description"
        | "canonical_url"
        | "og_image_url"
        | "robots_directive"
        | "include_in_sitemap"
        | "image_alt_texts"
        | "structured_data"
      >
    > = [
      {
        id: "p1",
        slug: "home",
        title: "Home",
        is_home: true,
        publication_status: "published",
        draft_sections: [],
        published_sections: [
          {
            id: "hero-1",
            type: "hero",
            enabled: true,
            order: 0,
            title: "Hero",
            content: {
              imageUrl: "https://cdn.example.com/hero.jpg",
              imageAlt: "City Pharmacy dispensing counter",
              ctaPath: "/services",
            },
          },
        ],
        seo_title: "City Pharmacy | Licensed Community Pharmacy in Pune",
        meta_description: "Visit City Pharmacy in Pune for licensed dispensing, pharmacist consultation, and transparent compliance records.",
        canonical_url: "https://citypharmacy.in/",
        og_image_url: null,
        robots_directive: "index,follow",
        include_in_sitemap: true,
        image_alt_texts: {},
        structured_data: {},
      },
      {
        id: "p2",
        slug: "internal-draft",
        title: "Draft Page",
        is_home: false,
        publication_status: "draft",
        draft_sections: [],
        published_sections: [],
        seo_title: null,
        meta_description: null,
        canonical_url: null,
        og_image_url: null,
        robots_directive: "noindex,nofollow",
        include_in_sitemap: false,
        image_alt_texts: {},
        structured_data: {},
      },
    ];

    const audit = runPharmacySeoAudit({
      pharmacy: basePharmacy,
      domains: activeDomain,
      settings,
      pages,
      seoIntegration: { status: "connected", ownership_verified: true, sitemap_status: "submitted", property_url: "sc-domain:citypharmacy.in" },
    });

    expect(audit.criticalCount).toBe(0);
    expect(audit.warningCount).toBe(0);
    expect(audit.score).toBe(100);
    expect(audit.issues.some((i) => i.ruleCode === "UNPUBLISHED_PAGES_ISOLATED")).toBe(true);
  });
});

describe("Phase 8 Google PageSpeed Insights v5 API Client (Mocked Google APIs)", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("extracts real Lighthouse category scores and omits unavailable CrUX field data without fabricating", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          lighthouseResult: {
            lighthouseVersion: "12.2.0",
            fetchTime: "2026-06-15T09:00:00Z",
            categories: {
              performance: { score: 0.92 },
              accessibility: { score: 0.96 },
              "best-practices": { score: 1.0 },
              seo: { score: 0.98 },
            },
            audits: {
              "largest-contentful-paint": { displayValue: "1.8 s" },
              "first-contentful-paint": { displayValue: "0.9 s" },
              "cumulative-layout-shift": { displayValue: "0.02" },
              "total-blocking-time": { displayValue: "40 ms" },
              "speed-index": { displayValue: "1.4 s" },
            },
          },
        }),
        { status: 200 }
      )
    );

    const psi = await runGooglePageSpeedCheck("https://citypharmacy.in/", "mobile", "test-psi-key");
    expect(psi.apiStatus).toBe("ok");
    expect(psi.performanceScore).toBe(92);
    expect(psi.accessibilityScore).toBe(96);
    expect(psi.bestPracticesScore).toBe(100);
    expect(psi.seoScore).toBe(98);
    expect(psi.coreWebVitals.lcpDisplay).toBe("1.8 s");
    expect(psi.coreWebVitals.cruxAvailable).toBe(false);
    expect(psi.coreWebVitals.inpDisplay).toBeNull();
  });

  it("handles PageSpeed 429 rate limits cleanly without fabricating fallback scores", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { code: 429, message: "Quota exceeded for runPagespeed." } }),
        { status: 429 }
      )
    );

    const psi = await runGooglePageSpeedCheck("https://citypharmacy.in/", "desktop", "");
    expect(psi.apiStatus).toBe("rate_limited");
    expect(psi.performanceScore).toBeNull();
    expect(psi.errorMessage).toContain("Quota exceeded");
  });
});
