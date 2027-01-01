import { useState } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { compressImageForWeb } from "@/lib/imageCompression";
import { SECTION_LABELS } from "@/modules/website-builder/defaultConfig";
import { uploadBrandAsset } from "@/services/websiteService";
import type {
  Pharmacy,
  WebsiteBrandingConfig,
  WebsiteSectionConfig,
} from "@/types/database";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface SimpleWebsiteEditorProps {
  pharmacy: Pharmacy;
  userId: string | null;
  branding: WebsiteBrandingConfig;
  sections: WebsiteSectionConfig[];
  seoTitle: string;
  metaDescription: string;
  canEdit: boolean;
  onUpdateBranding: (updater: (prev: WebsiteBrandingConfig) => WebsiteBrandingConfig) => void;
  onUpdateSections: (updater: (prev: WebsiteSectionConfig[]) => WebsiteSectionConfig[]) => void;
  onChangeSeoTitle: (val: string) => void;
  onChangeMetaDescription: (val: string) => void;
}

export function SimpleWebsiteEditor({
  pharmacy,
  userId,
  branding,
  sections,
  seoTitle,
  metaDescription,
  canEdit,
  onUpdateBranding,
  onUpdateSections,
  onChangeSeoTitle,
  onChangeMetaDescription,
}: SimpleWebsiteEditorProps) {
  const [isUploading, setIsUploading] = useState(false);

  const heroSection = sections.find((s) => s.type === "hero");
  const aboutSection = sections.find((s) => s.type === "about");
  const detailsSection = sections.find((s) => s.type === "pharmacy_details");
  const servicesSection = sections.find((s) => s.type === "services");

  const highlights = Array.isArray(servicesSection?.content.highlights)
    ? servicesSection.content.highlights
    : [];

  const updateSectionContent = (
    sectionId: string | undefined,
    patch: Record<string, unknown>
  ) => {
    if (!sectionId) return;
    onUpdateSections((prev) =>
      prev.map((sec) =>
        sec.id === sectionId
          ? { ...sec, content: { ...sec.content, ...patch } }
          : sec
      )
    );
  };

  const handleUploadHeroPhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !heroSection || !canEdit) return;
    setIsUploading(true);
    try {
      const compressed = await compressImageForWeb(file);
      const uploaded = await uploadBrandAsset(pharmacy.id, "hero_banner", compressed, userId);
      updateSectionContent(heroSection.id, { imageUrl: uploaded.public_url });
      toast.success("Hero banner image uploaded and optimized.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Image upload failed.");
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="space-y-6 lg:col-span-7">
        <Card>
          <CardHeader>
            <CardTitle>Store Headline &amp; Welcome Message</CardTitle>
            <CardDescription>
              Edit your public store greeting without technical layout complexity.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="simple-business-name">Display Name</Label>
              <Input
                id="simple-business-name"
                value={branding.businessName}
                disabled={!canEdit}
                onChange={(e) =>
                  onUpdateBranding((prev) => ({ ...prev, businessName: e.target.value }))
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="simple-tagline">Short Tagline</Label>
              <Input
                id="simple-tagline"
                value={branding.tagline}
                disabled={!canEdit}
                onChange={(e) =>
                  onUpdateBranding((prev) => ({ ...prev, tagline: e.target.value }))
                }
              />
            </div>

            {heroSection ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="simple-hero-headline">Hero Headline</Label>
                  <Input
                    id="simple-hero-headline"
                    value={String(heroSection.content.headline ?? "")}
                    disabled={!canEdit}
                    onChange={(e) =>
                      updateSectionContent(heroSection.id, { headline: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="simple-hero-desc">Hero Description</Label>
                  <textarea
                    id="simple-hero-desc"
                    rows={3}
                    className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                    value={String(heroSection.content.description ?? "")}
                    disabled={!canEdit}
                    onChange={(e) =>
                      updateSectionContent(heroSection.id, { description: e.target.value })
                    }
                  />
                </div>
                {canEdit ? (
                  <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-4 py-2 text-xs font-medium hover:bg-muted/50">
                    <Upload className="h-4 w-4 text-teal-600" />
                    <span>{isUploading ? "Optimizing & Uploading..." : "Upload Store Banner Photo"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      disabled={isUploading}
                      onChange={(e) => void handleUploadHeroPhoto(e)}
                    />
                  </label>
                ) : null}
              </>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>About &amp; Operating Hours</CardTitle>
            <CardDescription>
              Keep hours, phone helpline, and store background accurate for visitors.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {aboutSection ? (
              <div className="space-y-1.5">
                <Label htmlFor="simple-about-desc">About Pharmacy Story</Label>
                <textarea
                  id="simple-about-desc"
                  rows={3}
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  value={String(aboutSection.content.description ?? "")}
                  disabled={!canEdit}
                  onChange={(e) =>
                    updateSectionContent(aboutSection.id, { description: e.target.value })
                  }
                />
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="simple-hours">Operating Hours</Label>
                <Input
                  id="simple-hours"
                  placeholder="Mon–Sat: 9:00 AM – 9:00 PM"
                  value={
                    String(detailsSection?.content.hoursSummary ?? branding.openingHours ?? "")
                  }
                  disabled={!canEdit}
                  onChange={(e) => {
                    onUpdateBranding((prev) => ({ ...prev, openingHours: e.target.value }));
                    updateSectionContent(detailsSection?.id, { hoursSummary: e.target.value });
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="simple-whatsapp">Counter WhatsApp (+91...)</Label>
                <Input
                  id="simple-whatsapp"
                  placeholder="+9198XXXXXXXX"
                  value={branding.whatsappNumber ?? ""}
                  disabled={!canEdit}
                  onChange={(e) =>
                    onUpdateBranding((prev) => ({ ...prev, whatsappNumber: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <p className="text-sm font-medium">Enable Floating WhatsApp Enquiry Button</p>
                <p className="text-xs text-muted-foreground">
                  Shown only when an international WhatsApp number is provided.
                </p>
              </div>
              <Switch
                checked={Boolean(branding.showWhatsappCta)}
                disabled={!canEdit}
                onCheckedChange={(checked) =>
                  onUpdateBranding((prev) => ({ ...prev, showWhatsappCta: checked }))
                }
              />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-6 lg:col-span-5">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle>Services Listed</CardTitle>
                <CardDescription>Factual counter services visible to patients.</CardDescription>
              </div>
              {canEdit && servicesSection ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    updateSectionContent(servicesSection.id, {
                      highlights: [...highlights, "New Store Service"],
                    })
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {highlights.map((item, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <Input
                  value={String(item)}
                  disabled={!canEdit}
                  onChange={(e) => {
                    if (!servicesSection) return;
                    const updated = [...highlights];
                    updated[idx] = e.target.value;
                    updateSectionContent(servicesSection.id, { highlights: updated });
                  }}
                />
                {canEdit && servicesSection ? (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Remove simple highlight"
                    onClick={() =>
                      updateSectionContent(servicesSection.id, {
                        highlights: highlights.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Section Visibility</CardTitle>
            <CardDescription>Quickly show or hide public storefront sections.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {sections.map((section) => (
              <div key={section.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="truncate font-medium">
                  {section.title || SECTION_LABELS[section.type]}
                </span>
                <Switch
                  checked={section.enabled}
                  disabled={!canEdit}
                  onCheckedChange={(checked) =>
                    onUpdateSections((prev) =>
                      prev.map((s) => (s.id === section.id ? { ...s, enabled: checked } : s))
                    )
                  }
                />
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Search Listing Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="simple-seo-title">Google Search Title</Label>
              <Input
                id="simple-seo-title"
                value={seoTitle}
                disabled={!canEdit}
                onChange={(e) => onChangeSeoTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="simple-seo-desc">Google Search Description</Label>
              <textarea
                id="simple-seo-desc"
                rows={2}
                className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                value={metaDescription}
                disabled={!canEdit}
                onChange={(e) => onChangeMetaDescription(e.target.value)}
              />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
