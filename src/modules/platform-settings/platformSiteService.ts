import { logAuditEvent } from "@/services/auditService";
import { requireSupabaseClient } from "@/services/supabaseClient";
import {
  sanitizeFileName,
  validateSvgSafety,
  validateUploadFile,
} from "@/lib/validation";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "./defaultConfig";
import { normalizePlatformSiteConfig } from "./configNormalizer";
import type {
  PlatformSiteConfig,
  PlatformSiteSettingsHistoryEntry,
  PlatformSiteSettingsRecord,
} from "./types";

const SETTINGS_TABLE = "platform_site_settings";
const HISTORY_TABLE = "platform_site_settings_history";
const PUBLIC_SETTINGS_RPC = "get_public_platform_site_settings";
const STORAGE_BUCKET = "public-brand-assets";

export async function fetchPlatformDraft(): Promise<PlatformSiteSettingsRecord | null> {
  const supabase = requireSupabaseClient();

  const { data, error } = await supabase
    .from(SETTINGS_TABLE)
    .select("*")
    .eq("id", 1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;

  const record = data as PlatformSiteSettingsRecord;

  return {
    ...record,
    draft_config: normalizePlatformSiteConfig(record.draft_config),
    published_config: record.published_config
      ? normalizePlatformSiteConfig(record.published_config)
      : null,
  };
}

export async function fetchPublicPlatformSettings(): Promise<PlatformSiteConfig> {
  const supabase = requireSupabaseClient();

  const { data, error } = await supabase.rpc(PUBLIC_SETTINGS_RPC);

  if (error) throw new Error(error.message);

  return normalizePlatformSiteConfig(data ?? DEFAULT_PLATFORM_SITE_CONFIG);
}

export async function savePlatformDraft(
  config: PlatformSiteConfig,
  userId: string,
): Promise<void> {
  const supabase = requireSupabaseClient();

  const existing = await fetchPlatformDraft();

  const payload = {
    id: 1,
    draft_config: config,
    updated_by: userId,
    ...(existing ? {} : { created_by: userId }),
  };

  const { error } = await supabase
    .from(SETTINGS_TABLE)
    .upsert(payload, { onConflict: "id" });

  if (error) throw new Error(error.message);

  await logAuditEvent({
    action: "platform.settings_draft_saved",
    resourceType: "platform_site_settings",
    resourceId: "1",
    metadata: { updatedBy: userId },
  });
}

export async function publishPlatformSettings(
  config: PlatformSiteConfig,
  userId: string,
): Promise<string> {
  const supabase = requireSupabaseClient();

  const { data, error } = await supabase.rpc(
    "publish_platform_site_settings",
    { p_config: config },
  );

  if (error) throw new Error(error.message);
  if (typeof data !== "string") {
    throw new Error("Publish RPC did not return a publication timestamp.");
  }

  await logAuditEvent({
    action: "platform.settings_published",
    resourceType: "platform_site_settings",
    resourceId: "1",
    metadata: { publishedBy: userId, publishedAt: data },
  });

  return data;
}

export async function fetchPlatformSettingsHistory(
  limit = 20
): Promise<PlatformSiteSettingsHistoryEntry[]> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from(HISTORY_TABLE)
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw new Error(error.message);
  return ((data ?? []) as PlatformSiteSettingsHistoryEntry[]).map((entry) => ({
    ...entry,
    config_snapshot: normalizePlatformSiteConfig(entry.config_snapshot),
  }));
}

export async function restorePlatformSettingsSnapshot(
  historyId: string,
  publishImmediately: boolean,
  userId: string
): Promise<PlatformSiteConfig> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase.rpc("restore_platform_site_settings", {
    p_history_id: historyId,
    p_publish: publishImmediately,
  });

  if (error) throw new Error(error.message);

  const restored = normalizePlatformSiteConfig(
    (data as { config?: unknown } | null)?.config
  );

  await logAuditEvent({
    action: "platform.settings_restored",
    resourceType: "platform_site_settings",
    resourceId: "1",
    metadata: { historyId, publishImmediately, restoredBy: userId },
  });

  return restored;
}

export async function uploadPlatformBrandAsset(
  file: File,
  assetKind: "logo" | "favicon" | "og_image",
): Promise<string> {
  const supabase = requireSupabaseClient();

  const validation = validateUploadFile(file, "brand_asset");
  if (!validation.valid) throw new Error(validation.error);

  if (file.type === "image/svg+xml") {
    const svgContent = await file.text();
    const svgValidation = validateSvgSafety(svgContent);
    if (!svgValidation.valid) throw new Error(svgValidation.error);
  }

  const safeName = sanitizeFileName(file.name);
  const filePath = `platform/${assetKind}/${Date.now()}-${safeName}`;

  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(filePath, file, {
      cacheControl: "3600",
      upsert: false,
      contentType: file.type,
    });

  if (error) throw new Error(error.message);

  const { data } = supabase.storage
    .from(STORAGE_BUCKET)
    .getPublicUrl(filePath);

  await logAuditEvent({
    action: "platform.brand_asset_uploaded",
    resourceType: "platform_site_asset",
    resourceId: filePath,
    metadata: {
      assetKind,
      fileType: file.type,
      fileSize: file.size,
    },
  });

  return data.publicUrl;
}



