import { requireSupabaseClient } from "@/services/supabaseClient";
import { logAuditEvent } from "@/services/auditService";
import {
  evaluateWebsitePublishReadiness,
} from "@/lib/prePublishChecks";
import {
  pharmacyLegalPolicySchema,
  sanitizeFileName,
  validateSvgSafety,
  validateUploadFile,
  websiteBrandingSchema,
  websitePageSeoSchema,
  websiteSectionsListSchema,
} from "@/lib/validation";
import {
  buildDefaultBranding,
  buildDefaultSections,
  DEFAULT_PUBLIC_PAGES_META,
} from "@/modules/website-builder/defaultConfig";
import {
  DESIGN_PRESETS,
  type DesignPresetDefinition,
} from "@/modules/website-builder/presets";
import type { PublicPharmacyLegalNoticeItem } from "@/modules/website-builder/PharmacyTemplateRenderer";
import type {
  AppRole,
  Pharmacy,
  PharmacyLegalPolicy,
  PharmacyLegalPolicyType,
  PharmacySeoSettingsConfig,
  PublicPharmacySite,
  PublicationStatus,
  WebsiteBrandingConfig,
  WebsiteMedia,
  WebsitePage,
  WebsiteSectionConfig,
  WebsiteSettings,
  WebsiteTemplate,
  WebsiteVersion,
} from "@/types/database";

export interface WebsiteBuilderBundle {
  pharmacy: Pharmacy;
  settings: WebsiteSettings;
  pages: WebsitePage[];
  versions: WebsiteVersion[];
  media: WebsiteMedia[];
  templates: WebsiteTemplate[];
}

export interface PublicDisclosureItem {
  pharmacy_id: string;
  disclosure_kind:
    | "license"
    | "pharmacist"
    | "hospital_price"
    | "compliance_record"
    | "stock_update";
  record_id: string;
  title: string;
  disclosure_data: Record<string, unknown>;
  updated_at: string;
}

export interface PublicPharmacyWebsiteBundle {
  site: PublicPharmacySite;
  branding: WebsiteBrandingConfig;
  seoConfig?: PharmacySeoSettingsConfig | null;
  sections: WebsiteSectionConfig[];
  pages: Array<{
    page_slug: string;
    page_title: string;
    is_home: boolean;
    seo_title: string | null;
    meta_description: string | null;
    canonical_url?: string | null;
    og_title?: string | null;
    og_description?: string | null;
    og_image_url: string | null;
    robots_directive: string;
    include_in_sitemap?: boolean;
    image_alt_texts?: Record<string, string>;
    structured_data?: Record<string, unknown>;
  }>;
  disclosures: PublicDisclosureItem[];
  legalNotices?: PublicPharmacyLegalNoticeItem[];
  lastPublishedAt: string | null;
}

export interface MasterWebsiteSummaryRow {
  pharmacy: Pharmacy;
  settings: WebsiteSettings | null;
  pageCount: number;
}

export function extractBrandingFromSettings(
  settings: WebsiteSettings,
  pharmacy: Pick<Pharmacy, "pharmacy_name" | "pharmacy_type" | "city" | "state">,
  source: "draft" | "published"
): WebsiteBrandingConfig {
  const defaults = buildDefaultBranding(pharmacy);
  const rawBlob =
    source === "published" ? settings.published_config : settings.draft_config;
  const candidate =
    rawBlob && Object.keys(rawBlob).length > 0
      ? rawBlob
      : {
          designPreset: settings.design_preset,
          businessName: settings.business_name,
          logoUrl: settings.logo_url,
          faviconUrl: settings.favicon_url,
          primaryColor: settings.primary_color,
          secondaryColor: settings.secondary_color,
          headingFont: settings.typography?.headingFont,
          bodyFont: settings.typography?.bodyFont,
        };

  return {
    ...defaults,
    ...(candidate as Partial<WebsiteBrandingConfig>),
  };
}

export async function listWebsiteTemplates(): Promise<WebsiteTemplate[]> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("website_templates")
    .select("*")
    .eq("is_active", true)
    .order("name", { ascending: true });

  const fallbackRows: WebsiteTemplate[] = DESIGN_PRESETS.map((preset) => ({
    id: preset.code,
    code: preset.code,
    name: preset.name,
    description: preset.description,
    category: preset.category,
    layout_variant: preset.heroStyle,
    available_in_trial: preset.availableInTrial,
    available_in_premium: preset.availableInPremium,
    is_featured: preset.isFeatured,
    is_default: preset.isDefault,
    is_retired: false,
    sort_order: preset.sortOrder,
    supported_pharmacy_types: preset.supportedPharmacyTypes,
    default_branding: preset.brandingDefaults,
    default_sections: [],
    is_active: true,
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
  }));

  if (error || !data || data.length === 0) {
    return fallbackRows;
  }

  const byCode = new Map<string, WebsiteTemplate>();
  for (const row of fallbackRows) {
    byCode.set(row.code, row);
  }
  for (const dbRow of data as WebsiteTemplate[]) {
    if (dbRow.is_retired) {
      byCode.delete(dbRow.code);
      continue;
    }
    byCode.set(dbRow.code, {
      ...(byCode.get(dbRow.code) ?? {}),
      ...dbRow,
    });
  }
  return Array.from(byCode.values()).sort(
    (a, b) => (a.sort_order ?? 100) - (b.sort_order ?? 100)
  );
}

