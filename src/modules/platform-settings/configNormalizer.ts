import {
  DEFAULT_CONTACT_SETTINGS,
  DEFAULT_PLATFORM_SITE_CONFIG,
  DEFAULT_WHATSAPP_ENQUIRY_TEMPLATE,
} from "./defaultConfig.js";
import { normalizeContactEmail, normalizeInternationalPhone } from "./contactUtils.js";
import type {
  PlatformContactSettings,
  PlatformContentSection,
  PlatformFeature,
  PlatformSiteConfig,
} from "./types.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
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

function safePhoneText(value: unknown): string {
  if (typeof value !== "string") return "";
  return normalizeInternationalPhone(value) || value.trim().slice(0, 24);
}

function safeEmailText(value: unknown): string {
  if (typeof value !== "string") return "";
  return normalizeContactEmail(value) || value.trim().slice(0, 120);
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

export function normalizeContactSettings(value: unknown): PlatformContactSettings {
  const source = isRecord(value) ? value : {};
  const membership = isRecord(source.membership) ? source.membership : {};
  const support = isRecord(source.support) ? source.support : {};
  const display = isRecord(source.display) ? source.display : {};

  return {
    membership: {
      whatsappNumber: safePhoneText(membership.whatsappNumber),
      whatsappEnabled: bool(
        membership.whatsappEnabled,
        DEFAULT_CONTACT_SETTINGS.membership.whatsappEnabled
      ),
      whatsappTemplate: text(
        membership.whatsappTemplate,
        DEFAULT_WHATSAPP_ENQUIRY_TEMPLATE
      ),
      email: safeEmailText(membership.email),
      emailEnabled: bool(
        membership.emailEnabled,
        DEFAULT_CONTACT_SETTINGS.membership.emailEnabled
      ),
    },
    support: {
      whatsappNumber: safePhoneText(support.whatsappNumber),
      whatsappEnabled: bool(
        support.whatsappEnabled,
        DEFAULT_CONTACT_SETTINGS.support.whatsappEnabled
      ),
      email: safeEmailText(support.email),
      emailEnabled: bool(
        support.emailEnabled,
        DEFAULT_CONTACT_SETTINGS.support.emailEnabled
      ),
      phoneNumber: safePhoneText(support.phoneNumber),
      phoneEnabled: bool(
        support.phoneEnabled,
        DEFAULT_CONTACT_SETTINGS.support.phoneEnabled
      ),
      supportHours: text(
        support.supportHours,
        DEFAULT_CONTACT_SETTINGS.support.supportHours
      ).slice(0, 120),
    },
    display: {
      showPublicSupportSection: bool(
        display.showPublicSupportSection,
        DEFAULT_CONTACT_SETTINGS.display.showPublicSupportSection
      ),
      showInHeader: bool(
        display.showInHeader,
        DEFAULT_CONTACT_SETTINGS.display.showInHeader
      ),
      showInFooter: bool(
        display.showInFooter,
        DEFAULT_CONTACT_SETTINGS.display.showInFooter
      ),
      showFloatingWhatsapp: bool(
        display.showFloatingWhatsapp,
        DEFAULT_CONTACT_SETTINGS.display.showFloatingWhatsapp
      ),
      showInPharmacyDashboard: bool(
        display.showInPharmacyDashboard,
        DEFAULT_CONTACT_SETTINGS.display.showInPharmacyDashboard
      ),
      showOnAuthPages: bool(
        display.showOnAuthPages,
        DEFAULT_CONTACT_SETTINGS.display.showOnAuthPages
      ),
      showOnPricingPages: bool(
        display.showOnPricingPages,
        DEFAULT_CONTACT_SETTINGS.display.showOnPricingPages
      ),
    },
  };
}

function safeHttpsUrl(value: unknown, fallback = ""): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.toString() : fallback;
  } catch {
    return fallback;
  }
}

function safeToken(value: unknown, maxLength = 120): string {
  if (typeof value !== "string") return "";
  return value.trim().replace(/[^\w.\-=+/]/g, "").slice(0, maxLength);
}

const SAFE_BOT_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{1,60}$/;
const SAFE_VERIFICATION_META_REGEX = /^[a-z0-9][a-z0-9._-]{2,60}$/;

