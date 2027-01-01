export type AppRole =
  | "super_admin"
  | "organization_admin"
  | "pharmacy_admin"
  | "pharmacy_staff";

export type PharmacyType = "retail" | "hospital";

export type WebsiteStatus = "draft" | "active" | "inactive" | "suspended";

export type AccountStatus = "active" | "inactive" | "suspended" | "archived";

export type DomainStatus =
  | "pending_dns"
  | "verifying"
  | "verified"
  | "active"
  | "failed"
  | "removed";

export type SslStatus = "not_configured" | "pending" | "provisioning" | "active" | "failed";

export type PublicationStatus =
  | "draft"
  | "pending_review"
  | "approved"
  | "published"
  | "unpublished"
  | "rejected";

export type VerificationStatus =
  | "unverified"
  | "pending"
  | "platform_verified"
  | "rejected";

export type ComplianceReviewStatus =
  | "not_submitted"
  | "incomplete"
  | "submitted"
  | "under_internal_review"
  | "correction_required"
  | "internally_reviewed"
  | "rejected"
  | "external_verification_pending";

export type LicenseValidityMode = "perpetual_5yr_retention" | "fixed_expiry";

export type PharmacyLegalPolicyType =
  | "privacy_notice"
  | "website_terms"
  | "medical_disclaimer"
  | "grievance_disclosure";

export type SubscriptionStatus =
  | "trialing"
  | "active"
  | "past_due"
  | "canceled"
  | "paused"
  | "expired"
  | "pending";

export type IntegrationStatus =
  | "disconnected"
  | "connected"
  | "error"
  | "expired"
  | "revoked";

