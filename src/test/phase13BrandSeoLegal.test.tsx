// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  signUpWithEmailPassword: vi.fn(),
  signInWithGoogle: vi.fn(),
  fetchPublicLegalBundle: vi.fn(),
  fetchPublicPlatformSettings: vi.fn(),
  recordLegalConsent: vi.fn(),
}));

vi.mock("@/modules/auth/authService", () => ({
  signUpWithEmailPassword: mocks.signUpWithEmailPassword,
  signInWithGoogle: mocks.signInWithGoogle,
}));

vi.mock("@/services/legalService", () => ({
  fetchPublicLegalBundle: mocks.fetchPublicLegalBundle,
  recordLegalConsent: mocks.recordLegalConsent,
  fetchMyPrivacyState: vi.fn().mockResolvedValue(null),
  exportMyPrivacyData: vi.fn(),
  submitPrivacyRequest: vi.fn(),
}));

vi.mock("@/modules/platform-settings/platformSiteService", () => ({
  fetchPublicPlatformSettings: mocks.fetchPublicPlatformSettings,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isConfigured: true,
    isLoading: false,
    isAuthenticated: false,
    userId: null,
    profile: null,
    memberships: [],
    activePharmacyId: null,
    refreshAuth: vi.fn(),
  }),
}));

import { validateSvgSafety } from "@/lib/validation";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "@/modules/platform-settings/defaultConfig";
import {
  buildPlatformLlmsTxt,
  buildPlatformStructuredDataGraphs,
} from "@/lib/platformStructuredData";
import { buildPharmacyStructuredDataGraphs } from "@/lib/seoValidation";
import {
  DEFAULT_LEGAL_PROFILE,
  LEGAL_POLICY_TYPES,
  buildDraftLegalDocument,
  findUnresolvedPlaceholders,
  interpolateLegalPlaceholders,
  validateLegalMarkupSafety,
} from "@/lib/legalDocuments";
import { LegalDocumentRenderer } from "@/modules/legal/LegalDocumentRenderer";
import { PublicLegalPage } from "@/modules/legal/PublicLegalPage";
import { RegisterPage } from "@/modules/auth/RegisterPage";

const ROOT = process.cwd();

