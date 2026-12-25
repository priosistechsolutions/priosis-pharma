import React, { useCallback, useEffect, useState } from "react";
import { Palette, Upload } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canManagePharmacy } from "@/lib/rbac";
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
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<"logo" | "favicon" | null>(null);

  const loadBundle = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getWebsiteBuilderBundle(targetPharmacyId);
      setBundle(data);
      setForm(extractBrandingFromSettings(data.settings, data.pharmacy, "draft"));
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

  const canEdit = canManagePharmacy(
    profile,
    memberships,
    bundle.pharmacy.id,
    bundle.pharmacy.organization_id
  );

  const handleApplyPreset = (presetCode: string) => {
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
    kind: "logo" | "favicon",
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
            }
          : prev
      );
      toast.success(`${kind === "logo" ? "Logo" : "Favicon"} uploaded to public branding storage.`);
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
                  {DESIGN_PRESETS.map((preset) => (
                    <SelectItem key={preset.code} value={preset.code}>
                      {preset.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