export async function listAllWebsiteTemplatesForAdmin(): Promise<WebsiteTemplate[]> {
  const fallbackRows: WebsiteTemplate[] = DESIGN_PRESETS.map((preset) => ({
    id: preset.code,
    code: preset.code,
    name: preset.name,
    description: preset.description,
    category: preset.category,
    layout_variant: preset.heroStyle,
    available_in_trial: preset.availableInTrial,
    available_in_premium: preset.availableInPremium,
    is_featured: preset.isFeatured,
    is_default: preset.isDefault,
    is_retired: false,
    sort_order: preset.sortOrder,
    supported_pharmacy_types: preset.supportedPharmacyTypes,
    default_branding: preset.brandingDefaults,
    default_sections: [],
    is_active: true,
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
  }));

  try {
    const supabase = requireSupabaseClient();
    const { data, error } = await supabase
      .from("website_templates")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });

    if (error || !data || data.length === 0) {
      return fallbackRows;
    }
    return data as WebsiteTemplate[];
  } catch {
    return fallbackRows;
  }
}

export async function updateWebsiteTemplateAdmin(
  templateCode: string,
  updates: Partial<
    Pick<
      WebsiteTemplate,
      | "is_active"
      | "available_in_trial"
      | "available_in_premium"
      | "is_featured"
      | "is_default"
      | "is_retired"
      | "sort_order"
    >
  >
): Promise<WebsiteTemplate> {
  const supabase = requireSupabaseClient();
  if (updates.is_default === true) {
    await supabase
      .from("website_templates")
      .update({ is_default: false })
      .neq("code", templateCode);
  }

  const { data, error } = await supabase
    .from("website_templates")
    .update(updates)
    .eq("code", templateCode)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to update website template settings.");
  }

  await logAuditEvent({
    action: "website.template_admin_updated",
    resourceType: "website_template",
    resourceId: (data as WebsiteTemplate).id,
    metadata: { templateCode, ...updates },
  });

  return data as WebsiteTemplate;
}

export function buildSafeTemplateSwitchDraft(params: {
  targetTemplate: DesignPresetDefinition;
  currentBranding: WebsiteBrandingConfig;
  currentHomeSections: WebsiteSectionConfig[];
  preserveBrandingColors?: boolean;
  reorderSections?: boolean;
}): { nextBranding: WebsiteBrandingConfig; nextSections: WebsiteSectionConfig[] } {
  const {
    targetTemplate,
    currentBranding,
    currentHomeSections,
    preserveBrandingColors = false,
    reorderSections = true,
  } = params;

  const nextBranding: WebsiteBrandingConfig = {
    ...currentBranding,
    ...targetTemplate.brandingDefaults,
    designPreset: targetTemplate.code,
    templateCategory: targetTemplate.category,
    headerLayout: targetTemplate.headerLayout,
    heroStyle: targetTemplate.heroStyle,
    cardStyle: targetTemplate.cardStyle,
    borderRadiusScale: targetTemplate.borderRadiusScale,
    sectionSpacing: targetTemplate.sectionSpacing,
    servicesLayout: targetTemplate.servicesLayout,
    galleryLayout: targetTemplate.galleryLayout,
    businessName: currentBranding.businessName,
    tagline: currentBranding.tagline,
    logoUrl: currentBranding.logoUrl,
    faviconUrl: currentBranding.faviconUrl,
    ogImageUrl: currentBranding.ogImageUrl,
    openingHours: currentBranding.openingHours,
    socialLinks: currentBranding.socialLinks,
    whatsappNumber: currentBranding.whatsappNumber,
    whatsappPrefillText: currentBranding.whatsappPrefillText,
    showWhatsappCta: currentBranding.showWhatsappCta,
    emergencyPhone: currentBranding.emergencyPhone,
    prescriptionGuidance: currentBranding.prescriptionGuidance,
    copyrightText: currentBranding.copyrightText,
    ...(preserveBrandingColors
      ? {
          primaryColor: currentBranding.primaryColor,
          secondaryColor: currentBranding.secondaryColor,
          accentColor: currentBranding.accentColor,
          backgroundColor: currentBranding.backgroundColor,
          textColor: currentBranding.textColor,
        }
      : {}),
  };

  let nextSections = [...currentHomeSections];
  if (reorderSections && targetTemplate.defaultSectionOrder.length > 0) {
    const orderLookup = new Map<string, number>();
    targetTemplate.defaultSectionOrder.forEach((secType, idx) => {
      orderLookup.set(secType, idx);
    });
    nextSections = [...currentHomeSections]
      .sort((a, b) => {
        const idxA = orderLookup.get(a.type) ?? 99;
        const idxB = orderLookup.get(b.type) ?? 99;
        if (idxA !== idxB) return idxA - idxB;
        return a.order - b.order;
      })
      .map((sec, idx) => ({ ...sec, order: idx }));
  }

  return { nextBranding, nextSections };
}

