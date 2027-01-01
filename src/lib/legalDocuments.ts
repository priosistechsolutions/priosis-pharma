export type LegalPolicyType =
  | "privacy_policy"
  | "terms_of_service"
  | "refund_policy"
  | "subscription_policy"
  | "cookie_policy"
  | "acceptable_use_policy"
  | "disclaimer"
  | "about_page"
  | "data_deletion";

export type LegalReviewStatus =
  | "draft_pending_legal_review"
  | "under_legal_review"
  | "counsel_reviewed_approved";

export interface PlatformLegalProfile {
  legalEntityName: string | null;
  businessType:
    | "sole_proprietorship"
    | "partnership"
    | "llp"
    | "private_limited"
    | "public_limited"
    | "other"
    | null;
  registrationNumber: string | null;
  gstNumber: string | null;
  registeredAddressLine1: string | null;
  registeredAddressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string;
  jurisdictionCity: string | null;
  grievanceOfficerName: string | null;
  grievanceOfficerDesignation: string | null;
  grievanceEmail: string | null;
  grievancePhone: string | null;
  grievanceHours: string | null;
  acknowledgementSlaHours: number;
  resolutionSlaDays: number;
  cookieSettings: {
    essentialOnlyDefault: boolean;
    analyticsEnabled: boolean;
    analyticsProvider: string | null;
    consentBannerEnabled: boolean;
  };
  updatedAt?: string | null;
}

export interface LegalPolicyVersionRecord {
  id: string;
  policyType: LegalPolicyType;
  title: string;
  slug: string;
  version: string;
  contentSha256: string;
  documentContent: string;
  status: "draft" | "published" | "retired";
  legalReviewStatus: LegalReviewStatus;
  effectiveDate: string | null;
  publishedAt: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  requireReacceptance: boolean;
  hasUnresolvedPlaceholders: boolean;
  changeSummary?: string | null;
}

export const LEGAL_POLICY_META: Record<
  LegalPolicyType,
  {
    type: LegalPolicyType;
    title: string;
    slug: string;
    route: string;
    summary: string;
    requiredFooterLink: boolean;
  }
> = {
  privacy_policy: {
    type: "privacy_policy",
    title: "Privacy Policy",
    slug: "privacy-policy",
    route: "/privacy-policy",
    summary:
      "DPDP Act 2023 and IT Rules privacy notice covering account registration, pharmacy tenant isolation, consent, retention, and grievance redressal.",
    requiredFooterLink: true,
  },
  terms_of_service: {
    type: "terms_of_service",
    title: "Terms & Conditions",
    slug: "terms-and-conditions",
    route: "/terms-and-conditions",
    summary:
      "SaaS subscription agreement governing workspace onboarding, custom domains, pharmacy operator compliance duties, and platform acceptable use.",
    requiredFooterLink: true,
  },
  refund_policy: {
    type: "refund_policy",
    title: "Refund & Cancellation Policy",
    slug: "refund-policy",
    route: "/refund-policy",
    summary:
      "Terms for manual UPI/QR verification, cancellation before verification, duplicate UTR reconciliation, and subscription expiry data preservation.",
    requiredFooterLink: true,
  },
  subscription_policy: {
    type: "subscription_policy",
    title: "Subscription & Trial Policy",
    slug: "subscription-policy",
    route: "/subscription-policy",
    summary:
      "7-day introductory trial terms, Monthly (INR 499.00), Half-Yearly (INR 2,844.30), and Yearly (INR 5,269.44) manual activation rules.",
    requiredFooterLink: true,
  },
  cookie_policy: {
    type: "cookie_policy",
    title: "Cookie Policy",
    slug: "cookie-policy",
    route: "/cookie-policy",
    summary:
      "Disclosure of essential authentication/session storage and optional analytics consent controls.",
    requiredFooterLink: true,
  },
  acceptable_use_policy: {
    type: "acceptable_use_policy",
    title: "Acceptable Use Policy",
    slug: "acceptable-use-policy",
    route: "/acceptable-use-policy",
    summary:
      "Prohibited activities, pharmacy regulatory misrepresentation restrictions, and technical security boundaries.",
    requiredFooterLink: true,
  },
  disclaimer: {
    type: "disclaimer",
    title: "Medical & Regulatory Disclaimer",
    slug: "disclaimer",
    route: "/disclaimer",
    summary:
      "Strict separation between PRIOSIS PHARMA SaaS tooling and independent licensed pharmacy dispensing or FSDA licensing authorities.",
    requiredFooterLink: true,
  },
  data_deletion: {
    type: "data_deletion",
    title: "Data Deletion & Privacy Rights",
    slug: "data-deletion",
    route: "/data-deletion",
    summary:
      "How account holders submit DPDP data access, correction, consent withdrawal, and account deletion requests.",
    requiredFooterLink: true,
  },
  about_page: {
    type: "about_page",
    title: "About PRIOSIS PHARMA",
    slug: "about",
    route: "/about",
    summary:
      "Architecture and capabilities of PRIOSIS PHARMA for Retail and Hospital pharmacies.",
    requiredFooterLink: true,
  },
};

