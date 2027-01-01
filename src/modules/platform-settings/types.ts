export interface PlatformSocialLinks {
  linkedin: string;
  x: string;
  facebook: string;
  instagram: string;
  youtube: string;
}

export interface PlatformBrandConfig {
  name: string;
  tagline: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  themeColor: string;
  organizationLegalIdentity: string | null;
  officialWebsiteUrl: string;
  verifiedSocialLinks: PlatformSocialLinks;
}

export interface PlatformAiDiscoveryConfig {
  llmsEnabled: boolean;
  allowSearchCrawlers: boolean;
  allowAiTrainingCrawlers: boolean;
  blockedAiCrawlers: string[];
}

export interface VerificationTokenEntry {
  provider: string;
  metaName: string;
  token: string;
}

export interface PlatformSeoConfig {
  title: string;
  description: string;
  ogImageUrl: string | null;
  ogImageAlt: string;
  socialTitle: string;
  socialDescription: string;
  googleSiteVerification: string;
  bingSiteVerification: string;
  otherVerificationMeta: VerificationTokenEntry[];
  aiDescription: string;
  aiDiscovery: PlatformAiDiscoveryConfig;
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

export interface MembershipContactSettings {
  whatsappNumber: string;
  whatsappEnabled: boolean;
  whatsappTemplate: string;
  email: string;
  emailEnabled: boolean;
}

export interface SupportContactSettings {
  whatsappNumber: string;
  whatsappEnabled: boolean;
  email: string;
  emailEnabled: boolean;
  phoneNumber: string;
  phoneEnabled: boolean;
  supportHours: string;
}

export interface ContactDisplayControls {
  showPublicSupportSection: boolean;
  showInHeader: boolean;
  showInFooter: boolean;
  showFloatingWhatsapp: boolean;
  showInPharmacyDashboard: boolean;
  showOnAuthPages: boolean;
  showOnPricingPages: boolean;
}

export interface PlatformContactSettings {
  membership: MembershipContactSettings;
  support: SupportContactSettings;
  display: ContactDisplayControls;
}

export interface PlatformSiteConfig {
  brand: PlatformBrandConfig;
  seo: PlatformSeoConfig;
  hero: PlatformHeroConfig;
  features: PlatformFeature[];
  sections: PlatformContentSection[];
  contactSettings: PlatformContactSettings;
}

export interface PlatformSiteSettingsRecord {
  draft_config: PlatformSiteConfig;
  published_config: PlatformSiteConfig | null;
  published_at: string | null;
  published_by: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PlatformSiteSettingsHistoryEntry {
  id: string;
  config_snapshot: PlatformSiteConfig;
  action_type: "draft_saved" | "published" | "restored";
  changed_by: string | null;
  notes: string | null;
  created_at: string;
}
