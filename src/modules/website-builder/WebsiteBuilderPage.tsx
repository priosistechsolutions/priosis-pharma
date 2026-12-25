import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, ExternalLink, Paintbrush, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canManagePharmacy } from "@/lib/rbac";
import {
  getWebsiteBuilderBundle,
  saveDraftPageSections,
  uploadBrandAsset,
  type WebsiteBuilderBundle,
} from "@/services/websiteService";
import { SECTION_LABELS } from "@/modules/website-builder/defaultConfig";
import type { WebsiteSectionConfig } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

export function WebsiteBuilderPage() {
  const { activePharmacyId, memberships, profile, userId } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<WebsiteBuilderBundle | null>(null);
  const [sections, setSections] = useState<WebsiteSectionConfig[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [seoTitle, setSeoTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  const loadBuilder = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getWebsiteBuilderBundle(targetPharmacyId);
      setBundle(data);
      const homePage = data.pages.find((p) => p.is_home) ?? data.pages[0];
      const sorted = [...(homePage?.draft_sections ?? [])].sort((a, b) => a.order - b.order);
      setSections(sorted);
      setSelectedSectionId(sorted[0]?.id ?? null);
      setSeoTitle(homePage?.seo_title ?? "");
      setMetaDescription(homePage?.meta_description ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load website builder.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadBuilder();
  }, [loadBuilder]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId || !bundle) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Website Section Builder"
          description="Enable, reorder, and customize structured pharmacy website sections."
        />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadBuilder()} />
        ) : (
          <EmptyState
            icon={Paintbrush}
            title="No pharmacy selected"
            description="Select an assigned pharmacy to configure its website sections."
          />
        )}
      </div>
    );
  }

  const homePage = bundle.pages.find((p) => p.is_home) ?? bundle.pages[0];
  const canEdit = canManagePharmacy(
    profile,
    memberships,
    bundle.pharmacy.id,
    bundle.pharmacy.organization_id
  );
  const activeSection = sections.find((s) => s.id === selectedSectionId) ?? sections[0] ?? null;

  const updateSection = (sectionId: string, updater: (sec: WebsiteSectionConfig) => WebsiteSectionConfig) => {
    setSections((prev) => prev.map((sec) => (sec.id === sectionId ? updater(sec) : sec)));
  };

  const moveSection = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= sections.length) return;
    const next = [...sections];
    const [moved] = next.splice(index, 1);
    next.splice(targetIndex, 0, moved);
    setSections(next.map((s, idx) => ({ ...s, order: idx })));
  };

  const handleUploadSectionImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !activeSection || !canEdit) return;

    setIsUploadingImage(true);
    try {
      const assetKind = activeSection.type === "hero" ? "hero_banner" : "section_image";
      const media = await uploadBrandAsset(bundle.pharmacy.id, assetKind, file, userId);
      updateSection(activeSection.id, (sec) => ({
        ...sec,
        content: { ...sec.content, imageUrl: media.public_url },
      }));
      toast.success("Section image uploaded.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setIsUploadingImage(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!homePage || !canEdit) return;
    setIsSaving(true);
    try {
      await saveDraftPageSections(bundle.pharmacy.id, homePage.id, sections, {
        title: homePage.title,
        seo_title: seoTitle || null,
        meta_description: metaDescription || null,
      });
      toast.success("Website section draft saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save website draft.");
    } finally {
      setIsSaving(false);
    }
  };

  const highlights = Array.isArray(activeSection?.content.highlights)
    ? activeSection.content.highlights
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Website Section Builder"
        description={`Configure structured sections for ${bundle.pharmacy.pharmacy_name}. Executable HTML/JS is strictly disallowed.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={homePage?.publication_status ?? "draft"} />
            <Button asChild variant="outline" size="sm">
              <Link to="/portal/preview">
                <ExternalLink className="h-4 w-4" />
                Preview
              </Link>
            </Button>
            {canEdit ? (
              <Button variant="teal" size="sm" onClick={() => void handleSaveDraft()} disabled={isSaving}>
                {isSaving ? "Saving..." : "Save Draft"}
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Section Order & Visibility Panel */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Page Sections ({sections.length})</CardTitle>
            <CardDescription>Toggle visibility and reorder display sequence.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {sections.map((section, idx) => (
              <div
                key={section.id}
                className={`flex items-center justify-between gap-2 rounded-lg border p-3 transition-colors ${
                  activeSection?.id === section.id
                    ? "border-teal-600 bg-teal-50/40"
                    : "border-border bg-white"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedSectionId(section.id)}
                  className="flex min-w-0 flex-1 flex-col text-left"
                >
                  <span className="truncate text-sm font-medium text-navy-900">
                    {section.title || SECTION_LABELS[section.type]}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {SECTION_LABELS[section.type]}
                  </span>
                </button>

                <div className="flex items-center gap-1">
                  {canEdit ? (
                    <>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={idx === 0}
                        onClick={() => moveSection(idx, -1)}
                        aria-label={`Move ${section.title} up`}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={idx === sections.length - 1}
                        onClick={() => moveSection(idx, 1)}
                        aria-label={`Move ${section.title} down`}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Switch
                        aria-label={`Enable ${section.title}`}
                        checked={section.enabled}
                        onCheckedChange={(checked) =>
                          updateSection(section.id, (sec) => ({ ...sec, enabled: checked }))
                        }
                      />
                    </>
                  ) : (
                    <Badge variant={section.enabled ? "success" : "secondary"}>
                      {section.enabled ? "Enabled" : "Hidden"}
                    </Badge>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Active Section & SEO Editor */}
        <div className="space-y-6 lg:col-span-7">
          {activeSection ? (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Edit Section: {SECTION_LABELS[activeSection.type]}</CardTitle>
                    <CardDescription>Structured JSON fields validated by Zod schema.</CardDescription>
                  </div>
                  <Badge variant={activeSection.enabled ? "teal" : "secondary"}>
                    {activeSection.enabled ? "Visible" : "Disabled"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="section-title">Section Title *</Label>
                  <Input
                    id="section-title"
                    value={activeSection.title}
                    onChange={(e) =>
                      updateSection(activeSection.id, (sec) => ({ ...sec, title: e.target.value }))
                    }
                    disabled={!canEdit}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="section-headline">Headline</Label>
                  <Input
                    id="section-headline"
                    value={String(activeSection.content.headline ?? "")}
                    onChange={(e) =>
                      updateSection(activeSection.id, (sec) => ({
                        ...sec,
                        content: { ...sec.content, headline: e.target.value },
                      }))
                    }
                    disabled={!canEdit}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="section-description">Description</Label>
                  <textarea
                    id="section-description"
                    rows={4}
                    className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                    value={String(activeSection.content.description ?? "")}
                    onChange={(e) =>
                      updateSection(activeSection.id, (sec) => ({
                        ...sec,
                        content: { ...sec.content, description: e.target.value },
                      }))
                    }
                    disabled={!canEdit}
                  />
                </div>

                {activeSection.type === "hero" ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="hero-cta-label">CTA Button Label</Label>
                      <Input
                        id="hero-cta-label"
                        value={String(activeSection.content.ctaLabel ?? "")}
                        onChange={(e) =>
                          updateSection(activeSection.id, (sec) => ({
                            ...sec,
                            content: { ...sec.content, ctaLabel: e.target.value },
                          }))
                        }
                        disabled={!canEdit}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="hero-cta-path">CTA Target Path / URL</Label>
                      <Input
                        id="hero-cta-path"
                        value={String(activeSection.content.ctaPath ?? "")}
                        onChange={(e) =>
                          updateSection(activeSection.id, (sec) => ({
                            ...sec,
                            content: { ...sec.content, ctaPath: e.target.value },
                          }))
                        }
                        disabled={!canEdit}
                      />
                    </div>
                  </div>
                ) : null}

                {activeSection.type === "pharmacy_details" ? (
                  <div className="space-y-2">
                    <Label htmlFor="hours-summary">Operating Hours Summary</Label>
                    <Input
                      id="hours-summary"
                      value={String(activeSection.content.hoursSummary ?? "")}
                      onChange={(e) =>
                        updateSection(activeSection.id, (sec) => ({
                          ...sec,
                          content: { ...sec.content, hoursSummary: e.target.value },
                        }))
                      }
                      disabled={!canEdit}
                    />
                  </div>
                ) : null}

                {activeSection.type === "services" ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <Label>Service Highlights</Label>
                      {canEdit ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            updateSection(activeSection.id, (sec) => ({
                              ...sec,
                              content: {
                                ...sec.content,
                                highlights: [...highlights, "New Pharmacy Service"],
                              },
                            }))
                          }
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Service
                        </Button>
                      ) : null}
                    </div>
                    {highlights.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <Input
                          value={String(item)}
                          disabled={!canEdit}
                          onChange={(e) => {
                            const updated = [...highlights];
                            updated[idx] = e.target.value;
                            updateSection(activeSection.id, (sec) => ({
                              ...sec,
                              content: { ...sec.content, highlights: updated },
                            }));
                          }}
                        />
                        {canEdit ? (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label="Remove highlight"
                            onClick={() => {
                              const updated = highlights.filter((_, i) => i !== idx);
                              updateSection(activeSection.id, (sec) => ({
                                ...sec,
                                content: { ...sec.content, highlights: updated },
                              }));
                            }}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {activeSection.type === "hero" || activeSection.type === "about" ? (
                  <div className="space-y-2 border-t pt-4">
                    <Label htmlFor="section-img-url">Section Image URL</Label>
                    <Input
                      id="section-img-url"
                      value={String(activeSection.content.imageUrl ?? "")}
                      onChange={(e) =>
                        updateSection(activeSection.id, (sec) => ({
                          ...sec,
                          content: { ...sec.content, imageUrl: e.target.value || null },
                        }))
                      }
                      placeholder="https://..."
                      disabled={!canEdit}
                    />
                    {canEdit ? (
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-white px-3 py-2 text-xs font-medium hover:bg-muted/50">
                        <Upload className="h-3.5 w-3.5 text-teal-600" />
                        <span>{isUploadingImage ? "Uploading..." : "Upload Section Image"}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          onChange={(e) => void handleUploadSectionImage(e)}
                          disabled={isUploadingImage}
                        />
                      </label>
                    ) : null}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Homepage SEO Metadata</CardTitle>
              <CardDescription>Page title and description rendered on public routes.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="seo-title">SEO Page Title</Label>
                <Input
                  id="seo-title"
                  value={seoTitle}
                  onChange={(e) => setSeoTitle(e.target.value)}
                  disabled={!canEdit}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="seo-meta-description">Meta Description</Label>
                <textarea
                  id="seo-meta-description"
                  rows={2}
                  className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  value={metaDescription}
                  onChange={(e) => setMetaDescription(e.target.value)}
                  disabled={!canEdit}
                />
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