export async function switchWebsiteTemplateSafely(params: {
  pharmacyId: string;
  targetTemplate: DesignPresetDefinition;
  currentBranding: WebsiteBrandingConfig;
  currentHomeSections: WebsiteSectionConfig[];
  homePageId: string;
  preserveBrandingColors?: boolean;
  reorderSections?: boolean;
}): Promise<{ settings: WebsiteSettings; homePage: WebsitePage }> {
  const {
    pharmacyId,
    targetTemplate,
    currentBranding,
    currentHomeSections,
    homePageId,
    preserveBrandingColors = false,
    reorderSections = true,
  } = params;

  const { nextBranding, nextSections } = buildSafeTemplateSwitchDraft({
    targetTemplate,
    currentBranding,
    currentHomeSections,
    preserveBrandingColors,
    reorderSections,
  });

  const [settings, homePage] = await Promise.all([
    saveDraftBranding(pharmacyId, nextBranding),
    saveDraftPageSections(pharmacyId, homePageId, nextSections),
  ]);

  await logAuditEvent({
    action: "website.template_switched_safely",
    resourceType: "website_settings",
    resourceId: settings.id,
    pharmacyId,
    metadata: {
      templateCode: targetTemplate.code,
      preservedCustomColors: preserveBrandingColors,
    },
  });

  return { settings, homePage };
}

export async function ensureWebsiteConfiguration(pharmacy: Pharmacy): Promise<{
  settings: WebsiteSettings;
  pages: WebsitePage[];
}> {
  const supabase = requireSupabaseClient();

  const { data: existingSettings, error: settingsFetchError } = await supabase
    .from("website_settings")
    .select("*")
    .eq("pharmacy_id", pharmacy.id)
    .maybeSingle();

  if (settingsFetchError) {
    throw new Error(settingsFetchError.message);
  }

  let settings = existingSettings as WebsiteSettings | null;

  if (!settings) {
    const defaultBranding = buildDefaultBranding(pharmacy);
    const { data: insertedSettings, error: insertSettingsError } = await supabase
      .from("website_settings")
      .insert({
        pharmacy_id: pharmacy.id,
        design_preset: defaultBranding.designPreset,
        business_name: defaultBranding.businessName,
        logo_url: defaultBranding.logoUrl,
        favicon_url: defaultBranding.faviconUrl,
        primary_color: defaultBranding.primaryColor,
        secondary_color: defaultBranding.secondaryColor,
        typography: {
          headingFont: defaultBranding.headingFont,
          bodyFont: defaultBranding.bodyFont,
          scale: defaultBranding.layoutDensity,
        },
        header_config: {
          style: defaultBranding.headerStyle,
          showContact: defaultBranding.showContactInHeader,
          ctaLabel: defaultBranding.ctaLabel,
        },
        footer_config: {
          style: defaultBranding.footerStyle,
          copyrightText: defaultBranding.copyrightText,
          showRegulatoryNote: true,
        },
        draft_config: defaultBranding,
        published_config: {},
        publication_status: "draft",
      })
      .select("*")
      .single();

    if (insertSettingsError || !insertedSettings) {
      throw new Error(insertSettingsError?.message ?? "Failed to initialize website settings.");
    }
    settings = insertedSettings as WebsiteSettings;

    await logAuditEvent({
      action: "website.initialized",
      resourceType: "website_settings",
      resourceId: settings.id,
      pharmacyId: pharmacy.id,
      organizationId: pharmacy.organization_id,
    });
  }

  const { data: existingPages, error: pagesFetchError } = await supabase
    .from("website_pages")
    .select("*")
    .eq("pharmacy_id", pharmacy.id)
    .order("is_home", { ascending: false })
    .order("slug", { ascending: true });

  if (pagesFetchError) {
    throw new Error(pagesFetchError.message);
  }

  let pages = (existingPages ?? []) as WebsitePage[];

  if (pages.length === 0) {
    const defaultSections = buildDefaultSections(pharmacy);
    const pageInserts = DEFAULT_PUBLIC_PAGES_META.map((meta) => ({
      pharmacy_id: pharmacy.id,
      slug: meta.slug,
      title: meta.title,
      is_home: meta.is_home,
      draft_sections: meta.is_home ? defaultSections : [],
      published_sections: [],
      publication_status: "draft" as PublicationStatus,
      seo_title: `${pharmacy.pharmacy_name} | ${meta.title}`,
      meta_description: `${pharmacy.pharmacy_name} in ${pharmacy.city}, ${pharmacy.state}.`,
      robots_directive: "index,follow",
    }));

    const { data: insertedPages, error: insertPagesError } = await supabase
      .from("website_pages")
      .insert(pageInserts)
      .select("*");

    if (insertPagesError) {
      throw new Error(insertPagesError.message);
    }
    pages = (insertedPages ?? []) as WebsitePage[];
  }

  return { settings, pages };
}

