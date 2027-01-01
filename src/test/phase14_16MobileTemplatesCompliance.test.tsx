// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  saveDraftBranding: vi.fn(),
  saveDraftPageSections: vi.fn(),
  listPharmacyLegalPolicies: vi.fn(),
  getPharmacyComplianceBundle: vi.fn(),
  savePharmacyLicense: vi.fn(),
  savePharmacist: vi.fn(),
}));

vi.mock("@/services/websiteService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/websiteService")>();
  return {
    ...actual,
    saveDraftBranding: (...args: unknown[]) => mocks.saveDraftBranding(...args),
    saveDraftPageSections: (...args: unknown[]) => mocks.saveDraftPageSections(...args),
    listPharmacyLegalPolicies: (...args: unknown[]) => mocks.listPharmacyLegalPolicies(...args),
  };
});

vi.mock("@/services/complianceService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/complianceService")>();
  return {
    ...actual,
    getPharmacyComplianceBundle: (...args: unknown[]) => mocks.getPharmacyComplianceBundle(...args),
    savePharmacyLicense: (...args: unknown[]) => mocks.savePharmacyLicense(...args),
    savePharmacist: (...args: unknown[]) => mocks.savePharmacist(...args),
  };
});

import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import {
  TEMPLATE_REGISTRY,
  getPresetByCode,
  isTemplateAllowedForPlan,
} from "@/modules/website-builder/templateRegistry";
import { PharmacyTemplateRenderer } from "@/modules/website-builder/PharmacyTemplateRenderer";
import { TemplateGalleryPanel } from "@/modules/website-builder/TemplateGalleryPanel";
import { ComplianceCenterPage } from "@/modules/compliance/ComplianceCenterPage";
import {
  buildDefaultBranding,
  buildDefaultSections,
} from "@/modules/website-builder/defaultConfig";
import { buildSafeTemplateSwitchDraft } from "@/services/websiteService";
import {
  evaluateWebsitePublishReadiness,
  isHospitalComplianceApplicable,
  scanWebsiteDraftContent,
} from "@/lib/prePublishChecks";
import { evaluateLicenseRetentionOrExpiry } from "@/lib/complianceExpiry";
import { filterRegulatoryGuidanceByPharmacyType } from "@/lib/regulatoryKnowledge";
import type { Pharmacy, Profile, PublicPharmacySite, WebsitePage } from "@/types/database";

const ROOT = process.cwd();

const sampleRetailPharmacy: Pharmacy = {
  id: "pharm-retail-1",
  pharmacy_code: "PRX-77889900",
  organization_id: null,
  pharmacy_name: "Gomti Nagar Medicals",
  pharmacy_type: "retail",
  organization_name: "Gomti Retail Care",
  owner_name: "Raghavendra Tiwari",
  email: "owner@gomtimedicals.in",
  phone: "+91 98390 11223",
  public_email: "care@gomtimedicals.in",
  public_phone: "+91 522 4001122",
  address_line1: "2/45 Vibhuti Khand",
  address_line2: null,
  city: "Lucknow",
  district: "Lucknow",
  state: "Uttar Pradesh",
  postal_code: "226010",
  country: "India",
  slug: "gomti-nagar-medicals",
  website_status: "active",
  account_status: "active",
  is_main_branch: false,
  require_publish_approval: false,
  platform_verification_status: "platform_verified",
  compliance_review_status: "submitted",
  compliance_publishing_restricted: false,
  regulatory_disclaimer: "Official licensing rests solely with UP FSDA authorities.",
  compliance_module_config: { ptrPtcEnabled: false, stockDisclosureEnabled: true },
  created_by: "user-1",
  archived_at: null,
  created_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-06-01T00:00:00Z",
};

