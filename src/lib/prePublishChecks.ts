import type {
  ComplianceModuleConfig,
  Pharmacy,
  PharmacyLegalPolicy,
  WebsiteBrandingConfig,
  WebsitePage,
  WebsiteSectionConfig,
} from "@/types/database";

export interface ContentSafetyIssue {
  id: string;
  severity: "blocking" | "warning";
  category:
    | "drugs_magic_remedies"
    | "unverified_claim"
    | "prohibited_rx_sale"
    | "privacy_leak"
    | "unsafe_markup";
  sectionTitle: string;
  matchedTerm: string;
  message: string;
  recommendation: string;
}

export interface PublishChecklistItem {
  id: string;
  status: "blocking" | "warning" | "passed";
  title: string;
  detail: string;
}

export interface PublishReadinessReport {
  canPublish: boolean;
  blockingErrors: PublishChecklistItem[];
  warnings: PublishChecklistItem[];
  passedChecks: PublishChecklistItem[];
  safetyIssues: ContentSafetyIssue[];
}

const SAFETY_RULES: Array<{
  id: string;
  severity: "blocking" | "warning";
  category: ContentSafetyIssue["category"];
  pattern: RegExp;
  message: string;
  recommendation: string;
}> = [
  {
    id: "dmr-miracle-cure",
    severity: "blocking",
    category: "drugs_magic_remedies",
    pattern:
      /\b(miracle cure|guaranteed cure|100%\s*cure|magic remedy|cure diabetes|cure cancer|cure asthma|cure heart disease|permanent cure for)\b/i,
    message:
      "Potential Drugs & Magic Remedies (Objectionable Advertisements) Act, 1954 violation detected: therapeutic cure claims for listed conditions are prohibited.",
    recommendation:
      "Replace cure claims with neutral factual service information (e.g., licensed dispensing and registered pharmacist guidance).",
  },
  {
    id: "rx-online-checkout",
    severity: "blocking",
    category: "prohibited_rx_sale",
    pattern:
      /\b(no prescription needed|without prescription|buy prescription online|order schedule [hx1]|add prescription to cart|instant rx checkout)\b/i,
    message:
      "Unauthorized online prescription medicine checkout or bypass language detected.",
    recommendation:
      "State clearly that prescription medicines require verification of a valid practitioner prescription at the licensed pharmacy premises.",
  },
  {
    id: "pii-aadhaar-pan",
    severity: "blocking",
    category: "privacy_leak",
    pattern: /(\baadhaar\s*(?:no|number)?\s*[:#-]?\s*\d{4}\s*\d{4}\s*\d{4}\b|\b[A-Z]{5}\d{4}[A-Z]\b)/i,
    message:
      "Sensitive identity identifier (Aadhaar or PAN format) detected in public website text.",
    recommendation:
      "Remove personal identity numbers immediately. Store compliance identity documents only in the private Compliance Vault.",
  },
  {
    id: "unverified-govt-approval",
    severity: "warning",
    category: "unverified_claim",
    pattern:
      /\b(fsda approved website|government certified website|cdsco certified site|5\s*star\s*rated|100%\s*guaranteed results)\b/i,
    message:
      "Unverified government approval or fabricated rating claim detected.",
    recommendation:
      "Display actual drug licence number and issuing authority rather than claiming platform/government endorsement.",
  },
];

export function scanWebsiteDraftContent(inputs: {
  branding?: Partial<WebsiteBrandingConfig> | null;
  sections?: WebsiteSectionConfig[];
}): ContentSafetyIssue[] {
  const issues: ContentSafetyIssue[] = [];
  const textBlocks: Array<{ label: string; text: string }> = [];

  if (inputs.branding) {
    textBlocks.push({
      label: "Branding & Tagline",
      text: [
        inputs.branding.businessName,
        inputs.branding.tagline,
        inputs.branding.prescriptionGuidance,
        inputs.branding.whatsappPrefillText,
      ]
        .filter(Boolean)
        .join(" "),
    });
  }

  for (const section of inputs.sections ?? []) {
    if (!section.enabled) continue;
    const c = section.content ?? {};
    const combined = [
      section.title,
      typeof c.badgeText === "string" ? c.badgeText : "",
      typeof c.headline === "string" ? c.headline : "",
      typeof c.description === "string" ? c.description : "",
      Array.isArray(c.highlights) ? c.highlights.join(" ") : "",
    ]
      .filter(Boolean)
      .join(" ");

    if (combined.trim()) {
      textBlocks.push({ label: section.title || section.type, text: combined });
    }
  }

  const seenKeys = new Set<string>();

  for (const block of textBlocks) {
    if (/<\s*(script|iframe|object|embed)|javascript:|on[a-z]+\s*=/i.test(block.text)) {
      const key = `xss:${block.label}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        issues.push({
          id: key,
          severity: "blocking",
          category: "unsafe_markup",
          sectionTitle: block.label,
          matchedTerm: "executable markup",
          message: "Executable script or unsafe HTML attribute detected in text content.",
          recommendation: "Remove script tags, inline event handlers, and javascript: URIs.",
        });
      }
    }

    for (const rule of SAFETY_RULES) {
      const match = block.text.match(rule.pattern);
      if (match) {
        const key = `${rule.id}:${block.label}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          issues.push({
            id: key,
            severity: rule.severity,
            category: rule.category,
            sectionTitle: block.label,
            matchedTerm: match[0],
            message: rule.message,
            recommendation: rule.recommendation,
          });
        }
      }
    }
  }

  return issues;
}

