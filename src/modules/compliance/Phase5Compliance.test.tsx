import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import { PharmacyTemplateRenderer } from "@/modules/website-builder/PharmacyTemplateRenderer";
import { buildDefaultBranding, buildDefaultSections } from "@/modules/website-builder/defaultConfig";
import type { Pharmacy, Profile, PublicPharmacySite } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const mockGetMasterComplianceDashboard = vi.fn();
const mockListRequirementDefinitions = vi.fn();
const mockGetPharmacyComplianceBundle = vi.fn();
const mockListOrganizations = vi.fn();
const mockListAllComplianceDocuments = vi.fn();
const mockListPharmacyDocuments = vi.fn();

vi.mock("@/services/complianceService", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/services/complianceService")>();
  return {
    ...orig,
    getMasterComplianceDashboard: (...args: unknown[]) => mockGetMasterComplianceDashboard(...args),
    listRequirementDefinitions: (...args: unknown[]) => mockListRequirementDefinitions(...args),
    getPharmacyComplianceBundle: (...args: unknown[]) => mockGetPharmacyComplianceBundle(...args),
  };
});

vi.mock("@/services/organizationService", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/services/organizationService")>();
  return {
    ...orig,
    listOrganizations: (...args: unknown[]) => mockListOrganizations(...args),
  };
});

vi.mock("@/services/documentService", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/services/documentService")>();
  return {
    ...orig,
    listAllComplianceDocuments: (...args: unknown[]) => mockListAllComplianceDocuments(...args),
    listPharmacyDocuments: (...args: unknown[]) => mockListPharmacyDocuments(...args),
  };
});