export interface Organization {
  id: string;
  name: string;
  slug: string;
  legal_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  address: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  postal_code: string | null;
  is_active: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  avatar_url: string | null;
  role: AppRole;
  organization_id: string | null;
  is_active: boolean;
  last_sign_in_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ComplianceModuleConfig {
  ptrPtcEnabled: boolean;
  stockDisclosureEnabled: boolean;
  [key: string]: boolean | string | number | undefined;
}

export interface Pharmacy {
  id: string;
  pharmacy_code: string;
  organization_id: string | null;
  pharmacy_name: string;
  pharmacy_type: PharmacyType;
  organization_name: string;
  owner_name: string;
  email: string;
  phone: string;
  public_email: string | null;
  public_phone: string | null;
  address_line1: string;
  address_line2: string | null;
  city: string;
  district: string;
  state: string;
  postal_code: string;
  country: string;
  slug: string;
  website_status: WebsiteStatus;
  account_status: AccountStatus;
  is_main_branch: boolean;
  require_publish_approval: boolean;
  platform_verification_status: VerificationStatus;
  compliance_review_status?: ComplianceReviewStatus;
  compliance_review_notes?: string | null;
  compliance_reviewed_by?: string | null;
  compliance_reviewed_at?: string | null;
  compliance_publishing_restricted?: boolean;
  compliance_restriction_reason?: string | null;
  regulatory_disclaimer: string;
  compliance_module_config: ComplianceModuleConfig;
  created_by: string | null;
  trial_consumed_at?: string | null;
  trial_consumed_by?: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PharmacyMember {
  id: string;
  pharmacy_id: string;
  user_id: string;
  role: Extract<AppRole, "pharmacy_admin" | "pharmacy_staff">;
  is_primary_owner: boolean;
  is_active: boolean;
  assigned_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DnsRecordInstruction {
  type: "A" | "CNAME" | "TXT";
  name: string;
  value: string;
  ttl?: number;
  purpose?: string;
}

export type WwwRedirectMode = "none" | "redirect_to_apex" | "redirect_to_www";

export type DomainKind = "custom" | "platform_subdomain";

export interface Domain {
  id: string;
  pharmacy_id: string;
  hostname: string;
  domain_kind: DomainKind;
  is_primary: boolean;
  is_apex: boolean;
  www_redirect_mode: WwwRedirectMode;
  status: DomainStatus;
  ssl_status: SslStatus;
  https_available: boolean;
  verification_token: string;
  dns_records: DnsRecordInstruction[];
  vercel_domain_id: string | null;
  vercel_verified: boolean;
  vercel_configuration: Record<string, unknown>;
  requested_by: string | null;
  last_checked_at: string | null;
  verified_at: string | null;
  activated_at: string | null;
  deactivated_at: string | null;
  last_error: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DomainVerification {
  id: string;
  domain_id: string;
  pharmacy_id: string;
  check_type: "dns_txt" | "dns_cname" | "vercel_api" | "ssl_tls" | "manual_recheck";
  status: "pending" | "passed" | "failed";
  details: Record<string, unknown>;
  error_message: string | null;
  checked_by: string | null;
  checked_at: string;
}

export interface PharmacySeoSettingsConfig {
  sitemapEnabled: boolean;
  includeBreadcrumbSchema: boolean;
  includePharmacySchema: boolean;
  schemaType: "Pharmacy" | "MedicalBusiness" | "LocalBusiness";
  defaultRobots: string;
  disallowPaths: string[];
  twitterCardType: "summary" | "summary_large_image";
  lastAuditAt: string | null;
}

export interface WebsiteSettings {
  id: string;
  pharmacy_id: string;
  design_preset: string;
  business_name: string;
  logo_url: string | null;
  favicon_url: string | null;
  primary_color: string;
  secondary_color: string;
  typography: {
    headingFont: string;
    bodyFont: string;
    scale: string;
  };
  header_config: Record<string, unknown>;
  footer_config: Record<string, unknown>;
  draft_config: Record<string, unknown>;
  published_config: Record<string, unknown>;
  seo_config?: PharmacySeoSettingsConfig;
  publication_status: PublicationStatus;
  last_published_at: string | null;
  last_published_by: string | null;
  created_at: string;
  updated_at: string;
}

export type WebsiteSectionType =
  | "hero"
  | "about"
  | "pharmacy_details"
  | "services"
  | "gallery"
  | "licence_info"
  | "pharmacist_info"
  | "compliance_info"
  | "contact"
  | "location"
  | "footer";

export interface WebsiteGalleryItem {
  imageUrl: string;
  caption?: string;
  altText?: string;
}

export interface PharmacySocialLinks {
  website?: string;
  instagram?: string;
  facebook?: string;
  linkedin?: string;
  x?: string;
  youtube?: string;
}

export interface WebsiteBrandingConfig {
  designPreset: string;
  businessName: string;
  tagline: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  ogImageUrl?: string | null;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  backgroundColor: string;
  textColor: string;
  headingFont: string;
  bodyFont: string;
  headerStyle: "standard" | "centered" | "minimal";
  footerStyle: "detailed" | "compact";
  buttonStyle: "rounded" | "pill" | "sharp";
  layoutDensity: "comfortable" | "compact";
  showContactInHeader: boolean;
  ctaLabel: string;
  copyrightText: string;
  openingHours?: string;
  socialLinks?: PharmacySocialLinks;
  whatsappNumber?: string;
  whatsappPrefillText?: string;
  showWhatsappCta?: boolean;
  animationPreset?: "none" | "subtle" | "elevated";
  removePlatformBranding?: boolean;
  templateCategory?: string;
  headerLayout?: "split" | "centered" | "stacked" | "minimal" | "utility-bar";
  heroStyle?:
    | "gradient-banner"
    | "clinical-split"
    | "editorial"
    | "compact-card"
    | "dark-slate"
    | "botanical"
    | "framed";
  cardStyle?: "bordered" | "elevated" | "flat-tint" | "left-accent";
  borderRadiusScale?: "sharp" | "medium" | "rounded" | "pill";
  sectionSpacing?: "compact" | "balanced" | "spacious";
  servicesLayout?: "grid-4" | "grid-3" | "grid-2" | "list-cards";
  galleryLayout?: "grid-3" | "grid-2" | "strip";
  emergencyPhone?: string;
  prescriptionGuidance?: string;
  showComplianceBadge?: boolean;
}

export interface WebsiteSectionContent {
  headline?: string;
  description?: string;
  imageUrl?: string | null;
  imageAlt?: string;
  ctaLabel?: string;
  ctaPath?: string;
  badgeText?: string;
  highlights?: string[];
  galleryItems?: WebsiteGalleryItem[];
  hoursSummary?: string;
  mapEmbedNote?: string;
  [key: string]: unknown;
}

export interface WebsiteSectionConfig {
  id: string;
  type: WebsiteSectionType;
  enabled: boolean;
  order: number;
  title: string;
  content: WebsiteSectionContent;
}

export interface WebsiteTemplate {
  id: string;
  code: string;
  name: string;
  description: string | null;
  category?: string;
  layout_variant?: string;
  available_in_trial?: boolean;
  available_in_premium?: boolean;
  is_featured?: boolean;
  is_default?: boolean;
  is_retired?: boolean;
  sort_order?: number;
  supported_pharmacy_types: PharmacyType[];
  default_branding: Partial<WebsiteBrandingConfig>;
  default_sections: WebsiteSectionConfig[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PharmacyLegalPolicy {
  id: string;
  pharmacy_id: string;
  policy_type: PharmacyLegalPolicyType;
  title: string;
  version: string;
  document_content: string;
  status: "draft" | "published" | "retired";
  review_acknowledged: boolean;
  effective_date: string | null;
  updated_by: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WebsiteVersion {
  id: string;
  pharmacy_id: string;
  version_number: number;
  action_type: "published" | "unpublished" | "restored" | "approved";
  branding_snapshot: WebsiteBrandingConfig;
  pages_snapshot: Array<{
    slug: string;
    title: string;
    is_home: boolean;
    sections: WebsiteSectionConfig[];
    seo_title: string | null;
    meta_description: string | null;
  }>;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface WebsiteMedia {
  id: string;
  pharmacy_id: string;
  asset_kind: "logo" | "favicon" | "hero_banner" | "section_image" | "og_image";
  file_name: string;
  storage_bucket: "public-brand-assets";
  storage_path: string;
  public_url: string;
  mime_type: string;
  file_size_bytes: number;
  uploaded_by: string | null;
  created_at: string;
}

export interface WebsitePage {
  id: string;
  pharmacy_id: string;
  slug: string;
  title: string;
  is_home: boolean;
  draft_sections: WebsiteSectionConfig[];
  published_sections: WebsiteSectionConfig[];
  publication_status: PublicationStatus;
  seo_title: string | null;
  meta_description: string | null;
  canonical_url?: string | null;
  og_title?: string | null;
  og_description?: string | null;
  og_image_url: string | null;
  robots_directive: string;
  include_in_sitemap?: boolean;
  image_alt_texts?: Record<string, string>;
  structured_data: Record<string, unknown>;
  approved_by: string | null;
  approved_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export type SeoAuditSeverity = "critical" | "warning" | "info" | "passed";

export interface SeoAuditIssue {
  id: string;
  ruleCode: string;
  severity: SeoAuditSeverity;
  affectedPage: string;
  description: string;
  whyItMatters: string;
  recommendedCorrection: string;
  status: "open" | "passed";
}

export interface SeoAuditRun {
  id: string;
  pharmacy_id: string;
  triggered_by: string | null;
  status: "running" | "completed" | "failed";
  score: number | null;
  critical_count: number;
  warning_count: number;
  info_count: number;
  passed_count: number;
  pages_checked: number;
  issues: SeoAuditIssue[];
  summary: Record<string, unknown>;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
  created_at: string;
}

export interface CoreWebVitalsMetrics {
  lcpDisplay?: string | null;
  fcpDisplay?: string | null;
  clsDisplay?: string | null;
  tbtDisplay?: string | null;
  speedIndexDisplay?: string | null;
  inpDisplay?: string | null;
  fieldOverallCategory?: string | null;
  cruxAvailable?: boolean;
}

export interface PageSpeedSnapshot {
  id: string;
  pharmacy_id: string;
  target_url: string;
  strategy: "mobile" | "desktop";
  performance_score: number | null;
  accessibility_score: number | null;
  best_practices_score: number | null;
  seo_score: number | null;
  core_web_vitals: CoreWebVitalsMetrics;
  lighthouse_summary: Record<string, unknown>;
  api_status: "ok" | "error" | "rate_limited" | "unavailable";
  error_message: string | null;
  fetched_at: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export type LicenseStatus =
  | "active"
  | "expiring_soon"
  | "expired"
  | "renewal_pending"
  | "suspended"
  | "revoked"
  | "inactive";

export type PharmacistRegistrationStatus =
  | "active"
  | "expiring_soon"
  | "expired"
  | "inactive"
  | "suspended";

export type ComplianceCategory =
  | "licence_info"
  | "pharmacist_info"
  | "display_info"
  | "documentation"
  | "stock_disclosure"
  | "hospital_pricing"
  | "state_specific";

export type ComplianceRecordStatus = "pending" | "complete" | "expired" | "attention_required";

export interface ComplianceRequirementDefinition {
  id: string;
  code: string;
  title: string;
  category: ComplianceCategory;
  state_scope: string;
  pharmacy_type_scope: "all" | "retail" | "hospital";
  description: string | null;
  field_schema: Array<{ key: string; label: string; type: string }>;
  is_configurable_template: boolean;
  legal_confirmation_status: string;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PharmacyLicense {
  id: string;
  pharmacy_id: string;
  license_type: string;
  license_number: string;
  issuing_authority: string;
  state: string | null;
  holder_name: string;
  valid_from: string | null;
  valid_until: string | null;
  validity_mode?: LicenseValidityMode;
  form_number?: string | null;
  retention_fee_due_date?: string | null;
  last_retention_paid_at?: string | null;
  authority_portal_reference?: string | null;
  license_status: LicenseStatus;
  supporting_document_id: string | null;
  renewal_reference: string | null;
  renewal_submitted_at: string | null;
  publication_status: PublicationStatus;
  verification_status: VerificationStatus;
  platform_review_status?: ComplianceReviewStatus;
  is_public: boolean;
  notes: string | null;
  review_notes: string | null;
  verified_by: string | null;
  verified_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Pharmacist {
  id: string;
  pharmacy_id: string;
  full_name: string;
  registration_number: string;
  registration_council: string;
  council_state?: string | null;
  qualification: string | null;
  role_title: string;
  is_in_charge: boolean;
  private_email: string | null;
  private_phone: string | null;
  registration_date: string | null;
  valid_until: string | null;
  registration_status: PharmacistRegistrationStatus;
  supporting_document_id: string | null;
  publication_status: PublicationStatus;
  verification_status: VerificationStatus;
  platform_review_status?: ComplianceReviewStatus;
  is_public: boolean;
  review_notes: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ComplianceRecord {
  id: string;
  pharmacy_id: string;
  record_type: string;
  category: ComplianceCategory;
  title: string;
  jurisdiction: string | null;
  status: ComplianceRecordStatus;
  requirement_definition_id: string | null;
  supporting_document_id: string | null;
  payload: Record<string, unknown>;
  publication_status: PublicationStatus;
  verification_status: VerificationStatus;
  is_public: boolean;
  submitted_at: string | null;
  submitted_by: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_notes: string | null;
  next_reminder_at: string | null;
  last_updated_by: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface StockUpdate {
  id: string;
  pharmacy_id: string;
  reporting_period_start: string;
  reporting_period_end: string;
  summary: string | null;
  items: Array<Record<string, unknown>>;
  supporting_document_id: string | null;
  publication_status: PublicationStatus;
  verification_status: VerificationStatus;
  is_public: boolean;
  submitted_at: string | null;
  submitted_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface HospitalPriceRecord {
  id: string;
  pharmacy_id: string;
  item_name: string;
  generic_name: string | null;
  dosage_form: string | null;
  pack_size: string | null;
  manufacturer: string | null;
  ptr_amount: number | null;
  ptc_amount: number | null;
  mrp_amount: number | null;
  currency: string;
  effective_date: string;
  publication_status: PublicationStatus;
  verification_status: VerificationStatus;
  is_public: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  archived_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentRecord {
  id: string;
  pharmacy_id: string;
  compliance_record_id: string | null;
  license_id: string | null;
  pharmacist_id: string | null;
  category:
    | "drug_licence"
    | "pharmacist_registration"
    | "compliance_evidence"
    | "renewal_document"
    | "hospital_ptr_ptc"
    | "stock_sheet"
    | "brand_asset"
    | "other";
  file_name: string;
  storage_bucket: string;
  storage_path: string;
  mime_type: string;
  file_size_bytes: number;
  is_public: boolean;
  replaces_document_id?: string | null;
  retention_until?: string | null;
  verification_status: VerificationStatus;
  review_notes: string | null;
  uploaded_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SeoIntegration {
  id: string;
  pharmacy_id: string;
  provider: string;
  google_account_email: string | null;
  property_url: string | null;
  property_type: "domain" | "url_prefix" | null;
  permission_level: string | null;
  ownership_verified: boolean;
  sitemap_url: string | null;
  sitemap_status: "not_submitted" | "submitted" | "error";
  last_sitemap_submitted_at: string | null;
  last_sitemap_error: string | null;
  status: IntegrationStatus;
  last_error: string | null;
  last_synced_at: string | null;
  sync_in_progress: boolean;
  sync_started_at: string | null;
  disconnected_at: string | null;
  verification_checked_at: string | null;
  connected_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface SearchConsoleSitemapContentSummary {
  type?: string;
  submitted?: string;
  indexed?: string;
}

export interface SearchConsoleSitemap {
  id: string;
  pharmacy_id: string;
  seo_integration_id: string;
  property_url: string;
  feedpath: string;
  sitemap_type: string | null;
  is_pending: boolean;
  is_sitemaps_index: boolean;
  errors_count: number;
  warnings_count: number;
  contents: SearchConsoleSitemapContentSummary[];
  last_submitted_at: string | null;
  last_downloaded_at: string | null;
  submission_status: "discovered" | "submitted" | "error";
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface SearchConsoleAnalyticsTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface SearchConsoleAnalyticsRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export type SearchConsoleDimensionKey =
  | "summary"
  | "date"
  | "query"
  | "page"
  | "country"
  | "device"
  | "searchAppearance";

export interface SearchConsoleAnalyticsSnapshot {
  id: string;
  pharmacy_id: string;
  property_url: string;
  start_date: string;
  end_date: string;
  search_type: "web" | "image" | "video" | "news" | "discover" | "googleNews";
  dimension_key: SearchConsoleDimensionKey;
  totals: SearchConsoleAnalyticsTotals;
  rows: SearchConsoleAnalyticsRow[];
  row_count: number;
  response_aggregation_type: string | null;
  fetched_at: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export type GbpApiAccessState =
  | "unknown"
  | "available"
  | "access_pending_or_denied"
  | "quota_zero"
  | "api_disabled";

export interface GbpPostalAddress {
  regionCode?: string;
  administrativeArea?: string;
  locality?: string;
  postalCode?: string;
  addressLines?: string[];
}

export interface GbpTimeOfDay {
  hours?: number;
  minutes?: number;
}

export interface GbpTimePeriod {
  openDay: string;
  openTime?: GbpTimeOfDay;
  closeDay: string;
  closeTime?: GbpTimeOfDay;
}

export interface GbpSpecialHourPeriod {
  startDate: { year: number; month: number; day: number };
  endDate?: { year: number; month: number; day: number };
  closed?: boolean;
  openTime?: GbpTimeOfDay;
  closeTime?: GbpTimeOfDay;
}

export interface GbpLocationSnapshot {
  name?: string;
  storeCode?: string;
  title?: string;
  phoneNumbers?: {
    primaryPhone?: string;
    additionalPhones?: string[];
  };
  categories?: {
    primaryCategory?: { name?: string; displayName?: string };
    additionalCategories?: Array<{ name?: string; displayName?: string }>;
  };
  storefrontAddress?: GbpPostalAddress;
  websiteUri?: string;
  regularHours?: {
    periods?: GbpTimePeriod[];
  };
  specialHours?: {
    specialHourPeriods?: GbpSpecialHourPeriod[];
  };
  profile?: {
    description?: string;
  };
  openInfo?: {
    status?: string;
    canReopen?: boolean;
  };
  metadata?: {
    mapsUri?: string;
    newReviewUri?: string;
    hasGoogleUpdated?: boolean;
    hasPendingEdits?: boolean;
    placeId?: string;
  };
}

export interface GbpAttributeSnapshotItem {
  name: string;
  valueType?: "BOOL" | "ENUM" | "URL" | "REPEATED_ENUM" | string;
  values?: Array<boolean | string | number>;
  uriValues?: Array<{ uri: string }>;
}

export interface GoogleBusinessConnection {
  id: string;
  pharmacy_id: string;
  google_account_email: string | null;
  account_resource_name: string | null;
  account_display_name: string | null;
  location_resource_name: string | null;
  location_title: string | null;
  location_store_code: string | null;
  primary_category: string | null;
  verification_state: string | null;
  has_voice_of_merchant: boolean | null;
  configured_website_url: string | null;
  maps_uri: string | null;
  new_review_uri: string | null;
  api_access_state: GbpApiAccessState;
  location_snapshot: GbpLocationSnapshot;
  attributes_snapshot: GbpAttributeSnapshotItem[];
  reviews_api_available: boolean | null;
  reviews_api_note: string | null;
  status: IntegrationStatus;
  last_error: string | null;
  last_synced_at: string | null;
  sync_in_progress: boolean;
  sync_started_at: string | null;
  disconnected_at: string | null;
  connected_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface GoogleBusinessReview {
  id: string;
  pharmacy_id: string;
  connection_id: string;
  location_resource_name: string;
  review_resource_name: string;
  review_id: string | null;
  reviewer_display_name: string | null;
  star_rating: string | null;
  numeric_rating: number | null;
  comment: string | null;
  google_create_time: string | null;
  google_update_time: string | null;
  reply_comment: string | null;
  reply_update_time: string | null;
  reply_status: "unreplied" | "replied" | "error";
  replied_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface GoogleBusinessUpdateLog {
  id: string;
  pharmacy_id: string;
  connection_id: string | null;
  actor_user_id: string | null;
  operation_type: "location_update" | "attributes_update" | "review_reply" | "website_sync";
  target_resource_name: string;
  update_mask: string[];
  requested_payload: Record<string, unknown>;
  google_response: Record<string, unknown> | null;
  status: "confirmed" | "rejected" | "error";
  error_message: string | null;
  created_at: string;
}

export interface PlanFeatureFlags {
  customDomains: boolean;
  googleSearchConsole: boolean;
  googleBusinessProfile: boolean;
  seoAuditEngine: boolean;
  hospitalPricing: boolean;
  prioritySupport: boolean;
  advancedWebsiteBuilder?: boolean;
  advancedAnimations?: boolean;
  removePlatformBranding?: boolean;
  staffManagement?: boolean;
  advancedAnalytics?: boolean;
}

export interface FeatureEntitlementMatrix {
  pharmacyDashboard: boolean;
  businessProfile: boolean;
  basicWebsiteBuilder: boolean;
  basicTemplatesOnly: boolean;
  limitedCustomization: boolean;
  websitePreview: boolean;
  basicHostedPublishing: boolean;
  premiumTemplates: boolean;
  advancedCustomization: boolean;
  advancedAnimations: boolean;
  customDomains: boolean;
  advancedSeo: boolean;
  googleSearchConsole: boolean;
  googleBusinessProfile: boolean;
  staffManagement: boolean;
  advancedAnalytics: boolean;
  removePlatformBranding: boolean;
}

export interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthly_price_inr: number;
  half_yearly_price_inr?: number | null;
  annual_price_inr: number;
  half_yearly_discount_percent?: number;
  annual_discount_percent?: number;
  trial_days: number;
  max_custom_domains: number;
  max_staff_members: number;
  max_websites: number;
  max_storage_mb: number;
  support_level: "community" | "standard" | "priority" | "dedicated";
  supported_pharmacy_types: PharmacyType[];
  feature_flags: PlanFeatureFlags;
  provider_plan_ids: Record<string, string | null>;
  sort_order: number;
  features: string[];
  is_active: boolean;
  is_legacy?: boolean;
  created_at: string;
  updated_at: string;
}

export interface Subscription {
  id: string;
  pharmacy_id: string;
  plan_id: string;
  status: SubscriptionStatus;
  billing_cycle: "monthly" | "half_yearly" | "yearly" | "annual";
  start_date: string;
  trial_started_at?: string | null;
  trial_ends_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  renewal_date: string | null;
  grace_period_ends_at: string | null;
  canceled_at: string | null;
  cancel_at_period_end: boolean;
  cancellation_reason: string | null;
  payment_status: "none" | "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
  provider: string | null;
  provider_subscription_id: string | null;
  last_payment_at: string | null;
  pending_plan_id: string | null;
  is_current: boolean;
  is_complimentary?: boolean;
  complimentary_reason?: string | null;
  activated_by?: string | null;
  activation_source?: "trial" | "manual_payment" | "complimentary" | "admin_override" | "gateway" | "legacy";
  last_manual_utr?: string | null;
  billing_history: Array<Record<string, unknown>>;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type ExpiredPublicSiteMode =
  | "keep_live_read_only"
  | "show_expired_notice"
  | "take_offline";

export interface BillingSettings {
  id: string;
  setting_key: string;
  currency: string;
  grace_period_days: number;
  tax_enabled: boolean;
  tax_label: string;
  tax_rate_percent: number;
  tax_registration_number: string | null;
  seller_legal_name: string;
  seller_address: string | null;
  invoice_prefix: string;
  notes: string | null;
  razorpay_active?: boolean;
  manual_upi_id?: string | null;
  manual_payment_instructions?: string | null;
  trial_entitlements?: FeatureEntitlementMatrix;
  premium_entitlements?: FeatureEntitlementMatrix;
  expired_public_site_mode?: ExpiredPublicSiteMode;
  expired_allow_editing?: boolean;
  tax_configuration_status?: "unresolved_pending_advisor_review" | "disabled_exempt" | "configured_gst";
  created_at: string;
  updated_at: string;
}

export interface PaymentTransaction {
  id: string;
  pharmacy_id: string;
  subscription_id: string | null;
  plan_id: string | null;
  billing_cycle: "monthly" | "half_yearly" | "yearly" | "annual";
  provider: string;
  payment_method?: "upi" | "qr" | "bank_transfer" | "cash" | "razorpay" | "other";
  utr_reference?: string | null;
  verified_by?: string | null;
  admin_notes?: string | null;
  enquiry_id?: string | null;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  provider_refund_id: string | null;
  idempotency_key: string | null;
  currency: string;
  subtotal_amount: number;
  discount_amount: number;
  tax_amount: number;
  total_amount: number;
  refunded_amount: number;
  status: "created" | "pending" | "captured" | "failed" | "refunded" | "partially_refunded";
  failure_reason: string | null;
  verified_at: string | null;
  refunded_at: string | null;
  metadata: Record<string, unknown>;
  initiated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BillingInvoiceLineItem {
  description: string;
  quantity: number;
  unitAmount: number;
  amount: number;
}

export interface BillingInvoice {
  id: string;
  invoice_number: string;
  pharmacy_id: string;
  subscription_id: string | null;
  transaction_id: string | null;
  plan_name: string;
  billing_cycle: "monthly" | "half_yearly" | "yearly" | "annual";
  period_start: string;
  period_end: string;
  invoice_date: string;
  due_date: string | null;
  currency: string;
  line_items: BillingInvoiceLineItem[];
  subtotal_amount: number;
  discount_amount: number;
  tax_label: string | null;
  tax_rate_percent: number;
  tax_amount: number;
  total_amount: number;
  payment_status: "pending" | "paid" | "failed" | "refunded" | "void";
  provider_transaction_ref: string | null;
  billing_snapshot: Record<string, unknown>;
  tax_snapshot: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface MembershipStatusHistoryEntry {
  id: string;
  pharmacy_id: string;
  subscription_id: string | null;
  old_status: string | null;
  new_status: string;
  old_expires_at: string | null;
  new_expires_at: string | null;
  billing_duration: string | null;
  action_type:
    | "trial_started"
    | "trial_extended"
    | "manual_activated"
    | "renewed"
    | "expiry_adjusted"
    | "complimentary_granted"
    | "suspended"
    | "reactivated"
    | "canceled"
    | "expired"
    | "admin_assigned";
  actor_user_id: string | null;
  reason: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface SubscriptionEventNotification {
  id: string;
  pharmacy_id: string;
  subscription_id: string | null;
  event_type:
    | "trial_started"
    | "trial_ending"
    | "trial_extended"
    | "upcoming_renewal"
    | "payment_succeeded"
    | "payment_failed"
    | "invoice_generated"
    | "subscription_upgraded"
    | "subscription_downgraded"
    | "cancellation_confirmed"
    | "subscription_expired"
    | "refund_recorded"
    | "subscription_renewed"
    | "grace_period_started"
    | "complimentary_granted"
    | "expiry_adjusted"
    | "account_suspended"
    | "account_reactivated"
    | "enquiry_created";
  title: string;
  message: string;
  severity: "info" | "success" | "warning" | "error";
  is_read: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AuditLog {
  id: string;
  pharmacy_id: string | null;
  organization_id: string | null;
  actor_user_id: string | null;
  actor_role: AppRole | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface PublicPharmacySite {
  pharmacy_id: string;
  slug: string;
  pharmacy_name: string;
  pharmacy_type: PharmacyType;
  organization_name: string;
  public_email: string | null;
  public_phone: string | null;
  address_line1: string;
  address_line2: string | null;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  platform_verification_status: VerificationStatus;
  regulatory_disclaimer: string;
  compliance_module_config: ComplianceModuleConfig;
  primary_domain: string | null;
}

export interface ResolvedPublicTenant {
  pharmacy_id: string;
  slug: string;
  pharmacy_name: string;
  pharmacy_type: PharmacyType;
  organization_name: string;
  primary_domain: string;
  design_preset: string;
  business_name: string;
  logo_url: string | null;
  favicon_url: string | null;
  primary_color: string;
  secondary_color: string;
  seo_title: string | null;
  meta_description: string | null;
  og_image_url: string | null;
  robots_directive: string;
  platform_verification_status: VerificationStatus;
  regulatory_disclaimer: string;
}
