import type { PharmacyType } from "@/types/database";

export interface RegulatoryRequirementItem {
  id: string;
  title: string;
  legalBasis: string;
  officialSourceUrl: string;
  appliesTo: "retail" | "hospital" | "both" | "platform";
  requirementNature: "mandatory_operational" | "recommended_web_disclosure" | "prohibited_conduct";
  summary: string;
  websiteImpact: string;
  legalReviewNote?: string;
}

export const VERIFIED_INDIAN_REGULATORY_REFERENCES: RegulatoryRequirementItem[] = [
  {
    id: "drugs-rules-form-19-20-21",
    title: "Drug Licence Category (Forms 20, 21, 20B, 21B via Form 19)",
    legalBasis: "Drugs Rules, 1945 (Rule 59–65) · Uttar Pradesh FSDA / ONDLS Portal",
    officialSourceUrl: "https://fsdaup.gov.in/",
    appliesTo: "both",
    requirementNature: "mandatory_operational",
    summary:
      "Retail pharmacies operate under Form 20 (schedule drugs excluding C/C1/X) and Form 21 (biologicals/C/C1). Wholesale licences use Forms 20B/21B. Hospital pharmacies may hold institutional/retail dispensing licences depending on hospital structure.",
    websiteImpact:
      "Store drug licence category, licence number, form reference, and issuing authority securely; publish only factual summary metadata once approved.",
  },
  {
    id: "drugs-rules-rule-63-retention",
    title: "Perpetual Licence Validity & 5-Year Retention Fee (G.S.R. 1337(E))",
    legalBasis:
      "Ministry of Health & Family Welfare Notification G.S.R. 1337(E) dated 27 October 2017 amending Rule 63 of Drugs Rules, 1945",
    officialSourceUrl: "https://cdsco.gov.in/",
    appliesTo: "both",
    requirementNature: "mandatory_operational",
    summary:
      "Form 20/21/20B/21B drug licences shifted from fixed-term expiry to perpetual validity, subject to depositing a prescribed retention fee every 5 years (with up to 6 months late grace at 2% per month penalty under Rule 63(3), after which the licence is deemed cancelled).",
    websiteImpact:
      "PRIOSIS supports both 'Perpetual + 5-Year Retention Due Date' mode and 'Fixed Expiry' mode so compliant licences are never mislabeled expired.",
  },
  {
    id: "pharmacy-act-registered-pharmacist",
    title: "Registered Pharmacist Supervision",
    legalBasis: "Section 42 Pharmacy Act, 1948 & Rule 65 Drugs Rules, 1945",
    officialSourceUrl: "https://uppharmacycouncil.org/",
    appliesTo: "both",
    requirementNature: "mandatory_operational",
    summary:
      "Dispensing medicines on prescription requires direct personal supervision by a pharmacist registered under the State Pharmacy Council (e.g., UP Pharmacy Council), with physical registration certificate display at the licensed premises.",
    websiteImpact:
      "Pharmacist registration number and council may be published upon explicit opt-in disclosure consent; private phone, email, and personal KYC remain hidden.",
  },
  {
    id: "drugs-magic-remedies-act-1954",
    title: "Prohibition of Misleading Drug Cures & Magic Remedies",
    legalBasis: "Drugs and Magic Remedies (Objectionable Advertisements) Act, 1954 (Sections 3–5, 14)",
    officialSourceUrl: "https://www.indiacode.nic.in/",
    appliesTo: "both",
    requirementNature: "prohibited_conduct",
    summary:
      "Advertising medicines for self-medication or claiming guaranteed/miracle cures for listed Schedule diseases (diabetes, cancer, heart disease, asthma, hypertension, etc.) is prohibited. Section 14 permits factual price/trade information without therapeutic cure claims.",
    websiteImpact:
      "The PRIOSIS Website Builder automatically scans public text to block cure claims and enforces factual informational storefront boundaries.",
  },
  {
    id: "informational-site-no-epharmacy-checkout",
    title: "Informational Pharmacy Storefront Boundary (No Online Rx Dispensing)",
    legalBasis: "Drugs Act 1940 & Rules 1945 · Pending Union E-Pharmacy Rules",
    officialSourceUrl: "https://cdsco.gov.in/",
    appliesTo: "both",
    requirementNature: "prohibited_conduct",
    summary:
      "Public pharmacy websites generated on PRIOSIS PHARMA are informational business storefronts displaying licensed premises, hours, contact details, and lawful disclosures — not an online prescription checkout portal.",
    websiteImpact:
      "Prescription checkout, online Schedule H/X cart bypass, and fabricated patient reviews are blocked across all 20 templates.",
    legalReviewNote:
      "Because central Government e-pharmacy regulations and UP FSDA digital-only portal display rules continue to evolve, confirm any online medicine ordering flow with qualified Indian healthcare counsel.",
  },
  {
    id: "hospital-ptr-ptc-disclosure",
    title: "Hospital Pharmacy Pricing (PTR / PTC) Transparency Module",
    legalBasis: "Hospital / Institutional Pricing Transparency Controls (Optional for Retail)",
    officialSourceUrl: "https://nppaindia.nic.in/",
    appliesTo: "hospital",
    requirementNature: "recommended_web_disclosure",
    summary:
      "Restricted to Hospital Pharmacy tenants when enabled. Captures Price-to-Retailer / Price-to-Consumer disclosures separately from statutory DPCO ceiling enforcement, which remains governed by NPPA notifications.",
    websiteImpact:
      "Retail pharmacies never receive hospital-only PTR/PTC requirements automatically.",
  },
  {
    id: "dpdp-it-rules-privacy-vault",
    title: "Tenant Privacy Notice & Document Minimization",
    legalBasis: "Information Technology Act 2000 / Reasonable Security Practices & DPDP Act Principles",
    officialSourceUrl: "https://www.meity.gov.in/",
    appliesTo: "platform",
    requirementNature: "recommended_web_disclosure",
    summary:
      "Collect only necessary licensing and registration records in private tenant-isolated storage (compliance-documents). Do not collect unrequested personal Aadhaar/PAN copies by default or publish private staff details.",
    websiteImpact:
      "Every pharmacy owns its own isolated Privacy Notice, Website Terms, Medical Disclaimer, and Grievance Officer contact page separate from PRIOSIS PHARMA SaaS terms.",
  },
];

