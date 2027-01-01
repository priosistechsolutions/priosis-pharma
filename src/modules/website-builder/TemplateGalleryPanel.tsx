import { useMemo, useState } from "react";
import {
  Check,
  Crown,
  Eye,
  Lock,
  Maximize2,
  Monitor,
  Search,
  Smartphone,
  Sparkles,
  Tablet,
} from "lucide-react";
import {
  TEMPLATE_CATEGORY_LABELS,
  isTemplateAllowedForPlan,
  mergeTemplateCatalog,
  type DesignPresetDefinition,
  type TemplateCategory,
} from "@/modules/website-builder/templateRegistry";
import { TemplatePreviewCard } from "@/modules/website-builder/TemplatePreviewCard";
import { PharmacyTemplateRenderer } from "@/modules/website-builder/PharmacyTemplateRenderer";
import type {
  Pharmacy,
  PublicPharmacySite,
  WebsiteBrandingConfig,
  WebsiteSectionConfig,
  WebsiteTemplate,
} from "@/types/database";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

interface TemplateGalleryPanelProps {
  pharmacy: Pharmacy;
  dbTemplates?: WebsiteTemplate[];
  currentTemplateCode: string;
  currentBranding: WebsiteBrandingConfig;
  currentSections: WebsiteSectionConfig[];
  isTrial: boolean;
  isPremium: boolean;
  isReadOnly: boolean;
  canEdit: boolean;
  isSwitching?: boolean;
  onApplyTemplate: (
    template: DesignPresetDefinition,
    options: { preserveColors: boolean; reorderSections: boolean }
  ) => Promise<void>;
  onSelectForUpgradePrompt?: () => void;
}

