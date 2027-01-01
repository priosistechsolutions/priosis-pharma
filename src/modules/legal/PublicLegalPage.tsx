import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileCheck2,
  Scale,
  ShieldCheck,
} from "lucide-react";
import {
  DEFAULT_LEGAL_PROFILE,
  LEGAL_POLICY_META,
  LEGAL_POLICY_TYPES,
  buildDraftLegalDocument,
  findUnresolvedPlaceholders,
  formatRegisteredAddress,
  interpolateLegalPlaceholders,
  type LegalPolicyType,
  type LegalPolicyVersionRecord,
  type PlatformLegalProfile,
} from "@/lib/legalDocuments";
import { fetchPublicLegalBundle } from "@/services/legalService";
import { buildPlatformStructuredDataGraphs, resolvePlatformOrigin } from "@/lib/platformStructuredData";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "@/modules/platform-settings/defaultConfig";
import { LegalDocumentRenderer } from "./LegalDocumentRenderer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface PublicLegalPageProps {
  policyType: LegalPolicyType;
}

export function PublicLegalPage({ policyType }: PublicLegalPageProps) {
  const meta = LEGAL_POLICY_META[policyType];
  const [legalProfile, setLegalProfile] = useState<PlatformLegalProfile>(DEFAULT_LEGAL_PROFILE);
  const [publishedDoc, setPublishedDoc] = useState<LegalPolicyVersionRecord | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchPublicLegalBundle()
      .then((bundle) => {
        if (!active) return;
        setLegalProfile(bundle.legalProfile);
        const found =
          bundle.publishedPolicies.find((p) => p.policyType === policyType) ?? null;
        setPublishedDoc(found);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [policyType]);

  useEffect(() => {
    const origin = resolvePlatformOrigin(DEFAULT_PLATFORM_SITE_CONFIG);
    const fullTitle = `${meta.title} | PRIOSIS PHARMA`;
    document.title = fullTitle;

    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const prevHref = canonical?.getAttribute("href") ?? "";
    if (canonical) canonical.setAttribute("href", `${origin}${meta.route}`);

    const metaDesc = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const prevDesc = metaDesc?.getAttribute("content") ?? "";
    if (metaDesc) metaDesc.setAttribute("content", meta.summary);

    const graphs = buildPlatformStructuredDataGraphs(DEFAULT_PLATFORM_SITE_CONFIG, {
      canonicalOrigin: origin,
      pageTitle: meta.title,
      pagePath: meta.route,
    });
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.setAttribute("data-priosis-legal-ld", "true");
    script.textContent = JSON.stringify(graphs).replace(/</g, "\\u003c");
    document.head.appendChild(script);

    return () => {
      if (canonical && prevHref) canonical.setAttribute("href", prevHref);
      if (metaDesc && prevDesc) metaDesc.setAttribute("content", prevDesc);
      script.remove();
    };
  }, [meta]);

  const rawContent = publishedDoc?.documentContent ?? buildDraftLegalDocument(policyType);
  const displayContent = interpolateLegalPlaceholders(rawContent, legalProfile);
  const unresolvedTokens = findUnresolvedPlaceholders(displayContent);
  const isPublished = Boolean(
    publishedDoc &&
      publishedDoc.status === "published" &&
      publishedDoc.legalReviewStatus === "counsel_reviewed_approved" &&
      unresolvedTokens.length === 0
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="outline" size="sm">
          <Link to="/">
            <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
            Back to PRIOSIS PHARMA
          </Link>
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="font-mono text-xs">
            Version: {publishedDoc?.version ?? "Draft-0.1"}
          </Badge>
          {publishedDoc?.effectiveDate && (
            <Badge variant="secondary" className="text-xs">
              Effective: {publishedDoc.effectiveDate}
            </Badge>
          )}
          {isPublished ? (
            <Badge variant="teal" className="gap-1 text-xs">
              <CheckCircle2 className="h-3 w-3" /> Published &amp; Counsel Reviewed
            </Badge>
          ) : (
            <Badge variant="outline" className="gap-1 border-amber-400 text-amber-800 dark:text-amber-300">
              <Scale className="h-3 w-3" /> Draft Pending Qualified Legal Review
            </Badge>
          )}
        </div>
      </div>

      {!isPublished && (
        <div
          role="note"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50/90 p-4 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1">
            <p className="font-semibold">
              Pre-Publication Legal Draft Notice
            </p>
            <p>
              This document accurately outlines implemented PRIOSIS PHARMA software behavior and Indian statutory principles (DPDP Act 2023, IT Rules, Consumer Protection E-Commerce Rules) but remains marked as a{" "}
              <strong>draft requiring qualified legal counsel review</strong> and completion of operator legal identity settings before commercial enforcement.
            </p>
          </div>
        </div>
      )}

      <Card className="shadow-sm">
        <CardHeader className="border-b bg-muted/20 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileCheck2 className="h-5 w-5 text-teal-600" />
              {meta.title}
            </CardTitle>
            {publishedDoc?.contentSha256 && (
              <span className="font-mono text-[11px] text-muted-foreground">
                SHA-256: {publishedDoc.contentSha256.slice(0, 14)}…
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-6 sm:p-8">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading document...</p>
          ) : (
            <LegalDocumentRenderer content={displayContent} />
          )}

          {policyType === "data_deletion" && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/60 p-4 dark:border-teal-900 dark:bg-teal-950/30">
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-foreground">
                  Authenticated Account Privacy Controls
                </p>
                <p className="text-muted-foreground">
                  Signed-in users can download a redacted JSON data export or submit correction, consent withdrawal, or deletion requests directly in Account Settings.
                </p>
              </div>
              <Button asChild variant="teal" size="sm" className="gap-1.5">
                <Link to="/portal/settings">
                  <Download className="h-3.5 w-3.5" />
                  Open Privacy &amp; Account Settings
                </Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Operator & Grievance Summary Card */}
      <Card>
        <CardContent className="grid gap-4 p-5 text-xs sm:grid-cols-2">
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 font-semibold text-foreground">
              <ShieldCheck className="h-4 w-4 text-teal-600" />
              Operator Legal Disclosure
            </p>
            <p className="text-muted-foreground">
              Entity: {legalProfile.legalEntityName || "Pending Business Legal Entity Configuration"}
            </p>
            <p className="text-muted-foreground">
              Registered Office:{" "}
              {formatRegisteredAddress(legalProfile).startsWith("{{")
                ? "Pending Registered Address Configuration"
                : formatRegisteredAddress(legalProfile)}
            </p>
            {legalProfile.registrationNumber && (
              <p className="text-muted-foreground">Reg. No.: {legalProfile.registrationNumber}</p>
            )}
            {legalProfile.gstNumber && (
              <p className="text-muted-foreground">GSTIN: {legalProfile.gstNumber}</p>
            )}
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-foreground">Grievance &amp; Privacy Contact</p>
            <p className="text-muted-foreground">
              Officer: {legalProfile.grievanceOfficerName || "Pending Grievance Officer Designation"}
            </p>
            <p className="text-muted-foreground">
              Email: {legalProfile.grievanceEmail || "Configurable via Platform Settings → Legal & Compliance"}
            </p>
            <p className="text-muted-foreground">
              SLA: Acknowledgement within {legalProfile.acknowledgementSlaHours}h · Resolution within{" "}
              {legalProfile.resolutionSlaDays} days
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Legal Route Directory */}
      <nav aria-label="Legal and policy navigation" className="flex flex-wrap gap-2 pt-2">
        {LEGAL_POLICY_TYPES.map((type) => {
          const item = LEGAL_POLICY_META[type];
          return (
            <Link
              key={type}
              to={item.route}
              className={`rounded-md border px-3 py-1.5 text-xs transition-colors ${
                type === policyType
                  ? "border-teal-600 bg-teal-50 font-semibold text-teal-800 dark:bg-teal-950/40 dark:text-teal-200"
                  : "border-border text-muted-foreground hover:bg-muted"
              }`}
            >
              {item.title}
            </Link>
          );
        })}
        <Link
          to="/contact"
          className="rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted"
        >
          Contact &amp; Support
        </Link>
      </nav>
    </div>
  );
}