export const LEGAL_POLICY_TYPES = Object.keys(
  LEGAL_POLICY_META
) as LegalPolicyType[];

export function getPolicyTypeByRoute(
  pathname: string
): LegalPolicyType | null {
  const clean = pathname.replace(/\/+$/, "") || "/";
  for (const meta of Object.values(LEGAL_POLICY_META)) {
    if (meta.route === clean) return meta.type;
  }
  return null;
}

export function validateLegalMarkupSafety(content: string): {
  valid: boolean;
  reason?: string;
} {
  if (/<\/?\s*(script|iframe|object|embed|style|link|meta|base|form)/i.test(content)) {
    return {
      valid: false,
      reason: "Disallowed HTML tags (script, iframe, object, embed, style, link, form) are rejected.",
    };
  }
  if (/\bon[a-z]+\s*=/i.test(content)) {
    return {
      valid: false,
      reason: "Inline event handler attributes (onclick, onload, etc.) are rejected.",
    };
  }
  if (/javascript:|vbscript:|data:text\/html/i.test(content)) {
    return {
      valid: false,
      reason: "Executable URI schemes (javascript:, data:text/html) are rejected.",
    };
  }
  return { valid: true };
}

export function formatRegisteredAddress(profile: PlatformLegalProfile | null): string {
  if (!profile) return "{{REGISTERED_ADDRESS}}";
  const parts = [
    profile.registeredAddressLine1,
    profile.registeredAddressLine2,
    profile.city,
    profile.state,
    profile.postalCode,
    profile.country,
  ]
    .map((p) => (p ?? "").trim())
    .filter(Boolean);
  return parts.length >= 3 ? parts.join(", ") : "{{REGISTERED_ADDRESS}}";
}

export function interpolateLegalPlaceholders(
  rawContent: string,
  profile: PlatformLegalProfile | null
): string {
  if (!profile) return rawContent;
  const address = formatRegisteredAddress(profile);
  const entityName = profile.legalEntityName?.trim() || "{{LEGAL_ENTITY_NAME}}";
  const regNumber = profile.registrationNumber?.trim() || "{{BUSINESS_REGISTRATION_NUMBER}}";
  const gst = profile.gstNumber?.trim() || "Unregistered / Pending Tax Advisor Confirmation";
  const jurisdiction =
    profile.jurisdictionCity?.trim() || profile.city?.trim() || "{{JURISDICTION_CITY}}";
  const officerName = profile.grievanceOfficerName?.trim() || "{{GRIEVANCE_OFFICER_NAME}}";
  const officerDesignation =
    profile.grievanceOfficerDesignation?.trim() || "Grievance Officer";
  const officerEmail = profile.grievanceEmail?.trim() || "{{GRIEVANCE_EMAIL}}";
  const officerPhone = profile.grievancePhone?.trim() || "Available via grievance email";

  return rawContent
    .replace(/\{\{LEGAL_ENTITY_NAME\}\}/g, entityName)
    .replace(/\{\{BUSINESS_REGISTRATION_NUMBER\}\}/g, regNumber)
    .replace(/\{\{GST_NUMBER\}\}/g, gst)
    .replace(/\{\{REGISTERED_ADDRESS\}\}/g, address)
    .replace(/\{\{JURISDICTION_CITY\}\}/g, jurisdiction)
    .replace(/\{\{GRIEVANCE_OFFICER_NAME\}\}/g, officerName)
    .replace(/\{\{GRIEVANCE_OFFICER_DESIGNATION\}\}/g, officerDesignation)
    .replace(/\{\{GRIEVANCE_EMAIL\}\}/g, officerEmail)
    .replace(/\{\{GRIEVANCE_PHONE\}\}/g, officerPhone);
}

