export interface PlatformBrandConfig {
  name: string;
  tagline: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
}

export interface PlatformSeoConfig {
  title: string;
  description: string;
  ogImageUrl: string | null;
}

export interface PlatformHeroConfig {
  badge: string;
  headline: string;
  description: string;
  primaryCtaLabel: string;
  secondaryCtaLabel: string;
}

export interface PlatformFeature {
  id: string;
  icon: string;
  title: string;
  description: string;
}

export interface PlatformContentSection {
  id: string;
  icon: string;
  eyebrow: string;
  title: string;
  paragraphs: string[];
}

export interface PlatformSiteConfig {
  brand: PlatformBrandConfig;
  seo: PlatformSeoConfig;
  hero: PlatformHeroConfig;
  features: PlatformFeature[];
  sections: PlatformContentSection[];
}

export interface PlatformSiteSettingsRecord {
  draft_config: PlatformSiteConfig;
  published_config: PlatformSiteConfig | null;
  published_at: string | null;
  published_by: string | null;
  created_at: string;
  updated_at: string;
}