export function evaluateWebsitePublishReadiness(params: {
  pharmacy: Pick<
    Pharmacy,
    | "pharmacy_name"
    | "pharmacy_type"
    | "address_line1"
    | "city"
    | "state"
    | "postal_code"
    | "account_status"
    | "public_phone"
    | "public_email"
    | "compliance_publishing_restricted"
    | "compliance_restriction_reason"
  >;
  branding: WebsiteBrandingConfig;
  pages: WebsitePage[];
  publicDisclosuresCount?: number;
  legalPolicies?: PharmacyLegalPolicy[];
  canPublishEntitlement?: boolean;
  entitlementMessage?: string | null;
}): PublishReadinessReport {
  const { pharmacy, branding, pages } = params;
  const homePage = pages.find((p) => p.is_home) ?? pages[0];
  const draftSections = homePage?.draft_sections ?? [];
  const enabledSections = draftSections.filter((s) => s.enabled);
  const safetyIssues = scanWebsiteDraftContent({ branding, sections: draftSections });

  const blockingErrors: PublishChecklistItem[] = [];
  const warnings: PublishChecklistItem[] = [];
  const passedChecks: PublishChecklistItem[] = [];

  if (params.canPublishEntitlement === false) {
    blockingErrors.push({
      id: "entitlement-locked",
      status: "blocking",
      title: "Active Trial or Premium Membership Required",
      detail:
        params.entitlementMessage ||
        "Your 7-day trial or Premium membership has expired. Renew membership to publish updates.",
    });
  } else {
    passedChecks.push({
      id: "entitlement-ok",
      status: "passed",
      title: "Membership Eligibility Verified",
      detail: "Website publishing entitlement is active.",
    });
  }

  if (pharmacy.account_status !== "active") {
    blockingErrors.push({
      id: "account-inactive",
      status: "blocking",
      title: "Pharmacy Account Not Active",
      detail: "Suspended or archived pharmacy accounts cannot publish live websites.",
    });
  }

  if (pharmacy.compliance_publishing_restricted) {
    blockingErrors.push({
      id: "compliance-restricted",
      status: "blocking",
      title: "Compliance Publishing Hold Active",
      detail:
        pharmacy.compliance_restriction_reason ||
        "Super Admin compliance review placed a publishing hold on public deployment.",
    });
  } else {
    passedChecks.push({
      id: "compliance-hold-clear",
      status: "passed",
      title: "No Platform Compliance Publishing Hold",
      detail: "Website publishing is permitted under current platform review.",
    });
  }

  if (!branding.businessName?.trim() || !pharmacy.address_line1?.trim() || !pharmacy.city?.trim()) {
    blockingErrors.push({
      id: "missing-core-identity",
      status: "blocking",
      title: "Complete Pharmacy Name & Address Required",
      detail: "Update pharmacy business name, street address, and city before going live.",
    });
  } else {
    passedChecks.push({
      id: "core-identity-ok",
      status: "passed",
      title: "Pharmacy Business Identity & Address Present",
      detail: `${branding.businessName} — ${pharmacy.city}, ${pharmacy.state}`,
    });
  }

  if (enabledSections.length === 0 || !enabledSections.some((s) => s.type === "hero")) {
    blockingErrors.push({
      id: "missing-hero-section",
      status: "blocking",
      title: "Homepage Hero Section Required",
      detail: "Enable the Hero / Homepage Banner section and at least one homepage section.",
    });
  } else {
    passedChecks.push({
      id: "sections-ok",
      status: "passed",
      title: `${enabledSections.length} Homepage Sections Configured`,
      detail: "Hero banner and structured sections are enabled.",
    });
  }

  for (const issue of safetyIssues) {
    if (issue.severity === "blocking") {
      blockingErrors.push({
        id: issue.id,
        status: "blocking",
        title: `Safety Guard (${issue.sectionTitle}): "${issue.matchedTerm}"`,
        detail: `${issue.message} ${issue.recommendation}`,
      });
    } else {
      warnings.push({
        id: issue.id,
        status: "warning",
        title: `Content Review (${issue.sectionTitle})`,
        detail: `${issue.message} ${issue.recommendation}`,
      });
    }
  }

  if (!pharmacy.public_phone && !pharmacy.public_email && !branding.whatsappNumber) {
    warnings.push({
      id: "missing-public-contact",
      status: "warning",
      title: "No Public Phone, Email, or WhatsApp Configured",
      detail:
        "Recommended: add a public store phone or WhatsApp desk number so local patients can reach the pharmacy counter.",
    });
  } else {
    passedChecks.push({
      id: "public-contact-ok",
      status: "passed",
      title: "Public Contact Channel Configured",
      detail: pharmacy.public_phone || branding.whatsappNumber || pharmacy.public_email || "",
    });
  }

  if ((params.publicDisclosuresCount ?? 0) === 0) {
    warnings.push({
      id: "optional-public-disclosures",
      status: "warning",
      title: "No Public Drug Licence / Pharmacist Summary Published Yet",
      detail:
        "Recommended: publish non-sensitive drug licence numbers and registered pharmacist registration summaries via the Compliance Center.",
    });
  } else {
    passedChecks.push({
      id: "disclosures-ok",
      status: "passed",
      title: `${params.publicDisclosuresCount} Statutory Disclosure(s) Approved for Public Display`,
      detail: "Public licence or pharmacist disclosures are linked.",
    });
  }

  const publishedPolicies = (params.legalPolicies ?? []).filter((p) => p.status === "published");
  if (publishedPolicies.length === 0) {
    warnings.push({
      id: "missing-tenant-legal",
      status: "warning",
      title: "Custom Pharmacy Privacy / Medical Disclaimer Not Published",
      detail:
        "A safe default pharmacy notice is displayed, or you can publish tailored pharmacy legal notices in Compliance Center.",
    });
  } else {
    passedChecks.push({
      id: "tenant-legal-ok",
      status: "passed",
      title: `${publishedPolicies.length} Pharmacy-Specific Legal Notice(s) Published`,
      detail: "Tenant legal notices are active and isolated from central SaaS terms.",
    });
  }

  if (!homePage?.seo_title?.trim() || !homePage?.meta_description?.trim()) {
    warnings.push({
      id: "missing-home-seo",
      status: "warning",
      title: "Homepage SEO Title or Meta Description Incomplete",
      detail: "Add search-friendly metadata in Simple Mode or SEO Manager.",
    });
  }

  return {
    canPublish: blockingErrors.length === 0,
    blockingErrors,
    warnings,
    passedChecks,
    safetyIssues,
  };
}

export function isHospitalComplianceApplicable(
  pharmacyType: Pharmacy["pharmacy_type"],
  config?: ComplianceModuleConfig | null
): boolean {
  return pharmacyType === "hospital" || config?.ptrPtcEnabled === true;
}