export function TemplateGalleryPanel({
  pharmacy,
  dbTemplates,
  currentTemplateCode,
  currentBranding,
  currentSections,
  isTrial,
  isPremium,
  isReadOnly,
  canEdit,
  isSwitching = false,
  onApplyTemplate,
  onSelectForUpgradePrompt,
}: TemplateGalleryPanelProps) {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<TemplateCategory | "all">("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "retail" | "hospital">("all");
  const [tierFilter, setTierFilter] = useState<"all" | "trial" | "premium">("all");

  const [previewTemplate, setPreviewTemplate] = useState<DesignPresetDefinition | null>(null);
  const [previewViewport, setPreviewViewport] = useState<
    "desktop" | "tablet" | "mobile" | "fullscreen"
  >("desktop");

  const [confirmSwitchTemplate, setConfirmSwitchTemplate] =
    useState<DesignPresetDefinition | null>(null);
  const [preserveColors, setPreserveColors] = useState(false);
  const [reorderSections, setReorderSections] = useState(true);

  const catalog = useMemo(() => {
    return mergeTemplateCatalog(dbTemplates).filter((t) => !t.isRetired);
  }, [dbTemplates]);

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((t) => {
      if (categoryFilter !== "all" && t.category !== categoryFilter) return false;
      if (typeFilter !== "all" && !t.supportedPharmacyTypes.includes(typeFilter)) return false;
      if (tierFilter === "trial" && !t.availableInTrial) return false;
      if (tierFilter === "premium" && t.availableInTrial) return false;
      if (
        q &&
        !t.name.toLowerCase().includes(q) &&
        !t.description.toLowerCase().includes(q) &&
        !t.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [catalog, search, categoryFilter, typeFilter, tierFilter]);

  const siteSummary: PublicPharmacySite = {
    pharmacy_id: pharmacy.id,
    slug: pharmacy.slug,
    pharmacy_name: pharmacy.pharmacy_name,
    pharmacy_type: pharmacy.pharmacy_type,
    organization_name: pharmacy.organization_name,
    public_email: pharmacy.public_email,
    public_phone: pharmacy.public_phone,
    address_line1: pharmacy.address_line1,
    address_line2: pharmacy.address_line2,
    city: pharmacy.city,
    state: pharmacy.state,
    postal_code: pharmacy.postal_code,
    country: pharmacy.country,
    platform_verification_status: pharmacy.platform_verification_status,
    regulatory_disclaimer: pharmacy.regulatory_disclaimer,
    compliance_module_config: pharmacy.compliance_module_config,
    primary_domain: null,
  };

  const previewBranding: WebsiteBrandingConfig | null = previewTemplate
    ? {
        ...currentBranding,
        ...previewTemplate.brandingDefaults,
        designPreset: previewTemplate.code,
        headerLayout: previewTemplate.headerLayout,
        heroStyle: previewTemplate.heroStyle,
        cardStyle: previewTemplate.cardStyle,
        borderRadiusScale: previewTemplate.borderRadiusScale,
        sectionSpacing: previewTemplate.sectionSpacing,
        servicesLayout: previewTemplate.servicesLayout,
        galleryLayout: previewTemplate.galleryLayout,
        businessName: currentBranding.businessName || pharmacy.pharmacy_name,
      }
    : null;

  const viewportWidthClass =
    previewViewport === "mobile"
      ? "max-w-[375px]"
      : previewViewport === "tablet"
        ? "max-w-[768px]"
        : previewViewport === "fullscreen"
          ? "max-w-full"
          : "max-w-[1180px]";

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Sparkles className="h-5 w-5 text-teal-600" />
                20 Prebuilt Pharmacy Templates
              </CardTitle>
              <CardDescription>
                {isPremium
                  ? "PRIOSIS Premium active — all 20 templates unlocked with safe switching."
                  : isTrial
                    ? "7-Day Free Trial includes Clinical Modern, Hospital Care & Minimal Care. Upgrade to unlock all 20."
                    : "Preview templates below. Activate or renew membership to switch templates."}
              </CardDescription>
            </div>
            <Badge variant="outline">
              {filteredTemplates.length} of {catalog.length} shown
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative sm:col-span-2">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Search templates"
                className="pl-9"
                placeholder="Search templates by name, mood, or specialty..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(["all", "trial", "premium"] as const).map((tier) => (
                <Button
                  key={tier}
                  type="button"
                  size="sm"
                  variant={tierFilter === tier ? "teal" : "outline"}
                  onClick={() => setTierFilter(tier)}
                >
                  {tier === "all" ? "All Tiers" : tier === "trial" ? "Free Trial (3)" : "Premium"}
                </Button>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(["all", "retail", "hospital"] as const).map((t) => (
                <Button
                  key={t}
                  type="button"
                  size="sm"
                  variant={typeFilter === t ? "default" : "outline"}
                  onClick={() => setTypeFilter(t)}
                  className="capitalize"
                >
                  {t === "all" ? "All Pharmacies" : t}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={categoryFilter === "all" ? "default" : "outline"}
              onClick={() => setCategoryFilter("all")}
            >
              All Categories
            </Button>
            {(Object.keys(TEMPLATE_CATEGORY_LABELS) as TemplateCategory[]).map((cat) => (
              <Button
                key={cat}
                type="button"
                size="sm"
                variant={categoryFilter === cat ? "default" : "outline"}
                onClick={() => setCategoryFilter(cat)}
              >
                {TEMPLATE_CATEGORY_LABELS[cat]}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filteredTemplates.map((tpl) => {
          const isCurrent = tpl.code === currentTemplateCode;
          const allowed = isTemplateAllowedForPlan(tpl, { isTrial, isPremium, isReadOnly });

          return (
            <Card
              key={tpl.code}
              className={`flex flex-col overflow-hidden transition-shadow hover:shadow-md ${
                isCurrent ? "border-teal-600 ring-1 ring-teal-600" : ""
              }`}
            >
              <CardContent className="flex flex-1 flex-col gap-3 p-4">
                <TemplatePreviewCard template={tpl} />

                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold text-foreground">{tpl.name}</h3>
                    <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                      {TEMPLATE_CATEGORY_LABELS[tpl.category]}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {tpl.isFeatured ? <Badge variant="teal">Featured</Badge> : null}
                    {tpl.availableInTrial ? (
                      <Badge variant="success">Trial Ready</Badge>
                    ) : (
                      <Badge variant="warning" className="gap-1">
                        <Crown className="h-3 w-3" />
                        Premium
                      </Badge>
                    )}
                  </div>
                </div>

                <p className="line-clamp-2 flex-1 text-xs leading-relaxed text-muted-foreground">
                  {tpl.description}
                </p>

                <div className="flex flex-wrap gap-1 text-[10px] text-muted-foreground">
                  <span className="rounded bg-muted px-1.5 py-0.5">{tpl.headerLayout}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5">{tpl.heroStyle}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5">{tpl.servicesLayout}</span>
                </div>

                <div className="mt-1 flex flex-wrap gap-2 border-t pt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      setPreviewTemplate(tpl);
                      setPreviewViewport("desktop");
                    }}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Live Preview
                  </Button>

                  {isCurrent ? (
                    <Button type="button" size="sm" variant="secondary" disabled className="flex-1">
                      <Check className="h-3.5 w-3.5" />
                      Active Draft
                    </Button>
                  ) : allowed && canEdit ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="teal"
                      className="flex-1"
                      onClick={() => setConfirmSwitchTemplate(tpl)}
                    >
                      Use Template
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={onSelectForUpgradePrompt}
                    >
                      <Lock className="h-3.5 w-3.5" />
                      {isReadOnly ? "Renew to Use" : "Unlock Premium"}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Live Multi-Viewport Preview Dialog */}
      <Dialog
        open={Boolean(previewTemplate)}
        onOpenChange={(open) => {
          if (!open) setPreviewTemplate(null);
        }}
      >
        <DialogContent
          className={
            previewViewport === "fullscreen"
              ? "max-w-[96vw] sm:max-w-[96vw]"
              : "max-w-[95vw] sm:max-w-5xl"
          }
        >
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <div>
                <DialogTitle>Live Preview: {previewTemplate?.name}</DialogTitle>
                <DialogDescription>
                  Interactive draft simulation with your pharmacy details preserved.
                </DialogDescription>
              </div>
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    { key: "desktop", label: "Desktop", icon: Monitor },
                    { key: "tablet", label: "Tablet", icon: Tablet },
                    { key: "mobile", label: "Mobile", icon: Smartphone },
                    { key: "fullscreen", label: "Full", icon: Maximize2 },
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
                    <span className="hidden sm:inline">{label}</span>
                  </Button>
                ))}
              </div>
            </div>
          </DialogHeader>

          {previewBranding ? (
            <div className="max-h-[65dvh] overflow-auto rounded-lg border bg-slate-100 p-2 sm:p-4">
              <div className={`mx-auto overflow-hidden rounded border bg-white shadow ${viewportWidthClass}`}>
                <PharmacyTemplateRenderer
                  site={siteSummary}
                  branding={previewBranding}
                  sections={currentSections}
                  disclosures={[]}
                  activePage="home"
                  previewMode
                />
              </div>
            </div>
          ) : null}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setPreviewTemplate(null)}>
              Close
            </Button>
            {previewTemplate &&
            previewTemplate.code !== currentTemplateCode &&
            canEdit &&
            isTemplateAllowedForPlan(previewTemplate, { isTrial, isPremium, isReadOnly }) ? (
              <Button
                type="button"
                variant="teal"
                onClick={() => {
                  const chosen = previewTemplate;
                  setPreviewTemplate(null);
                  setConfirmSwitchTemplate(chosen);
                }}
              >
                Switch Draft to {previewTemplate.name}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Safe Template Switching Confirmation Dialog */}
      <Dialog
        open={Boolean(confirmSwitchTemplate)}
        onOpenChange={(open) => {
          if (!open) setConfirmSwitchTemplate(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Switch Draft Template to {confirmSwitchTemplate?.name}?</DialogTitle>
            <DialogDescription>
              Safe switching updates ONLY your draft website layout. Your live published site,
              business profile, uploaded logo/media, compliance notices, SEO metadata, and custom
              domains stay 100% preserved.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-sm">
            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <Label htmlFor="preserve-colors-switch" className="cursor-pointer space-y-0.5">
                <span className="block font-medium">Keep my existing brand colors</span>
                <span className="block text-xs text-muted-foreground">
                  Off: adopt {confirmSwitchTemplate?.name} color palette cleanly.
                </span>
              </Label>
              <Switch
                id="preserve-colors-switch"
                checked={preserveColors}
                onCheckedChange={setPreserveColors}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <Label htmlFor="reorder-sections-switch" className="cursor-pointer space-y-0.5">
                <span className="block font-medium">Apply template section sequence</span>
                <span className="block text-xs text-muted-foreground">
                  Recommended: arranges your existing section copy into this template layout.
                </span>
              </Label>
              <Switch
                id="reorder-sections-switch"
                checked={reorderSections}
                onCheckedChange={setReorderSections}
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmSwitchTemplate(null)}
              disabled={isSwitching}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="teal"
              disabled={isSwitching || !confirmSwitchTemplate}
              onClick={async () => {
                if (!confirmSwitchTemplate) return;
                const chosen = confirmSwitchTemplate;
                await onApplyTemplate(chosen, { preserveColors, reorderSections });
                setConfirmSwitchTemplate(null);
              }}
            >
              {isSwitching ? "Applying..." : "Apply to Draft Safely"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
