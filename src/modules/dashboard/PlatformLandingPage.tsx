import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Building2,
  CheckCircle2,
  FileCheck2,
  Globe,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  type LucideIcon,
} from "lucide-react";
import {
  BILLING_DURATIONS,
  PREMIUM_BENEFITS,
  PREMIUM_DURATION_CATALOG,
  formatInrExact,
} from "@/lib/membershipPricing";
import { PlatformSupportCard } from "@/components/common/PlatformSupportCard";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/useAuth";
import { getPostLoginPath } from "@/lib/rbac";
import { fetchPublicPlatformSettings } from "@/modules/platform-settings/platformSiteService";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "@/modules/platform-settings/defaultConfig";
import {
  buildPlatformStructuredDataGraphs,
  resolvePlatformOrigin,
} from "@/lib/platformStructuredData";
import type { PlatformSiteConfig } from "@/modules/platform-settings/types";

const ICONS: Record<string, LucideIcon> = {
  building: Building2,
  "file-check": FileCheck2,
  globe: Globe,
  lock: LockKeyhole,
  shield: ShieldCheck,
  stethoscope: Stethoscope,
  Building2,
  FileCheck2,
  Globe,
  LockKeyhole,
  ShieldCheck,
  Stethoscope,
};

export function PlatformLandingPage() {
  const { isAuthenticated, profile, memberships } = useAuth();
  const dashboardPath = getPostLoginPath(profile, memberships);

  const [config, setConfig] = useState<PlatformSiteConfig>(
    DEFAULT_PLATFORM_SITE_CONFIG,
  );

  useEffect(() => {
    let active = true;

    fetchPublicPlatformSettings()
      .then((publishedConfig) => {
        if (active && publishedConfig) {
          setConfig(publishedConfig);
        }
      })
      .catch((error) => {
        console.warn("Platform settings unavailable; using defaults.", error);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const { seo, brand } = config;

    document.title = seo.title || brand.name;

    const setMeta = (selector: string, attribute: string, value: string) => {
      let element = document.querySelector<HTMLMetaElement>(selector);

      if (!element) {
        element = document.createElement("meta");
        const [key, name] = selector.match(/\[(name|property)="([^"]+)"\]/)?.slice(1) ?? [];
        if (!key || !name) return;
        element.setAttribute(key, name);
        document.head.appendChild(element);
      }

      element.setAttribute(attribute, value);
    };

    const setCanonical = (url: string) => {
      let element = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');

      if (!element) {
        element = document.createElement("link");
        element.rel = "canonical";
        document.head.appendChild(element);
      }

      element.href = url;
    };

    const canonicalOrigin = resolvePlatformOrigin(config);
    const canonicalUrl = `${canonicalOrigin}/`;
    setCanonical(canonicalUrl);

    const socialTitle = seo.socialTitle || seo.title || brand.name;
    const socialDescription = seo.socialDescription || seo.description;
    const resolvedOgImage = seo.ogImageUrl || `${canonicalOrigin}/og-image.png`;

    setMeta('meta[name="description"]', "content", seo.description);
    setMeta('meta[name="theme-color"]', "content", brand.themeColor || brand.primaryColor);
    setMeta('meta[property="og:type"]', "content", "website");
    setMeta('meta[property="og:locale"]', "content", "en_IN");
    setMeta('meta[property="og:site_name"]', "content", brand.name);
    setMeta('meta[property="og:url"]', "content", canonicalUrl);
    setMeta('meta[property="og:title"]', "content", socialTitle);
    setMeta('meta[property="og:description"]', "content", socialDescription);
    setMeta('meta[property="og:image"]', "content", resolvedOgImage);
    setMeta('meta[property="og:image:alt"]', "content", seo.ogImageAlt || brand.name);

    setMeta('meta[name="twitter:card"]', "content", "summary_large_image");
    setMeta('meta[name="twitter:title"]', "content", socialTitle);
    setMeta('meta[name="twitter:description"]', "content", socialDescription);
    setMeta('meta[name="twitter:image"]', "content", resolvedOgImage);

    if (brand.faviconUrl) {
      let favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');

      if (!favicon) {
        favicon = document.createElement("link");
        favicon.rel = "icon";
        document.head.appendChild(favicon);
      }

      favicon.href = brand.faviconUrl;
    }

    const graphs = buildPlatformStructuredDataGraphs(config, {
      canonicalOrigin,
      pageTitle: seo.title || brand.name,
      pagePath: "/",
    });
    let ldScript = document.querySelector<HTMLScriptElement>(
      'script[data-priosis-platform-ld="true"]'
    );
    if (!ldScript) {
      ldScript = document.createElement("script");
      ldScript.type = "application/ld+json";
      ldScript.setAttribute("data-priosis-platform-ld", "true");
      document.head.appendChild(ldScript);
    }
    ldScript.textContent = JSON.stringify(graphs).replace(/</g, "\\u003c");
  }, [config]);

  return (
    <div className="mx-auto max-w-7xl px-3 py-6 sm:px-6 sm:py-12 lg:px-8">
      <section
        className="rounded-2xl p-5 text-white shadow-lg sm:p-8 lg:p-12"
        style={{
          background: `linear-gradient(135deg, ${config.brand.primaryColor}, ${config.brand.secondaryColor})`,
        }}
      >
        <div className="max-w-3xl space-y-4 sm:space-y-5">
          <Badge
            variant="teal"
            className="border-teal-400/30 bg-teal-500/20 text-teal-100"
          >
            {config.hero.badge || config.brand.name}
          </Badge>

          <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">
            {config.hero.headline}
          </h1>

          <p className="text-sm leading-relaxed text-slate-200 sm:text-lg">
            {config.hero.description}
          </p>

          <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:flex-wrap">
            {isAuthenticated ? (
              <Button asChild variant="teal" size="lg" className="w-full sm:w-auto">
                <Link to={dashboardPath}>
                  Open Dashboard
                </Link>
              </Button>
            ) : (
              <Button asChild variant="teal" size="lg" className="w-full sm:w-auto">
                <Link to="/register">
                  {config.hero.primaryCtaLabel || "Start 7-Day Free Trial"}
                </Link>
              </Button>
            )}

            <Button
              asChild
              variant="outline"
              size="lg"
              className="w-full border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white sm:w-auto"
            >
              <Link to="/login">
                {config.hero.secondaryCtaLabel || "Sign In to Console"}
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <section className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        {config.features.map((feature) => {
          const Icon = ICONS[feature.icon] || ShieldCheck;

          return (
            <Card key={feature.id} className="border-border/80">
              <CardHeader>
                <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50 text-teal-600">
                  <Icon className="h-5 w-5" />
                </div>
                <CardTitle className="text-navy-900">
                  {feature.title}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <CardDescription className="leading-relaxed">
                  {feature.description}
                </CardDescription>
              </CardContent>
            </Card>
          );
        })}
      </section>

      {/* Pricing & 7-Day Free Trial Transparency Section */}
      <section id="pricing" className="mt-14 space-y-6">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <Badge variant="outline" className="mb-2 border-teal-500/40 text-teal-700 dark:text-teal-400">
              <Sparkles className="mr-1 h-3 w-3" />
              Start With Automatic 7-Day Free Trial
            </Badge>
            <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Simple, Transparent Pharmacy Membership
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Every verified Retail or Hospital pharmacy starts automatically with a 7-day trial — zero card or admin approval needed. Upgrade anytime via WhatsApp &amp; manual UPI verification.
            </p>
          </div>
          {!isAuthenticated && (
            <Button asChild variant="teal" size="lg">
              <Link to="/register">Launch Free 7-Day Trial</Link>
            </Button>
          )}
        </div>

        <div className="grid gap-5 md:grid-cols-3">
          {BILLING_DURATIONS.map((duration) => {
            const tier = PREMIUM_DURATION_CATALOG[duration];
            const highlight = duration === "half_yearly";

            return (
              <Card
                key={duration}
                className={`priosis-card-hover flex flex-col justify-between ${
                  highlight ? "border-2 border-teal-500 shadow-md" : "border-border"
                }`}
              >
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-lg">{tier.label}</CardTitle>
                    {tier.badgeText && <Badge variant="teal">{tier.badgeText}</Badge>}
                  </div>
                  <div className="pt-2">
                    <span className="text-3xl font-extrabold text-foreground">
                      {formatInrExact(tier.netAmountPaise / 100)}
                    </span>
                    {tier.discountPercent > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        <span className="line-through">
                          {formatInrExact(tier.baseAmountPaise / 100)}
                        </span>{" "}
                        · Save {tier.discountPercent}%
                      </p>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <ul className="space-y-2 text-xs text-muted-foreground">
                    {PREMIUM_BENEFITS.slice(0, 4).map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  <Button asChild className="w-full" variant={highlight ? "teal" : "outline"}>
                    <Link to={isAuthenticated ? "/portal/billing" : "/register"}>
                      {isAuthenticated ? "Upgrade via WhatsApp" : "Start 7-Day Free Trial"}
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <section className="mt-12 grid gap-6 lg:grid-cols-2">
        {config.sections.map((section) => {
          const Icon = ICONS[section.icon] || ShieldCheck;

          return (
            <Card key={section.id} className="priosis-card-hover">
              <CardHeader>
                <div className="flex items-center gap-2 text-teal-600">
                  <Icon className="h-5 w-5" />
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    {section.eyebrow}
                  </span>
                </div>
                <CardTitle className="text-foreground">
                  {section.title}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm text-muted-foreground">
                {section.paragraphs.map((paragraph, index) => (
                  <p key={`${section.id}-${index}`}>{paragraph}</p>
                ))}
              </CardContent>
            </Card>
          );
        })}
      </section>

      <div className="mt-10">
        <PlatformSupportCard
          contactSettings={config.contactSettings}
          surface="public_section"
        />
      </div>
    </div>
  );
}

