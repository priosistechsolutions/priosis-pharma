import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Building2,
  FileCheck2,
  Globe,
  LockKeyhole,
  ShieldCheck,
  Stethoscope,
  type LucideIcon,
} from "lucide-react";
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
import { getDefaultDashboardPath } from "@/lib/rbac";
import { fetchPublicPlatformSettings } from "@/modules/platform-settings/platformSiteService";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "@/modules/platform-settings/defaultConfig";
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
  const dashboardPath = getDefaultDashboardPath(profile, memberships);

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

    const canonicalUrl = "https://priosispharma.priosis.online/";
    setCanonical(canonicalUrl);

    setMeta('meta[name="description"]', "content", seo.description);
    setMeta('meta[property="og:type"]', "content", "website");
    setMeta('meta[property="og:url"]', "content", canonicalUrl);
    setMeta('meta[property="og:title"]', "content", seo.title || brand.name);
    setMeta('meta[property="og:description"]', "content", seo.description);

    setMeta('meta[name="twitter:card"]', "content", "summary_large_image");
    setMeta('meta[name="twitter:title"]', "content", seo.title || brand.name);
    setMeta('meta[name="twitter:description"]', "content", seo.description);

    const existingOgImage = document.querySelector<HTMLMetaElement>('meta[property="og:image"]');
    const existingTwitterImage = document.querySelector<HTMLMetaElement>('meta[name="twitter:image"]');

    if (seo.ogImageUrl) {
      setMeta('meta[property="og:image"]', "content", seo.ogImageUrl);
      setMeta('meta[name="twitter:image"]', "content", seo.ogImageUrl);
    } else {
      existingOgImage?.remove();
      existingTwitterImage?.remove();
    }

    if (brand.faviconUrl) {
      let favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');

      if (!favicon) {
        favicon = document.createElement("link");
        favicon.rel = "icon";
        document.head.appendChild(favicon);
      }

      favicon.href = brand.faviconUrl;
    }
  }, [config]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <section
        className="rounded-2xl p-8 text-white shadow-lg sm:p-12"
        style={{
          background: `linear-gradient(135deg, ${config.brand.primaryColor}, ${config.brand.secondaryColor})`,
        }}
      >
        <div className="max-w-3xl space-y-5">
          <Badge
            variant="teal"
            className="border-teal-400/30 bg-teal-500/20 text-teal-100"
          >
            {config.hero.badge || config.brand.name}
          </Badge>

          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            {config.hero.headline}
          </h1>

          <p className="text-base text-slate-200 sm:text-lg">
            {config.hero.description}
          </p>

          <div className="flex flex-wrap gap-3 pt-2">
            {isAuthenticated ? (
              <Button asChild variant="teal" size="lg">
                <Link to={dashboardPath}>
                  {config.hero.primaryCtaLabel || "Go to Dashboard"}
                </Link>
              </Button>
            ) : (
              <Button asChild variant="teal" size="lg">
                <Link to="/login">
                  {config.hero.primaryCtaLabel || "Sign In to Console"}
                </Link>
              </Button>
            )}

            <Button
              asChild
              variant="outline"
              size="lg"
              className="border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white"
            >
              <Link to="/login">
                {config.hero.secondaryCtaLabel || "Pharmacy Owner Portal"}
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

      <section className="mt-12 grid gap-6 lg:grid-cols-2">
        {config.sections.map((section) => {
          const Icon = ICONS[section.icon] || ShieldCheck;

          return (
            <Card key={section.id}>
              <CardHeader>
                <div className="flex items-center gap-2 text-teal-600">
                  <Icon className="h-5 w-5" />
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    {section.eyebrow}
                  </span>
                </div>
                <CardTitle className="text-navy-900">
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
    </div>
  );
}

