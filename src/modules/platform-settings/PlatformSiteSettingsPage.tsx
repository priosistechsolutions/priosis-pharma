import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Save, Send, Plus, Trash2, RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { PageHeader } from "@/components/common/StatCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  fetchPlatformDraft,
  savePlatformDraft,
  publishPlatformSettings,
  uploadPlatformBrandAsset,
} from "./platformSiteService";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "./defaultConfig";
import type { PlatformSiteConfig } from "./types";

export function PlatformSiteSettingsPage() {
  const { userId } = useAuth();
  const [config, setConfig] = useState<PlatformSiteConfig>(
    DEFAULT_PLATFORM_SITE_CONFIG
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const record = await fetchPlatformDraft();
      if (record) {
        setConfig(record.draft_config);
        setPublishedAt(record.published_at);
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to load platform settings."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const updateBrand = (key: keyof PlatformSiteConfig["brand"], value: string) => {
    setConfig((current) => ({
      ...current,
      brand: { ...current.brand, [key]: value },
    }));
  };

  const updateSeo = (key: keyof PlatformSiteConfig["seo"], value: string) => {
    setConfig((current) => ({
      ...current,
      seo: { ...current.seo, [key]: value },
    }));
  };

  const updateHero = (
    key: keyof PlatformSiteConfig["hero"],
    value: string
  ) => {
    setConfig((current) => ({
      ...current,
      hero: { ...current.hero, [key]: value },
    }));
  };

  const updateFeature = (
    id: string,
    key: "icon" | "title" | "description",
    value: string
  ) => {
    setConfig((current) => ({
      ...current,
      features: current.features.map((item) =>
        item.id === id ? { ...item, [key]: value } : item
      ),
    }));
  };

  const updateSection = (
    id: string,
    key: "eyebrow" | "title" | "paragraphs",
    value: string
  ) => {
    setConfig((current) => ({
      ...current,
      sections: current.sections.map((item) =>
        item.id === id
          ? {
              ...item,
              [key]: key === "paragraphs" ? value.split("\n") : value,
            }
          : item
      ),
    }));
  };

  const handleUpload = async (
    event: React.ChangeEvent<HTMLInputElement>,
    assetKind: "logo" | "favicon" | "og_image"
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!userId) {
      toast.error("Authenticated Super Admin session required.");
      event.target.value = "";
      return;
    }

    setUploading(assetKind);
    try {
      const url = await uploadPlatformBrandAsset(file, assetKind);

      if (assetKind === "logo") updateBrand("logoUrl", url);
      if (assetKind === "favicon") updateBrand("faviconUrl", url);
      if (assetKind === "og_image") updateSeo("ogImageUrl", url);

      toast.success("Image uploaded. Save the draft to keep this change.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Image upload failed.");
    } finally {
      setUploading(null);
      event.target.value = "";
    }
  };

  const validateBrandColors = () => {
    const isValidHex = (value: string) => /^#[0-9a-fA-F]{6}$/.test(value);

    if (
      !isValidHex(config.brand.primaryColor) ||
      !isValidHex(config.brand.secondaryColor)
    ) {
      toast.error("Invalid brand color. Use a valid 6-digit HEX color (example: #0B1F3A).");
      return false;
    }

    return true;
  };
  const handleSave = async () => {
    if (!userId) {
      toast.error("Authenticated Super Admin session required.");
      return;
    }

    if (!validateBrandColors()) return;

    setSaving(true);
    try {
      await savePlatformDraft(config, userId);
      toast.success("Platform settings draft saved.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save draft.");
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!userId) {
      toast.error("Authenticated Super Admin session required.");
      return;
    }

    if (!validateBrandColors()) return;

    const confirmed = window.confirm(
      "Publish these platform settings? The public homepage will show the new version."
    );
    if (!confirmed) return;

    setPublishing(true);
    try {
      const publishedTimestamp = await publishPlatformSettings(config, userId);
      setPublishedAt(publishedTimestamp);
      toast.success("Platform settings published successfully.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to publish settings.");
    } finally {
      setPublishing(false);
    }
  };

  const addFeature = () => {
    setConfig((current) => ({
      ...current,
      features: [
        ...current.features,
        {
          id: `feature-${Date.now()}`,
          icon: "shield",
          title: "New feature",
          description: "Add a feature description.",
        },
      ],
    }));
  };

  const addSection = () => {
    setConfig((current) => ({
      ...current,
      sections: [
        ...current.sections,
        {
          id: `section-${Date.now()}`,
          icon: "globe",
          eyebrow: "ABOUT",
          title: "New section",
          paragraphs: ["Add your content here."],
        },
      ],
    }));
  };

  if (loading) {
    return (
      <div className="flex min-h-64 items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
        <span className="ml-2 text-sm text-muted-foreground">
          Loading platform settings...
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Central Platform Settings"
        description="Manage PRIOSIS PHARMA central branding, homepage content and SEO. Pharmacy websites remain independent."
        actions={
          <>
            <Button variant="outline" onClick={() => void loadSettings()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Reload
            </Button>
            <Button onClick={() => void handleSave()} disabled={saving || publishing || !userId}>
              <Save className="mr-2 h-4 w-4" />
              {saving ? "Saving..." : "Save Draft"}
            </Button>
            <Button onClick={() => void handlePublish()} disabled={saving || publishing || !userId}>
              <Send className="mr-2 h-4 w-4" />
              {publishing ? "Publishing..." : "Publish"}
            </Button>
          </>
        }
      />

      <Card>
        <CardContent className="space-y-4 p-5">
          <div>
            <h2 className="text-lg font-semibold">Brand Identity</h2>
            <p className="text-sm text-muted-foreground">
              Central platform logo, favicon, name and brand colors.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Platform Name</Label>
              <Input value={config.brand.name} onChange={(e) => updateBrand("name", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Tagline</Label>
              <Input value={config.brand.tagline} onChange={(e) => updateBrand("tagline", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Primary Brand Color</Label>
              <div className="flex gap-2">
                <Input type="color" className="w-16 p-1" value={config.brand.primaryColor} onChange={(e) => updateBrand("primaryColor", e.target.value)} />
                <Input value={config.brand.primaryColor} onChange={(e) => updateBrand("primaryColor", e.target.value)} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Secondary Brand Color</Label>
              <div className="flex gap-2">
                <Input type="color" className="w-16 p-1" value={config.brand.secondaryColor} onChange={(e) => updateBrand("secondaryColor", e.target.value)} />
                <Input value={config.brand.secondaryColor} onChange={(e) => updateBrand("secondaryColor", e.target.value)} />
              </div>
            </div>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Platform Logo</Label>
              {config.brand.logoUrl && (
                <img src={config.brand.logoUrl} alt="Platform logo preview" className="h-16 max-w-48 rounded border bg-white p-2 object-contain" />
              )}
              <Input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" disabled={uploading !== null} onChange={(e) => void handleUpload(e, "logo")} />
              <p className="text-xs text-muted-foreground">{uploading === "logo" ? "Uploading logo..." : "PNG, JPG, WEBP or SVG. Maximum 5 MB."}</p>
            </div>
            <div className="space-y-2">
              <Label>Platform Favicon</Label>
              {config.brand.faviconUrl && (
                <img src={config.brand.faviconUrl} alt="Favicon preview" className="h-12 w-12 rounded border bg-white p-1 object-contain" />
              )}
              <Input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,image/vnd.microsoft.icon" disabled={uploading !== null} onChange={(e) => void handleUpload(e, "favicon")} />
              <p className="text-xs text-muted-foreground">{uploading === "favicon" ? "Uploading favicon..." : "ICO, PNG, SVG or WEBP. Maximum 5 MB."}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-5">
          <div>
            <h2 className="text-lg font-semibold">Homepage Hero</h2>
            <p className="text-sm text-muted-foreground">
              Main headline, description and call-to-action labels.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Badge Text</Label>
              <Input value={config.hero.badge} onChange={(e) => updateHero("badge", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Main Headline</Label>
              <Input value={config.hero.headline} onChange={(e) => updateHero("headline", e.target.value)} />
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>Hero Description</Label>
              <Textarea rows={4} value={config.hero.description} onChange={(e) => updateHero("description", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Primary Button Label</Label>
              <Input value={config.hero.primaryCtaLabel} onChange={(e) => updateHero("primaryCtaLabel", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Secondary Button Label</Label>
              <Input value={config.hero.secondaryCtaLabel} onChange={(e) => updateHero("secondaryCtaLabel", e.target.value)} />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">Homepage Feature Cards</h2>
              <p className="text-sm text-muted-foreground">Edit the features displayed on the public homepage.</p>
            </div>
            <Button variant="outline" onClick={addFeature} disabled={saving || publishing || uploading !== null}>
              <Plus className="mr-2 h-4 w-4" /> Add Feature
            </Button>
          </div>

          {config.features.map((feature, index) => (
            <div key={feature.id} className="space-y-3 rounded-lg border p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Feature {index + 1}</p>
                <Button variant="ghost" size="sm" onClick={() => setConfig((current) => ({ ...current, features: current.features.filter((item) => item.id !== feature.id) }))}>
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1">
                  <Label>Icon Name</Label>
                  <Input value={feature.icon} onChange={(e) => updateFeature(feature.id, "icon", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>Title</Label>
                  <Input value={feature.title} onChange={(e) => updateFeature(feature.id, "title", e.target.value)} />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <Label>Description</Label>
                  <Textarea rows={2} value={feature.description} onChange={(e) => updateFeature(feature.id, "description", e.target.value)} />
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">Homepage Content Sections</h2>
              <p className="text-sm text-muted-foreground">Manage the information sections below the feature cards.</p>
            </div>
            <Button variant="outline" onClick={addSection} disabled={saving || publishing || uploading !== null}>
              <Plus className="mr-2 h-4 w-4" /> Add Section
            </Button>
          </div>

          {config.sections.map((section, index) => (
            <div key={section.id} className="space-y-3 rounded-lg border p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Section {index + 1}</p>
                <Button variant="ghost" size="sm" onClick={() => setConfig((current) => ({ ...current, sections: current.sections.filter((item) => item.id !== section.id) }))}>
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1">
                  <Label>Eyebrow</Label>
                  <Input value={section.eyebrow} onChange={(e) => updateSection(section.id, "eyebrow", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>Section Title</Label>
                  <Input value={section.title} onChange={(e) => updateSection(section.id, "title", e.target.value)} />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <Label>Paragraphs (one paragraph per line)</Label>
                  <Textarea rows={4} value={section.paragraphs.join("\n")} onChange={(e) => updateSection(section.id, "paragraphs", e.target.value)} />
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-5">
          <div>
            <h2 className="text-lg font-semibold">SEO & Social Sharing</h2>
            <p className="text-sm text-muted-foreground">Search engine title, description and social preview image.</p>
          </div>
          <div className="space-y-2">
            <Label>Page Title</Label>
            <Input value={config.seo.title} onChange={(e) => updateSeo("title", e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Meta Description</Label>
            <Textarea rows={3} value={config.seo.description} onChange={(e) => updateSeo("description", e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Open Graph Image</Label>
            {config.seo.ogImageUrl && (
              <img src={config.seo.ogImageUrl} alt="Social preview" className="max-h-36 rounded border object-contain" />
            )}
            <Input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading !== null} onChange={(e) => void handleUpload(e, "og_image")} />
            <p className="text-xs text-muted-foreground">{uploading === "og_image" ? "Uploading image..." : "PNG, JPG or WEBP. Maximum 5 MB."}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold">Publication Status</h2>
            <p className="text-sm text-muted-foreground">
              {publishedAt
                ? `Last published: ${new Date(publishedAt).toLocaleString()}`
                : "No platform settings have been published yet."}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Public visitors see published settings only. Draft edits remain private to Super Admins.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void handleSave()} disabled={saving || publishing || !userId}>
              <Save className="mr-2 h-4 w-4" /> Save Draft
            </Button>
            <Button onClick={() => void handlePublish()} disabled={saving || publishing || !userId}>
              <Send className="mr-2 h-4 w-4" /> Publish Changes
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}