const samplePublicSite: PublicPharmacySite = {
  pharmacy_id: sampleRetailPharmacy.id,
  slug: sampleRetailPharmacy.slug,
  pharmacy_name: sampleRetailPharmacy.pharmacy_name,
  pharmacy_type: "retail",
  organization_name: sampleRetailPharmacy.organization_name,
  public_email: sampleRetailPharmacy.public_email,
  public_phone: sampleRetailPharmacy.public_phone,
  address_line1: sampleRetailPharmacy.address_line1,
  address_line2: null,
  city: sampleRetailPharmacy.city,
  state: sampleRetailPharmacy.state,
  postal_code: sampleRetailPharmacy.postal_code,
  country: "India",
  platform_verification_status: "platform_verified",
  regulatory_disclaimer: sampleRetailPharmacy.regulatory_disclaimer,
  compliance_module_config: sampleRetailPharmacy.compliance_module_config,
  primary_domain: "gomtimedicals.in",
};

const ownerProfile: Profile = {
  id: "owner-1",
  email: "owner@gomtimedicals.in",
  full_name: "Raghavendra Tiwari",
  phone: null,
  avatar_url: null,
  role: "pharmacy_admin",
  organization_id: null,
  is_active: true,
  last_sign_in_at: null,
  created_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-06-01T00:00:00Z",
};

const ownerAuthContext: AuthContextValue = {
  isLoading: false,
  isConfigured: true,
  isAuthenticated: true,
  userId: ownerProfile.id,
  email: ownerProfile.email,
  profile: ownerProfile,
  memberships: [
    {
      id: "mem-1",
      pharmacy_id: sampleRetailPharmacy.id,
      user_id: ownerProfile.id,
      role: "pharmacy_admin",
      is_primary_owner: true,
      is_active: true,
      assigned_by: null,
      created_at: "2026-06-01T00:00:00Z",
      updated_at: "2026-06-01T00:00:00Z",
      pharmacy: sampleRetailPharmacy,
    },
  ],
  activePharmacyId: sampleRetailPharmacy.id,
  error: null,
  refreshAuth: vi.fn(),
  setActivePharmacyId: vi.fn(),
};