const PLACEHOLDER_PATTERN =
  /(\{\{[A-Z0-9_]+\}\}|\[INSERT_[A-Z0-9_]+\]|\[PENDING_[A-Z0-9_]+\]|\bTBD\b|\bTODO\b)/g;

export function findUnresolvedPlaceholders(content: string): string[] {
  const matches = content.match(PLACEHOLDER_PATTERN) ?? [];
  return Array.from(new Set(matches));
}

export function buildDraftLegalDocument(type: LegalPolicyType): string {
  switch (type) {
    case "privacy_policy":
      return `# Privacy Policy (Draft — Pending Qualified Legal Review)

## 1. Platform Operator & Scope
PRIOSIS PHARMA is operated by {{LEGAL_ENTITY_NAME}}, having its registered office at {{REGISTERED_ADDRESS}} ("Operator", "we", "us"). This Privacy Policy describes how personal data is processed under India's Digital Personal Data Protection Act, 2023 ("DPDP Act"), the Information Technology Act, 2000, and applicable rules when you register for PRIOSIS PHARMA, onboard a Retail or Hospital pharmacy workspace, or submit support/grievance requests.

## 2. SaaS Data Fiduciary vs. Pharmacy Operator Responsibility
- **As Data Fiduciary (SaaS Accounts):** PRIOSIS PHARMA acts as a Data Fiduciary for account holder registration data (full name, email address, Google OAuth identifier, phone number), billing records, legal consent logs, and administrative audit trails.
- **As Data Processor (Pharmacy Tenant Websites):** Independent Retail and Hospital pharmacies using PRIOSIS PHARMA operate as independent Data Fiduciaries for content, statutory drug licences, registered pharmacist details, and disclosures published on their own custom domains.

## 3. Categories of Personal Data Processed
- Account credentials & verification metadata (Supabase Auth email/password or Google OAuth identity).
- Pharmacy business & administrative contact records (pharmacy account ID \`PRX-XXXXXXXX\`, business email, phone, address, city, district, state, PIN code).
- Voluntary pharmacist & FSDA compliance documentation uploaded by authorized pharmacy admins into tenant-isolated private storage.
- Membership enquiry references (\`ENQ-YYYY-XXXX\`), manual UTR/payment verification logs, and billing invoices.
- Security telemetry (rate-limit counters, audit logs, session cookies).

## 4. Purpose Limitation & Third-Party Service Providers
Data is processed strictly to authenticate users, isolate tenant workspaces under PostgreSQL Row Level Security (RLS), provision custom domains/SSL (Vercel), and connect explicitly authorized Google Search Console or Business Profile accounts via OAuth 2.0. Private compliance documents are never placed into public discovery or AI-readable endpoints.

## 5. Consent, Withdrawal & Retention
- Explicit consent is captured at registration, Google OAuth onboarding, and pre-enquiry acknowledgement with immutable timestamps and policy version hashes.
- You may request data access export, correction, marketing consent withdrawal, or account deletion inside Account Settings or via the Grievance Officer below.
- Legally mandated financial invoices, UTR settlement records, and compliance audit logs may be retained strictly to the extent required by applicable Indian accounting and regulatory laws.

## 6. Grievance Officer Contact (DPDP Act & IT Rules)
- **Name:** {{GRIEVANCE_OFFICER_NAME}} ({{GRIEVANCE_OFFICER_DESIGNATION}})
- **Email:** {{GRIEVANCE_EMAIL}}
- **Phone:** {{GRIEVANCE_PHONE}}
- **Address:** {{REGISTERED_ADDRESS}}
- **Grievance Redressal Timeline:** Complaints are acknowledged promptly and resolved within statutory timelines.`;

    case "terms_of_service":
      return `# Terms & Conditions (Draft — Pending Qualified Legal Review)

## 1. Acceptance & Account Eligibility
By creating a PRIOSIS PHARMA account or accessing the onboarding workflow operated by {{LEGAL_ENTITY_NAME}} ({{REGISTERED_ADDRESS}}), you confirm that you are legally competent to contract under the Indian Contract Act, 1872 and authorized to act on behalf of a genuine Retail Pharmacy or Hospital Pharmacy.

## 2. Registration, Email Verification & Google OAuth
- Public registration requires valid email verification or authenticated Google OAuth login and never grants Super Admin privileges.
- Each pharmacy receives an immutable account identifier (\`PRX-XXXXXXXX\`). Multi-tenant isolation restricts pharmacy owners and staff exclusively to explicitly assigned pharmacies.

## 3. Automatic 7-Day Free Trial & Premium Membership
- Eligible pharmacies automatically receive a 7-day introductory free trial upon verified onboarding without payment details or manual admin approval. Duplicate trials across the same account or pharmacy identity are restricted.
- Continued Premium access operates via authenticated WhatsApp membership enquiries and manual UPI/QR verification (Monthly INR 499.00, 6 Months INR 2,844.30, Yearly INR 5,269.44). Paid plans activate only upon confirmed manual payment settlement by PRIOSIS PHARMA administrators.

## 4. Customer Website Content & Custom Domains
- Pharmacies retain ownership of their business brand assets, logos, text, and statutory disclosures. Pharmacies must not upload infringing, unlawful, or executable HTML/JavaScript payloads.
- Custom domains require valid DNS configuration and server-verified ownership before public routing activates.

## 5. Pharmacy Licensing Responsibilities
- PRIOSIS PHARMA provides website and compliance record-keeping software only. It is NOT a pharmacy, medical practitioner, or regulatory authority and does NOT sell, stock, prescribe, or dispense medicines.
- Each pharmacy remains solely responsible for complying with the Drugs and Cosmetics Act, 1940, Pharmacy Act, 1948, and applicable State FDA / FSDA laws.

## 6. Suspension, Security & Governing Law
We may suspend workspaces involved in security abuse, unauthorized scraping, fraudulent UTR submissions, or prohibited drug promotion. These Terms are governed by the laws of India, with courts at {{JURISDICTION_CITY}} having jurisdiction.`;

    case "refund_policy":
      return `# Refund & Cancellation Policy (Draft — Pending Qualified Legal Review)

## 1. Manual Verification Membership Model
PRIOSIS PHARMA operated by {{LEGAL_ENTITY_NAME}} provides an automatic 7-day free trial requiring no advance payment, followed by voluntary manual UPI/QR renewals initiated through authenticated WhatsApp membership enquiries. Because no automated card mandates or recurring auto-debits are charged without your active transfer, unexpected auto-renewals do not occur.

## 2. Pre-Verification Cancellation
Creating a WhatsApp membership enquiry (\`ENQ-YYYY-XXXX\`) does not obligate payment. Unpaid enquiries expire automatically without penalty and can be cancelled prior to payment.

## 3. Duplicate Payments & Erroneous Transfers
If an verified duplicate transfer (e.g., accidental double UPI payment with verifiable UTR references) is confirmed during manual reconciliation, contact our Support or Grievance contact ({{GRIEVANCE_EMAIL}}) within 7 calendar days with both UTR references for investigation and reversal/adjustment within RBI-guided banking timelines.

## 4. Post-Activation Refunds & Subscription Expiry
- Paid subscription fees correspond to active platform hosting, website builder, custom domain orchestration, and compliance tooling access for the confirmed billing period (1, 6, or 12 calendar months).
- Once activated, fees are generally non-refundable for partially consumed billing periods unless required under the Consumer Protection (E-Commerce) Rules, 2020 or verified service non-delivery attributable solely to PRIOSIS PHARMA.
- Expiry or cancellation does not permanently erase pharmacy website drafts, compliance archives, or audit logs; access to billing remains open for renewal.`;

    case "subscription_policy":
      return `# Subscription & Trial Policy (Draft — Pending Qualified Legal Review)

## 1. Automatic 7-Day Free Trial
- Every newly onboarded eligible Retail or Hospital pharmacy receives 7 calendar days of automatic trial access upon email/Google verification and form submission.
- One introductory trial is permitted per eligible pharmacy/user identity.
- Trial restrictions limit premium design templates, branding attribution removal, custom domain connections, Search Console/GBP connections, and multi-staff invitations until upgraded.

## 2. Authoritative Single Premium Plan Pricing
- **Monthly (1 calendar month):** INR 499.00 (0% discount)
- **Half-Yearly (6 calendar months):** INR 2,844.30 (5% discount on INR 2,994.00 base)
- **Yearly (12 calendar months):** INR 5,269.44 (12% discount on INR 5,988.00 base)
- Applicable statutory GST treatment is governed strictly by configured platform tax settings issued upon verified tax/advisor confirmation.

## 3. Renewals, Preservation & Expiry Behavior
- Verified renewals while an active paid period remains extend your expiry cleanly in calendar months from the existing paid period end date, preserving remaining days.
- When a trial or paid membership expires past any configured grace period, editing of website/SEO modules locks while existing drafts, licences, compliance files, and billing portals remain safely preserved. Public website visibility obeys platform expiry display settings.`;

    case "cookie_policy":
      return `# Cookie & Browser Storage Policy (Draft — Pending Qualified Legal Review)

## 1. What We Use
PRIOSIS PHARMA uses strictly necessary browser storage mechanisms required to operate secure authentication and multi-tenant dashboards:
- **Authentication & Session Storage:** Supabase Auth tokens to keep your authenticated session secure across page navigation and enforce RBAC/RLS permissions.
- **UI & Preference Storage:** Local browser preferences for active selected pharmacy workspace, color theme (light/dark), and cookie preference state.

## 2. Optional Analytics & Marketing Cookies
PRIOSIS PHARMA does not enable third-party advertising trackers or non-essential behavioral analytics scripts unless explicitly configured and consented to by you via our Cookie Preferences control. Custom pharmacy domains serve public content without injecting cross-site advertising cookies.`;

    case "acceptable_use_policy":
      return `# Acceptable Use Policy (Draft — Pending Qualified Legal Review)

Users and pharmacy administrators operated on PRIOSIS PHARMA ({{LEGAL_ENTITY_NAME}}) agree not to:
- Publish false or forged Drug Licences, Pharmacist Registration Numbers, PTR/PTC prices, or misleading medical claims.
- Advertise narcotics, restricted Schedule X / prohibited substances, or counterfeit medical products in violation of the Drugs and Cosmetics Act, 1940 and Indian law.
- Inject executable scripts, \`<iframe>\` tags, malicious SVGs, or attempt cross-tenant access, privilege escalation, or probing of unowned pharmacy IDs, domains, or API routes.
- Abuse manual membership workflows by submitting fabricated UTR references or conducting automated scraping against private endpoints.`;

    case "disclaimer":
      return `# Medical & Regulatory Disclaimer (Draft — Pending Qualified Legal Review)

## 1. Software Platform Only — No Medicine Sales or Dispensing
PRIOSIS PHARMA ({{LEGAL_ENTITY_NAME}}) is strictly a software-as-a-service (SaaS) technology provider. PRIOSIS PHARMA does NOT sell, stock, procure, manufacture, advertise for direct sale, prescribe, or dispense medicines or healthcare products.

## 2. Platform Verification vs. Government Licensing
"Verified Domain" or "Platform Verified" indicators confirm technical domain ownership, active SSL, or internal platform record checks on PRIOSIS PHARMA only. They do NOT represent regulatory certification, government approval, or official verification by CDSCO, any State FDA / FSDA, or Pharmacy Council.

## 3. No Medical Advice
Information published on individual pharmacy websites is authored and controlled independently by those licensed pharmacy operators and is provided for informational/disclosure purposes only, never replacing consultation with a registered medical practitioner.`;

    case "data_deletion":
      return `# Data Deletion & DPDP Privacy Rights (Draft — Pending Qualified Legal Review)

## 1. Your Privacy Rights
Under India's Digital Personal Data Protection Act, 2023, account holders may exercise the following rights:
- **Right to Access Summary & Export:** Download your account profile, pharmacy assignments, legal consent logs, and request history from **Portal → Account Settings → Privacy & Data Rights**.
- **Right to Correction:** Request updates or corrections to inaccurate profile or onboarding metadata.
- **Right to Withdraw Consent:** Withdraw optional marketing or cookie preferences at any time.
- **Right to Erasure / Account Deletion:** Submit an account deletion request cleanly inside Account Settings or contact {{GRIEVANCE_EMAIL}} if you cannot access your login.

## 2. Statutory Retention Exceptions
To comply with Indian tax, GST audit, payment reconciliation, and healthcare regulatory audit integrity requirements, finalized billing invoices, verified UTR transaction references, legal acceptance logs, and security audit entries may be retained solely for statutory audit purposes with personal details minimized/redacted where legally permissible.`;

    case "about_page":
      return `# About PRIOSIS PHARMA (Draft — Pending Qualified Legal Review)

PRIOSIS PHARMA ({{LEGAL_ENTITY_NAME}}) is an India-focused multi-tenant SaaS platform engineered to help independent **Retail Pharmacies** and **Hospital Pharmacies** build and manage their own white-label digital presence through a single unified platform.

## Core Capabilities
- **Independent Pharmacy Branding:** Every pharmacy configures its own logo, favicon, color palette, typography, and structured sections without sharing PRIOSIS branding on public custom domains.
- **Verified Custom Domains & SSL:** Server-enforced DNS ownership validation and automated custom-domain routing.
- **Configurable FSDA Compliance Workflows:** Structured drug licence tracking, registered pharmacist credentials (with explicit public disclosure consent), stock disclosures, and hospital-only PTR/PTC modules separated strictly from retail pharmacies.
- **Search Discovery & Security:** Clean XML sitemaps, per-page SEO metadata, Schema.org structured data, PostgreSQL Row Level Security isolation, and immutable audit logs.`;
  }
}

export const DEFAULT_LEGAL_PROFILE: PlatformLegalProfile = {
  legalEntityName: null,
  businessType: null,
  registrationNumber: null,
  gstNumber: null,
  registeredAddressLine1: null,
  registeredAddressLine2: null,
  city: null,
  state: null,
  postalCode: null,
  country: "India",
  jurisdictionCity: null,
  grievanceOfficerName: null,
  grievanceOfficerDesignation: null,
  grievanceEmail: null,
  grievancePhone: null,
  grievanceHours: null,
  acknowledgementSlaHours: 24,
  resolutionSlaDays: 15,
  cookieSettings: {
    essentialOnlyDefault: true,
    analyticsEnabled: false,
    analyticsProvider: null,
    consentBannerEnabled: true,
  },
};
