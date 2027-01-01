import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Copy,
  ExternalLink,
  Eye,
  GripVertical,
  ImagePlus,
  LayoutGrid,
  Monitor,
  Paintbrush,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Undo2,
  Upload,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useMediaQuery } from "@/hooks/useIsMobileViewport";
import { canManagePharmacy } from "@/lib/rbac";
import { getOwnerBillingBundle } from "@/services/billingService";
import type { EvaluatedMembershipEntitlements } from "@/lib/billingValidation";
import { compressImageForWeb } from "@/lib/imageCompression";
import { scanWebsiteDraftContent } from "@/lib/prePublishChecks";
import {
  extractBrandingFromSettings,
  getWebsiteBuilderBundle,
  saveDraftBranding,
  saveDraftPageSections,
  switchWebsiteTemplateSafely,
  uploadBrandAsset,
  type WebsiteBuilderBundle,
} from "@/services/websiteService";
import { buildDefaultSections, SECTION_LABELS } from "@/modules/website-builder/defaultConfig";
import { getPresetByCode, type DesignPresetDefinition } from "@/modules/website-builder/presets";
import { TemplateGalleryPanel } from "@/modules/website-builder/TemplateGalleryPanel";
import { GuidedWebsiteWizard } from "@/modules/website-builder/GuidedWebsiteWizard";
import { SimpleWebsiteEditor } from "@/modules/website-builder/SimpleWebsiteEditor";
import { PharmacyTemplateRenderer } from "@/modules/website-builder/PharmacyTemplateRenderer";
import type {
  PublicPharmacySite,
  WebsiteBrandingConfig,
  WebsiteSectionConfig,
} from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface BuilderSnapshot {
  branding: WebsiteBrandingConfig;
  sections: WebsiteSectionConfig[];
  seoTitle: string;
  metaDescription: string;
  savedAt?: string;
}

const DRAFT_STORAGE_PREFIX = "priosis_wb_draft_";

