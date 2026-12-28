import { DEFAULT_PLATFORM_SITE_CONFIG } from "./defaultConfig";
import type {
  PlatformContentSection,
  PlatformFeature,
  PlatformSiteConfig,
} from "./types";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;

  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function safeColor(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value
    : fallback;
}

function normalizeFeature(
  value: unknown,
  index: number,
): PlatformFeature | null {
  if (!isRecord(value)) return null;

  const fallback = DEFAULT_PLATFORM_SITE_CONFIG.features[index % DEFAULT_PLATFORM_SITE_CONFIG.features.length];

  return {
    id: text(value.id, `feature-${index + 1}`),
    icon: text(value.icon, fallback.icon),
    title: text(value.title, fallback.title),
    description: text(value.description, fallback.description),
  };
}

function normalizeSection(
  value: unknown,
  index: number,
): PlatformContentSection | null {
  if (!isRecord(value)) return null;

  const fallback = DEFAULT_PLATFORM_SITE_CONFIG.sections[index % DEFAULT_PLATFORM_SITE_CONFIG.sections.length];
  const paragraphs = Array.isArray(value.paragraphs)
    ? value.paragraphs.filter((item): item is string => typeof item === "string")
    : fallback.paragraphs;

  return {
    id: text(value.id, `section-${index + 1}`),
    icon: text(value.icon, fallback.icon),
    eyebrow: text(value.eyebrow, fallback.eyebrow),
    title: text(value.title, fallback.title),
    paragraphs,
  };
}

export function normalizePlatformSiteConfig(
  value: unknown,
): PlatformSiteConfig {
  const source = isRecord(value) ? value : {};
  const brand = isRecord(source.brand) ? source.brand : {};
  const seo = isRecord(source.seo) ? source.seo : {};
  const hero = isRecord(source.hero) ? source.hero : {};

  const features = Array.isArray(source.features)
    ? source.features
        .map(normalizeFeature)
        .filter((item): item is PlatformFeature => item !== null)
    : DEFAULT_PLATFORM_SITE_CONFIG.features;

  const sections = Array.isArray(source.sections)
    ? source.sections
        .map(normalizeSection)
        .filter((item): item is PlatformContentSection => item !== null)
    : DEFAULT_PLATFORM_SITE_CONFIG.sections;

  return {
    brand: {
      name: text(brand.name, DEFAULT_PLATFORM_SITE_CONFIG.brand.name),
      tagline: text(brand.tagline, DEFAULT_PLATFORM_SITE_CONFIG.brand.tagline),
      logoUrl: safeUrl(brand.logoUrl),
      faviconUrl: safeUrl(brand.faviconUrl),
      primaryColor: safeColor(
        brand.primaryColor,
        DEFAULT_PLATFORM_SITE_CONFIG.brand.primaryColor,
      ),
      secondaryColor: safeColor(
        brand.secondaryColor,
        DEFAULT_PLATFORM_SITE_CONFIG.brand.secondaryColor,
      ),
    },
    seo: {
      title: text(seo.title, DEFAULT_PLATFORM_SITE_CONFIG.seo.title),
      description: text(seo.description, DEFAULT_PLATFORM_SITE_CONFIG.seo.description),
      ogImageUrl: safeUrl(seo.ogImageUrl),
    },
    hero: {
      badge: text(hero.badge, DEFAULT_PLATFORM_SITE_CONFIG.hero.badge),
      headline: text(hero.headline, DEFAULT_PLATFORM_SITE_CONFIG.hero.headline),
      description: text(hero.description, DEFAULT_PLATFORM_SITE_CONFIG.hero.description),
      primaryCtaLabel: text(
        hero.primaryCtaLabel,
        DEFAULT_PLATFORM_SITE_CONFIG.hero.primaryCtaLabel,
      ),
      secondaryCtaLabel: text(
        hero.secondaryCtaLabel,
        DEFAULT_PLATFORM_SITE_CONFIG.hero.secondaryCtaLabel,
      ),
    },
    features,
    sections,
  };
}