export function normalizePlatformSiteConfig(
  value: unknown,
): PlatformSiteConfig {
  const source = isRecord(value) ? value : {};
  const brand = isRecord(source.brand) ? source.brand : {};
  const brandSocial = isRecord(brand.verifiedSocialLinks) ? brand.verifiedSocialLinks : {};
  const seo = isRecord(source.seo) ? source.seo : {};
  const seoAi = isRecord(seo.aiDiscovery) ? seo.aiDiscovery : {};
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

  const otherVerificationMeta = Array.isArray(seo.otherVerificationMeta)
    ? seo.otherVerificationMeta
        .filter((item): item is Record<string, unknown> => isRecord(item))
        .map((item) => ({
          provider: text(item.provider, "").trim().slice(0, 60),
          metaName: text(item.metaName, "").trim().toLowerCase(),
          token: safeToken(item.token, 128),
        }))
        .filter(
          (item) =>
            item.provider.length > 0 &&
            SAFE_VERIFICATION_META_REGEX.test(item.metaName) &&
            item.token.length > 0,
        )
        .slice(0, 8)
    : DEFAULT_PLATFORM_SITE_CONFIG.seo.otherVerificationMeta;

  const blockedAiCrawlers = Array.isArray(seoAi.blockedAiCrawlers)
    ? Array.from(
        new Set(
          seoAi.blockedAiCrawlers
            .filter((b): b is string => typeof b === "string")
            .map((b) => b.trim())
            .filter((b) => SAFE_BOT_NAME_REGEX.test(b)),
        ),
      ).slice(0, 20)
    : DEFAULT_PLATFORM_SITE_CONFIG.seo.aiDiscovery.blockedAiCrawlers;

  const seoTitle = text(seo.title, DEFAULT_PLATFORM_SITE_CONFIG.seo.title);
  const seoDescription = text(seo.description, DEFAULT_PLATFORM_SITE_CONFIG.seo.description);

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
      themeColor: safeColor(
        brand.themeColor,
        DEFAULT_PLATFORM_SITE_CONFIG.brand.themeColor,
      ),
      organizationLegalIdentity:
        typeof brand.organizationLegalIdentity === "string" &&
        brand.organizationLegalIdentity.trim()
          ? brand.organizationLegalIdentity.trim().slice(0, 140)
          : null,
      officialWebsiteUrl: safeHttpsUrl(
        brand.officialWebsiteUrl,
        DEFAULT_PLATFORM_SITE_CONFIG.brand.officialWebsiteUrl,
      ),
      verifiedSocialLinks: {
        linkedin: safeHttpsUrl(brandSocial.linkedin, ""),
        x: safeHttpsUrl(brandSocial.x, ""),
        facebook: safeHttpsUrl(brandSocial.facebook, ""),
        instagram: safeHttpsUrl(brandSocial.instagram, ""),
        youtube: safeHttpsUrl(brandSocial.youtube, ""),
      },
    },
    seo: {
      title: seoTitle,
      description: seoDescription,
      ogImageUrl: safeUrl(seo.ogImageUrl),
      ogImageAlt: text(seo.ogImageAlt, DEFAULT_PLATFORM_SITE_CONFIG.seo.ogImageAlt).slice(0, 220),
      socialTitle: text(
        seo.socialTitle,
        seo.title && typeof seo.title === "string"
          ? seo.title
          : DEFAULT_PLATFORM_SITE_CONFIG.seo.socialTitle,
      ).slice(0, 140),
      socialDescription: text(
        seo.socialDescription,
        seo.description && typeof seo.description === "string"
          ? seo.description
          : DEFAULT_PLATFORM_SITE_CONFIG.seo.socialDescription,
      ).slice(0, 320),
      googleSiteVerification: safeToken(seo.googleSiteVerification, 128),
      bingSiteVerification: safeToken(seo.bingSiteVerification, 128),
      otherVerificationMeta,
      aiDescription: text(
        seo.aiDescription,
        DEFAULT_PLATFORM_SITE_CONFIG.seo.aiDescription,
      ).slice(0, 1200),
      aiDiscovery: {
        llmsEnabled: bool(
          seoAi.llmsEnabled,
          DEFAULT_PLATFORM_SITE_CONFIG.seo.aiDiscovery.llmsEnabled,
        ),
        allowSearchCrawlers: bool(
          seoAi.allowSearchCrawlers,
          DEFAULT_PLATFORM_SITE_CONFIG.seo.aiDiscovery.allowSearchCrawlers,
        ),
        allowAiTrainingCrawlers: bool(
          seoAi.allowAiTrainingCrawlers,
          DEFAULT_PLATFORM_SITE_CONFIG.seo.aiDiscovery.allowAiTrainingCrawlers,
        ),
        blockedAiCrawlers,
      },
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
    contactSettings: normalizeContactSettings(source.contactSettings),
  };
}