export async function getWebsiteBuilderBundle(pharmacyId: string): Promise<WebsiteBuilderBundle> {
  const supabase = requireSupabaseClient();

  const { data: pharmacyData, error: pharmacyError } = await supabase
    .from("pharmacies")
    .select("*")
    .eq("id", pharmacyId)
    .maybeSingle();

  if (pharmacyError) throw new Error(pharmacyError.message);
  if (!pharmacyData) throw new Error("Pharmacy not found or unauthorized.");

  const pharmacy = pharmacyData as Pharmacy;
  const { settings, pages } = await ensureWebsiteConfiguration(pharmacy);

  const [versionsRes, mediaRes, templates] = await Promise.all([
    supabase
      .from("website_versions")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .order("version_number", { ascending: false })
      .limit(20),
    supabase
      .from("website_media")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .order("created_at", { ascending: false })
      .limit(50),
    listWebsiteTemplates(),
  ]);

  if (versionsRes.error) throw new Error(versionsRes.error.message);
  if (mediaRes.error) throw new Error(mediaRes.error.message);

  return {
    pharmacy,
    settings,
    pages,
    versions: (versionsRes.data ?? []) as WebsiteVersion[],
    media: (mediaRes.data ?? []) as WebsiteMedia[],
    templates,
  };
}

export async function saveDraftBranding(
  pharmacyId: string,
  brandingInput: WebsiteBrandingConfig
): Promise<WebsiteSettings> {
  const parsed = websiteBrandingSchema.safeParse(brandingInput);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid branding configuration.");
  }

  const branding = parsed.data;
  const supabase = requireSupabaseClient();

  const { data: current, error: fetchError } = await supabase
    .from("website_settings")
    .select("publication_status")
    .eq("pharmacy_id", pharmacyId)
    .single();

  if (fetchError) throw new Error(fetchError.message);

  // IMPORTANT: Update draft_config ONLY! Live published_config & public columns remain
  // untouched until explicitly published, preventing draft leakage on active public sites.
  const updatePayload: Record<string, unknown> = {
    draft_config: branding,
  };

  if (current.publication_status !== "published") {
    updatePayload.design_preset = branding.designPreset;
    updatePayload.business_name = branding.businessName;
    updatePayload.logo_url = branding.logoUrl ?? null;
    updatePayload.favicon_url = branding.faviconUrl ?? null;
    updatePayload.primary_color = branding.primaryColor;
    updatePayload.secondary_color = branding.secondaryColor;
    updatePayload.typography = {
      headingFont: branding.headingFont,
      bodyFont: branding.bodyFont,
      scale: branding.layoutDensity,
    };
  }

  const { data, error } = await supabase
    .from("website_settings")
    .update(updatePayload)
    .eq("pharmacy_id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Unable to save branding draft.");
  }

  await logAuditEvent({
    action: "website.branding_draft_saved",
    resourceType: "website_settings",
    resourceId: (data as WebsiteSettings).id,
    pharmacyId,
    metadata: { designPreset: branding.designPreset },
  });

  return data as WebsiteSettings;
}

export async function saveDraftPageSections(
  pharmacyId: string,
  pageId: string,
  sectionsInput: WebsiteSectionConfig[],
  seoInput?: { title: string; seo_title?: string | null; meta_description?: string | null }
): Promise<WebsitePage> {
  const parsedSections = websiteSectionsListSchema.safeParse(sectionsInput);
  if (!parsedSections.success) {
    throw new Error(parsedSections.error.issues[0]?.message ?? "Invalid section configuration.");
  }

  const orderedSections = [...parsedSections.data]
    .sort((a, b) => a.order - b.order)
    .map((sec, index) => ({ ...sec, order: index }));

  const updateFields: Record<string, unknown> = {
    draft_sections: orderedSections,
  };

  if (seoInput) {
    const parsedSeo = websitePageSeoSchema.safeParse(seoInput);
    if (!parsedSeo.success) {
      throw new Error(parsedSeo.error.issues[0]?.message ?? "Invalid page SEO metadata.");
    }
    updateFields.title = parsedSeo.data.title;
    updateFields.seo_title = parsedSeo.data.seo_title ?? null;
    updateFields.meta_description = parsedSeo.data.meta_description ?? null;
  }

  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("website_pages")
    .update(updateFields)
    .eq("id", pageId)
    .eq("pharmacy_id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to save website section draft.");
  }

  await logAuditEvent({
    action: "website.sections_draft_saved",
    resourceType: "website_page",
    resourceId: pageId,
    pharmacyId,
    metadata: { sectionCount: orderedSections.length },
  });

  return data as WebsitePage;
}