describe("Phase 13 — Universal Branding Assets, Manifest, SEO, Legal & Consent Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchPublicLegalBundle.mockResolvedValue({
      legalProfile: DEFAULT_LEGAL_PROFILE,
      publishedPolicies: [],
      source: "static_fallback",
    });
    mocks.fetchPublicPlatformSettings.mockResolvedValue(DEFAULT_PLATFORM_SITE_CONFIG);
  });

  it("verifies all generated favicon PNGs, ICO multi-sizes, SVG marks, OG 1200x630 PNG, and webmanifest", () => {
    const pngExpectations: Array<[string, number, number]> = [
      ["public/favicon-16x16.png", 16, 16],
      ["public/favicon-32x32.png", 32, 32],
      ["public/favicon-48x48.png", 48, 48],
      ["public/favicon-96x96.png", 96, 96],
      ["public/apple-touch-icon.png", 180, 180],
      ["public/icon-192.png", 192, 192],
      ["public/icon-512.png", 512, 512],
      ["public/maskable-icon-512.png", 512, 512],
      ["public/og-image.png", 1200, 630],
    ];

    for (const [relPath, expectedW, expectedH] of pngExpectations) {
      const fullPath = path.join(ROOT, relPath);
      expect(existsSync(fullPath)).toBe(true);
      const buf = readFileSync(fullPath);
      // PNG magic header check (89 50 4E 47 0D 0A 1A 0A)
      expect(Array.from(buf.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      expect(buf.readUInt32BE(16)).toBe(expectedW);
      expect(buf.readUInt32BE(20)).toBe(expectedH);
    }

    // Valid multi-size favicon.ico containing 16x16, 32x32, and 48x48 images
    const ico = readFileSync(path.join(ROOT, "public/favicon.ico"));
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(3);

    // Vector SVGs pass XSS check and avoid external trademarks
    for (const svgFile of ["public/favicon.svg", "public/logo.svg"]) {
      const svgText = readFileSync(path.join(ROOT, svgFile), "utf8");
      expect(validateSvgSafety(svgText)).toEqual({ valid: true });
      expect(svgText.toLowerCase()).not.toContain("google");
    }

    // Web manifest structure & icons
    const manifest = JSON.parse(
      readFileSync(path.join(ROOT, "public/site.webmanifest"), "utf8")
    ) as {
      name: string;
      theme_color: string;
      display: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };
    expect(manifest.name).toBe("PRIOSIS PHARMA");
    expect(manifest.theme_color).toBe("#0B1F3A");
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.some((i) => i.sizes === "192x192")).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable")).toBe(true);

    // index.html references universal favicons, manifest, and Open Graph image
    const html = readFileSync(path.join(ROOT, "index.html"), "utf8");
    expect(html).toContain('href="/favicon.ico"');
    expect(html).toContain('href="/favicon.svg"');
    expect(html).toContain('href="/apple-touch-icon.png"');
    expect(html).toContain('href="/site.webmanifest"');
    expect(html).toContain('property="og:image"');
    expect(html).toContain('property="og:image:width" content="1200"');
    expect(html).toContain('property="og:image:height" content="630"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
  });

  it("generates accurate Schema.org graphs and llms.txt output without fabricated claims or private PII", () => {
    const graphs = buildPlatformStructuredDataGraphs(DEFAULT_PLATFORM_SITE_CONFIG, {
      canonicalOrigin: "https://priosispharma.priosis.online",
      pageTitle: "Privacy Policy",
      pagePath: "/privacy-policy",
    });

    const org = graphs.find((g) => g["@type"] === "Organization");
    const app = graphs.find((g) => g["@type"] === "SoftwareApplication");
    const crumb = graphs.find((g) => g["@type"] === "BreadcrumbList");

    expect(org).toBeDefined();
    expect(app).toBeDefined();
    expect(crumb).toBeDefined();
    const serialized = JSON.stringify(graphs);
    expect(serialized).toContain('"price":"499.00"');
    expect(serialized).toContain('"price":"2844.30"');
    expect(serialized).toContain('"price":"5269.44"');
    expect(serialized).not.toContain("aggregateRating");

    const llms = buildPlatformLlmsTxt(
      DEFAULT_PLATFORM_SITE_CONFIG,
      "https://priosispharma.priosis.online",
      true
    );
    expect(llms).toContain("PRIOSIS PHARMA");
    expect(llms).toContain("INR 499.00");
    expect(llms).toContain("INR 2,844.30");
    expect(llms).toContain("INR 5,269.44");
    expect(llms).toContain("/privacy-policy");
    expect(llms).toContain("/terms-and-conditions");
    expect(llms).toContain("does not sell or dispense medicines");

    // Tenant pharmacy JSON-LD includes white-label social links and configured opening hours cleanly
    const tenantGraphs = buildPharmacyStructuredDataGraphs({
      site: {
        pharmacy_id: "ph-1",
        slug: "city-medical",
        pharmacy_name: "City Medical Pharmacy",
        pharmacy_type: "retail",
        organization_name: "City Health",
        public_email: "care@citymedical.in",
        public_phone: "+919820012345",
        address_line1: "14 Station Road",
        address_line2: null,
        city: "Lucknow",
        state: "Uttar Pradesh",
        postal_code: "226001",
        country: "India",
        platform_verification_status: "platform_verified",
        regulatory_disclaimer: "Operator responsible for FSDA licence.",
        compliance_module_config: {
          ptrPtcEnabled: false,
          stockDisclosureEnabled: true,
        },
        primary_domain: "citymedical.in",
      },
      branding: {
        designPreset: "clinical-modern",
        businessName: "City Medical Pharmacy",
        tagline: "Care",
        logoUrl: "https://citymedical.in/logo.png",
        faviconUrl: "https://citymedical.in/favicon.ico",
        ogImageUrl: "https://citymedical.in/social.png",
        primaryColor: "#0B1F3A",
        secondaryColor: "#0D9488",
        accentColor: "#14B8A6",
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
        copyrightText: "© City Medical",
        openingHours: "Mo-Sa 09:00-21:00",
        socialLinks: {
          instagram: "https://instagram.com/citymedical",
        },
      },
      pageTitle: "Home",
      pageSlug: "home",
      isHome: true,
      canonicalUrl: "https://citymedical.in/",
    });
    const tenantSerialized = JSON.stringify(tenantGraphs);
    expect(tenantSerialized).toContain("https://instagram.com/citymedical");
    expect(tenantSerialized).toContain("Mo-Sa 09:00-21:00");
    expect(tenantSerialized).not.toContain("PRIOSIS");
  });

  it("validates legal markup XSS protection, placeholder detection, and safe JSX rendering", () => {
    expect(validateLegalMarkupSafety("<script>alert(1)</script>").valid).toBe(false);
    expect(validateLegalMarkupSafety('<a href="javascript:evil()">x</a>').valid).toBe(false);
    expect(validateLegalMarkupSafety('<p onclick="hack()">text</p>').valid).toBe(false);
    expect(validateLegalMarkupSafety("# Privacy Policy\n\nValid paragraph.").valid).toBe(true);

    const draftPrivacy = buildDraftLegalDocument("privacy_policy");
    const initialUnresolved = findUnresolvedPlaceholders(draftPrivacy);
    expect(initialUnresolved).toContain("{{LEGAL_ENTITY_NAME}}");
    expect(initialUnresolved).toContain("{{GRIEVANCE_EMAIL}}");

    const interpolated = interpolateLegalPlaceholders(draftPrivacy, {
      ...DEFAULT_LEGAL_PROFILE,
      legalEntityName: "Priosis Tech Solutions Pvt Ltd",
      registeredAddressLine1: "Plot 10",
      city: "Lucknow",
      state: "Uttar Pradesh",
      postalCode: "226001",
      jurisdictionCity: "Lucknow",
      grievanceOfficerName: "Compliance Lead",
      grievanceOfficerDesignation: "Grievance Officer",
      grievanceEmail: "privacy@priosis.example",
    });
    expect(findUnresolvedPlaceholders(interpolated)).toEqual([]);

    const { container } = render(
      <LegalDocumentRenderer content={"# Legal Header\n\n- **Bold** item with `code`"} />
    );
    expect(container.querySelector("h1")?.textContent).toBe("Legal Header");
    expect(container.querySelector("script")).toBeNull();
  });

  it("renders draft legal review notice honestly when no reviewed legal document is published", async () => {
    expect(LEGAL_POLICY_TYPES).toHaveLength(9);

    render(
      <MemoryRouter>
        <PublicLegalPage policyType="privacy_policy" />
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/Pre-Publication Legal Draft Notice/i)
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Privacy Policy/i).length).toBeGreaterThan(0);
  });

  it("requires explicit unchecked Terms & Privacy consent before email registration submission", () => {
    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>
    );

    const legalCheckbox = screen.getByLabelText(/I have read and accept the/i) as HTMLInputElement;
    const marketingCheckbox = screen.getByLabelText(/product release notes/i) as HTMLInputElement;
    expect(legalCheckbox.checked).toBe(false);
    expect(marketingCheckbox.checked).toBe(false);

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: "Asha Rao" } });
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: "asha@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "StrongPass123" } });
    fireEvent.change(screen.getByLabelText(/Confirm Password/i), {
      target: { value: "StrongPass123" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Create Account$/i }));
    expect(mocks.signUpWithEmailPassword).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Please review and accept the Terms & Conditions and Privacy Policy/i)
    ).toBeInTheDocument();
  });

  it("enforces forward-only RLS, SECURITY DEFINER hardening, and publish gates in migration 0048", () => {
    const sql48 = readFileSync(
      path.join(ROOT, "supabase/migrations/0048_phase13_legal_privacy_and_seo.sql"),
      "utf8"
    );
    expect(sql48).toContain("CREATE TABLE IF NOT EXISTS public.platform_legal_profile");
    expect(sql48).toContain("CREATE TABLE IF NOT EXISTS public.legal_consent_records");
    expect(sql48).toContain("CREATE TABLE IF NOT EXISTS public.privacy_requests");
    expect(sql48).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql48).toContain("REVOKE ALL ON TABLE");
    expect(sql48).toContain("SET search_path = pg_catalog, public");
    expect(sql48).toContain("publish_legal_policy_version");
    expect(sql48).toContain("counsel_reviewed_approved");
    expect(sql48).toContain("unresolved_placeholders");
  });
});
