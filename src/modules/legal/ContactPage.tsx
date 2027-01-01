import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Mail, MapPin, MessageCircle, Phone, ShieldCheck } from "lucide-react";
import {
  DEFAULT_LEGAL_PROFILE,
  LEGAL_POLICY_META,
  LEGAL_POLICY_TYPES,
  formatRegisteredAddress,
  type PlatformLegalProfile,
} from "@/lib/legalDocuments";
import { fetchPublicLegalBundle } from "@/services/legalService";
import { fetchPublicPlatformSettings } from "@/modules/platform-settings/platformSiteService";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "@/modules/platform-settings/defaultConfig";
import {
  buildMailtoUrl,
  buildTelUrl,
  buildWhatsAppRedirectUrl,
  hasActiveSupportChannel,
} from "@/modules/platform-settings/contactUtils";
import type { PlatformSiteConfig } from "@/modules/platform-settings/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function ContactPage() {
  const [siteConfig, setSiteConfig] = useState<PlatformSiteConfig>(DEFAULT_PLATFORM_SITE_CONFIG);
  const [legalProfile, setLegalProfile] = useState<PlatformLegalProfile>(DEFAULT_LEGAL_PROFILE);

  useEffect(() => {
    document.title = "Contact & Grievance Support | PRIOSIS PHARMA";
    let active = true;
    Promise.all([
      fetchPublicPlatformSettings().catch(() => DEFAULT_PLATFORM_SITE_CONFIG),
      fetchPublicLegalBundle().catch(() => null),
    ]).then(([site, legal]) => {
      if (!active) return;
      setSiteConfig(site);
      if (legal) setLegalProfile(legal.legalProfile);
    });
    return () => {
      active = false;
    };
  }, []);

  const { support } = siteConfig.contactSettings;
  const supportAvailable = hasActiveSupportChannel(siteConfig.contactSettings);
  const waHref = support.whatsappEnabled
    ? buildWhatsAppRedirectUrl(
        support.whatsappNumber,
        "Hello PRIOSIS PHARMA Support, I have a question regarding the platform."
      )
    : null;
  const mailHref = support.emailEnabled
    ? buildMailtoUrl(support.email, "PRIOSIS PHARMA Inquiry")
    : null;
  const phoneHref = support.phoneEnabled ? buildTelUrl(support.phoneNumber) : null;
  const formattedAddress = formatRegisteredAddress(legalProfile);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3">
        <Button asChild variant="outline" size="sm">
          <Link to="/">
            <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
            Back to PRIOSIS PHARMA
          </Link>
        </Button>
        <Link to="/data-deletion" className="text-xs font-medium text-teal-600 hover:underline">
          Privacy &amp; Data Deletion Requests →
        </Link>
      </div>

      <div className="space-y-2">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
          Contact PRIOSIS PHARMA Support &amp; Grievance Desk
        </h1>
        <p className="text-sm text-muted-foreground">
          Official published platform support destinations and DPDP / IT Rules grievance contact details.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Customer Support Channels</CardTitle>
            <CardDescription>
              Rendered strictly from published Platform Settings → Contact &amp; Enquiry Settings.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {supportAvailable ? (
              <>
                {waHref && (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 font-medium text-emerald-900 hover:bg-emerald-100/70 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
                  >
                    <MessageCircle className="h-4 w-4 text-emerald-600" />
                    <span>WhatsApp Support ({support.whatsappNumber})</span>
                  </a>
                )}
                {mailHref && (
                  <a
                    href={mailHref}
                    className="flex items-center gap-2.5 rounded-lg border px-4 py-3 font-medium text-foreground hover:bg-muted"
                  >
                    <Mail className="h-4 w-4 text-teal-600" />
                    <span>Email Support: {support.email}</span>
                  </a>
                )}
                {phoneHref && (
                  <a
                    href={phoneHref}
                    className="flex items-center gap-2.5 rounded-lg border px-4 py-3 font-medium text-foreground hover:bg-muted"
                  >
                    <Phone className="h-4 w-4 text-teal-600" />
                    <span>Phone Support: {support.phoneNumber}</span>
                  </a>
                )}
                {support.supportHours && (
                  <p className="text-xs text-muted-foreground">Hours: {support.supportHours}</p>
                )}
              </>
            ) : (
              <p className="rounded-lg border bg-muted/30 p-4 text-xs text-muted-foreground">
                Public customer support contact numbers are not yet published in Platform Settings. Authenticated pharmacy users can sign in to open their dashboard or billing workspace.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-teal-600" />
              Grievance Officer &amp; Registered Entity
            </CardTitle>
            <CardDescription>
              Published statutory disclosures (left unconfigured until officially verified).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs text-muted-foreground">
            <p>
              <strong className="text-foreground">Operator Entity:</strong>{" "}
              {legalProfile.legalEntityName || "Pending Business Legal Identity Configuration"}
            </p>
            <p className="flex items-start gap-1.5">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600" />
              <span>
                {formattedAddress.startsWith("{{")
                  ? "Pending Registered Office Address Configuration"
                  : formattedAddress}
              </span>
            </p>
            <p>
              <strong className="text-foreground">Grievance Officer:</strong>{" "}
              {legalProfile.grievanceOfficerName || "Pending Designation"}
            </p>
            <p>
              <strong className="text-foreground">Grievance Email:</strong>{" "}
              {legalProfile.grievanceEmail || "Pending Configuration"}
            </p>
            <p>
              <strong className="text-foreground">Redressal Target:</strong> Acknowledgement within{" "}
              {legalProfile.acknowledgementSlaHours} hours · Resolution within{" "}
              {legalProfile.resolutionSlaDays} days.
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap gap-2 pt-2">
        {LEGAL_POLICY_TYPES.map((type) => (
          <Link
            key={type}
            to={LEGAL_POLICY_META[type].route}
            className="rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted"
          >
            {LEGAL_POLICY_META[type].title}
          </Link>
        ))}
      </div>
    </div>
  );
}