export async function uploadBrandAsset(
  pharmacyId: string,
  assetKind: WebsiteMedia["asset_kind"],
  file: File,
  uploadedByUserId?: string | null
): Promise<WebsiteMedia> {
  const validation = validateUploadFile(file, "brand_asset");
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  if (file.type === "image/svg+xml" && typeof file.text === "function") {
    const svgText = await file.text();
    const svgCheck = validateSvgSafety(svgText);
    if (!svgCheck.valid) {
      throw new Error(svgCheck.error);
    }
  }

  const safeName = sanitizeFileName(file.name);
  const storagePath = `${pharmacyId}/${assetKind}/${Date.now()}-${safeName}`;
  const supabase = requireSupabaseClient();

  const { error: uploadError } = await supabase.storage
    .from("public-brand-assets")
    .upload(storagePath, file, {
      contentType: file.type,
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Brand asset upload failed: ${uploadError.message}`);
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from("public-brand-assets").getPublicUrl(storagePath);

  const { data: mediaRow, error: mediaError } = await supabase
    .from("website_media")
    .insert({
      pharmacy_id: pharmacyId,
      asset_kind: assetKind,
      file_name: safeName,
      storage_bucket: "public-brand-assets",
      storage_path: storagePath,
      public_url: publicUrl,
      mime_type: file.type,
      file_size_bytes: file.size,
      uploaded_by: uploadedByUserId ?? null,
    })
    .select("*")
    .single();

  if (mediaError || !mediaRow) {
    throw new Error(mediaError?.message ?? "Failed to record uploaded brand media.");
  }

  await logAuditEvent({
    action: "website.media_uploaded",
    resourceType: "website_media",
    resourceId: (mediaRow as WebsiteMedia).id,
    pharmacyId,
    metadata: { assetKind, fileName: safeName, storagePath },
  });

  return mediaRow as WebsiteMedia;
}

export async function submitWebsiteForReview(pharmacyId: string): Promise<void> {
  const supabase = requireSupabaseClient();
  const [{ error: wsErr }, { error: wpErr }] = await Promise.all([
    supabase
      .from("website_settings")
      .update({ publication_status: "pending_review" })
      .eq("pharmacy_id", pharmacyId),
    supabase
      .from("website_pages")
      .update({ publication_status: "pending_review" })
      .eq("pharmacy_id", pharmacyId),
  ]);

  if (wsErr) throw new Error(wsErr.message);
  if (wpErr) throw new Error(wpErr.message);

  await logAuditEvent({
    action: "website.submitted_for_review",
    resourceType: "website_settings",
    pharmacyId,
  });
}

export async function publishWebsite(
  pharmacy: Pharmacy,
  actorUserId: string,
  actorRole: AppRole,
  notes?: string
): Promise<WebsiteSettings> {
  if (actorRole === "pharmacy_staff") {
    throw new Error("Forbidden: pharmacy staff cannot publish website changes.");
  }
  if (pharmacy.compliance_publishing_restricted && actorRole !== "super_admin") {
    throw new Error(
      pharmacy.compliance_restriction_reason ||
        "Publishing restricted by platform compliance review."
    );
  }
  if (pharmacy.require_publish_approval && actorRole !== "super_admin") {
    throw new Error(
      "Approval required: submit changes for Master Admin approval before publishing."
    );
  }

  const supabase = requireSupabaseClient();
  const { settings, pages } = await ensureWebsiteConfiguration(pharmacy);

  const brandingToPublish = extractBrandingFromSettings(settings, pharmacy, "draft");
  const validatedBranding = websiteBrandingSchema.safeParse(brandingToPublish);
  if (!validatedBranding.success) {
    throw new Error(validatedBranding.error.issues[0]?.message ?? "Invalid draft branding.");
  }

  const readiness = evaluateWebsitePublishReadiness({
    pharmacy,
    branding: brandingToPublish,
    pages,
    canPublishEntitlement: true,
  });
  const criticalSafetyBlock = readiness.safetyIssues.find((s) => s.severity === "blocking");
  if (criticalSafetyBlock) {
    throw new Error(
      `Content safety check blocked publish (${criticalSafetyBlock.sectionTitle}): ${criticalSafetyBlock.message}`
    );
  }

  const now = new Date().toISOString();
  const b = validatedBranding.data;

  const { data: updatedSettings, error: wsError } = await supabase
    .from("website_settings")
    .update({
      design_preset: b.designPreset,
      business_name: b.businessName,
      logo_url: b.logoUrl ?? null,
      favicon_url: b.faviconUrl ?? null,
      primary_color: b.primaryColor,
      secondary_color: b.secondaryColor,
      typography: {
        headingFont: b.headingFont,
        bodyFont: b.bodyFont,
        scale: b.layoutDensity,
      },
      header_config: {
        style: b.headerStyle,
        showContact: b.showContactInHeader,
        ctaLabel: b.ctaLabel,
      },
      footer_config: {
        style: b.footerStyle,
        copyrightText: b.copyrightText,
        showRegulatoryNote: true,
      },
      published_config: b,
      publication_status: "published",
      last_published_at: now,
      last_published_by: actorUserId,
    })
    .eq("pharmacy_id", pharmacy.id)
    .select("*")
    .single();

  if (wsError || !updatedSettings) {
    throw new Error(wsError?.message ?? "Failed to publish website settings.");
  }

  // Publish every page's draft_sections -> published_sections
  const pagesSnapshot = [];
  for (const page of pages) {
    const { error: pageError } = await supabase
      .from("website_pages")
      .update({
        published_sections: page.draft_sections,
        publication_status: "published",
        approved_by: actorUserId,
        approved_at: now,
        published_at: now,
      })
      .eq("id", page.id)
      .eq("pharmacy_id", pharmacy.id);

    if (pageError) throw new Error(pageError.message);

    pagesSnapshot.push({
      slug: page.slug,
      title: page.title,
      is_home: page.is_home,
      sections: page.draft_sections,
      seo_title: page.seo_title,
      meta_description: page.meta_description,
    });
  }

  // Create immutable snapshot in website_versions
  const { data: latestVersion } = await supabase
    .from("website_versions")
    .select("version_number")
    .eq("pharmacy_id", pharmacy.id)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  const nextVersion = ((latestVersion as { version_number?: number } | null)?.version_number ?? 0) + 1;

  const { error: versionError } = await supabase.from("website_versions").insert({
    pharmacy_id: pharmacy.id,
    version_number: nextVersion,
    action_type: actorRole === "super_admin" && pharmacy.require_publish_approval ? "approved" : "published",
    branding_snapshot: b,
    pages_snapshot: pagesSnapshot,
    notes: notes?.trim() || null,
    created_by: actorUserId,
  });

  if (versionError) throw new Error(versionError.message);

  if (pharmacy.account_status === "active" && pharmacy.website_status !== "active") {
    await supabase
      .from("pharmacies")
      .update({ website_status: "active" })
      .eq("id", pharmacy.id);
  }

  await logAuditEvent({
    action: "website.published",
    resourceType: "website_settings",
    resourceId: (updatedSettings as WebsiteSettings).id,
    pharmacyId: pharmacy.id,
    organizationId: pharmacy.organization_id,
    metadata: { versionNumber: nextVersion },
  });

  return updatedSettings as WebsiteSettings;
}

export async function unpublishWebsite(
  pharmacy: Pharmacy,
  actorUserId: string,
  notes?: string
): Promise<void> {
  const supabase = requireSupabaseClient();
  const { settings, pages } = await ensureWebsiteConfiguration(pharmacy);

  const [{ error: wsError }, { error: wpError }] = await Promise.all([
    supabase
      .from("website_settings")
      .update({ publication_status: "unpublished" })
      .eq("pharmacy_id", pharmacy.id),
    supabase
      .from("website_pages")
      .update({ publication_status: "unpublished" })
      .eq("pharmacy_id", pharmacy.id),
  ]);

  if (wsError) throw new Error(wsError.message);
  if (wpError) throw new Error(wpError.message);

  await supabase
    .from("pharmacies")
    .update({ website_status: "inactive" })
    .eq("id", pharmacy.id);

  const { data: latestVersion } = await supabase
    .from("website_versions")
    .select("version_number")
    .eq("pharmacy_id", pharmacy.id)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  const nextVersion = ((latestVersion as { version_number?: number } | null)?.version_number ?? 0) + 1;

  await supabase.from("website_versions").insert({
    pharmacy_id: pharmacy.id,
    version_number: nextVersion,
    action_type: "unpublished",
    branding_snapshot: extractBrandingFromSettings(settings, pharmacy, "published"),
    pages_snapshot: pages.map((p) => ({
      slug: p.slug,
      title: p.title,
      is_home: p.is_home,
      sections: p.published_sections,
      seo_title: p.seo_title,
      meta_description: p.meta_description,
    })),
    notes: notes?.trim() || "Website unpublished",
    created_by: actorUserId,
  });

  await logAuditEvent({
    action: "website.unpublished",
    resourceType: "website_settings",
    resourceId: settings.id,
    pharmacyId: pharmacy.id,
    organizationId: pharmacy.organization_id,
  });
}

export async function restoreWebsiteVersionToDraft(
  pharmacyId: string,
  version: WebsiteVersion
): Promise<void> {
  const supabase = requireSupabaseClient();

  const { error: wsError } = await supabase
    .from("website_settings")
    .update({
      draft_config: version.branding_snapshot,
    })
    .eq("pharmacy_id", pharmacyId);

  if (wsError) throw new Error(wsError.message);

  for (const snap of version.pages_snapshot) {
    await supabase
      .from("website_pages")
      .update({
        draft_sections: snap.sections,
        seo_title: snap.seo_title,
        meta_description: snap.meta_description,
      })
      .eq("pharmacy_id", pharmacyId)
      .eq("slug", snap.slug);
  }

  await logAuditEvent({
    action: "website.version_restored_to_draft",
    resourceType: "website_version",
    resourceId: version.id,
    pharmacyId,
    metadata: { versionNumber: version.version_number },
  });
}

export async function listMasterWebsiteSummaries(): Promise<MasterWebsiteSummaryRow[]> {
  const supabase = requireSupabaseClient();

  const [pharmRes, settingsRes, pagesRes] = await Promise.all([
    supabase
      .from("pharmacies")
      .select("*")
      .is("archived_at", null)
      .order("pharmacy_name", { ascending: true }),
    supabase.from("website_settings").select("*"),
    supabase.from("website_pages").select("id, pharmacy_id"),
  ]);

  if (pharmRes.error) throw new Error(pharmRes.error.message);
  if (settingsRes.error) throw new Error(settingsRes.error.message);
  if (pagesRes.error) throw new Error(pagesRes.error.message);

  const settingsByPharm = new Map<string, WebsiteSettings>();
  for (const row of (settingsRes.data ?? []) as WebsiteSettings[]) {
    settingsByPharm.set(row.pharmacy_id, row);
  }

  const pageCountByPharm = new Map<string, number>();
  for (const pageRow of (pagesRes.data ?? []) as Array<{ id: string; pharmacy_id: string }>) {
    pageCountByPharm.set(pageRow.pharmacy_id, (pageCountByPharm.get(pageRow.pharmacy_id) ?? 0) + 1);
  }

  return ((pharmRes.data ?? []) as Pharmacy[]).map((pharmacy) => ({
    pharmacy,
    settings: settingsByPharm.get(pharmacy.id) ?? null,
    pageCount: pageCountByPharm.get(pharmacy.id) ?? 0,
  }));
}

export async function updatePublishApprovalPolicy(
  pharmacyId: string,
  requireApproval: boolean
): Promise<void> {
  const supabase = requireSupabaseClient();
  const { error } = await supabase
    .from("pharmacies")
    .update({ require_publish_approval: requireApproval })
    .eq("id", pharmacyId);

  if (error) throw new Error(error.message);

  await logAuditEvent({
    action: "website.approval_policy_updated",
    resourceType: "pharmacy",
    resourceId: pharmacyId,
    pharmacyId,
    metadata: { require_publish_approval: requireApproval },
  });
}

export async function fetchPublishedWebsiteBundle(
  lookup: { type: "pharmacy_id"; value: string } | { type: "slug"; value: string }
): Promise<PublicPharmacyWebsiteBundle | null> {
  const supabase = requireSupabaseClient();

  const siteQuery =
    lookup.type === "pharmacy_id"
      ? supabase
          .from("public_pharmacy_sites")
          .select("*")
          .eq("pharmacy_id", lookup.value)
          .maybeSingle()
      : supabase
          .from("public_pharmacy_sites")
          .select("*")
          .eq("slug", lookup.value.toLowerCase())
          .maybeSingle();

  const { data: siteRow, error: siteError } = await siteQuery;
  if (siteError) throw new Error(siteError.message);
  if (!siteRow) return null;

  const site = siteRow as PublicPharmacySite;

  const [configsRes, disclosuresRes, legalNotices] = await Promise.all([
    supabase
      .from("public_website_configs")
      .select("*")
      .eq("pharmacy_id", site.pharmacy_id),
    supabase
      .from("public_pharmacy_disclosures")
      .select("*")
      .eq("pharmacy_id", site.pharmacy_id),
    fetchPublicPharmacyLegalNotices(site.pharmacy_id),
  ]);

  if (configsRes.error) throw new Error(configsRes.error.message);
  if (disclosuresRes.error) throw new Error(disclosuresRes.error.message);

  const configRows = (configsRes.data ?? []) as Array<{
    design_preset: string;
    business_name: string;
    logo_url: string | null;
    favicon_url: string | null;
    primary_color: string;
    secondary_color: string;
    typography: { headingFont?: string; bodyFont?: string; scale?: string };
    header_config: Record<string, unknown>;
    footer_config: Record<string, unknown>;
    published_config: Partial<WebsiteBrandingConfig>;
    last_published_at: string | null;
    page_slug: string;
    page_title: string;
    is_home: boolean;
    published_sections: WebsiteSectionConfig[];
    seo_title: string | null;
    meta_description: string | null;
    og_image_url: string | null;
    robots_directive: string;
    structured_data?: Record<string, unknown>;
    seo_config?: PharmacySeoSettingsConfig | null;
    canonical_url?: string | null;
    og_title?: string | null;
    og_description?: string | null;
    include_in_sitemap?: boolean;
    image_alt_texts?: Record<string, string>;
  }>;

  if (configRows.length === 0) {
    return null;
  }

  const homeRow = configRows.find((r) => r.is_home) ?? configRows[0];
  const baseDefaults = buildDefaultBranding({
    pharmacy_name: site.pharmacy_name,
    pharmacy_type: site.pharmacy_type,
    city: site.city,
    state: site.state,
  });

  const branding: WebsiteBrandingConfig = {
    ...baseDefaults,
    designPreset: homeRow.design_preset,
    businessName: homeRow.business_name,
    logoUrl: homeRow.logo_url,
    faviconUrl: homeRow.favicon_url,
    primaryColor: homeRow.primary_color,
    secondaryColor: homeRow.secondary_color,
    ...(homeRow.published_config ?? {}),
  };

  return {
    site,
    branding,
    seoConfig: homeRow.seo_config ?? null,
    sections: Array.isArray(homeRow.published_sections) ? homeRow.published_sections : [],
    pages: configRows.map((row) => ({
      page_slug: row.page_slug,
      page_title: row.page_title,
      is_home: row.is_home,
      seo_title: row.seo_title,
      meta_description: row.meta_description,
      canonical_url: row.canonical_url ?? null,
      og_title: row.og_title ?? null,
      og_description: row.og_description ?? null,
      og_image_url: row.og_image_url,
      robots_directive: row.robots_directive,
      include_in_sitemap: row.include_in_sitemap ?? true,
      image_alt_texts: row.image_alt_texts ?? {},
      structured_data: row.structured_data ?? {},
    })),
    disclosures: (disclosuresRes.data ?? []) as PublicDisclosureItem[],
    legalNotices,
    lastPublishedAt: homeRow.last_published_at,
  };
}

export async function fetchPublicPharmacyLegalNotices(
  pharmacyId: string
): Promise<PublicPharmacyLegalNoticeItem[]> {
  try {
    const supabase = requireSupabaseClient();
    const { data, error } = await supabase.rpc("get_public_pharmacy_legal_notices", {
      p_pharmacy_id: pharmacyId,
    });
    if (error || !Array.isArray(data)) {
      return [];
    }
    return data as PublicPharmacyLegalNoticeItem[];
  } catch {
    return [];
  }
}

export async function listPharmacyLegalPolicies(
  pharmacyId: string
): Promise<PharmacyLegalPolicy[]> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("pharmacy_legal_policies")
    .select("*")
    .eq("pharmacy_id", pharmacyId)
    .order("policy_type", { ascending: true })
    .order("updated_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as PharmacyLegalPolicy[];
}

export async function savePharmacyLegalPolicyDraft(
  pharmacyId: string,
  actorUserId: string,
  input: {
    policy_type: PharmacyLegalPolicyType;
    title: string;
    version: string;
    document_content: string;
    effective_date?: string | null;
    review_acknowledged: boolean;
  }
): Promise<PharmacyLegalPolicy> {
  const parsed = pharmacyLegalPolicySchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid pharmacy policy content.");
  }

  const supabase = requireSupabaseClient();
  const { data: existingDraft } = await supabase
    .from("pharmacy_legal_policies")
    .select("id")
    .eq("pharmacy_id", pharmacyId)
    .eq("policy_type", parsed.data.policy_type)
    .eq("status", "draft")
    .maybeSingle();

  let saved: PharmacyLegalPolicy;
  if (existingDraft?.id) {
    const { data, error } = await supabase
      .from("pharmacy_legal_policies")
      .update({
        title: parsed.data.title,
        version: parsed.data.version,
        document_content: parsed.data.document_content,
        effective_date: parsed.data.effective_date || null,
        review_acknowledged: parsed.data.review_acknowledged,
        updated_by: actorUserId,
      })
      .eq("id", existingDraft.id)
      .select("*")
      .single();
    if (error || !data) throw new Error(error?.message ?? "Failed to update policy draft.");
    saved = data as PharmacyLegalPolicy;
  } else {
    const { data, error } = await supabase
      .from("pharmacy_legal_policies")
      .insert({
        pharmacy_id: pharmacyId,
        policy_type: parsed.data.policy_type,
        title: parsed.data.title,
        version: parsed.data.version,
        document_content: parsed.data.document_content,
        effective_date: parsed.data.effective_date || null,
        review_acknowledged: parsed.data.review_acknowledged,
        status: "draft",
        updated_by: actorUserId,
      })
      .select("*")
      .single();
    if (error || !data) throw new Error(error?.message ?? "Failed to create policy draft.");
    saved = data as PharmacyLegalPolicy;
  }

  await logAuditEvent({
    action: "pharmacy_legal_policy.draft_saved",
    resourceType: "pharmacy_legal_policy",
    resourceId: saved.id,
    pharmacyId,
    metadata: { policyType: parsed.data.policy_type, version: parsed.data.version },
  });

  return saved;
}

export async function publishPharmacyLegalPolicy(
  pharmacyId: string,
  policyId: string,
  actorUserId: string
): Promise<PharmacyLegalPolicy> {
  const supabase = requireSupabaseClient();
  const { data: targetPolicy, error: fetchErr } = await supabase
    .from("pharmacy_legal_policies")
    .select("*")
    .eq("id", policyId)
    .eq("pharmacy_id", pharmacyId)
    .single();

  if (fetchErr || !targetPolicy) {
    throw new Error(fetchErr?.message ?? "Policy draft not found.");
  }
  const typedTarget = targetPolicy as PharmacyLegalPolicy;

  // Retire previous published policy of same type for this pharmacy only
  await supabase
    .from("pharmacy_legal_policies")
    .update({ status: "retired", updated_by: actorUserId })
    .eq("pharmacy_id", pharmacyId)
    .eq("policy_type", typedTarget.policy_type)
    .eq("status", "published")
    .neq("id", policyId);

  const { data: published, error: pubErr } = await supabase
    .from("pharmacy_legal_policies")
    .update({
      status: "published",
      published_at: new Date().toISOString(),
      updated_by: actorUserId,
    })
    .eq("id", policyId)
    .eq("pharmacy_id", pharmacyId)
    .select("*")
    .single();

  if (pubErr || !published) {
    throw new Error(pubErr?.message ?? "Failed to publish pharmacy legal policy.");
  }

  await logAuditEvent({
    action: "pharmacy_legal_policy.published",
    resourceType: "pharmacy_legal_policy",
    resourceId: policyId,
    pharmacyId,
    metadata: { policyType: typedTarget.policy_type, version: typedTarget.version },
  });

  return published as PharmacyLegalPolicy;
}
