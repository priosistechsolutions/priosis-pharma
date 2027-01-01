import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Crown,
  Palette,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { compressImageForWeb } from "@/lib/imageCompression";
import { uploadBrandAsset } from "@/services/websiteService";
import {
  TEMPLATE_CATEGORY_LABELS,
  isTemplateAllowedForPlan,
  mergeTemplateCatalog,
  type DesignPresetDefinition,
} from "@/modules/website-builder/templateRegistry";
import { TemplatePreviewCard } from "@/modules/website-builder/TemplatePreviewCard";
import type {
  Pharmacy,
  WebsiteBrandingConfig,
  WebsiteSectionConfig,
  WebsiteTemplate,
} from "@/types/database";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

const WIZARD_STEPS = [
  "1. Choose Template",
  "2. Store Identity",
  "3. Brand & Logo",
  "4. Hours & Contact",
  "5. Services & Photos",
  "6. Compliance Check",
  "7. Save & Preview",
];

interface GuidedWebsiteWizardProps {
  pharmacy: Pharmacy;
  userId: string | null;
  dbTemplates?: WebsiteTemplate[];
  branding: WebsiteBrandingConfig;
  sections: WebsiteSectionConfig[];
  isTrial: boolean;
  isPremium: boolean;
  isReadOnly: boolean;
  canEdit: boolean;
  onCompleteWizard: (nextBranding: WebsiteBrandingConfig, nextSections: WebsiteSectionConfig[]) => Promise<void>;
  onCloseWizard: () => void;
}