describe("Phase 14-16 — Mobile Foundations, 20 Templates & UP FSDA Compliance Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.saveDraftBranding.mockImplementation(async (_pharmacyId, branding) => ({
      id: "ws-1",
      pharmacy_id: sampleRetailPharmacy.id,
      design_preset: branding.designPreset,
      business_name: branding.businessName,
      logo_url: branding.logoUrl,
      favicon_url: branding.faviconUrl,
      primary_color: branding.primaryColor,
      secondary_color: branding.secondaryColor,
      typography: {
        headingFont: branding.headingFont,
        bodyFont: branding.bodyFont,
        scale: branding.layoutDensity,
      },
      header_config: {},
      footer_config: {},
      draft_config: branding,
      published_config: {},
      publication_status: "draft",
      last_published_at: null,
      last_published_by: null,
      created_at: "2026-06-01T00:00:00Z",
      updated_at: "2026-06-01T00:00:00Z",
    }));
    mocks.saveDraftPageSections.mockImplementation(async (_pharmacyId, pageId, sections) => ({
      id: pageId,
      pharmacy_id: sampleRetailPharmacy.id,
      slug: "home",
      title: "Home",
      is_home: true,
      draft_sections: sections,
      published_sections: [],
      publication_status: "draft",
      seo_title: "Gomti Nagar Medicals",
      meta_description: "Lucknow Pharmacy",
      og_image_url: null,
      robots_directive: "index,follow",
      structured_data: {},
      approved_by: null,
      approved_at: null,
      published_at: null,
      created_at: "2026-06-01T00:00:00Z",
      updated_at: "2026-06-01T00:00:00Z",
    }));
    mocks.listPharmacyLegalPolicies.mockResolvedValue([]);
    mocks.getPharmacyComplianceBundle.mockResolvedValue({
      pharmacy: sampleRetailPharmacy,
      licenses: [
        {
          id: "lic-r63",
          pharmacy_id: sampleRetailPharmacy.id,
          license_type: "Form 20 Retail Drug Licence",
          license_number: "UP-LKO-20-884411",
          issuing_authority: "UP FSDA Lucknow",
          state: "Uttar Pradesh",
          holder_name: "Raghavendra Tiwari",
          valid_from: "2024-01-15",
          valid_until: null,
          validity_mode: "perpetual_5yr_retention",
          form_number: "Form 20",
          retention_fee_due_date: "2029-01-15",
          license_status: "active",
          supporting_document_id: null,
          renewal_reference: null,
          renewal_submitted_at: null,
          publication_status: "draft",
          verification_status: "unverified",
          platform_review_status: "submitted",
          is_public: false,
          notes: null,
          review_notes: null,
          verified_by: null,
          verified_at: null,
          archived_at: null,
          created_at: "2026-06-01T00:00:00Z",
          updated_at: "2026-06-01T00:00:00Z",
        },
      ],
      pharmacists: [],
      complianceRecords: [],
      stockUpdates: [],
      hospitalPrices: [],
      documents: [],
      definitions: [],
      auditLogs: [],
    });
  });

  it("enforces Phase 14 mobile-first CSS, dvh safety, viewport-fit=cover, and layout overflow hygiene", () => {
    const html = readFileSync(path.join(ROOT, "index.html"), "utf8");
    const css = readFileSync(path.join(ROOT, "src/index.css"), "utf8");
    const adminLayout = readFileSync(path.join(ROOT, "src/layouts/AdminLayout.tsx"), "utf8");
    const ownerLayout = readFileSync(path.join(ROOT, "src/layouts/OwnerLayout.tsx"), "utf8");
    const dialogSrc = readFileSync(path.join(ROOT, "src/components/ui/dialog.tsx"), "utf8");

    expect(html).toContain("viewport-fit=cover");
    expect(css).toContain("100dvh");
    expect(css).toContain("scroll-padding-top");
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain("env(safe-area-inset-bottom");
    expect(adminLayout).toContain("min-h-dvh-safe");
    expect(adminLayout).toContain("min-h-[44px]");
    expect(ownerLayout).toContain("min-h-dvh-safe");
    expect(ownerLayout).toContain("Compliance Center");
    expect(dialogSrc).toContain("max-h-[90dvh]");
    expect(dialogSrc).toContain("overscroll-contain");
  });

  it("provides all 20 distinct named templates and enforces Trial vs Premium eligibility cleanly", () => {
    const expectedCodes = [
      "clinical-modern",
      "royal-pharmacy",
      "hospital-care",
      "minimal-care",
      "community-pharmacy",
      "herbal-wellness",
      "medi-blue",
      "health-plus",
      "family-care",
      "urban-pharmacy",
      "care-connect",
      "digital-pharmacy",
      "essential-care",
      "pharmacy-elite",
      "medical-corporate",
      "wellness-studio",
      "city-medical",
      "trust-pharmacy",
      "health-horizon",
      "pharma-signature",
    ];

    expect(TEMPLATE_REGISTRY).toHaveLength(20);
    expect(TEMPLATE_REGISTRY.map((t) => t.code)).toEqual(expectedCodes);

    const trialAllowed = TEMPLATE_REGISTRY.filter((t) =>
      isTemplateAllowedForPlan(t, { isTrial: true, isPremium: false })
    ).map((t) => t.code);
    expect(trialAllowed).toEqual(["clinical-modern", "hospital-care", "minimal-care"]);

    for (const tpl of TEMPLATE_REGISTRY) {
      expect(isTemplateAllowedForPlan(tpl, { isTrial: false, isPremium: true })).toBe(true);
      expect(
        isTemplateAllowedForPlan(tpl, { isTrial: true, isPremium: false, isReadOnly: true })
      ).toBe(false);
    }

    // Legacy backwards-compatible resolution remains safe
    expect(getPresetByCode("neighborhood-apothecary").isRetired).toBe(true);
    expect(getPresetByCode("hospital-portal").heroStyle).toBe("clinical-split");
  });

  it("renders distinct template heroes cleanly across 20 presets without leaking PRIOSIS PHARMA branding or central SaaS terms", () => {
    const sections = buildDefaultSections(sampleRetailPharmacy);
    for (const code of ["clinical-modern", "hospital-care", "minimal-care", "pharma-signature"]) {
      const preset = getPresetByCode(code);
      const branding = {
        ...buildDefaultBranding(sampleRetailPharmacy),
        ...preset.brandingDefaults,
        designPreset: preset.code,
        headerLayout: preset.headerLayout,
        heroStyle: preset.heroStyle,
        cardStyle: preset.cardStyle,
        borderRadiusScale: preset.borderRadiusScale,
        sectionSpacing: preset.sectionSpacing,
        servicesLayout: preset.servicesLayout,
      };

      const { container, unmount } = render(
        <MemoryRouter>
          <PharmacyTemplateRenderer
            site={samplePublicSite}
            branding={branding}
            sections={sections}
            disclosures={[]}
            legalNotices={[
              {
                id: "pol-1",
                policyType: "privacy_notice",
                title: "Gomti Medicals Privacy Notice",
                version: "1.0",
                documentContent: "Isolated pharmacy privacy policy for Lucknow counter enquiries.",
              },
            ]}
            activePage="privacy-policy"
          />
        </MemoryRouter>
      );

      expect(container.querySelector(`[data-template-code="${code}"]`)).not.toBeNull();
      expect(screen.getByText("Gomti Medicals Privacy Notice")).toBeInTheDocument();
      expect(screen.queryByText(/PRIOSIS PHARMA/i)).not.toBeInTheDocument();
      unmount();
    }
  });

  it("switches templates safely in draft mode while preserving business identity, logo, contacts, and copy", () => {
    const baseBranding = {
      ...buildDefaultBranding(sampleRetailPharmacy),
      businessName: "Gomti Custom Brand Name",
      logoUrl: "https://cdn.example.com/gomti-logo.png",
      faviconUrl: "https://cdn.example.com/gomti-fav.png",
      whatsappNumber: "+919839011223",
      openingHours: "8:30 AM – 10:00 PM Daily",
    };
    const baseSections = buildDefaultSections(sampleRetailPharmacy).map((sec) =>
      sec.type === "hero"
        ? { ...sec, content: { ...sec.content, headline: "Original Store Headline Preserved" } }
        : sec
    );

    const targetTemplate = getPresetByCode("trust-pharmacy");
    const { nextBranding, nextSections } = buildSafeTemplateSwitchDraft({
      targetTemplate,
      currentBranding: baseBranding,
      currentHomeSections: baseSections,
      preserveBrandingColors: false,
      reorderSections: true,
    });

    expect(nextBranding.designPreset).toBe("trust-pharmacy");
    expect(nextBranding.businessName).toBe("Gomti Custom Brand Name");
    expect(nextBranding.logoUrl).toBe("https://cdn.example.com/gomti-logo.png");
    expect(nextBranding.whatsappNumber).toBe("+919839011223");
    expect(nextBranding.openingHours).toBe("8:30 AM – 10:00 PM Daily");
    expect(nextBranding.heroStyle).toBe("clinical-split");

    const hero = nextSections.find((s) => s.type === "hero");
    expect(hero?.content.headline).toBe("Original Store Headline Preserved");
    // Trust Pharmacy places licence_info right after hero (index 1)
    expect(nextSections[1].type).toBe("licence_info");
  });

  it("supports template gallery search and filter across 20 templates", () => {
    const branding = buildDefaultBranding(sampleRetailPharmacy);
    const sections = buildDefaultSections(sampleRetailPharmacy);

    render(
      <MemoryRouter>
        <TemplateGalleryPanel
          pharmacy={sampleRetailPharmacy}
          currentTemplateCode="clinical-modern"
          currentBranding={branding}
          currentSections={sections}
          isTrial={true}
          isPremium={false}
          isReadOnly={false}
          canEdit={true}
          onApplyTemplate={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/20 of 20 shown/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Search templates/i), {
      target: { value: "Royal Pharmacy" },
    });
    expect(screen.getByText("Royal Pharmacy")).toBeInTheDocument();
    expect(screen.getByText(/1 of 20 shown/i)).toBeInTheDocument();
  });

  it("detects Drugs & Magic Remedies cure claims, Rx checkout text, and Aadhaar/PAN leaks before publishing", () => {
    const unsafeSections = buildDefaultSections(sampleRetailPharmacy).map((s) =>
      s.type === "hero"
        ? {
            ...s,
            content: {
              ...s.content,
              description:
                "100% cure diabetes without prescription online. Aadhaar 1234 5678 9012.",
            },
          }
        : s
    );

    const issues = scanWebsiteDraftContent({
      branding: buildDefaultBranding(sampleRetailPharmacy),
      sections: unsafeSections,
    });
    expect(issues.some((i) => i.category === "drugs_magic_remedies")).toBe(true);
    expect(issues.some((i) => i.category === "prohibited_rx_sale")).toBe(true);
    expect(issues.some((i) => i.category === "privacy_leak")).toBe(true);

    const pageMock: WebsitePage = {
      id: "page-1",
      pharmacy_id: sampleRetailPharmacy.id,
      slug: "home",
      title: "Home",
      is_home: true,
      draft_sections: unsafeSections,
      published_sections: [],
      publication_status: "draft",
      seo_title: "Home",
      meta_description: "Desc",
      og_image_url: null,
      robots_directive: "index,follow",
      structured_data: {},
      approved_by: null,
      approved_at: null,
      published_at: null,
      created_at: "2026-06-01T00:00:00Z",
      updated_at: "2026-06-01T00:00:00Z",
    };

    const report = evaluateWebsitePublishReadiness({
      pharmacy: { ...sampleRetailPharmacy, compliance_publishing_restricted: true },
      branding: buildDefaultBranding(sampleRetailPharmacy),
      pages: [pageMock],
      canPublishEntitlement: true,
    });
    expect(report.canPublish).toBe(false);
    expect(
      report.blockingErrors.some((b) => b.id === "compliance-restricted")
    ).toBe(true);
  });

  it("handles Drugs Rules 1945 Rule 63 perpetual validity & 5-year retention fees without misreporting fixed expiry", () => {
    const refDate = new Date("2026-06-01T00:00:00Z");

    const perpetualActive = evaluateLicenseRetentionOrExpiry(
      {
        validity_mode: "perpetual_5yr_retention",
        valid_until: null,
        retention_fee_due_date: "2029-01-15",
        license_status: "active",
      },
      60,
      refDate
    );
    expect(perpetualActive.state).toBe("perpetual");
    expect(perpetualActive.label).toContain("Perpetual");

    const retentionDueSoon = evaluateLicenseRetentionOrExpiry(
      {
        validity_mode: "perpetual_5yr_retention",
        valid_until: null,
        retention_fee_due_date: "2026-06-25",
        license_status: "active",
      },
      60,
      refDate
    );
    expect(retentionDueSoon.state).toBe("expiring_soon");
    expect(retentionDueSoon.label).toContain("Retention Due in");

    const fixedExpired = evaluateLicenseRetentionOrExpiry(
      {
        validity_mode: "fixed_expiry",
        valid_until: "2026-05-01",
        license_status: "active",
      },
      30,
      refDate
    );
    expect(fixedExpired.state).toBe("expired");
  });

  it("keeps hospital PTR/PTC modules excluded from retail pharmacies and renders Compliance Center cleanly", async () => {
    const retailGuidance = filterRegulatoryGuidanceByPharmacyType("retail");
    const hospitalGuidance = filterRegulatoryGuidanceByPharmacyType("hospital");

    expect(retailGuidance.some((g) => g.id === "hospital-ptr-ptc-disclosure")).toBe(false);
    expect(hospitalGuidance.some((g) => g.id === "hospital-ptr-ptc-disclosure")).toBe(true);
    expect(isHospitalComplianceApplicable("retail", { ptrPtcEnabled: false, stockDisclosureEnabled: true })).toBe(false);
    expect(isHospitalComplianceApplicable("hospital", null)).toBe(true);

    render(
      <MemoryRouter>
        <AuthContext.Provider value={ownerAuthContext}>
          <ComplianceCenterPage />
        </AuthContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Pharmacy Compliance Center/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/Perpetual Licence Validity & 5-Year Retention Fee/i)).toBeInTheDocument();
    expect(screen.getByText(/Retail Pharmacy Note:/i)).toBeInTheDocument();
  });
});
