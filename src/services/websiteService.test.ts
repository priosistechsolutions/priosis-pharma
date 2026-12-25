import { beforeEach, describe, expect, it, vi } from "vitest";
import { websiteBrandingSchema, websiteSectionsListSchema } from "@/lib/validation";
import { buildDefaultBranding, buildDefaultSections } from "@/modules/website-builder/defaultConfig";
import type { Pharmacy } from "@/types/database";

const mockRpc = vi.fn().mockResolvedValue({ data: "audit-1", error: null });
const mockFrom = vi.fn();
const mockUpload = vi.fn().mockResolvedValue({ error: null });
const mockGetPublicUrl = vi.fn((path: string) => ({
  data: { publicUrl: `https://cdn.example.com/public-brand-assets/${path}` },
}));
const mockStorageFrom = vi.fn(() => ({
  upload: mockUpload,
  getPublicUrl: mockGetPublicUrl,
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
  publishWebsite,
  saveDraftBranding,
  uploadBrandAsset,
} from "@/services/websiteService";

const samplePharmacy: Pharmacy = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  pharmacy_code: "PRX-55667788",
  organization_id: null,
  pharmacy_name: "Sunrise Medicos",
  pharmacy_type: "retail",
  organization_name: "Sunrise Wellness",
  owner_name: "Dr. Kiran Patel",
  email: "kiran@sunrisemedicos.in",
  phone: "+91 98200 22222",
  public_email: "care@sunrisemedicos.in",
  public_phone: "+91 22 4444 5555",
  address_line1: "18 Health Avenue",
  address_line2: null,
  city: "Ahmedabad",
  district: "Ahmedabad",
  state: "Gujarat",
  postal_code: "380001",
  country: "India",
  slug: "sunrise-medicos",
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

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const fn = () => chain;
  chain.select = vi.fn(fn);
  chain.insert = vi.fn(fn);
  chain.update = vi.fn(fn);
  chain.eq = vi.fn(fn);
  chain.order = vi.fn(fn);
  chain.limit = vi.fn(fn);
  chain.single = vi.fn().mockResolvedValue(result);
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.then = (resolve: (val: unknown) => unknown) => Promise.resolve(resolve(result));
  return chain;
}

describe("Phase 3 Services — Branding, Sections, Storage & Publishing Security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates branding colors and blocks unsafe javascript: asset URLs", () => {
    const valid = buildDefaultBranding(samplePharmacy);
    expect(websiteBrandingSchema.safeParse(valid).success).toBe(true);

    expect(
      websiteBrandingSchema.safeParse({
        ...valid,
        primaryColor: "not-a-hex",
      }).success
    ).toBe(false);

    expect(
      websiteBrandingSchema.safeParse({
        ...valid,
        logoUrl: "javascript:alert(1)",
      }).success
    ).toBe(false);
  });

  it("validates all 10 structured website sections and blocks unsafe CTA links", () => {
    const sections = buildDefaultSections(samplePharmacy);
    expect(sections).toHaveLength(10);
    expect(websiteSectionsListSchema.safeParse(sections).success).toBe(true);

    const unsafe = sections.map((s) =>
      s.type === "hero" ? { ...s, content: { ...s.content, ctaPath: "javascript:alert(1)" } } : s
    );
    expect(websiteSectionsListSchema.safeParse(unsafe).success).toBe(false);
  });

  it("keeps live published branding intact when saving draft edits on a published site", async () => {
    const branding = buildDefaultBranding(samplePharmacy);
    const selectPublishedChain = makeChain({
      data: { publication_status: "published" },
      error: null,
    });
    const updateDraftChain = makeChain({
      data: { id: "ws-1", pharmacy_id: samplePharmacy.id, publication_status: "published" },
      error: null,
    });

    mockFrom
      .mockReturnValueOnce(selectPublishedChain)
      .mockReturnValueOnce(updateDraftChain);

    await saveDraftBranding(samplePharmacy.id, {
      ...branding,
      businessName: "Draft New Name",
    });

    // Must ONLY update draft_config when already published, never overwriting live published columns
    expect(updateDraftChain.update).toHaveBeenCalledWith({
      draft_config: expect.objectContaining({ businessName: "Draft New Name" }),
    });
  });

  it("validates brand asset uploads and isolates storage paths under public-brand-assets/{pharmacy_id}", async () => {
    const badFile = new File(["<html>"], "evil.html", { type: "text/html" });
    await expect(
      uploadBrandAsset(samplePharmacy.id, "logo", badFile, "owner-1")
    ).rejects.toThrow(/Unsupported image format/i);

    const goodFile = new File(["pngbytes"], "My Logo (1).png", { type: "image/png" });
    mockFrom.mockReturnValueOnce(
      makeChain({
        data: {
          id: "media-1",
          pharmacy_id: samplePharmacy.id,
          asset_kind: "logo",
          storage_bucket: "public-brand-assets",
          storage_path: `${samplePharmacy.id}/logo/1-my-logo-1.png`,
          public_url: "https://cdn.example.com/logo.png",
        },
        error: null,
      })
    );

    await uploadBrandAsset(samplePharmacy.id, "logo", goodFile, "owner-1");
    expect(mockStorageFrom).toHaveBeenCalledWith("public-brand-assets");
    expect(mockUpload).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${samplePharmacy.id}/logo/\\d+-my-logo-1\\.png$`)),
      goodFile,
      expect.objectContaining({ contentType: "image/png" })
    );
  });

  it("enforces publishing permissions and approval gate before creating version snapshots", async () => {
    await expect(
      publishWebsite(samplePharmacy, "staff-1", "pharmacy_staff")
    ).rejects.toThrow(/pharmacy staff cannot publish/i);

    await expect(
      publishWebsite(
        { ...samplePharmacy, require_publish_approval: true },
        "owner-1",
        "pharmacy_admin"
      )
    ).rejects.toThrow(/Master Admin approval/i);

    const defaultBranding = buildDefaultBranding(samplePharmacy);
    const defaultSections = buildDefaultSections(samplePharmacy);

    // ensureWebsiteConfiguration -> settings, pages
    mockFrom
      .mockReturnValueOnce(
        makeChain({
          data: {
            id: "ws-1",
            pharmacy_id: samplePharmacy.id,
            design_preset: "clinical-modern",
            business_name: samplePharmacy.pharmacy_name,
            logo_url: null,
            favicon_url: null,
            primary_color: "#0B1F3A",
            secondary_color: "#0D9488",
            typography: { headingFont: "Inter", bodyFont: "Inter", scale: "comfortable" },
            draft_config: defaultBranding,
            published_config: {},
            publication_status: "draft",
          },
          error: null,
        })
      )
      .mockReturnValueOnce(
        makeChain({
          data: [
            {
              id: "wp-1",
              pharmacy_id: samplePharmacy.id,
              slug: "home",
              title: "Home",
              is_home: true,
              draft_sections: defaultSections,
              published_sections: [],
              publication_status: "draft",
              seo_title: "Sunrise Medicos",
              meta_description: "Desc",
            },
          ],
          error: null,
        })
      )
      // update website_settings -> published
      .mockReturnValueOnce(
        makeChain({
          data: { id: "ws-1", publication_status: "published" },
          error: null,
        })
      )
      // update website_pages -> published
      .mockReturnValueOnce(makeChain({ data: { id: "wp-1" }, error: null }))
      // query latest version
      .mockReturnValueOnce(makeChain({ data: { version_number: 2 }, error: null }))
      // insert version 3
      .mockReturnValueOnce(makeChain({ data: { id: "ver-3" }, error: null }));

    const published = await publishWebsite(
      { ...samplePharmacy, require_publish_approval: true },
      "super-1",
      "super_admin",
      "Approved release"
    );
    expect(published.publication_status).toBe("published");
  });
});
