import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MessageCircle, Palette, Sparkles, Upload } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canManagePharmacy } from "@/lib/rbac";
import { getOwnerBillingBundle } from "@/services/billingService";
import type { EvaluatedMembershipEntitlements } from "@/lib/billingValidation";
import {
  extractBrandingFromSettings,
  getWebsiteBuilderBundle,
  saveDraftBranding,
  uploadBrandAsset,
  type WebsiteBuilderBundle,
} from "@/services/websiteService";
import { DESIGN_PRESETS, FONT_OPTIONS, getPresetByCode } from "@/modules/website-builder/presets";
import type { WebsiteBrandingConfig } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

export function BrandingEditorPage() {
  const { activePharmacyId, memberships, profile, userId } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<WebsiteBuilderBundle | null>(null);
  const [form, setForm] = useState<WebsiteBrandingConfig | null>(null);
  const [entitlements, setEntitlements] = useState<EvaluatedMembershipEntitlements | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<"logo" | "favicon" | "og_image" | null>(null);

  const loadBundle = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const [data, billingData] = await Promise.all([
        getWebsiteBuilderBundle(targetPharmacyId),
        getOwnerBillingBundle(targetPharmacyId).catch(() => null),
      ]);
      setBundle(data);
      setForm(extractBrandingFromSettings(data.settings, data.pharmacy, "draft"));
      setEntitlements(billingData?.entitlements ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load branding configuration.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId || !bundle || !form) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Pharmacy Branding"
          description="Customize logo, favicon, color palette, typography, and layout."
        />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadBundle()} />
        ) : (
          <EmptyState
            icon={Palette}
            title="No pharmacy selected"
            description="Select an assigned pharmacy to configure its website branding."
          />
        )}
      </div>
    );
  }

  const canEditRole = canManagePharmacy(
    profile,
    memberships,
    bundle.pharmacy.id,
    bundle.pharmacy.organization_id
  );
  const canEdit = canEditRole && (entitlements ? entitlements.canEditWebsite : true);
  const allowPremiumTemplates = entitlements ? entitlements.entitlements.premiumTemplates : true;
  const allowAdvancedCustomization = entitlements ? entitlements.entitlements.advancedCustomization : true;
  const allowAnimations = entitlements ? entitlements.entitlements.advancedAnimations : true;
  const allowBrandingRemoval = entitlements ? entitlements.entitlements.removePlatformBranding : true;

  const handleApplyPreset = (presetCode: string) => {
    if (!allowPremiumTemplates && presetCode !== "clinical-modern") {
      toast.info("Upgrade to PRIOSIS Premium Membership to unlock additional website templates.");
      return;
    }
    const preset = getPresetByCode(presetCode);
    setForm((prev) =>
      prev
        ? {
            ...prev,
            ...preset.brandingDefaults,
            designPreset: preset.code,
          }
        : prev
    );
  };

  const handleUploadAsset = async (
    kind: "logo" | "favicon" | "og_image",
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !canEdit) return;

    setUploadingKind(kind);
    try {
      const media = await uploadBrandAsset(bundle.pharmacy.id, kind, file, userId);
      setForm((prev) =>
        prev
          ? {
              ...prev,
              logoUrl: kind === "logo" ? media.public_url : prev.logoUrl,
              faviconUrl: kind === "favicon" ? media.public_url : prev.faviconUrl,
              ogImageUrl: kind === "og_image" ? media.public_url : prev.ogImageUrl,
            }
          : prev
      );
      toast.success(
        `${kind === "logo" ? "Logo" : kind === "favicon" ? "Favicon" : "Open Graph image"} uploaded to public branding storage.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Asset upload failed.");
    } finally {
      setUploadingKind(null);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEdit) return;
    setIsSaving(true);
    try {
      const updated = await saveDraftBranding(bundle.pharmacy.id, form);
      setBundle((prev) => (prev ? { ...prev, settings: updated } : prev));
      toast.success("Branding draft saved. Preview and publish when ready.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save branding draft.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pharmacy Branding Editor"
        description={`Independent visual identity for ${bundle.pharmacy.pharmacy_name} (saved as draft until published).`}
        actions={<StatusBadge status={bundle.settings.publication_status} />}
      />

      <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Design Preset &amp; Display Identity</CardTitle>
            <CardDescription>
              Choose a healthcare design preset and configure your pharmacy's public brand name.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="design-preset">Design Preset</Label>
              <Select
                value={form.designPreset}
                onValueChange={handleApplyPreset}
                disabled={!canEdit}
              >
                <SelectTrigger id="design-preset">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DESIGN_PRESETS.map((preset) => {
                    const locked = !allowPremiumTemplates && preset.code !== "clinical-modern";
                    return (
                      <SelectItem key={preset.code} value={preset.code} disabled={locked}>
                        {preset.name} {locked ? "(Premium)" : ""}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
              {!allowPremiumTemplates && (
                <p className="text-xs text-amber-700">
                  Trial accounts use Clinical Modern.{" "}
                  <Link to="/portal/billing" className="underline font-medium">
                    Upgrade to unlock all templates →
                  </Link>
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="brand-name">Public Business Name *</Label>
              <Input
                id="brand-name"
                value={form.businessName}
                onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                disabled={!canEdit}
                required
              />
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="brand-tagline">Header Tagline</Label>
              <Input
                id="brand-tagline"
                value={form.tagline}
                onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                disabled={!canEdit}
                placeholder="Trusted Community Healthcare Pharmacy"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Logo &amp; Favicon Assets</CardTitle>
            <CardDescription>
              Allowed: PNG, JPG, WEBP, SVG, ICO up to 5 MB. Stored strictly under tenant path in{" "}
              <code className="font-mono">public-brand-assets</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6 sm:grid-cols-2">
            <div className="space-y-3">
              <Label htmlFor="logo-url">Logo URL</Label>
              <Input
                id="logo-url"
                value={form.logoUrl ?? ""}
                onChange={(e) => setForm({ ...form, logoUrl: e.target.value || null })}
                placeholder="https://..."
                disabled={!canEdit}
              />
              {canEdit ? (
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-white px-3 py-2 text-xs font-medium hover:bg-muted/50">
                  <Upload className="h-3.5 w-3.5 text-teal-600" />
                  <span>{uploadingKind === "logo" ? "Uploading Logo..." : "Upload Logo Image"}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    className="sr-only"
                    onChange={(e) => void handleUploadAsset("logo", e)}
                    disabled={uploadingKind !== null}
                  />
                </label>
              ) : null}
            </div>

            <div className="space-y-3">
              <Label htmlFor="favicon-url">Favicon URL</Label>
              <Input
                id="favicon-url"
                value={form.faviconUrl ?? ""}
                onChange={(e) => setForm({ ...form, faviconUrl: e.target.value || null })}
                placeholder="https://..."
                disabled={!canEdit}
              />
              {canEdit ? (
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-white px-3 py-2 text-xs font-medium hover:bg-muted/50">
                  <Upload className="h-3.5 w-3.5 text-teal-600" />
                  <span>
                    {uploadingKind === "favicon" ? "Uploading Favicon..." : "Upload Favicon"}
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/x-icon,image/vnd.microsoft.icon,image/svg+xml"
                    className="sr-only"
                    onChange={(e) => void handleUploadAsset("favicon", e)}
                    disabled={uploadingKind !== null}
                  />
                </label>
              ) : null}
            </div>

            <div className="space-y-3 sm:col-span-2 border-t pt-4">
              <Label htmlFor="pharmacy-og-url">Pharmacy Social Sharing / Open Graph Image URL (1200×630)</Label>
              <Input
                id="pharmacy-og-url"
                value={form.ogImageUrl ?? ""}
                onChange={(e) => setForm({ ...form, ogImageUrl: e.target.value || null })}
                placeholder="https://... (defaults to pharmacy logo if omitted)"
                disabled={!canEdit}
              />
              {canEdit ? (
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-white px-3 py-2 text-xs font-medium hover:bg-muted/50">
                  <Upload className="h-3.5 w-3.5 text-teal-600" />
                  <span>
                    {uploadingKind === "og_image" ? "Uploading Social Image..." : "Upload Social OG Image"}
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => void handleUploadAsset("og_image", e)}
                    disabled={uploadingKind !== null}
                  />
                </label>
              ) : null}
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="pharmacy-opening-hours">Public Opening Hours (Optional Structured Summary)</Label>
              <Input
                id="pharmacy-opening-hours"
                value={form.openingHours ?? ""}
                onChange={(e) => setForm({ ...form, openingHours: e.target.value })}
                placeholder="e.g. Mo-Sa 09:00-21:00"
                disabled={!canEdit}
              />
            </div>

            <div className="grid gap-3 sm:col-span-2 sm:grid-cols-3 border-t pt-4">
              {(
                [
                  ["instagram", "Instagram URL"],
                  ["facebook", "Facebook URL"],
                  ["linkedin", "LinkedIn URL"],
                  ["x", "X / Twitter URL"],
                  ["youtube", "YouTube URL"],
                  ["website", "Additional Public Profile URL"],
                ] as const
              ).map(([socKey, socLabel]) => (
                <div key={socKey} className="space-y-1">
                  <Label htmlFor={`pharm-soc-${socKey}`} className="text-xs">
                    {socLabel}
                  </Label>
                  <Input
                    id={`pharm-soc-${socKey}`}
                    value={form.socialLinks?.[socKey] ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        socialLinks: {
                          ...(form.socialLinks ?? {}),
                          [socKey]: e.target.value,
                        },
                      })
                    }
                    placeholder="https://..."
                    disabled={!canEdit}
                  />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Color System &amp; Typography</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(
              [
                ["primaryColor", "Primary Color"],
                ["secondaryColor", "Secondary Color"],
                ["accentColor", "Accent Color"],
                ["backgroundColor", "Background Color"],
                ["textColor", "Text Color"],
              ] as const
            ).map(([field, label]) => (
              <div key={field} className="space-y-2">
                <Label htmlFor={`color-${field}`}>{label}</Label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={`${label} picker`}
                    value={form[field]}
                    onChange={(e) => setForm({ ...form, [field]: e.target.value })}
                    disabled={!canEdit}
                    className="h-10 w-12 cursor-pointer rounded border border-border p-1"
                  />
                  <Input
                    id={`color-${field}`}
                    value={form[field]}
                    onChange={(e) => setForm({ ...form, [field]: e.target.value })}
                    disabled={!canEdit}
                    maxLength={7}
                  />
                </div>
              </div>
            ))}

            <div className="space-y-2">
              <Label htmlFor="heading-font">Heading Typography</Label>
              <Select
                value={form.headingFont}
                onValueChange={(v) => setForm({ ...form, headingFont: v })}
                disabled={!canEdit}
              >
                <SelectTrigger id="heading-font">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FONT_OPTIONS.map((font) => (
                    <SelectItem key={font} value={font}>
                      {font}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="body-font">Body Typography</Label>
              <Select
                value={form.bodyFont}
                onValueChange={(v) => setForm({ ...form, bodyFont: v })}
                disabled={!canEdit}
              >
                <SelectTrigger id="body-font">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FONT_OPTIONS.map((font) => (
                    <SelectItem key={font} value={font}>
                      {font}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Header, Footer &amp; Layout Preferences</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="header-style">Header Style</Label>
              <Select
                value={form.headerStyle}
                onValueChange={(v) =>
                  setForm({ ...form, headerStyle: v as WebsiteBrandingConfig["headerStyle"] })
                }
                disabled={!canEdit}
              >
                <SelectTrigger id="header-style">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Standard Horizontal</SelectItem>
                  <SelectItem value="centered">Centered Header</SelectItem>
                  <SelectItem value="minimal">Minimal Compact</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="footer-style">Footer Style</Label>
              <Select
                value={form.footerStyle}
                onValueChange={(v) =>
                  setForm({ ...form, footerStyle: v as WebsiteBrandingConfig["footerStyle"] })
                }
                disabled={!canEdit}
              >
                <SelectTrigger id="footer-style">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="detailed">Detailed with Disclosures</SelectItem>
                  <SelectItem value="compact">Compact Single-Row</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="button-style">Button Style</Label>
              <Select
                value={form.buttonStyle}
                onValueChange={(v) =>
                  setForm({ ...form, buttonStyle: v as WebsiteBrandingConfig["buttonStyle"] })
                }
                disabled={!canEdit}
              >
                <SelectTrigger id="button-style">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="rounded">Rounded</SelectItem>
                  <SelectItem value="pill">Pill</SelectItem>
                  <SelectItem value="sharp">Sharp</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="layout-density">Layout Spacing</Label>
              <Select
                value={form.layoutDensity}
                onValueChange={(v) =>
                  setForm({ ...form, layoutDensity: v as WebsiteBrandingConfig["layoutDensity"] })
                }
                disabled={!canEdit}
              >
                <SelectTrigger id="layout-density">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="comfortable">Comfortable</SelectItem>
                  <SelectItem value="compact">Compact</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="cta-label">Primary CTA Label</Label>
              <Input
                id="cta-label"
                value={form.ctaLabel}
                onChange={(e) => setForm({ ...form, ctaLabel: e.target.value })}
                disabled={!canEdit}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="copyright-text">Footer Copyright Notice</Label>
              <Input
                id="copyright-text"
                value={form.copyrightText}
                onChange={(e) => setForm({ ...form, copyrightText: e.target.value })}
                disabled={!canEdit}
              />
            </div>

            <div className="flex items-center justify-between rounded-md border p-3 sm:col-span-2">
              <Label htmlFor="show-header-phone" className="text-sm">
                Show Public Phone Number in Header
              </Label>
              <Switch
                id="show-header-phone"
                checked={form.showContactInHeader}
                onCheckedChange={(checked) => setForm({ ...form, showContactInHeader: checked })}
                disabled={!canEdit}
              />
            </div>
          </CardContent>
        </Card>

        {/* Pharmacy-Specific WhatsApp, Animations & Branding Removal (Website Builder 2.0) */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <MessageCircle className="h-4 w-4 text-emerald-600" />
                  Pharmacy WhatsApp Integration &amp; Motion Preferences
                </CardTitle>
                <CardDescription>
                  Visitors message your pharmacy&apos;s own WhatsApp number directly (completely separate from PRIOSIS platform numbers).
                </CardDescription>
              </div>
              {(!allowAnimations || !allowAdvancedCustomization) && (
                <Link
                  to="/portal/billing"
                  className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-900"
                >
                  <Sparkles className="h-3 w-3" />
                  Premium Controls
                </Link>
              )}
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-md border p-3 sm:col-span-2">
              <div>
                <Label htmlFor="show-wa-cta" className="text-sm">
                  Show Pharmacy WhatsApp Chat Button on Public Website
                </Label>
                <p className="text-xs text-muted-foreground">
                  Displays a floating WhatsApp inquiry button pointing strictly to your pharmacy WhatsApp below.
                </p>
              </div>
              <Switch
                id="show-wa-cta"
                checked={Boolean(form.showWhatsappCta)}
                onCheckedChange={(checked) => setForm({ ...form, showWhatsappCta: checked })}
                disabled={!canEdit}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="pharmacy-wa-number">Pharmacy WhatsApp Number (E.164)</Label>
              <Input
                id="pharmacy-wa-number"
                placeholder="+919820012345"
                value={form.whatsappNumber ?? ""}
                onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value })}
                disabled={!canEdit}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="pharmacy-wa-prefill">Pre-filled Visitor Greeting</Label>
              <Input
                id="pharmacy-wa-prefill"
                placeholder="Hello, I would like to enquire about medicine availability..."
                value={form.whatsappPrefillText ?? ""}
                onChange={(e) => setForm({ ...form, whatsappPrefillText: e.target.value })}
                disabled={!canEdit}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="animation-preset">Section Animation Style</Label>
              <Select
                value={form.animationPreset ?? "subtle"}
                onValueChange={(v) =>
                  setForm({
                    ...form,
                    animationPreset: v as "none" | "subtle" | "elevated",
                  })
                }
                disabled={!canEdit || !allowAnimations}
              >
                <SelectTrigger id="animation-preset">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None (Static)</SelectItem>
                  <SelectItem value="subtle">Subtle Medical Fade</SelectItem>
                  <SelectItem value="elevated">Elevated Interactive Motion</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between rounded-md border p-3">
              <div>
                <Label htmlFor="remove-platform-credit" className="text-sm">
                  White-Label Footer Mode (Premium)
                </Label>
                <p className="text-xs text-muted-foreground">
                  Excludes any optional platform attribution footer note.
                </p>
              </div>
              <Switch
                id="remove-platform-credit"
                checked={Boolean(form.removePlatformBranding)}
                onCheckedChange={(checked) =>
                  setForm({ ...form, removePlatformBranding: checked })
                }
                disabled={!canEdit || !allowBrandingRemoval}
              />
            </div>
          </CardContent>
        </Card>

        {canEdit ? (
          <div className="flex justify-end">
            <Button type="submit" variant="teal" disabled={isSaving}>
              {isSaving ? "Saving Branding Draft..." : "Save Branding Draft"}
            </Button>
          </div>
        ) : null}
      </form>
    </div>
  );
}