export const COMPLIANCE_REVIEW_STATUS_META: Record<
  | "not_submitted"
  | "incomplete"
  | "submitted"
  | "under_internal_review"
  | "correction_required"
  | "internally_reviewed"
  | "rejected"
  | "external_verification_pending",
  { label: string; description: string; tone: "neutral" | "amber" | "teal" | "danger" }
> = {
  not_submitted: {
    label: "Not Submitted",
    description: "Compliance profile not yet submitted for internal review.",
    tone: "neutral",
  },
  incomplete: {
    label: "Incomplete",
    description: "Mandatory licence or pharmacist supporting records still missing.",
    tone: "amber",
  },
  submitted: {
    label: "Submitted",
    description: "Submitted by pharmacy administrator and awaiting platform review.",
    tone: "amber",
  },
  under_internal_review: {
    label: "Under Internal Review",
    description: "PRIOSIS Compliance team is inspecting uploaded documents and metadata.",
    tone: "teal",
  },
  correction_required: {
    label: "Correction Required",
    description: "Clarification, updated document scan, or factual fix requested from pharmacy.",
    tone: "amber",
  },
  internally_reviewed: {
    label: "Internally Reviewed",
    description:
      "Internal completeness review completed. This does NOT constitute government FSDA certification.",
    tone: "teal",
  },
  rejected: {
    label: "Rejected",
    description: "Internal submission rejected due to discrepancy or invalid filing.",
    tone: "danger",
  },
  external_verification_pending: {
    label: "External Verification Pending",
    description:
      "Cross-check against official FSDA/State Pharmacy Council public portal is pending or manual.",
    tone: "amber",
  },
};

export function filterRegulatoryGuidanceByPharmacyType(pharmacyType: PharmacyType) {
  return VERIFIED_INDIAN_REGULATORY_REFERENCES.filter(
    (item) =>
      item.appliesTo === "both" ||
      item.appliesTo === "platform" ||
      item.appliesTo === pharmacyType
  );
}
