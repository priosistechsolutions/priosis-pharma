import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateExpiryStatus } from "@/lib/complianceExpiry";
import type { Pharmacy } from "@/types/database";

const mockRpc = vi.fn().mockResolvedValue({ data: "audit-1", error: null });
const mockFrom = vi.fn();
const mockUpload = vi.fn().mockResolvedValue({ error: null });
const mockCreateSignedUrl = vi.fn().mockResolvedValue({
  data: { signedUrl: "https://supabase.example.com/storage/v1/object/sign/compliance-documents/signed?token=abc" },
  error: null,
});
const mockStorageFrom = vi.fn(() => ({
  upload: mockUpload,
  createSignedUrl: mockCreateSignedUrl,
}));

vi.mock("@/services/supabaseClient", () => ({
  getSupabaseClient: () => ({
    from: mockFrom,
    rpc: mockRpc,
    storage: { from: mockStorageFrom },
  }),
  requireSupabaseClient: () => ({
    from: mockFrom,
    rpc: mockRpc,
    storage: { from: mockStorageFrom },
  }),
}));

import {
  deactivatePharmacist,
  saveComplianceRecord,
  saveHospitalPriceRecord,
  savePharmacist,
  savePharmacyLicense,
  saveStockUpdate,
} from "@/services/complianceService";
import {
  getSignedComplianceDocumentUrl,
  uploadComplianceDocument,
} from "@/services/documentService";

const retailPharmacy: Pharmacy = {
  id: "550e8400-e29b-41d4-a716-446655440010",
  pharmacy_code: "PRX-RET10001",
  organization_id: null,
  pharmacy_name: "Neighborhood Retail Chemist",
  pharmacy_type: "retail",
  organization_name: "Neighborhood Chemists",
  owner_name: "Dr. Anil Desai",
  email: "anil@neighborhood.in",
  phone: "+91 98200 11111",
  public_email: null,
  public_phone: null,
  address_line1: "22 Market Street",
  address_line2: null,
  city: "Surat",
  district: "Surat",
  state: "Gujarat",
  postal_code: "395001",
  country: "India",
  slug: "neighborhood-retail",
  website_status: "active",
  account_status: "active",
  is_main_branch: false,
  require_publish_approval: false,
  platform_verification_status: "unverified",
  regulatory_disclaimer: "Official licensing rests with state authorities.",
  compliance_module_config: { ptrPtcEnabled: false, stockDisclosureEnabled: true },
  created_by: "owner-1",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const hospitalPharmacy: Pharmacy = {
  ...retailPharmacy,
  id: "550e8400-e29b-41d4-a716-446655440020",
  pharmacy_code: "PRX-HSP20001",
  pharmacy_name: "Metro Hospital Pharmacy",
  pharmacy_type: "hospital",
  slug: "metro-hospital",
  compliance_module_config: { ptrPtcEnabled: true, stockDisclosureEnabled: true },
};

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const fn = () => chain;
  chain.select = vi.fn(fn);
  chain.insert = vi.fn(fn);
  chain.update = vi.fn(fn);
  chain.eq = vi.fn(fn);
  chain.is = vi.fn(fn);
  chain.order = vi.fn(fn);
  chain.single = vi.fn().mockResolvedValue(result);
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.then = (resolve: (val: unknown) => unknown) => Promise.resolve(resolve(result));
  return chain;
}

