import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  authenticateRequest,
  canActorManagePharmacyIntegration,
  createServiceClient,
  getPharmacyVerifiedDomains,
} from "./_lib/googleOAuth.js";
import { runGooglePageSpeedCheck } from "./_lib/pagespeed.js";
import { runPharmacySeoAudit } from "./_lib/seoAuditEngine.js";
import { checkPharmacySubscriptionLimit } from "./_lib/subscriptionGuard.js";
import {
  isValidCustomCanonicalUrl,
  pharmacySeoSettingsSchema,
  seoPageConfigSchema,
  validateStructuredDataObject,
} from "../src/lib/seoValidation.js";
import type {
  Domain,
  Pharmacy,
  SeoIntegration,
  WebsitePage,
  WebsiteSettings,
} from "../src/types/database.js";

const UUID_SCHEMA = z.string().uuid("Select a valid pharmacy.");
const AUDIT_COOLDOWN_MS = 15 * 1000;
const AUDIT_STALE_RUNNING_MS = 30 * 1000;
const PAGESPEED_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const PAGESPEED_COOLDOWN_MS = 120 * 1000; // 2 minutes

async function writeAnalyticsAuditLog(
  admin: SupabaseClient,
  params: {
    pharmacyId: string;
    actorUserId: string;
    actorRole: string;
    action: string;
    resourceType: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
  }
) {
  await admin.from("audit_logs").insert({
    pharmacy_id: params.pharmacyId,
    actor_user_id: params.actorUserId,
    actor_role: params.actorRole,
    action: params.action,
    resource_type: params.resourceType,
    resource_id: params.resourceId ?? params.pharmacyId,
    metadata: params.metadata ?? {},
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  let admin: SupabaseClient;
  try {
    admin = createServiceClient();
  } catch (err) {
    return res.status(503).json({
      error: err instanceof Error ? err.message : "Server backend not configured.",
    });
  }

  const actorOrErr = await authenticateRequest(req, admin);
  if ("status" in actorOrErr) {
    return res.status(actorOrErr.status).json({ error: actorOrErr.message });
  }
  const actor = actorOrErr;
  const pagespeedKeyConfigured = Boolean((process.env.PAGESPEED_INSIGHTS_API_KEY ?? "").trim());

  if (req.method === "GET") {
    const action = typeof req.query.action === "string" ? req.query.action : "owner_dashboard";

    if (action === "master_overview") {
      if (actor.role !== "super_admin") {
        return res.status(403).json({ error: "Forbidden: Master Admin role required." });
      }

      const [
        pharmRes,
        orgsRes,
        domainsRes,
        settingsRes,
        pagesRes,
        gscRes,
        gbpRes,
        auditsRes,
        psiRes,
      ] = await Promise.all([
        admin
          .from("pharmacies")
          .select("id, pharmacy_code, pharmacy_name, pharmacy_type, slug, organization_id, organization_name, website_status, account_status")
          .is("archived_at", null)
          .order("pharmacy_name", { ascending: true }),
        admin
          .from("organizations")
          .select("id, name")
          .is("archived_at", null)
          .order("name", { ascending: true }),
        admin
          .from("domains")
          .select("pharmacy_id, hostname, status, ssl_status, is_primary, verified_at, last_error")
          .eq("is_primary", true)
          .is("archived_at", null)
          .neq("status", "removed"),
        admin
          .from("website_settings")
          .select("pharmacy_id, publication_status, seo_config, last_published_at, updated_at"),
        admin
          .from("website_pages")
          .select("pharmacy_id, publication_status, seo_title, meta_description"),
        admin
          .from("seo_integrations")
          .select("pharmacy_id, status, property_url, ownership_verified, sitemap_status, last_error, last_synced_at")
          .eq("provider", "google_search_console"),
        admin
          .from("google_business_connections")
          .select("pharmacy_id, status, location_title, api_access_state, last_error, last_synced_at"),
        admin
          .from("seo_audit_runs")
          .select("pharmacy_id, status, score, critical_count, warning_count, info_count, passed_count, completed_at, created_at")
          .order("created_at", { ascending: false }),
        admin
          .from("pagespeed_snapshots")
          .select("pharmacy_id, strategy, performance_score, seo_score, api_status, error_message, fetched_at")
          .order("fetched_at", { ascending: false }),
      ]);

      if (pharmRes.error) {
        return res.status(500).json({ error: pharmRes.error.message });
      }

      const pharmacies = (pharmRes.data ?? []) as Array<{
        id: string;
        pharmacy_code: string;
        pharmacy_name: string;
        pharmacy_type: string;
        slug: string;
        organization_id: string | null;
        organization_name: string;
        website_status: string;
        account_status: string;
      }>;

      const latestAuditByPharmacy = new Map<
        string,
        {
          status: string;
          score: number | null;
          critical_count: number;
          warning_count: number;
          completed_at: string | null;
          created_at: string;
        }
      >();
      for (const audit of (auditsRes.data ?? []) as Array<{
        pharmacy_id: string;
        status: string;
        score: number | null;
        critical_count: number;
        warning_count: number;
        completed_at: string | null;
        created_at: string;
      }>) {
        if (!latestAuditByPharmacy.has(audit.pharmacy_id)) {
          latestAuditByPharmacy.set(audit.pharmacy_id, audit);
        }
      }

      const psiByPharmacy = new Map<
        string,
        { mobile?: number | null; desktop?: number | null; lastCheckedAt: string | null; hasError: boolean }
      >();
      for (const snap of (psiRes.data ?? []) as Array<{
        pharmacy_id: string;
        strategy: string;
        performance_score: number | null;
        api_status: string;
        fetched_at: string;
      }>) {
        const current = psiByPharmacy.get(snap.pharmacy_id) ?? {
          mobile: null,
          desktop: null,
          lastCheckedAt: null,
          hasError: false,
        };
        if (snap.strategy === "mobile" && current.mobile === null) {
          current.mobile = snap.performance_score;
        }
        if (snap.strategy === "desktop" && current.desktop === null) {
          current.desktop = snap.performance_score;
        }
        if (!current.lastCheckedAt) {
          current.lastCheckedAt = snap.fetched_at;
        }
        if (snap.api_status !== "ok") {
          current.hasError = true;
        }
        psiByPharmacy.set(snap.pharmacy_id, current);
      }

      const domainByPharm = new Map(
        ((domainsRes.data ?? []) as Array<{
          pharmacy_id: string;
          hostname: string;
          status: string;
          ssl_status: string;
          last_error: string | null;
        }>).map((d) => [d.pharmacy_id, d])
      );
      const settingsByPharm = new Map(
        ((settingsRes.data ?? []) as Array<{
          pharmacy_id: string;
          publication_status: string;
          seo_config: Record<string, unknown> | null;
          last_published_at: string | null;
        }>).map((s) => [s.pharmacy_id, s])
      );
      const gscByPharm = new Map(
        ((gscRes.data ?? []) as Array<{
          pharmacy_id: string;
          status: string;
          property_url: string | null;
          sitemap_status: string;
          last_error: string | null;
          last_synced_at: string | null;
        }>).map((g) => [g.pharmacy_id, g])
      );
      const gbpByPharm = new Map(
        ((gbpRes.data ?? []) as Array<{
          pharmacy_id: string;
          status: string;
          location_title: string | null;
          api_access_state: string;
          last_error: string | null;
          last_synced_at: string | null;
        }>).map((g) => [g.pharmacy_id, g])
      );

      const pageSeoCountByPharm = new Map<string, { total: number; configured: number }>();
      for (const page of (pagesRes.data ?? []) as Array<{
        pharmacy_id: string;
        seo_title: string | null;
        meta_description: string | null;
      }>) {
        const entry = pageSeoCountByPharm.get(page.pharmacy_id) ?? { total: 0, configured: 0 };
        entry.total += 1;
        if (page.seo_title && page.meta_description) {
          entry.configured += 1;
        }
        pageSeoCountByPharm.set(page.pharmacy_id, entry);
      }

      const rows = pharmacies.map((pharmacy) => {
        const domain = domainByPharm.get(pharmacy.id) ?? null;
        const settings = settingsByPharm.get(pharmacy.id) ?? null;
        const gsc = gscByPharm.get(pharmacy.id) ?? null;
        const gbp = gbpByPharm.get(pharmacy.id) ?? null;
        const audit = latestAuditByPharmacy.get(pharmacy.id) ?? null;
        const psi = psiByPharmacy.get(pharmacy.id) ?? null;
        const pageSeo = pageSeoCountByPharm.get(pharmacy.id) ?? { total: 0, configured: 0 };
        const hasTechnicalErrors = Boolean(
          domain?.last_error ||
            gsc?.last_error ||
            (gsc && (gsc.status === "error" || gsc.status === "expired" || gsc.status === "revoked")) ||
            gbp?.last_error ||
            psi?.hasError ||
            (audit && audit.critical_count > 0)
        );

        return {
          pharmacy,
          primaryDomain: domain,
          websitePublicationStatus: settings?.publication_status ?? "draft",
          seoConfigured: pageSeo.configured > 0 || Boolean(settings?.seo_config),
          pagesWithSeo: pageSeo.configured,
          totalPages: pageSeo.total,
          gsc,
          gbp,
          latestAudit: audit,
          pagespeed: psi,
          hasTechnicalErrors,
        };
      });

      const summary = {
        totalActiveWebsites: rows.filter(
          (r) =>
            r.pharmacy.website_status === "active" &&
            r.websitePublicationStatus === "published"
        ).length,
        websitesWithSeoConfig: rows.filter((r) => r.pagesWithSeo > 0).length,
        websitesWithSearchConsole: rows.filter((r) => r.gsc?.status === "connected").length,
        websitesWithGbp: rows.filter((r) => r.gbp?.status === "connected").length,
        totalAuditIssues: rows.reduce(
          (sum, r) =>
            sum + (r.latestAudit ? r.latestAudit.critical_count + r.latestAudit.warning_count : 0),
          0
        ),
        websitesWithTechnicalErrors: rows.filter((r) => r.hasTechnicalErrors).length,
        pagespeedChecksCompleted: psiByPharmacy.size,
      };

      return res.status(200).json({
        pagespeedKeyConfigured,
        organizations: orgsRes.data ?? [],
        summary,
        rows,
      });
    }

    // Owner / Authorized pharmacy analytics dashboard bundle
    const pharmacyId = typeof req.query.pharmacyId === "string" ? req.query.pharmacyId : "";
    const parsedId = UUID_SCHEMA.safeParse(pharmacyId);
    if (!parsedId.success) {
      return res.status(400).json({ error: parsedId.error.issues[0]?.message ?? "Invalid pharmacyId." });
    }

    const allowed = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
    if (!allowed) {
      return res
        .status(403)
        .json({ error: "Forbidden: cannot access SEO & analytics for this pharmacy." });
    }

    const [
      pharmRes,
      domainBundle,
      settingsRes,
      pagesRes,
      gscRes,
      gbpRes,
      auditsRes,
      psiRes,
      gscSnapsRes,
    ] = await Promise.all([
      admin
        .from("pharmacies")
        .select("*")
        .eq("id", pharmacyId)
        .maybeSingle(),
      getPharmacyVerifiedDomains(admin, pharmacyId),
      admin
        .from("website_settings")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .maybeSingle(),
      admin
        .from("website_pages")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("is_home", { ascending: false })
        .order("slug", { ascending: true }),
      admin
        .from("seo_integrations")
        .select(
          "id, pharmacy_id, provider, google_account_email, property_url, property_type, permission_level, ownership_verified, sitemap_url, sitemap_status, last_sitemap_submitted_at, last_sitemap_error, status, last_error, last_synced_at"
        )
        .eq("pharmacy_id", pharmacyId)
        .eq("provider", "google_search_console")
        .maybeSingle(),
      admin
        .from("google_business_connections")
        .select(
          "id, pharmacy_id, google_account_email, location_resource_name, location_title, verification_state, configured_website_url, api_access_state, status, last_error, last_synced_at"
        )
        .eq("pharmacy_id", pharmacyId)
        .maybeSingle(),
      admin
        .from("seo_audit_runs")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("created_at", { ascending: false })
        .limit(10),
      admin
        .from("pagespeed_snapshots")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("fetched_at", { ascending: false }),
      admin
        .from("search_console_analytics_snapshots")
        .select("dimension_key, totals, rows, start_date, end_date, search_type, fetched_at")
        .eq("pharmacy_id", pharmacyId)
        .order("fetched_at", { ascending: false })
        .limit(14),
    ]);

    if (!pharmRes.data) {
      return res.status(404).json({ error: "Pharmacy not found." });
    }

    const audits = auditsRes.data ?? [];
    return res.status(200).json({
      pagespeedKeyConfigured,
      pharmacy: pharmRes.data,
      domains: domainBundle.allDomains,
      allowedHostnames: domainBundle.allowedHostnames,
      primaryDomain: domainBundle.primaryDomain,
      websiteSettings: settingsRes.data ?? null,
      pages: pagesRes.data ?? [],
      seoIntegration: gscRes.data ?? null,
      gbpConnection: gbpRes.data ?? null,
      latestAudit: audits[0] ?? null,
      auditHistory: audits,
      pageSpeedSnapshots: psiRes.data ?? [],
      gscSnapshots: gscSnapsRes.data ?? [],
    });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "";
  const pharmacyId = typeof body.pharmacyId === "string" ? body.pharmacyId : "";

  const parsedId = UUID_SCHEMA.safeParse(pharmacyId);
  if (!parsedId.success) {
    return res.status(400).json({ error: parsedId.error.issues[0]?.message ?? "Invalid pharmacyId." });
  }

  const allowed = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
  if (!allowed) {
    return res
      .status(403)
      .json({ error: "Forbidden: cannot manage SEO or analytics for this pharmacy." });
  }

  // Action 1: Save pharmacy-level technical SEO configuration
  if (action === "save_seo_settings") {
    const parsed = pharmacySeoSettingsSchema.safeParse(body.seoConfig);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid SEO configuration settings.",
      });
    }

    const { data: existingSettings } = await admin
      .from("website_settings")
      .select("id, seo_config")
      .eq("pharmacy_id", pharmacyId)
      .maybeSingle();

    if (!existingSettings) {
      return res.status(404).json({
        error: "Website settings have not been initialized for this pharmacy yet.",
      });
    }

    const prevLastAuditAt =
      (existingSettings.seo_config as { lastAuditAt?: string | null } | null)?.lastAuditAt ?? null;
    const nextConfig = {
      ...parsed.data,
      lastAuditAt: prevLastAuditAt,
    };

    const { data: updated, error: updateErr } = await admin
      .from("website_settings")
      .update({ seo_config: nextConfig })
      .eq("id", existingSettings.id)
      .select("*")
      .single();

    if (updateErr) {
      return res.status(500).json({ error: updateErr.message });
    }

    await writeAnalyticsAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "seo.settings_updated",
      resourceType: "website_settings",
      resourceId: existingSettings.id,
      metadata: { sitemapEnabled: nextConfig.sitemapEnabled, schemaType: nextConfig.schemaType },
    });

    return res.status(200).json({ websiteSettings: updated });
  }

  // Action 2: Save per-page SEO metadata, canonical URL, Open Graph, image alt text, & JSON-LD
  if (action === "save_page_seo") {
    const parsed = seoPageConfigSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid page SEO metadata.",
      });
    }

    const input = parsed.data;
    const { data: page } = await admin
      .from("website_pages")
      .select("id, pharmacy_id, slug, draft_sections")
      .eq("id", input.pageId)
      .eq("pharmacy_id", pharmacyId)
      .maybeSingle();

    if (!page) {
      return res.status(404).json({
        error: "Target website page not found for this pharmacy.",
      });
    }

    const domainBundle = await getPharmacyVerifiedDomains(admin, pharmacyId);
    let normalizedCanonical: string | null = null;
    if (input.canonical_url && input.canonical_url.trim()) {
      const canonicalCheck = isValidCustomCanonicalUrl(
        input.canonical_url,
        domainBundle.allowedHostnames
      );
      if (!canonicalCheck.valid) {
        return res.status(400).json({ error: canonicalCheck.reason });
      }
      normalizedCanonical = canonicalCheck.normalized ?? null;
    }

    const jsonLdCheck = validateStructuredDataObject(input.structured_data);
    if (!jsonLdCheck.valid) {
      return res.status(400).json({ error: jsonLdCheck.reason });
    }

    // Sync section-level imageAlt values alongside page-level image_alt_texts map
    const sections = Array.isArray(page.draft_sections)
      ? (page.draft_sections as Array<{
          id: string;
          content?: Record<string, unknown>;
        }>).map((sec) => {
          const altOverride = input.image_alt_texts[sec.id];
          if (altOverride !== undefined && sec.content) {
            return {
              ...sec,
              content: {
                ...sec.content,
                imageAlt: altOverride,
              },
            };
          }
          return sec;
        })
      : page.draft_sections;

    const { data: updatedPage, error: pageErr } = await admin
      .from("website_pages")
      .update({
        seo_title: input.seo_title || null,
        meta_description: input.meta_description || null,
        canonical_url: normalizedCanonical,
        og_title: input.og_title || null,
        og_description: input.og_description || null,
        og_image_url: input.og_image_url || null,
        robots_directive: input.robots_directive,
        include_in_sitemap: input.include_in_sitemap,
        image_alt_texts: input.image_alt_texts,
        structured_data: jsonLdCheck.sanitized,
        draft_sections: sections,
      })
      .eq("id", page.id)
      .select("*")
      .single();

    if (pageErr) {
      return res.status(500).json({ error: pageErr.message });
    }

    await writeAnalyticsAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "seo.page_config_updated",
      resourceType: "website_page",
      resourceId: page.id,
      metadata: {
        slug: page.slug,
        robots_directive: input.robots_directive,
        include_in_sitemap: input.include_in_sitemap,
      },
    });

    return res.status(200).json({ page: updatedPage });
  }

  // Action 3: Run deterministic per-pharmacy SEO Audit Engine
  if (action === "run_seo_audit") {
    const subCheck = await checkPharmacySubscriptionLimit(admin, pharmacyId, {
      feature: "seoAuditEngine",
    });
    if (!subCheck.allowed) {
      return res.status(subCheck.statusCode ?? 403).json({ error: subCheck.reason });
    }
    const { data: recentAudit } = await admin
      .from("seo_audit_runs")
      .select("id, status, started_at, completed_at")
      .eq("pharmacy_id", pharmacyId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nowMs = Date.now();
    if (recentAudit) {
      if (recentAudit.status === "running") {
        const startedMs = Date.parse(recentAudit.started_at);
        if (Number.isFinite(startedMs) && nowMs - startedMs < AUDIT_STALE_RUNNING_MS) {
          return res.status(409).json({
            error: "An SEO audit is already running for this pharmacy.",
          });
        }
      }
      if (recentAudit.completed_at) {
        const doneMs = Date.parse(recentAudit.completed_at);
        if (Number.isFinite(doneMs) && nowMs - doneMs < AUDIT_COOLDOWN_MS) {
          return res.status(429).json({
            error: "Wait at least 15 seconds between consecutive SEO audit runs.",
          });
        }
      }
    }

    const [pharmRes, domainsRes, settingsRes, pagesRes, gscRes] = await Promise.all([
      admin.from("pharmacies").select("*").eq("id", pharmacyId).maybeSingle(),
      admin
        .from("domains")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .is("archived_at", null)
        .neq("status", "removed"),
      admin.from("website_settings").select("*").eq("pharmacy_id", pharmacyId).maybeSingle(),
      admin.from("website_pages").select("*").eq("pharmacy_id", pharmacyId),
      admin
        .from("seo_integrations")
        .select("status, ownership_verified, sitemap_status, property_url")
        .eq("pharmacy_id", pharmacyId)
        .eq("provider", "google_search_console")
        .maybeSingle(),
    ]);

    if (!pharmRes.data) {
      return res.status(404).json({ error: "Pharmacy not found." });
    }

    const auditPayload = runPharmacySeoAudit({
      pharmacy: pharmRes.data as Pharmacy,
      domains: (domainsRes.data ?? []) as Domain[],
      settings: (settingsRes.data as WebsiteSettings | null) ?? null,
      pages: (pagesRes.data ?? []) as WebsitePage[],
      seoIntegration: (gscRes.data as SeoIntegration | null) ?? null,
    });

    const completedAt = new Date().toISOString();
    const { data: savedRun, error: insertErr } = await admin
      .from("seo_audit_runs")
      .insert({
        pharmacy_id: pharmacyId,
        triggered_by: actor.userId,
        status: "completed",
        score: auditPayload.score,
        critical_count: auditPayload.criticalCount,
        warning_count: auditPayload.warningCount,
        info_count: auditPayload.infoCount,
        passed_count: auditPayload.passedCount,
        pages_checked: auditPayload.pagesChecked,
        issues: auditPayload.issues,
        summary: auditPayload.summary,
        completed_at: completedAt,
      })
      .select("*")
      .single();

    if (insertErr) {
      return res.status(500).json({ error: insertErr.message });
    }

    if (settingsRes.data) {
      const currentSeoCfg =
        (settingsRes.data.seo_config as Record<string, unknown> | null) ?? {};
      await admin
        .from("website_settings")
        .update({ seo_config: { ...currentSeoCfg, lastAuditAt: completedAt } })
        .eq("pharmacy_id", pharmacyId);
    }

    await writeAnalyticsAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "seo.audit_completed",
      resourceType: "seo_audit_run",
      resourceId: savedRun.id,
      metadata: {
        score: auditPayload.score,
        criticalCount: auditPayload.criticalCount,
        warningCount: auditPayload.warningCount,
      },
    });

    return res.status(200).json({ auditRun: savedRun });
  }

  // Action 4: Run Google PageSpeed Insights v5 check for active verified primary domain
  if (action === "run_pagespeed") {
    const subCheck = await checkPharmacySubscriptionLimit(admin, pharmacyId, {
      feature: "seoAuditEngine",
    });
    if (!subCheck.allowed) {
      return res.status(subCheck.statusCode ?? 403).json({ error: subCheck.reason });
    }
    const strategyInput = typeof body.strategy === "string" ? body.strategy : "mobile";
    const forceRefresh = Boolean(body.forceRefresh);
    if (!["mobile", "desktop", "both"].includes(strategyInput)) {
      return res.status(400).json({ error: "Strategy must be mobile, desktop, or both." });
    }

    const { data: pharmacy } = await admin
      .from("pharmacies")
      .select("id, website_status, archived_at")
      .eq("id", pharmacyId)
      .maybeSingle();

    if (!pharmacy || pharmacy.archived_at || pharmacy.website_status !== "active") {
      return res.status(400).json({
        error: "PageSpeed Insights requires an active published pharmacy website.",
      });
    }

    const { data: pubPages } = await admin
      .from("website_pages")
      .select("id")
      .eq("pharmacy_id", pharmacyId)
      .eq("publication_status", "published")
      .limit(1);

    if (!pubPages || pubPages.length === 0) {
      return res.status(400).json({
        error: "Publish at least one page before running PageSpeed Insights.",
      });
    }

    const domainBundle = await getPharmacyVerifiedDomains(admin, pharmacyId);
    if (!domainBundle.primaryDomain) {
      return res.status(400).json({
        error:
          "PageSpeed Insights requires a verified, active primary custom domain publicly reachable by Google.",
      });
    }

    const targetUrl = `https://${domainBundle.primaryDomain}/`;
    const strategies: Array<"mobile" | "desktop"> =
      strategyInput === "both"
        ? ["mobile", "desktop"]
        : [strategyInput as "mobile" | "desktop"];

    const { data: existingSnaps } = await admin
      .from("pagespeed_snapshots")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .eq("target_url", targetUrl);

    const cachedRows = (existingSnaps ?? []) as Array<{
      strategy: "mobile" | "desktop";
      fetched_at: string;
      expires_at: string;
      api_status: string;
    }>;

    const nowMs = Date.now();
    if (forceRefresh && cachedRows.length > 0) {
      const latestFetch = Math.max(...cachedRows.map((s) => Date.parse(s.fetched_at) || 0));
      if (nowMs - latestFetch < PAGESPEED_COOLDOWN_MS) {
        return res.status(429).json({
          error:
            "Please wait at least 2 minutes between manual PageSpeed refreshes to protect API quotas.",
        });
      }
    }

    const freshCached = cachedRows.filter(
      (s) =>
        strategies.includes(s.strategy) &&
        s.api_status === "ok" &&
        Date.parse(s.expires_at) > nowMs
    );

    if (!forceRefresh && freshCached.length === strategies.length) {
      return res.status(200).json({
        source: "cache",
        targetUrl,
        snapshots: existingSnaps,
      });
    }

    const results = await Promise.all(
      strategies.map(async (strategy) => ({
        strategy,
        result: await runGooglePageSpeedCheck(targetUrl, strategy),
      }))
    );

    const fetchedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + PAGESPEED_CACHE_TTL_MS).toISOString();

    for (const { strategy, result } of results) {
      await admin.from("pagespeed_snapshots").upsert(
        {
          pharmacy_id: pharmacyId,
          target_url: targetUrl,
          strategy,
          performance_score: result.performanceScore,
          accessibility_score: result.accessibilityScore,
          best_practices_score: result.bestPracticesScore,
          seo_score: result.seoScore,
          core_web_vitals: result.coreWebVitals,
          lighthouse_summary: result.lighthouseSummary,
          api_status: result.apiStatus,
          error_message: result.errorMessage,
          fetched_at: fetchedAt,
          expires_at: expiresAt,
        },
        { onConflict: "pharmacy_id,target_url,strategy" }
      );
    }

    const { data: updatedSnaps } = await admin
      .from("pagespeed_snapshots")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .order("fetched_at", { ascending: false });

    const anyRateLimit = results.find((r) => r.result.apiStatus === "rate_limited");
    if (anyRateLimit) {
      return res.status(429).json({
        error: anyRateLimit.result.errorMessage || "PageSpeed API rate limit exceeded.",
        snapshots: updatedSnaps ?? [],
      });
    }

    await writeAnalyticsAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "seo.pagespeed_checked",
      resourceType: "pagespeed_snapshot",
      resourceId: pharmacyId,
      metadata: {
        targetUrl,
        strategies,
        statuses: results.map((r) => ({ strategy: r.strategy, status: r.result.apiStatus })),
      },
    });

    return res.status(200).json({
      source: "live",
      targetUrl,
      snapshots: updatedSnaps ?? [],
    });
  }

  return res.status(400).json({ error: "Unsupported SEO & Analytics action." });
}