const superAdmin: Profile = {
  id: "super-1",
  email: "master@priosis.online",
  full_name: "Master Admin",
  phone: null,
  avatar_url: null,
  role: "super_admin",
  organization_id: null,
  is_active: true,
  last_sign_in_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const samplePharmacy: Pharmacy = {
  id: "pharm-1",
  pharmacy_code: "PRX-55001122",
  organization_id: null,
  pharmacy_name: "CareWell Pharmacy",
  pharmacy_type: "retail",
  organization_name: "CareWell Ltd",
  owner_name: "Dr. Meera",
  email: "meera@carewell.in",
  phone: "+91 98200 11111",
  public_email: null,
  public_phone: null,
  address_line1: "14 MG Road",
  address_line2: null,
  city: "Pune",
  district: "Pune",
  state: "Maharashtra",
  postal_code: "411001",
  country: "India",
  slug: "carewell-pharmacy",
  website_status: "active",
  account_status: "active",
  is_main_branch: false,
  require_publish_approval: false,
  platform_verification_status: "unverified",
  regulatory_disclaimer: "Official licensing rests with state authorities.",
  compliance_module_config: { ptrPtcEnabled: false, stockDisclosureEnabled: true },
  created_by: "super-1",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const defaultAuth: AuthContextValue = {
  isLoading: false,
  isConfigured: true,
  isAuthenticated: true,
  userId: superAdmin.id,
  email: superAdmin.email,
  profile: superAdmin,
  memberships: [],
  activePharmacyId: null,
  error: null,
  refreshAuth: vi.fn(),
  setActivePharmacyId: vi.fn(),
};

const platformTenant: TenantContextValue = {
  status: "platform",
  hostname: "priosis.online",
  classification: "platform",
  tenant: null,
  source: "hostname_classifier",
  errorMessage: null,
  refreshTenant: vi.fn(),
};

function renderRoute(initialRoute: string, authOverrides: Partial<AuthContextValue> = {}) {
  return render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <TenantContext.Provider value={platformTenant}>
        <AuthContext.Provider value={{ ...defaultAuth, ...authOverrides }}>
          <AppRoutes />
        </AuthContext.Provider>
      </TenantContext.Provider>
    </MemoryRouter>
  );
}

describe("Phase 5 UI — Compliance Manager, Document Vault & Public Disclosures", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListOrganizations.mockResolvedValue([]);
    mockListRequirementDefinitions.mockResolvedValue([]);
    mockGetMasterComplianceDashboard.mockResolvedValue({
      metrics: {
        totalPharmacies: 3,
        pharmaciesWithLicences: 2,
        expiringLicences: 1,
        expiredLicences: 1,
        missingComplianceInfo: 1,
        pendingDocumentReviews: 2,
        recentComplianceUpdates: 4,
      },
      rows: [
        {
          pharmacy: samplePharmacy,
          licenseCount: 1,
          expiringLicenseCount: 1,
          expiredLicenseCount: 0,
          pharmacistCount: 1,
          complianceRecordCount: 1,
          pendingDocCount: 1,
          missingComplianceInfo: false,
        },
      ],
      totalFiltered: 1,
      recentLogs: [],
      availableStates: ["Maharashtra"],
    });
    mockListAllComplianceDocuments.mockResolvedValue([
      {
        id: "doc-1",
        pharmacy_id: samplePharmacy.id,
        compliance_record_id: null,
        license_id: null,
        pharmacist_id: null,
        category: "drug_licence",
        file_name: "form-20.pdf",
        storage_bucket: "compliance-documents",
        storage_path: "pharm-1/drug_licence/form-20.pdf",
        mime_type: "application/pdf",
        file_size_bytes: 204800,
        is_public: false,
        verification_status: "pending",
        review_notes: null,
        uploaded_by: "owner-1",
        reviewed_by: null,
        reviewed_at: null,
        archived_at: null,
        created_at: "2026-01-02T00:00:00Z",
        updated_at: "2026-01-02T00:00:00Z",
        pharmacy: {
          id: samplePharmacy.id,
          pharmacy_name: samplePharmacy.pharmacy_name,
          pharmacy_code: samplePharmacy.pharmacy_code,
          state: samplePharmacy.state,
        },
      },
    ]);
    mockListPharmacyDocuments.mockResolvedValue([]);
    mockGetPharmacyComplianceBundle.mockResolvedValue({
      pharmacy: samplePharmacy,
      licenses: [
        {
          id: "lic-1",
          pharmacy_id: samplePharmacy.id,
          license_type: "Form 20 Retail Licence",
          license_number: "MH-RET-9988",
          issuing_authority: "Maharashtra FDA",
          state: "Maharashtra",
          holder_name: "Dr. Meera",
          valid_from: "2024-01-01",
          valid_until: "2025-01-01",
          license_status: "expired",
          supporting_document_id: null,
          renewal_reference: null,
          renewal_submitted_at: null,
          publication_status: "draft",
          verification_status: "unverified",
          is_public: false,
          notes: null,
          review_notes: null,
          verified_by: null,
          verified_at: null,
          archived_at: null,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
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

  it("renders Master Admin Compliance Manager with real KPI cards and regulatory disclaimer", async () => {
    renderRoute("/admin/compliance");

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /FSDA Compliance Manager/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByText("CareWell Pharmacy")).toBeInTheDocument();
    expect(screen.getByText(/Platform Review Status vs\. Official Government FSDA Licensing/i)).toBeInTheDocument();
  });

  it("renders Master Admin Document Manager restricted to private bucket", async () => {
    renderRoute("/admin/documents");

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Compliance Document Manager/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByText("form-20.pdf")).toBeInTheDocument();
    expect(screen.getByText("Private Bucket Only")).toBeInTheDocument();
  });

  it("renders Owner Licences Page with expiry alerts and Private Only badge", async () => {
    const ownerProfile: Profile = {
      ...superAdmin,
      id: "owner-1",
      role: "pharmacy_admin",
    };
    const membership: PharmacyAssignment = {
      id: "m1",
      pharmacy_id: samplePharmacy.id,
      user_id: "owner-1",
      role: "pharmacy_admin",
      is_primary_owner: true,
      is_active: true,
      assigned_by: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      pharmacy: {
        id: samplePharmacy.id,
        pharmacy_code: samplePharmacy.pharmacy_code,
        pharmacy_name: samplePharmacy.pharmacy_name,
        pharmacy_type: samplePharmacy.pharmacy_type,
        slug: samplePharmacy.slug,
        website_status: samplePharmacy.website_status,
        organization_id: null,
      },
    };

    renderRoute("/portal/licences", {
      userId: ownerProfile.id,
      email: ownerProfile.email,
      profile: ownerProfile,
      memberships: [membership],
      activePharmacyId: samplePharmacy.id,
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Drug Licence Management/i })
      ).toBeInTheDocument();
    });
    expect(screen.getAllByText("Form 20 Retail Licence")).toHaveLength(2);
    expect(screen.getByText(/Expiry & Renewal Attention/i)).toBeInTheDocument();
    expect(screen.getByText("Private Only")).toBeInTheDocument();
  });

  it("renders approved public compliance disclosures in Template Renderer without private document links", () => {
    const publicSite: PublicPharmacySite = {
      pharmacy_id: samplePharmacy.id,
      slug: samplePharmacy.slug,
      pharmacy_name: samplePharmacy.pharmacy_name,
      pharmacy_type: "retail",
      organization_name: samplePharmacy.organization_name,
      public_email: null,
      public_phone: null,
      address_line1: samplePharmacy.address_line1,
      address_line2: null,
      city: samplePharmacy.city,
      state: samplePharmacy.state,
      postal_code: samplePharmacy.postal_code,
      country: samplePharmacy.country,
      platform_verification_status: "platform_verified",
      regulatory_disclaimer: samplePharmacy.regulatory_disclaimer,
      compliance_module_config: samplePharmacy.compliance_module_config,
      primary_domain: "carewell.in",
    };

    render(
      <MemoryRouter>
        <PharmacyTemplateRenderer
          site={publicSite}
          branding={buildDefaultBranding(samplePharmacy)}
          sections={buildDefaultSections(samplePharmacy)}
          disclosures={[
            {
              pharmacy_id: samplePharmacy.id,
              disclosure_kind: "compliance_record",
              record_id: "cr-1",
              title: "Premises Display Attestation",
              disclosure_data: { jurisdiction: "Maharashtra", status: "complete" },
              updated_at: "2026-01-01T00:00:00Z",
            },
          ]}
          activePage="home"
        />
      </MemoryRouter>
    );

    expect(screen.getByText("Premises Display Attestation")).toBeInTheDocument();
    expect(screen.queryByText(/compliance-documents/i)).not.toBeInTheDocument();
  });
});