describe("Phase 5 Compliance, Expiry, Isolation & Private Storage Services", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("evaluates licence expiry statuses accurately", () => {
    const ref = new Date("2026-06-01T00:00:00Z");

    expect(evaluateExpiryStatus("2026-05-15", "active", 30, ref).state).toBe("expired");
    expect(evaluateExpiryStatus("2026-06-20", "active", 30, ref).state).toBe("expiring_soon");
    expect(evaluateExpiryStatus("2026-09-15", "active", 30, ref).state).toBe("valid");
    expect(evaluateExpiryStatus("2026-06-10", "renewal_pending", 30, ref).state).toBe("renewal_pending");
    expect(evaluateExpiryStatus(null, "active", 30, ref).state).toBe("missing_expiry");
  });

  it("saves drug licences and pharmacists as private/draft by default and logs audit events", async () => {
    const licChain = makeChain({
      data: {
        id: "lic-1",
        pharmacy_id: retailPharmacy.id,
        license_type: "Retail Drug Licence",
        is_public: false,
        publication_status: "draft",
      },
      error: null,
    });
    mockFrom.mockReturnValueOnce(licChain);

    const lic = await savePharmacyLicense(retailPharmacy.id, {
      license_type: "Retail Drug Licence",
      license_number: "MH-TZ6-12345",
      issuing_authority: "Maharashtra FDA",
      state: "Maharashtra",
      holder_name: "Dr. Anil Desai",
      valid_until: "2027-01-01",
    });

    expect(lic.is_public).toBe(false);
    expect(lic.publication_status).toBe("draft");
    expect(mockRpc).toHaveBeenCalledWith(
      "write_audit_log",
      expect.objectContaining({ p_action: "license.created", p_pharmacy_id: retailPharmacy.id })
    );

    const phChain = makeChain({
      data: {
        id: "ph-1",
        pharmacy_id: retailPharmacy.id,
        full_name: "Priya Shah",
        is_public: false,
        publication_status: "draft",
      },
      error: null,
    });
    mockFrom.mockReturnValueOnce(phChain);

    const ph = await savePharmacist(retailPharmacy.id, {
      full_name: "Priya Shah",
      registration_number: "G-99881",
      registration_council: "Gujarat State Pharmacy Council",
    });

    expect(ph.is_public).toBe(false);
    expect(mockRpc).toHaveBeenCalledWith(
      "write_audit_log",
      expect.objectContaining({ p_action: "pharmacist.created" })
    );

    const deactChain = makeChain({ error: null });
    mockFrom.mockReturnValueOnce(deactChain);
    await deactivatePharmacist("ph-1", retailPharmacy.id);
    expect(deactChain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        registration_status: "inactive",
        is_public: false,
        publication_status: "unpublished",
      })
    );
  });

  it("blocks Retail Pharmacies from creating Hospital PTR/PTC price records or hospital compliance records", async () => {
    await expect(
      saveHospitalPriceRecord(retailPharmacy, {
        item_name: "Inj. Ceftriaxone 1g",
        ptr_amount: 45,
        ptc_amount: 55,
        effective_date: "2026-06-01",
      })
    ).rejects.toThrow(/restricted to Hospital Pharmacies/i);

    await expect(
      saveComplianceRecord(retailPharmacy, {
        category: "hospital_pricing",
        record_type: "hospital_pricing",
        title: "Hospital PTR Disclosure",
      })
    ).rejects.toThrow(/restricted to Hospital Pharmacies/i);

    mockFrom.mockReturnValueOnce(
      makeChain({
        data: {
          id: "hp-1",
          pharmacy_id: hospitalPharmacy.id,
          item_name: "Inj. Ceftriaxone 1g",
          ptr_amount: 45,
          ptc_amount: 55,
        },
        error: null,
      })
    );

    const saved = await saveHospitalPriceRecord(hospitalPharmacy, {
      item_name: "Inj. Ceftriaxone 1g",
      ptr_amount: 45,
      ptc_amount: 55,
      effective_date: "2026-06-01",
    });
    expect(saved.pharmacy_id).toBe(hospitalPharmacy.id);
  });

  it("validates stock disclosure period dates cleanly", async () => {
    await expect(
      saveStockUpdate(retailPharmacy.id, {
        reporting_period_start: "2026-06-10",
        reporting_period_end: "2026-06-01",
        summary: "Invalid range",
      })
    ).rejects.toThrow(/Period end date must be on or after start date/i);
  });

  it("stores compliance documents strictly in private compliance-documents bucket with signed URLs", async () => {
    const unsafeFile = new File(["<script>"], "bad.html", { type: "text/html" });
    await expect(
      uploadComplianceDocument({
        pharmacyId: retailPharmacy.id,
        category: "drug_licence",
        file: unsafeFile,
      })
    ).rejects.toThrow(/Unsupported document format/i);

    const pdfFile = new File(["%PDF-1.4"], "Form 20 Licence.pdf", { type: "application/pdf" });
    const docChain = makeChain({
      data: {
        id: "doc-1",
        pharmacy_id: retailPharmacy.id,
        category: "drug_licence",
        file_name: "form-20-licence.pdf",
        storage_bucket: "compliance-documents",
        storage_path: `${retailPharmacy.id}/drug_licence/1-form-20-licence.pdf`,
        is_public: false,
        verification_status: "pending",
      },
      error: null,
    });
    mockFrom.mockReturnValueOnce(docChain);

    const doc = await uploadComplianceDocument({
      pharmacyId: retailPharmacy.id,
      category: "drug_licence",
      file: pdfFile,
      uploadedByUserId: "owner-1",
    });

    expect(mockStorageFrom).toHaveBeenCalledWith("compliance-documents");
    expect(mockStorageFrom).not.toHaveBeenCalledWith("public-brand-assets");
    expect(doc.is_public).toBe(false);

    const signed = await getSignedComplianceDocumentUrl(doc, 60);
    expect(signed).toContain("compliance-documents/signed");
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(doc.storage_path, 60);
  });
});