function readLocalRecoveryDraft(pharmacyId: string): BuilderSnapshot | null {
  try {
    const raw = window.localStorage.getItem(`${DRAFT_STORAGE_PREFIX}${pharmacyId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BuilderSnapshot;
    if (!parsed || !parsed.branding || !Array.isArray(parsed.sections)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function WebsiteBuilderPage() {
  const { activePharmacyId, memberships, profile, userId } = useAuth();
  const isCompactBuilder = useMediaQuery("(max-width: 1023px)");
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<WebsiteBuilderBundle | null>(null);
  const [branding, setBranding] = useState<WebsiteBrandingConfig | null>(null);
  const [sections, setSections] = useState<WebsiteSectionConfig[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [entitlements, setEntitlements] = useState<EvaluatedMembershipEntitlements | null>(null);
  const [seoTitle, setSeoTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");

  const [activeTab, setActiveTab] = useState<
    "advanced" | "simple" | "templates" | "wizard" | "preview"
  >("advanced");
  const [previewViewport, setPreviewViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");

  const [history, setHistory] = useState<BuilderSnapshot[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [isDirty, setIsDirty] = useState(false);
  const [recoveryCandidate, setRecoveryCandidate] = useState<BuilderSnapshot | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSwitchingTemplate, setIsSwitchingTemplate] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  const pushHistory = useCallback((snap: BuilderSnapshot) => {
    setHistory((prev) => {
      const sliced = prev.slice(0, Math.max(0, historyIndex + 1));
      const next = [...sliced, snap].slice(-25);
      setHistoryIndex(next.length - 1);
      return next;
    });
  }, [historyIndex]);

  const loadBuilder = useCallback(async () => {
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
      const homePage = data.pages.find((p) => p.is_home) ?? data.pages[0];
      const extractedBranding = extractBrandingFromSettings(data.settings, data.pharmacy, "draft");
      const sorted = [...(homePage?.draft_sections ?? [])].sort((a, b) => a.order - b.order);
      const initialSeo = homePage?.seo_title ?? "";
      const initialDesc = homePage?.meta_description ?? "";

      setBranding(extractedBranding);
      setSections(sorted);
      setSelectedSectionId(sorted[0]?.id ?? null);
      setSeoTitle(initialSeo);
      setMetaDescription(initialDesc);
      setEntitlements(billingData?.entitlements ?? null);
      setIsDirty(false);
      setHistory([
        {
          branding: extractedBranding,
          sections: sorted,
          seoTitle: initialSeo,
          metaDescription: initialDesc,
        },
      ]);
      setHistoryIndex(0);

      const localDraft = readLocalRecoveryDraft(targetPharmacyId);
      if (localDraft?.savedAt && localDraft.savedAt > data.settings.updated_at) {
        setRecoveryCandidate(localDraft);
      } else {
        setRecoveryCandidate(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load website builder.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadBuilder();
  }, [loadBuilder]);

  // Warn before accidental navigation with unsaved edits + autosave recovery snapshot
  useEffect(() => {
    if (!isDirty || !targetPharmacyId || !branding) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          `${DRAFT_STORAGE_PREFIX}${targetPharmacyId}`,
          JSON.stringify({
            branding,
            sections,
            seoTitle,
            metaDescription,
            savedAt: new Date().toISOString(),
          })
        );
      } catch {
        // Ignore storage quota errors
      }
    }, 600);

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isDirty, targetPharmacyId, branding, sections, seoTitle, metaDescription]);

  const safetyIssues = useMemo(
    () => scanWebsiteDraftContent({ branding, sections }),
    [branding, sections]
  );

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId || !bundle || !branding) {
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
  const canEditRole = canManagePharmacy(
    profile,
    memberships,
    bundle.pharmacy.id,
    bundle.pharmacy.organization_id
  );
  const canEdit = canEditRole && (entitlements ? entitlements.canEditWebsite : true);
  const isTrial = entitlements?.isTrial ?? true;
  const isPremium = entitlements
    ? entitlements.tier === "premium" ||
      entitlements.tier === "grace_period" ||
      entitlements.tier === "complimentary"
    : false;
  const isReadOnly = entitlements ? !entitlements.canEditWebsite : false;
  const canUseGallery = entitlements ? entitlements.entitlements.advancedCustomization : true;
  const activeSection = sections.find((s) => s.id === selectedSectionId) ?? sections[0] ?? null;

  const updateDraftState = (next: {
    branding?: WebsiteBrandingConfig;
    sections?: WebsiteSectionConfig[];
    seoTitle?: string;
    metaDescription?: string;
  }) => {
    const resolved: BuilderSnapshot = {
      branding: next.branding ?? branding,
      sections: next.sections ?? sections,
      seoTitle: next.seoTitle ?? seoTitle,
      metaDescription: next.metaDescription ?? metaDescription,
    };
    if (next.branding) setBranding(next.branding);
    if (next.sections) setSections(next.sections);
    if (next.seoTitle !== undefined) setSeoTitle(next.seoTitle);
    if (next.metaDescription !== undefined) setMetaDescription(next.metaDescription);
    setIsDirty(true);
    pushHistory(resolved);
  };

  const handleUndo = () => {
    if (historyIndex <= 0) return;
    const prevIdx = historyIndex - 1;
    const snap = history[prevIdx];
    if (!snap) return;
    setBranding(snap.branding);
    setSections(snap.sections);
    setSeoTitle(snap.seoTitle);
    setMetaDescription(snap.metaDescription);
    setHistoryIndex(prevIdx);
    setIsDirty(true);
  };

  const handleRedo = () => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    const snap = history[nextIdx];
    if (!snap) return;
    setBranding(snap.branding);
    setSections(snap.sections);
    setSeoTitle(snap.seoTitle);
    setMetaDescription(snap.metaDescription);
    setHistoryIndex(nextIdx);
    setIsDirty(true);
  };

  const reorderSections = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= sections.length) return;
    const next = [...sections];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    updateDraftState({ sections: next.map((s, idx) => ({ ...s, order: idx })) });
  };

  const handleAddGallerySection = () => {
    if (!canEdit || !canUseGallery) {
      toast.info("Upgrade to PRIOSIS Premium Membership to add Photo Gallery sections.");
      return;
    }
    if (sections.some((s) => s.type === "gallery")) {
      const existing = sections.find((s) => s.type === "gallery");
      if (existing) setSelectedSectionId(existing.id);
      toast.info("Selected existing Photo Gallery section.");
      return;
    }
    const newId = `sec-gallery-${Date.now()}`;
    const newSection: WebsiteSectionConfig = {
      id: newId,
      type: "gallery",
      enabled: true,
      order: sections.length,
      title: "Pharmacy Photo Gallery",
      content: {
        headline: "Inside Our Pharmacy",
        description: "Facility photos, cold-chain storage, and customer service counter.",
        galleryItems: [],
      },
    };
    const nextSections = [...sections, newSection].map((s, idx) => ({ ...s, order: idx }));
    updateDraftState({ sections: nextSections });
    setSelectedSectionId(newId);
    toast.success("Photo Gallery section added. Upload safe images on the right panel.");
  };

  const updateSection = (sectionId: string, updater: (sec: WebsiteSectionConfig) => WebsiteSectionConfig) => {
    const nextSections = sections.map((sec) => (sec.id === sectionId ? updater(sec) : sec));
    updateDraftState({ sections: nextSections });
  };

  const moveSection = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    reorderSections(index, targetIndex);
  };

  const handleDuplicateSection = (section: WebsiteSectionConfig) => {
    if (!canEdit || section.type === "hero" || section.type === "footer") return;
    const copyId = `${section.id}-copy-${Date.now()}`;
    const copy: WebsiteSectionConfig = {
      ...section,
      id: copyId,
      title: `${section.title} (Copy)`,
      content: { ...section.content },
    };
    const nextSections = [...sections, copy].map((s, idx) => ({ ...s, order: idx }));
    updateDraftState({ sections: nextSections });
    setSelectedSectionId(copyId);
    toast.success(`Duplicated "${section.title}" section.`);
  };

  const handleResetSection = (section: WebsiteSectionConfig) => {
    if (!canEdit) return;
    const defaults = buildDefaultSections(bundle.pharmacy);
    const matchingDefault = defaults.find((d) => d.type === section.type);
    if (!matchingDefault) {
      toast.info("No default preset defined for custom section type.");
      return;
    }
    updateSection(section.id, (sec) => ({
      ...sec,
      title: matchingDefault.title,
      content: { ...matchingDefault.content },
    }));
    toast.success(`Reset "${section.title}" back to pharmacy defaults.`);
  };

  const handleUploadSectionImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = event.target.files?.[0];
    event.target.value = "";
    if (!rawFile || !activeSection || !canEdit) return;

    setIsUploadingImage(true);
    try {
      const compressed = await compressImageForWeb(rawFile);
      const assetKind = activeSection.type === "hero" ? "hero_banner" : "section_image";
      const media = await uploadBrandAsset(bundle.pharmacy.id, assetKind, compressed, userId);
      updateSection(activeSection.id, (sec) => ({
        ...sec,
        content: { ...sec.content, imageUrl: media.public_url },
      }));
      toast.success("Section image optimized and uploaded.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setIsUploadingImage(false);
    }
  };

  const handleSaveDraft = async (
    overrideBranding?: WebsiteBrandingConfig,
    overrideSections?: WebsiteSectionConfig[]
  ) => {
    if (!homePage || !canEdit) return;
    setIsSaving(true);
    try {
      const targetBranding = overrideBranding ?? branding;
      const targetSections = overrideSections ?? sections;

      await Promise.all([
        saveDraftBranding(bundle.pharmacy.id, targetBranding),
        saveDraftPageSections(bundle.pharmacy.id, homePage.id, targetSections, {
          title: homePage.title,
          seo_title: seoTitle || null,
          meta_description: metaDescription || null,
        }),
      ]);
      try {
        window.localStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${bundle.pharmacy.id}`);
      } catch {
        // Ignore
      }
      setIsDirty(false);
      setRecoveryCandidate(null);
      toast.success("Website draft saved cleanly.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save website draft.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleApplyTemplateSafely = async (
    template: DesignPresetDefinition,
    options: { preserveColors: boolean; reorderSections: boolean }
  ) => {
    if (!homePage || !canEdit) return;
    setIsSwitchingTemplate(true);
    try {
      const result = await switchWebsiteTemplateSafely({
        pharmacyId: bundle.pharmacy.id,
        targetTemplate: template,
        currentBranding: branding,
        currentHomeSections: sections,
        homePageId: homePage.id,
        preserveBrandingColors: options.preserveColors,
        reorderSections: options.reorderSections,
      });
      const updatedBranding = extractBrandingFromSettings(result.settings, bundle.pharmacy, "draft");
      const updatedSections = [...result.homePage.draft_sections].sort((a, b) => a.order - b.order);
      updateDraftState({ branding: updatedBranding, sections: updatedSections });
      setIsDirty(false);
      setActiveTab("preview");
      toast.success(
        `Switched draft to "${template.name}" while preserving all business content and live website state.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to switch template.");
    } finally {
      setIsSwitchingTemplate(false);
    }
  };

  const highlights = Array.isArray(activeSection?.content.highlights)
    ? activeSection.content.highlights
    : [];

  const activeTemplateMeta = getPresetByCode(branding.designPreset, bundle.templates);
  const siteSummary: PublicPharmacySite = {
    pharmacy_id: bundle.pharmacy.id,
    slug: bundle.pharmacy.slug,
    pharmacy_name: bundle.pharmacy.pharmacy_name,
    pharmacy_type: bundle.pharmacy.pharmacy_type,
    organization_name: bundle.pharmacy.organization_name,
    public_email: bundle.pharmacy.public_email,
    public_phone: bundle.pharmacy.public_phone,
    address_line1: bundle.pharmacy.address_line1,
    address_line2: bundle.pharmacy.address_line2,
    city: bundle.pharmacy.city,
    state: bundle.pharmacy.state,
    postal_code: bundle.pharmacy.postal_code,
    country: bundle.pharmacy.country,
    platform_verification_status: bundle.pharmacy.platform_verification_status,
    regulatory_disclaimer: bundle.pharmacy.regulatory_disclaimer,
    compliance_module_config: bundle.pharmacy.compliance_module_config,
    primary_domain: null,
  };

  return (
    <div className="space-y-5 pb-24 lg:pb-6">
      <PageHeader
        title="Website Section Builder"
        description={`Configure ${bundle.pharmacy.pharmacy_name} with 20 templates, Simple or Advanced Mode, and automatic compliance safety guards.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">Template: {activeTemplateMeta.name}</Badge>
            <StatusBadge status={homePage?.publication_status ?? "draft"} />
            {isDirty ? <Badge variant="warning">Unsaved Draft Changes</Badge> : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={historyIndex <= 0 || !canEdit}
              onClick={handleUndo}
              aria-label="Undo draft edit"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={historyIndex >= history.length - 1 || !canEdit}
              onClick={handleRedo}
              aria-label="Redo draft edit"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/portal/preview">
                <ExternalLink className="h-4 w-4" />
                Preview
              </Link>
            </Button>
            {canEdit ? (
              <Button variant="teal" size="sm" onClick={() => void handleSaveDraft()} disabled={isSaving}>
                <Save className="h-3.5 w-3.5" />
                {isSaving ? "Saving..." : "Save Draft"}
              </Button>
            ) : null}
          </div>
        }
      />

      {recoveryCandidate ? (
        <Card className="border-amber-300 bg-amber-50/70">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs text-amber-950">
            <span>
              An unsaved browser draft from{" "}
              <strong>{new Date(recoveryCandidate.savedAt || Date.now()).toLocaleTimeString()}</strong>{" "}
              was recovered cleanly.
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="teal"
                onClick={() => {
                  setBranding(recoveryCandidate.branding);
                  setSections(recoveryCandidate.sections);
                  setSeoTitle(recoveryCandidate.seoTitle);
                  setMetaDescription(recoveryCandidate.metaDescription);
                  setIsDirty(true);
                  setRecoveryCandidate(null);
                  toast.success("Restored unsaved browser draft.");
                }}
              >
                Restore Draft
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  window.localStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${bundle.pharmacy.id}`);
                  setRecoveryCandidate(null);
                }}
              >
                Dismiss
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {safetyIssues.length > 0 ? (
        <Card className="border-red-300 bg-red-50/60">
          <CardContent className="space-y-1.5 p-4 text-xs text-red-950">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 text-red-700" />
              <span>Content Safety &amp; Compliance Guard ({safetyIssues.length} notice)</span>
            </div>
            <ul className="list-disc space-y-1 pl-5">
              {safetyIssues.map((issue) => (
                <li key={issue.id}>
                  <strong>{issue.sectionTitle}:</strong> {issue.message} ({issue.recommendation})
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <Tabs
        value={activeTab}
        onValueChange={(v) =>
          setActiveTab(v as "advanced" | "simple" | "templates" | "wizard" | "preview")
        }
      >
        <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1 bg-muted p-1">
          <TabsTrigger value="advanced" className="gap-1.5">
            <Paintbrush className="h-3.5 w-3.5" />
            Advanced Mode
          </TabsTrigger>
          <TabsTrigger value="simple" className="gap-1.5">
            <Sparkles className="h-3.5 w-3.5" />
            Simple Mode
          </TabsTrigger>
          <TabsTrigger value="templates" className="gap-1.5">
            <LayoutGrid className="h-3.5 w-3.5" />
            Templates (20)
          </TabsTrigger>
          <TabsTrigger value="wizard" className="gap-1.5">
            <Wand2 className="h-3.5 w-3.5" />
            Guided Setup
          </TabsTrigger>
          <TabsTrigger value="preview" className="gap-1.5">
            <Eye className="h-3.5 w-3.5" />
            Live Preview
          </TabsTrigger>
        </TabsList>

        <TabsContent value="templates" className="mt-4">
          <TemplateGalleryPanel
            pharmacy={bundle.pharmacy}
            dbTemplates={bundle.templates}
            currentTemplateCode={branding.designPreset}
            currentBranding={branding}
            currentSections={sections}
            isTrial={isTrial}
            isPremium={isPremium}
            isReadOnly={isReadOnly}
            canEdit={canEdit}
            isSwitching={isSwitchingTemplate}
            onApplyTemplate={handleApplyTemplateSafely}
            onSelectForUpgradePrompt={() =>
              toast.info("Upgrade to PRIOSIS Premium Membership in Subscription & Billing to unlock all 20 templates.")
            }
          />
        </TabsContent>

        <TabsContent value="wizard" className="mt-4">
          <GuidedWebsiteWizard
            pharmacy={bundle.pharmacy}
            userId={userId}
            dbTemplates={bundle.templates}
            branding={branding}
            sections={sections}
            isTrial={isTrial}
            isPremium={isPremium}
            isReadOnly={isReadOnly}
            canEdit={canEdit}
            onCloseWizard={() => setActiveTab("advanced")}
            onCompleteWizard={async (nextBranding, nextSections) => {
              setBranding(nextBranding);
              setSections(nextSections);
              await handleSaveDraft(nextBranding, nextSections);
              setActiveTab("preview");
            }}
          />
        </TabsContent>

        <TabsContent value="simple" className="mt-4">
          <SimpleWebsiteEditor
            pharmacy={bundle.pharmacy}
            userId={userId}
            branding={branding}
            sections={sections}
            seoTitle={seoTitle}
            metaDescription={metaDescription}
            canEdit={canEdit}
            onUpdateBranding={(updater) => updateDraftState({ branding: updater(branding) })}
            onUpdateSections={(updater) => updateDraftState({ sections: updater(sections) })}
            onChangeSeoTitle={(val) => updateDraftState({ seoTitle: val })}
            onChangeMetaDescription={(val) => updateDraftState({ metaDescription: val })}
          />
        </TabsContent>

        <TabsContent value="preview" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3">
            <span className="text-xs font-medium text-muted-foreground">
              Interactive Draft Preview ({activeTemplateMeta.name})
            </span>
            <div className="flex gap-1">
              {(
                [
                  { key: "desktop", label: "Desktop", icon: Monitor },
                  { key: "tablet", label: "Tablet", icon: Tablet },
                  { key: "mobile", label: "Mobile", icon: Smartphone },
                ] as const
              ).map(({ key, label, icon: Icon }) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={previewViewport === key ? "teal" : "outline"}
                  onClick={() => setPreviewViewport(key)}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </Button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto rounded-xl border bg-slate-100 p-2 sm:p-4">
            <div
              className={`mx-auto overflow-hidden rounded-lg border bg-white shadow ${
                previewViewport === "mobile"
                  ? "max-w-[375px]"
                  : previewViewport === "tablet"
                    ? "max-w-[768px]"
                    : "max-w-full"
              }`}
            >
              <PharmacyTemplateRenderer
                site={siteSummary}
                branding={branding}
                sections={sections}
                disclosures={[]}
                activePage="home"
                previewMode
              />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="advanced" className="mt-4 space-y-6">
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Section Order & Visibility Panel */}
            <Card className="lg:col-span-5">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Page Sections ({sections.length})</CardTitle>
                    <CardDescription>
                      Drag &amp; drop or use touch-friendly arrows to reorder sections.
                    </CardDescription>
                  </div>
                  {canEditRole ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!canUseGallery}
                      onClick={handleAddGallerySection}
                      title={
                        canUseGallery ? "Add Photo Gallery section" : "Premium Membership feature"
                      }
                    >
                      <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
                      Gallery {canUseGallery ? "" : "(Premium)"}
                    </Button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                {sections.map((section, idx) => (
                  <div
                    key={section.id}
                    draggable={canEdit}
                    onDragStart={() => setDraggedIndex(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (draggedIndex !== null) reorderSections(draggedIndex, idx);
                      setDraggedIndex(null);
                    }}
                    onDragEnd={() => setDraggedIndex(null)}
                    className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 sm:p-3 transition-colors ${
                      activeSection?.id === section.id
                        ? "border-teal-600 bg-teal-50/40 dark:bg-teal-950/30"
                        : "border-border bg-card"
                    } ${draggedIndex === idx ? "opacity-50" : ""}`}
                  >
                    {canEdit ? (
                      <GripVertical
                        aria-hidden="true"
                        className="hidden h-4 w-4 shrink-0 cursor-grab text-muted-foreground sm:block"
                      />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setSelectedSectionId(section.id)}
                      className="flex min-w-0 flex-1 flex-col text-left"
                    >
                      <span className="truncate text-sm font-medium text-foreground">
                        {section.title || SECTION_LABELS[section.type]}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {SECTION_LABELS[section.type]}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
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

            {/* Active Section, Premium Design Controls & SEO Editor */}
            <div className="space-y-6 lg:col-span-7">
              {activeSection ? (
                <Card>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <CardTitle>Edit Section: {SECTION_LABELS[activeSection.type]}</CardTitle>
                        <CardDescription>
                          Structured JSON fields validated by Zod schema.
                        </CardDescription>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canEdit ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => handleResetSection(activeSection)}
                              title="Reset this section to template defaults"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reset
                            </Button>
                            {activeSection.type !== "hero" && activeSection.type !== "footer" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => handleDuplicateSection(activeSection)}
                              >
                                <Copy className="h-3.5 w-3.5" />
                                Duplicate
                              </Button>
                            ) : null}
                          </>
                        ) : null}
                        <Badge variant={activeSection.enabled ? "teal" : "secondary"}>
                          {activeSection.enabled ? "Visible" : "Disabled"}
                        </Badge>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="section-title">Section Title *</Label>
                      <Input
                        id="section-title"
                        value={activeSection.title}
                        onChange={(e) =>
                          updateSection(activeSection.id, (sec) => ({
                            ...sec,
                            title: e.target.value,
                          }))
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
                        className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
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

                    {activeSection.type === "gallery" ? (
                      <div className="space-y-3 border-t pt-4">
                        <div className="flex items-center justify-between">
                          <Label>Gallery Images (Safe HTTP/HTTPS URLs)</Label>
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
                                    galleryItems: [
                                      ...(Array.isArray(sec.content.galleryItems)
                                        ? sec.content.galleryItems
                                        : []),
                                      { imageUrl: "https://", caption: "", altText: "" },
                                    ],
                                  },
                                }))
                              }
                            >
                              <Plus className="mr-1 h-3.5 w-3.5" />
                              Add Photo URL
                            </Button>
                          ) : null}
                        </div>
                        {(Array.isArray(activeSection.content.galleryItems)
                          ? activeSection.content.galleryItems
                          : []
                        ).map((item, idx) => (
                          <div key={idx} className="space-y-2 rounded-lg border p-3">
                            <div className="flex items-center gap-2">
                              <Input
                                placeholder="https://..."
                                value={item.imageUrl}
                                disabled={!canEdit}
                                onChange={(e) => {
                                  const items = [...(activeSection.content.galleryItems ?? [])];
                                  items[idx] = { ...item, imageUrl: e.target.value };
                                  updateSection(activeSection.id, (sec) => ({
                                    ...sec,
                                    content: { ...sec.content, galleryItems: items },
                                  }));
                                }}
                              />
                              {canEdit ? (
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  aria-label="Remove gallery photo"
                                  onClick={() => {
                                    const items = (activeSection.content.galleryItems ?? []).filter(
                                      (_, i) => i !== idx
                                    );
                                    updateSection(activeSection.id, (sec) => ({
                                      ...sec,
                                      content: { ...sec.content, galleryItems: items },
                                    }));
                                  }}
                                >
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              ) : null}
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2">
                              <Input
                                placeholder="Caption (optional)"
                                value={item.caption ?? ""}
                                disabled={!canEdit}
                                onChange={(e) => {
                                  const items = [...(activeSection.content.galleryItems ?? [])];
                                  items[idx] = { ...item, caption: e.target.value };
                                  updateSection(activeSection.id, (sec) => ({
                                    ...sec,
                                    content: { ...sec.content, galleryItems: items },
                                  }));
                                }}
                              />
                              <Input
                                placeholder="Accessible Alt Text"
                                value={item.altText ?? ""}
                                disabled={!canEdit}
                                onChange={(e) => {
                                  const items = [...(activeSection.content.galleryItems ?? [])];
                                  items[idx] = { ...item, altText: e.target.value };
                                  updateSection(activeSection.id, (sec) => ({
                                    ...sec,
                                    content: { ...sec.content, galleryItems: items },
                                  }));
                                }}
                              />
                            </div>
                          </div>
                        ))}
                        {canEdit ? (
                          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-muted/50">
                            <Upload className="h-3.5 w-3.5 text-teal-600" />
                            <span>
                              {isUploadingImage
                                ? "Uploading..."
                                : "Upload Image Directly (Auto-Compressed)"}
                            </span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="sr-only"
                              disabled={isUploadingImage}
                              onChange={async (e) => {
                                const f = e.target.files?.[0];
                                e.target.value = "";
                                if (!f) return;
                                setIsUploadingImage(true);
                                try {
                                  const compressed = await compressImageForWeb(f);
                                  const media = await uploadBrandAsset(
                                    bundle.pharmacy.id,
                                    "section_image",
                                    compressed,
                                    userId
                                  );
                                  updateSection(activeSection.id, (sec) => ({
                                    ...sec,
                                    content: {
                                      ...sec.content,
                                      galleryItems: [
                                        ...(sec.content.galleryItems ?? []),
                                        {
                                          imageUrl: media.public_url,
                                          caption: f.name,
                                          altText: f.name,
                                        },
                                      ],
                                    },
                                  }));
                                  toast.success("Gallery image optimized and uploaded.");
                                } catch (err) {
                                  toast.error(err instanceof Error ? err.message : "Upload failed.");
                                } finally {
                                  setIsUploadingImage(false);
                                }
                              }}
                            />
                          </label>
                        ) : null}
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
                          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-muted/50">
                            <Upload className="h-3.5 w-3.5 text-teal-600" />
                            <span>
                              {isUploadingImage ? "Uploading..." : "Upload Section Image"}
                            </span>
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

              {/* Advanced Mode Layout Controls (Premium Unlocked) */}
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle>Advanced Structural Controls</CardTitle>
                      <CardDescription>
                        Fine-tune header structure, hero style, spacing, and card aesthetics.
                      </CardDescription>
                    </div>
                    {!isPremium ? <Badge variant="warning">Premium Controls</Badge> : null}
                  </div>
                </CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Header Layout</Label>
                    <Select
                      disabled={!canEdit || !isPremium}
                      value={branding.headerLayout ?? activeTemplateMeta.headerLayout}
                      onValueChange={(v) =>
                        updateDraftState({
                          branding: {
                            ...branding,
                            headerLayout: v as WebsiteBrandingConfig["headerLayout"],
                          },
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="split">Split Header</SelectItem>
                        <SelectItem value="centered">Centered Brand</SelectItem>
                        <SelectItem value="stacked">Stacked Nav</SelectItem>
                        <SelectItem value="utility-bar">Utility Helpline Bar</SelectItem>
                        <SelectItem value="minimal">Minimal Compact</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Section Spacing</Label>
                    <Select
                      disabled={!canEdit || !isPremium}
                      value={branding.sectionSpacing ?? activeTemplateMeta.sectionSpacing}
                      onValueChange={(v) =>
                        updateDraftState({
                          branding: {
                            ...branding,
                            sectionSpacing: v as WebsiteBrandingConfig["sectionSpacing"],
                          },
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="compact">Compact</SelectItem>
                        <SelectItem value="balanced">Balanced</SelectItem>
                        <SelectItem value="spacious">Spacious</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Card Visual Style</Label>
                    <Select
                      disabled={!canEdit || !isPremium}
                      value={branding.cardStyle ?? activeTemplateMeta.cardStyle}
                      onValueChange={(v) =>
                        updateDraftState({
                          branding: {
                            ...branding,
                            cardStyle: v as WebsiteBrandingConfig["cardStyle"],
                          },
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="bordered">Clean Bordered</SelectItem>
                        <SelectItem value="elevated">Soft Elevated Shadow</SelectItem>
                        <SelectItem value="flat-tint">Subtle Tint Card</SelectItem>
                        <SelectItem value="left-accent">Left Accent Strip</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Corner Radius Scale</Label>
                    <Select
                      disabled={!canEdit || !isPremium}
                      value={branding.borderRadiusScale ?? activeTemplateMeta.borderRadiusScale}
                      onValueChange={(v) =>
                        updateDraftState({
                          branding: {
                            ...branding,
                            borderRadiusScale: v as WebsiteBrandingConfig["borderRadiusScale"],
                          },
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="sharp">Sharp Clinical</SelectItem>
                        <SelectItem value="medium">Medium</SelectItem>
                        <SelectItem value="rounded">Rounded Modern</SelectItem>
                        <SelectItem value="pill">Pill Friendly</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>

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
                      onChange={(e) => updateDraftState({ seoTitle: e.target.value })}
                      disabled={!canEdit}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="seo-meta-description">Meta Description</Label>
                    <textarea
                      id="seo-meta-description"
                      rows={2}
                      className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                      value={metaDescription}
                      onChange={(e) => updateDraftState({ metaDescription: e.target.value })}
                      disabled={!canEdit}
                    />
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* Mobile Sticky Action Bar (320px-1023px) */}
      {isCompactBuilder ? (
        <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 border-t border-border bg-card/95 px-3 py-2.5 pb-safe backdrop-blur">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setActiveTab(activeTab === "preview" ? "advanced" : "preview")}
          >
            <Eye className="h-4 w-4" />
            {activeTab === "preview" ? "Back to Edit" : "Preview"}
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={historyIndex <= 0 || !canEdit}
              onClick={handleUndo}
              aria-label="Mobile undo draft edit"
            >
              <Undo2 className="h-4 w-4" />
            </Button>
            {canEdit ? (
              <Button
                type="button"
                size="sm"
                variant="teal"
                disabled={isSaving}
                onClick={() => void handleSaveDraft()}
              >
                <Save className="h-4 w-4" />
                {isSaving ? "Saving..." : "Save Draft"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