export function GuidedWebsiteWizard({
  pharmacy,
  userId,
  dbTemplates,
  branding,
  sections,
  isTrial,
  isPremium,
  isReadOnly,
  canEdit,
  onCompleteWizard,
  onCloseWizard,
}: GuidedWebsiteWizardProps) {
  const [step, setStep] = useState(0);
  const [draftBranding, setDraftBranding] = useState<WebsiteBrandingConfig>({ ...branding });
  const [draftSections, setDraftSections] = useState<WebsiteSectionConfig[]>(
    sections.map((s) => ({ ...s, content: { ...s.content } }))
  );
  const [isUploading, setIsUploading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const catalog = useMemo(
    () =>
      mergeTemplateCatalog(dbTemplates).filter(
        (t) => !t.isRetired && t.supportedPharmacyTypes.includes(pharmacy.pharmacy_type)
      ),
    [dbTemplates, pharmacy.pharmacy_type]
  );

  const servicesSection = draftSections.find((s) => s.type === "services");
  const heroSection = draftSections.find((s) => s.type === "hero");
  const highlights = Array.isArray(servicesSection?.content.highlights)
    ? servicesSection.content.highlights
    : [];

  const handleSelectTemplate = (tpl: DesignPresetDefinition) => {
    setDraftBranding((prev) => ({
      ...prev,
      ...tpl.brandingDefaults,
      designPreset: tpl.code,
      headerLayout: tpl.headerLayout,
      heroStyle: tpl.heroStyle,
      cardStyle: tpl.cardStyle,
      borderRadiusScale: tpl.borderRadiusScale,
      sectionSpacing: tpl.sectionSpacing,
      servicesLayout: tpl.servicesLayout,
      galleryLayout: tpl.galleryLayout,
      businessName: prev.businessName,
      logoUrl: prev.logoUrl,
      faviconUrl: prev.faviconUrl,
    }));
  };

  const handleFileUpload = async (
    event: React.ChangeEvent<HTMLInputElement>,
    kind: "logo" | "hero_banner"
  ) => {
    const rawFile = event.target.files?.[0];
    event.target.value = "";
    if (!rawFile || !canEdit) return;
    setIsUploading(true);
    try {
      const optimized = await compressImageForWeb(rawFile);
      const uploaded = await uploadBrandAsset(pharmacy.id, kind, optimized, userId);
      if (kind === "logo") {
        setDraftBranding((prev) => ({ ...prev, logoUrl: uploaded.public_url }));
        toast.success("Logo uploaded into draft.");
      } else if (heroSection) {
        setDraftSections((prev) =>
          prev.map((sec) =>
            sec.id === heroSection.id
              ? { ...sec, content: { ...sec.content, imageUrl: uploaded.public_url } }
              : sec
          )
        );
        toast.success("Homepage banner photo uploaded into draft.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleFinish = async () => {
    setIsSaving(true);
    try {
      await onCompleteWizard(draftBranding, draftSections);
      toast.success("Guided draft setup saved. Review Preview before publishing live.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card className="border-teal-600/30 shadow-sm">
      <CardHeader className="border-b bg-muted/30">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Sparkles className="h-5 w-5 text-teal-600" />
              7-Step Guided Website Setup (Draft Only)
            </CardTitle>
            <CardDescription>
              Auto-imports verified fields from your pharmacy record without inventing missing data.
            </CardDescription>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={onCloseWizard}>
            Exit Wizard
          </Button>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {WIZARD_STEPS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => setStep(idx)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                step === idx
                  ? "bg-teal-600 text-white"
                  : idx < step
                    ? "bg-teal-100 text-teal-900 dark:bg-teal-950/60 dark:text-teal-200"
                    : "bg-muted text-muted-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent className="space-y-6 p-4 sm:p-6">
        {step === 0 ? (
          <div className="space-y-4">
            <h3 className="font-semibold text-foreground">Step 1 — Select Starting Template</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {catalog.map((tpl) => {
                const allowed = isTemplateAllowedForPlan(tpl, { isTrial, isPremium, isReadOnly });
                const selected = draftBranding.designPreset === tpl.code;
                return (
                  <button
                    key={tpl.code}
                    type="button"
                    disabled={!allowed}
                    onClick={() => handleSelectTemplate(tpl)}
                    className={`flex flex-col gap-2 rounded-lg border p-3 text-left transition-all disabled:opacity-60 ${
                      selected ? "border-teal-600 ring-1 ring-teal-600" : "border-border hover:border-teal-400"
                    }`}
                  >
                    <TemplatePreviewCard template={tpl} compact />
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-sm font-semibold">{tpl.name}</span>
                      {tpl.availableInTrial ? (
                        <Badge variant="success">Trial</Badge>
                      ) : (
                        <Badge variant="warning" className="gap-1">
                          <Crown className="h-3 w-3" />
                          Premium
                        </Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {TEMPLATE_CATEGORY_LABELS[tpl.category]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-4">
            <h3 className="font-semibold text-foreground">Step 2 — Confirm Pharmacy Identity</h3>
            <p className="text-xs text-muted-foreground">
              Auto-imported from your database profile ({pharmacy.pharmacy_code}). Blank fields stay
              empty until you provide them.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="wiz-business-name">Public Display Name</Label>
                <Input
                  id="wiz-business-name"
                  value={draftBranding.businessName}
                  onChange={(e) =>
                    setDraftBranding((prev) => ({ ...prev, businessName: e.target.value }))
                  }
                  disabled={!canEdit}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wiz-tagline">Short Tagline</Label>
                <Input
                  id="wiz-tagline"
                  value={draftBranding.tagline}
                  onChange={(e) =>
                    setDraftBranding((prev) => ({ ...prev, tagline: e.target.value }))
                  }
                  disabled={!canEdit}
                />
              </div>
            </div>
            <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
              Registered Location: {pharmacy.address_line1}, {pharmacy.city}, {pharmacy.state}{" "}
              {pharmacy.postal_code} • Type: <span className="capitalize">{pharmacy.pharmacy_type}</span>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-4">
            <h3 className="flex items-center gap-2 font-semibold text-foreground">
              <Palette className="h-4 w-4 text-teal-600" />
              Step 3 — Brand Colors &amp; Logo
            </h3>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="wiz-primary">Primary Color</Label>
                <Input
                  id="wiz-primary"
                  type="color"
                  value={draftBranding.primaryColor}
                  onChange={(e) =>
                    setDraftBranding((prev) => ({ ...prev, primaryColor: e.target.value }))
                  }
                  disabled={!canEdit}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wiz-secondary">Secondary Color</Label>
                <Input
                  id="wiz-secondary"
                  type="color"
                  value={draftBranding.secondaryColor}
                  onChange={(e) =>
                    setDraftBranding((prev) => ({ ...prev, secondaryColor: e.target.value }))
                  }
                  disabled={!canEdit}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wiz-accent">Accent Color</Label>
                <Input
                  id="wiz-accent"
                  type="color"
                  value={draftBranding.accentColor}
                  onChange={(e) =>
                    setDraftBranding((prev) => ({ ...prev, accentColor: e.target.value }))
                  }
                  disabled={!canEdit}
                />
              </div>
            </div>

            {canEdit ? (
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-4 py-2 text-xs font-medium hover:bg-muted/60">
                  <Upload className="h-4 w-4 text-teal-600" />
                  <span>{isUploading ? "Uploading..." : "Upload Logo (Auto-Optimized)"}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    className="sr-only"
                    onChange={(e) => void handleFileUpload(e, "logo")}
                    disabled={isUploading}
                  />
                </label>
                {draftBranding.logoUrl ? (
                  <img
                    src={draftBranding.logoUrl}
                    alt="Draft pharmacy logo preview"
                    className="h-10 w-10 rounded border object-contain"
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <h3 className="font-semibold text-foreground">Step 4 — Opening Hours &amp; Public Contact</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="wiz-hours">Store Operating Hours</Label>
                <Input
                  id="wiz-hours"
                  placeholder="e.g., Mon–Sat: 9:00 AM – 9:30 PM"
                  value={draftBranding.openingHours ?? ""}
                  onChange={(e) =>
                    setDraftBranding((prev) => ({ ...prev, openingHours: e.target.value }))
                  }
                  disabled={!canEdit}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wiz-whatsapp">Store WhatsApp Number (International Format)</Label>
                <Input
                  id="wiz-whatsapp"
                  placeholder="+9198XXXXXXXX"
                  value={draftBranding.whatsappNumber ?? ""}
                  onChange={(e) =>
                    setDraftBranding((prev) => ({ ...prev, whatsappNumber: e.target.value }))
                  }
                  disabled={!canEdit}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <p className="text-sm font-medium">Show WhatsApp Counter Enquiry Button</p>
                <p className="text-xs text-muted-foreground">
                  Uses the international number above only when configured.
                </p>
              </div>
              <Switch
                checked={Boolean(draftBranding.showWhatsappCta)}
                onCheckedChange={(checked) =>
                  setDraftBranding((prev) => ({ ...prev, showWhatsappCta: checked }))
                }
                disabled={!canEdit}
              />
            </div>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="space-y-4">
            <h3 className="font-semibold text-foreground">Step 5 — Services &amp; Banner Image</h3>
            <div className="space-y-2">
              <Label htmlFor="wiz-hero-headline">Homepage Welcome Headline</Label>
              <Input
                id="wiz-hero-headline"
                value={String(heroSection?.content.headline ?? pharmacy.pharmacy_name)}
                onChange={(e) => {
                  if (!heroSection) return;
                  setDraftSections((prev) =>
                    prev.map((sec) =>
                      sec.id === heroSection.id
                        ? { ...sec, content: { ...sec.content, headline: e.target.value } }
                        : sec
                    )
                  );
                }}
                disabled={!canEdit}
              />
            </div>
            <div className="space-y-2">
              <Label>Key Pharmacy Services ({highlights.length})</Label>
              <div className="grid gap-2 sm:grid-cols-2">
                {highlights.map((item, idx) => (
                  <Input
                    key={idx}
                    value={String(item)}
                    onChange={(e) => {
                      if (!servicesSection) return;
                      const updated = [...highlights];
                      updated[idx] = e.target.value;
                      setDraftSections((prev) =>
                        prev.map((sec) =>
                          sec.id === servicesSection.id
                            ? { ...sec, content: { ...sec.content, highlights: updated } }
                            : sec
                        )
                      );
                    }}
                    disabled={!canEdit}
                  />
                ))}
              </div>
            </div>
            {canEdit ? (
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-4 py-2 text-xs font-medium hover:bg-muted/60">
                <Upload className="h-4 w-4 text-teal-600" />
                <span>{isUploading ? "Uploading..." : "Upload Hero Banner Image"}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => void handleFileUpload(e, "hero_banner")}
                  disabled={isUploading}
                />
              </label>
            ) : null}
          </div>
        ) : null}

        {step === 5 ? (
          <div className="space-y-4">
            <h3 className="flex items-center gap-2 font-semibold text-foreground">
              <ShieldCheck className="h-4 w-4 text-teal-600" />
              Step 6 — Regulatory &amp; Compliance Boundary Check
            </h3>
            <div className="space-y-2 rounded-lg border bg-amber-50/50 p-4 text-xs text-amber-950">
              <p className="font-semibold">Informational Website Boundary (Drugs &amp; Magic Remedies Act 1954)</p>
              <p>
                PRIOSIS PHARMA builds an informational store website. Do not advertise guaranteed
                cures for Schedule diseases, online prescription checkout, or unverified certificates.
              </p>
              <p>
                You can enter licence metadata and opt-in pharmacist registration details cleanly inside{" "}
                <Link to="/portal/compliance-center" className="font-semibold text-teal-700 underline">
                  Compliance Center
                </Link>
                .
              </p>
            </div>
          </div>
        ) : null}

        {step === 6 ? (
          <div className="space-y-4">
            <h3 className="flex items-center gap-2 font-semibold text-foreground">
              <CheckCircle2 className="h-4 w-4 text-teal-600" />
              Step 7 — Save Guided Draft &amp; Preview
            </h3>
            <p className="text-sm text-muted-foreground">
              Click <strong>Save Guided Draft</strong> below to apply template{" "}
              <strong>{draftBranding.designPreset}</strong> and your configuration into Draft without
              overwriting your live website yet.
            </p>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <Button
            type="button"
            variant="outline"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
          >
            <ArrowLeft className="h-4 w-4" />
            Previous Step
          </Button>

          {step < WIZARD_STEPS.length - 1 ? (
            <Button
              type="button"
              variant="teal"
              onClick={() => setStep((s) => Math.min(WIZARD_STEPS.length - 1, s + 1))}
            >
              Next Step
              <ArrowRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button
              type="button"
              variant="teal"
              disabled={!canEdit || isSaving}
              onClick={() => void handleFinish()}
            >
              {isSaving ? "Saving Guided Draft..." : "Save Guided Draft"}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
