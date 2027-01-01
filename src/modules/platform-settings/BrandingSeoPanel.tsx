import { useState } from "react";
import {
  AlertTriangle,
  Bot,
  Eye,
  Globe,
  RotateCcw,
  SearchCheck,
  Share2,
  ShieldCheck,
  Upload,
} from "lucide-react";
import {
  buildPlatformStructuredDataGraphs,
  resolvePlatformOrigin,
} from "@/lib/platformStructuredData";
import type { PlatformSiteConfig, VerificationTokenEntry } from "./types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

interface BrandingSeoPanelProps {
  config: PlatformSiteConfig;
  uploading: string | null;
  onChange: (next: PlatformSiteConfig) => void;
  onUpload: (
    event: React.ChangeEvent<HTMLInputElement>,
    kind: "logo" | "favicon" | "og_image"
  ) => Promise<void>;
  onRestoreDefaults: () => void;
}

export function BrandingSeoPanel({
  config,
  uploading,
  onChange,
  onUpload,
  onRestoreDefaults,
}: BrandingSeoPanelProps) {
  const [newProvider, setNewProvider] = useState("");
  const [newMetaName, setNewMetaName] = useState("");
  const [newToken, setNewToken] = useState("");
  const [crawlersDraft, setCrawlersDraft] = useState(
    config.seo.aiDiscovery.blockedAiCrawlers.join(", ")
  );

  const { brand, seo } = config;
  const canonicalOrigin = resolvePlatformOrigin(config);
  const effectiveOgImage = seo.ogImageUrl || `${canonicalOrigin}/og-image.png`;
  const effectiveFavicon = brand.faviconUrl || "/favicon.svg";
  const effectiveSocialTitle = seo.socialTitle || seo.title || brand.name;
  const effectiveSocialDesc = seo.socialDescription || seo.description;

  const updateBrand = (patch: Partial<PlatformSiteConfig["brand"]>) =>
    onChange({
      ...config,
      brand: { ...brand, ...patch },
    });

  const updateSocial = (patch: Partial<PlatformSiteConfig["brand"]["verifiedSocialLinks"]>) =>
    onChange({
      ...config,
      brand: {
        ...brand,
        verifiedSocialLinks: { ...brand.verifiedSocialLinks, ...patch },
      },
    });

  const updateSeo = (patch: Partial<PlatformSiteConfig["seo"]>) =>
    onChange({
      ...config,
      seo: { ...seo, ...patch },
    });

  const updateAiDiscovery = (patch: Partial<PlatformSiteConfig["seo"]["aiDiscovery"]>) =>
    onChange({
      ...config,
      seo: {
        ...seo,
        aiDiscovery: { ...seo.aiDiscovery, ...patch },
      },
    });

  const handleAddVerificationToken = () => {
    const provider = newProvider.trim();
    const metaName = newMetaName.trim().toLowerCase();
    const token = newToken.trim();
    if (!provider || !/^[a-z0-9][a-z0-9._-]{2,60}$/.test(metaName) || !token) return;
    const entry: VerificationTokenEntry = { provider, metaName, token };
    updateSeo({
      otherVerificationMeta: [...seo.otherVerificationMeta.slice(0, 7), entry],
    });
    setNewProvider("");
    setNewMetaName("");
    setNewToken("");
  };

  const jsonLdPreview = buildPlatformStructuredDataGraphs(config, {
    canonicalOrigin,
    pagePath: "/",
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50/50 p-4 dark:border-teal-900 dark:bg-teal-950/20">
        <div>
          <p className="text-sm font-semibold text-foreground">
            Platform Brand Identity, Global SEO, Social Previews &amp; AI Discovery
          </p>
          <p className="text-xs text-muted-foreground">
            Published changes dynamically update initial SSR metadata,{" "}
            <code className="font-mono">og:image</code>, verification meta tags,{" "}
            <code className="font-mono">sitemap.xml</code>, <code className="font-mono">robots.txt</code>, and{" "}
            <code className="font-mono">llms.txt</code> without code redeployment. Customer custom domains remain strictly white-labeled.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRestoreDefaults}>
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          Restore Branding &amp; SEO Defaults
        </Button>
      </div>

      {/* Brand Identity & Visual Assets */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-teal-600" />
            Official Platform Identity &amp; Brand Assets
          </CardTitle>
          <CardDescription>
            Official logo, favicon, theme colors, public organization name, canonical URL, and verified social profiles.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="plat-brand-name">Platform Name</Label>
              <Input
                id="plat-brand-name"
                value={brand.name}
                onChange={(e) => updateBrand({ name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plat-brand-tagline">Platform Tagline</Label>
              <Input
                id="plat-brand-tagline"
                value={brand.tagline}
                onChange={(e) => updateBrand({ tagline: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plat-org-identity">Public Organization Identity (Optional)</Label>
              <Input
                id="plat-org-identity"
                placeholder="e.g., Priosis Tech Solutions"
                value={brand.organizationLegalIdentity ?? ""}
                onChange={(e) =>
                  updateBrand({ organizationLegalIdentity: e.target.value.trim() ? e.target.value : null })
                }
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="plat-official-url">Official Platform HTTPS URL</Label>
              <Input
                id="plat-official-url"
                placeholder="https://priosispharma.priosis.online/"
                value={brand.officialWebsiteUrl}
                onChange={(e) => updateBrand({ officialWebsiteUrl: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plat-theme-color">Browser Theme Color</Label>
              <div className="flex gap-2">
                <Input
                  id="plat-theme-color"
                  type="color"
                  className="h-9 w-12 p-1"
                  value={brand.themeColor || "#0B1F3A"}
                  onChange={(e) => updateBrand({ themeColor: e.target.value })}
                />
                <Input
                  value={brand.themeColor}
                  onChange={(e) => updateBrand({ themeColor: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plat-primary-color">Primary Brand Color</Label>
              <div className="flex gap-2">
                <Input
                  id="plat-primary-color"
                  type="color"
                  className="h-9 w-12 p-1"
                  value={brand.primaryColor}
                  onChange={(e) => updateBrand({ primaryColor: e.target.value })}
                />
                <Input
                  value={brand.primaryColor}
                  onChange={(e) => updateBrand({ primaryColor: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plat-secondary-color">Secondary Brand Color</Label>
              <div className="flex gap-2">
                <Input
                  id="plat-secondary-color"
                  type="color"
                  className="h-9 w-12 p-1"
                  value={brand.secondaryColor}
                  onChange={(e) => updateBrand({ secondaryColor: e.target.value })}
                />
                <Input
                  value={brand.secondaryColor}
                  onChange={(e) => updateBrand({ secondaryColor: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="grid gap-5 border-t pt-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label>Official Platform Logo</Label>
              <div className="flex h-20 items-center justify-center rounded-lg border bg-muted/30 p-3">
                <img
                  src={brand.logoUrl || "/logo.svg"}
                  alt="Platform Logo Preview"
                  className="max-h-14 max-w-full object-contain"
                />
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted/50">
                <Upload className="h-3.5 w-3.5 text-teal-600" />
                <span>{uploading === "logo" ? "Uploading..." : "Upload Logo (PNG/JPG/WEBP/SVG)"}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="sr-only"
                  disabled={uploading !== null}
                  onChange={(e) => void onUpload(e, "logo")}
                />
              </label>
            </div>

            <div className="space-y-2">
              <Label>Favicon Source Asset</Label>
              <div className="flex h-20 items-center justify-center rounded-lg border bg-muted/30 p-3">
                <img
                  src={effectiveFavicon}
                  alt="Platform Favicon Preview"
                  className="h-12 w-12 rounded object-contain"
                />
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted/50">
                <Upload className="h-3.5 w-3.5 text-teal-600" />
                <span>{uploading === "favicon" ? "Uploading..." : "Upload Favicon (PNG/ICO/SVG)"}</span>
                <input
                  type="file"
                  accept="image/png,image/x-icon,image/vnd.microsoft.icon,image/svg+xml"
                  className="sr-only"
                  disabled={uploading !== null}
                  onChange={(e) => void onUpload(e, "favicon")}
                />
              </label>
            </div>

            <div className="space-y-2">
              <Label>Open Graph Image (1200×630)</Label>
              <div className="flex h-20 items-center justify-center overflow-hidden rounded-lg border bg-muted/30">
                <img
                  src={effectiveOgImage}
                  alt={seo.ogImageAlt}
                  className="h-full w-full object-cover"
                />
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted/50">
                <Upload className="h-3.5 w-3.5 text-teal-600" />
                <span>{uploading === "og_image" ? "Uploading..." : "Upload Custom OG Image"}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  disabled={uploading !== null}
                  onChange={(e) => void onUpload(e, "og_image")}
                />
              </label>
            </div>
          </div>

          <div className="grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-5">
            {(
              [
                ["linkedin", "LinkedIn URL"],
                ["x", "X (Twitter) URL"],
                ["facebook", "Facebook URL"],
                ["instagram", "Instagram URL"],
                ["youtube", "YouTube URL"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="space-y-1">
                <Label htmlFor={`plat-soc-${key}`} className="text-xs">
                  {label}
                </Label>
                <Input
                  id={`plat-soc-${key}`}
                  placeholder="https://..."
                  value={brand.verifiedSocialLinks[key]}
                  onChange={(e) => updateSocial({ [key]: e.target.value })}
                />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* SEO, Social Previews & Search Verification */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <SearchCheck className="h-4 w-4 text-teal-600" />
              Search Engine Metadata &amp; Ownership Verification
            </CardTitle>
            <CardDescription>
              Verification meta tokens are emitted dynamically on published pages. Leave blank if unverified; never invent tokens.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="plat-seo-title">Default SEO Title</Label>
              <Input
                id="plat-seo-title"
                value={seo.title}
                onChange={(e) => updateSeo({ title: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plat-seo-desc">Default Meta Description</Label>
              <Textarea
                id="plat-seo-desc"
                rows={2}
                value={seo.description}
                onChange={(e) => updateSeo({ description: e.target.value })}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="plat-og-title">Social Sharing Title (OG / X)</Label>
                <Input
                  id="plat-og-title"
                  value={seo.socialTitle}
                  onChange={(e) => updateSeo({ socialTitle: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plat-og-alt">Open Graph Image Alt Text</Label>
                <Input
                  id="plat-og-alt"
                  value={seo.ogImageAlt}
                  onChange={(e) => updateSeo({ ogImageAlt: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plat-og-desc">Social Sharing Description</Label>
              <Textarea
                id="plat-og-desc"
                rows={2}
                value={seo.socialDescription}
                onChange={(e) => updateSeo({ socialDescription: e.target.value })}
              />
            </div>

            <div className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="plat-gsc-token">Google Search Console Verification Token</Label>
                <Input
                  id="plat-gsc-token"
                  placeholder="google-site-verification content value"
                  value={seo.googleSiteVerification}
                  onChange={(e) => updateSeo({ googleSiteVerification: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plat-bing-token">Bing Webmaster Tools Token (msvalidate.01)</Label>
                <Input
                  id="plat-bing-token"
                  placeholder="msvalidate.01 content value"
                  value={seo.bingSiteVerification}
                  onChange={(e) => updateSeo({ bingSiteVerification: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
              <p className="text-xs font-medium text-foreground">
                Additional Provider Verification Tokens
              </p>
              {seo.otherVerificationMeta.map((entry, idx) => (
                <div key={`${entry.metaName}-${idx}`} className="flex items-center justify-between gap-2 text-xs">
                  <span>
                    <strong>{entry.provider}</strong> (<code>{entry.metaName}</code>):{" "}
                    <code className="break-all">{entry.token}</code>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      updateSeo({
                        otherVerificationMeta: seo.otherVerificationMeta.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <div className="grid gap-2 pt-1 sm:grid-cols-3">
                <Input
                  placeholder="Provider (e.g., Yandex)"
                  value={newProvider}
                  onChange={(e) => setNewProvider(e.target.value)}
                />
                <Input
                  placeholder="Meta name (e.g., yandex-verification)"
                  value={newMetaName}
                  onChange={(e) => setNewMetaName(e.target.value)}
                />
                <div className="flex gap-1.5">
                  <Input
                    placeholder="Token"
                    value={newToken}
                    onChange={(e) => setNewToken(e.target.value)}
                  />
                  <Button type="button" size="sm" variant="outline" onClick={handleAddVerificationToken}>
                    Add
                  </Button>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Live Previews (Favicon + Social Card) */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Eye className="h-4 w-4 text-teal-600" />
              Live Favicon &amp; Social Sharing Preview
            </CardTitle>
            <CardDescription>
              Preview browser tab rendering and Open Graph / WhatsApp / LinkedIn / X share cards.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Browser Tab Previews */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Live Browser Tab Previews
              </p>
              <div className="rounded-t-lg border bg-slate-100 p-2 dark:bg-slate-800">
                <div className="inline-flex max-w-full items-center gap-2 rounded-md bg-white px-3 py-1.5 text-xs shadow-sm dark:bg-slate-900">
                  <img src={effectiveFavicon} alt="Favicon Light" className="h-4 w-4 shrink-0 rounded-sm" />
                  <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                    {seo.title || brand.name}
                  </span>
                </div>
              </div>
              <div className="rounded-b-lg border border-t-0 bg-slate-950 p-2">
                <div className="inline-flex max-w-full items-center gap-2 rounded-md bg-slate-900 px-3 py-1.5 text-xs text-slate-100">
                  <img src={effectiveFavicon} alt="Favicon Dark" className="h-4 w-4 shrink-0 rounded-sm" />
                  <span className="truncate font-medium">{seo.title || brand.name}</span>
                </div>
              </div>
            </div>

            {/* Social Share Card Preview */}
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Share2 className="h-3.5 w-3.5" />
                Social Link Card Preview (1200×630)
              </p>
              <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
                <img
                  src={effectiveOgImage}
                  alt={seo.ogImageAlt}
                  className="aspect-[1200/630] w-full border-b object-cover"
                />
                <div className="space-y-1 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-teal-600">
                    {new URL(canonicalOrigin).hostname}
                  </p>
                  <p className="line-clamp-1 text-sm font-bold text-foreground">
                    {effectiveSocialTitle}
                  </p>
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {effectiveSocialDesc}
                  </p>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                External platforms (WhatsApp, LinkedIn, X, Facebook) cache link previews independently until refreshed by each network.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* AI Discovery & Crawler Governance */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bot className="h-4 w-4 text-teal-600" />
            AI &amp; Search Crawler Preferences (<code className="font-mono">llms.txt</code> &amp;{" "}
            <code className="font-mono">robots.txt</code>)
          </CardTitle>
          <CardDescription>
            Distinguish public search engine indexing from AI model training crawlers. Never treat{" "}
            <code className="font-mono">robots.txt</code> or <code className="font-mono">llms.txt</code> as authorization or indexing guarantees.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <div>
                <Label htmlFor="ai-llms-enabled" className="text-sm font-medium">
                  Publish <code className="font-mono">/llms.txt</code>
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Optional public summary of features, INR pricing, and legal URLs.
                </p>
              </div>
              <Switch
                id="ai-llms-enabled"
                checked={seo.aiDiscovery.llmsEnabled}
                onCheckedChange={(checked) => updateAiDiscovery({ llmsEnabled: checked })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <div>
                <Label htmlFor="ai-search-crawlers" className="text-sm font-medium">
                  Allow Public Search Crawlers
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Permits standard search indexing of public landing &amp; legal pages only.
                </p>
              </div>
              <Switch
                id="ai-search-crawlers"
                checked={seo.aiDiscovery.allowSearchCrawlers}
                onCheckedChange={(checked) => updateAiDiscovery({ allowSearchCrawlers: checked })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <div>
                <Label htmlFor="ai-training-crawlers" className="text-sm font-medium">
                  Allow AI Training Crawlers
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Off by default; disallows AI training agents listed below in robots.txt.
                </p>
              </div>
              <Switch
                id="ai-training-crawlers"
                checked={seo.aiDiscovery.allowAiTrainingCrawlers}
                onCheckedChange={(checked) =>
                  updateAiDiscovery({ allowAiTrainingCrawlers: checked })
                }
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="plat-ai-desc">Public AI-Readable Platform Description (<code className="font-mono">llms.txt</code>)</Label>
            <Textarea
              id="plat-ai-desc"
              rows={3}
              value={seo.aiDescription}
              onChange={(e) => updateSeo({ aiDescription: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="plat-blocked-bots">
              AI Training User-Agents Disallowed When Training Opt-In Is Off
            </Label>
            <Input
              id="plat-blocked-bots"
              value={crawlersDraft}
              onChange={(e) => {
                setCrawlersDraft(e.target.value);
                const list = e.target.value
                  .split(",")
                  .map((s) => s.trim())
                  .filter((s) => /^[A-Za-z0-9._-]+$/.test(s));
                updateAiDiscovery({ blockedAiCrawlers: list });
              }}
              placeholder="GPTBot, Google-Extended, CCBot, ClaudeBot, anthropic-ai"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
            <Globe className="h-4 w-4 text-teal-600" />
            <span>
              Structured Schema.org Preview: <Badge variant="outline">Organization</Badge>{" "}
              <Badge variant="outline">WebSite</Badge>{" "}
              <Badge variant="outline">SoftwareApplication</Badge>{" "}
              <Badge variant="outline">{jsonLdPreview.length} active graph nodes</Badge>
            </span>
            <span className="ml-auto flex items-center gap-1 text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5" />
              /admin, /portal, auth &amp; draft paths remain excluded
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
