import { useMemo } from "react";
import {
  AlertTriangle,
  Clock,
  Eye,
  Mail,
  MessageCircle,
  Phone,
  RotateCcw,
} from "lucide-react";
import {
  buildMailtoUrl,
  buildTelUrl,
  buildWhatsAppRedirectUrl,
  hasActiveMembershipEnquiryChannel,
  hasActiveSupportChannel,
  renderWhatsAppEnquiryMessage,
  validatePlatformContactSettings,
} from "./contactUtils";
import { DEFAULT_WHATSAPP_ENQUIRY_TEMPLATE } from "./defaultConfig";
import type { PlatformContactSettings } from "./types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

interface ContactSettingsPanelProps {
  contactSettings: PlatformContactSettings;
  onChange: (next: PlatformContactSettings) => void;
}

const TEMPLATE_TOKENS = [
  "{{pharmacyName}}",
  "{{accountId}}",
  "{{enquiryId}}",
  "{{durationLabel}}",
  "{{discountPercent}}",
  "{{payableAmount}}",
] as const;

export function ContactSettingsPanel({
  contactSettings,
  onChange,
}: ContactSettingsPanelProps) {
  const { membership, support, display } = contactSettings;

  const validationErrors = useMemo(
    () => validatePlatformContactSettings(contactSettings),
    [contactSettings]
  );
  const membershipActive = hasActiveMembershipEnquiryChannel(contactSettings);
  const supportActive = hasActiveSupportChannel(contactSettings);

  const previewMessage = useMemo(
    () =>
      renderWhatsAppEnquiryMessage(membership.whatsappTemplate, {
        pharmacyName: "City Pharmacy",
        accountId: "PRX-8F29A731",
        enquiryId: "ENQ-2027-A81C",
        durationLabel: "6 Months",
        discountPercent: 5,
        payableAmount: "INR 2,844.30",
      }),
    [membership.whatsappTemplate]
  );

  const previewWhatsAppHref = membership.whatsappEnabled
    ? buildWhatsAppRedirectUrl(membership.whatsappNumber, previewMessage)
    : null;
  const previewMailHref = membership.emailEnabled
    ? buildMailtoUrl(membership.email, "PRIOSIS PHARMA Membership Enquiry", previewMessage)
    : null;
  const previewSupportWaHref = support.whatsappEnabled
    ? buildWhatsAppRedirectUrl(support.whatsappNumber)
    : null;
  const previewSupportMailHref = support.emailEnabled
    ? buildMailtoUrl(support.email, "PRIOSIS PHARMA Support")
    : null;
  const previewSupportPhoneHref = support.phoneEnabled
    ? buildTelUrl(support.phoneNumber)
    : null;

  const updateMembership = (patch: Partial<PlatformContactSettings["membership"]>) =>
    onChange({
      ...contactSettings,
      membership: { ...membership, ...patch },
    });

  const updateSupport = (patch: Partial<PlatformContactSettings["support"]>) =>
    onChange({
      ...contactSettings,
      support: { ...support, ...patch },
    });

  const updateDisplay = (patch: Partial<PlatformContactSettings["display"]>) =>
    onChange({
      ...contactSettings,
      display: { ...display, ...patch },
    });

  return (
    <div className="space-y-6">
      {!membershipActive && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-semibold">
              No active membership enquiry channel is configured
            </p>
            <p className="mt-1 text-xs opacity-90">
              Enable and provide at least a valid WhatsApp number or Membership Enquiry email
              before publishing. Otherwise customers on upgrade pages see a contact-unavailable notice.
            </p>
          </div>
        </div>
      )}

      {validationErrors.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
        >
          <p className="font-semibold">Please fix contact validation issues:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
            {validationErrors.map((err) => (
              <li key={err}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* A. Membership Enquiry Channels */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageCircle className="h-4 w-4 text-teal-600" />
              A. Membership Enquiries Destination
            </CardTitle>
            <CardDescription>
              Dedicated contact channels for upgrade & renewal enquiries (separate from support).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label htmlFor="mem-wa-toggle" className="font-medium">
                  Enable WhatsApp Membership Enquiries
                </Label>
                <p className="text-xs text-muted-foreground">
                  Opens a pre-filled WhatsApp enquiry with ENQ ID and exact INR quote.
                </p>
              </div>
              <Switch
                id="mem-wa-toggle"
                checked={membership.whatsappEnabled}
                onCheckedChange={(checked) => updateMembership({ whatsappEnabled: checked })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mem-wa-number">
                Membership WhatsApp Number (International E.164 format)
              </Label>
              <Input
                id="mem-wa-number"
                placeholder="+919876543210"
                value={membership.whatsappNumber}
                onChange={(e) => updateMembership({ whatsappNumber: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Include country code (e.g. +91 followed by 10 digits). Stored in database without code redeployment.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="mem-wa-template">WhatsApp Pre-Filled Message Template</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    updateMembership({ whatsappTemplate: DEFAULT_WHATSAPP_ENQUIRY_TEMPLATE })
                  }
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                  Reset Default
                </Button>
              </div>
              <Textarea
                id="mem-wa-template"
                rows={8}
                value={membership.whatsappTemplate}
                onChange={(e) => updateMembership({ whatsappTemplate: e.target.value })}
                className="font-mono text-xs"
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {TEMPLATE_TOKENS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() =>
                      updateMembership({
                        whatsappTemplate: `${membership.whatsappTemplate}${
                          membership.whatsappTemplate.endsWith("\n") ? "" : " "
                        }${token}`,
                      })
                    }
                    className="rounded border bg-muted px-2 py-0.5 font-mono text-[11px] hover:bg-accent"
                  >
                    {token}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label htmlFor="mem-email-toggle" className="font-medium">
                  Enable Membership Email Contact
                </Label>
                <p className="text-xs text-muted-foreground">
                  Provides a mailto fallback link (no Gmail SMTP credentials needed).
                </p>
              </div>
              <Switch
                id="mem-email-toggle"
                checked={membership.emailEnabled}
                onCheckedChange={(checked) => updateMembership({ emailEnabled: checked })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mem-email-addr">Membership Enquiry Email (Optional)</Label>
              <Input
                id="mem-email-addr"
                type="email"
                placeholder="billing@yourdomain.example"
                value={membership.email}
                onChange={(e) => updateMembership({ email: e.target.value })}
              />
            </div>
          </CardContent>
        </Card>

        {/* B. Customer Support Destinations */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Phone className="h-4 w-4 text-teal-600" />
              B. Customer Support Contacts
            </CardTitle>
            <CardDescription>
              Dedicated operational & onboarding helpdesk contacts (disabled fields never leak publicly).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label htmlFor="sup-wa-toggle">Enable Support WhatsApp</Label>
              <Switch
                id="sup-wa-toggle"
                checked={support.whatsappEnabled}
                onCheckedChange={(checked) => updateSupport({ whatsappEnabled: checked })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sup-wa-num">Support WhatsApp Number (E.164)</Label>
              <Input
                id="sup-wa-num"
                placeholder="+919876543211"
                value={support.whatsappNumber}
                onChange={(e) => updateSupport({ whatsappNumber: e.target.value })}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label htmlFor="sup-email-toggle">Enable Support Email / Gmail Link</Label>
              <Switch
                id="sup-email-toggle"
                checked={support.emailEnabled}
                onCheckedChange={(checked) => updateSupport({ emailEnabled: checked })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sup-email-addr">Support Email Address</Label>
              <Input
                id="sup-email-addr"
                type="email"
                placeholder="support@yourdomain.example"
                value={support.email}
                onChange={(e) => updateSupport({ email: e.target.value })}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label htmlFor="sup-phone-toggle">Enable Support Phone Call</Label>
              <Switch
                id="sup-phone-toggle"
                checked={support.phoneEnabled}
                onCheckedChange={(checked) => updateSupport({ phoneEnabled: checked })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sup-phone-num">Support Phone Number (E.164)</Label>
              <Input
                id="sup-phone-num"
                placeholder="+919876543212"
                value={support.phoneNumber}
                onChange={(e) => updateSupport({ phoneNumber: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sup-hours" className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                Support Hours (Optional)
              </Label>
              <Input
                id="sup-hours"
                placeholder="Mon–Sat, 10:00 AM – 6:30 PM IST"
                value={support.supportHours}
                onChange={(e) => updateSupport({ supportHours: e.target.value })}
              />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* C. Display & Visibility Controls */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">C. Display & Surface Controls</CardTitle>
          <CardDescription>
            Control exactly where enabled contact channels appear across PRIOSIS PHARMA without redeploying.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(
            [
              ["showPublicSupportSection", "Show Public Support Section (Homepage)"],
              ["showInHeader", "Show Contacts in Platform Header"],
              ["showInFooter", "Show Contacts in Platform Footer"],
              ["showFloatingWhatsapp", "Show Floating WhatsApp Button"],
              ["showInPharmacyDashboard", "Show Support Inside Pharmacy Dashboard"],
              ["showOnAuthPages", "Show Contacts on Login / Register Pages"],
              ["showOnPricingPages", "Show Membership Contacts on Upgrade Pages"],
            ] as const
          ).map(([key, label]) => (
            <div
              key={key}
              className="flex items-center justify-between gap-3 rounded-lg border p-3"
            >
              <Label htmlFor={`disp-${key}`} className="text-xs font-medium leading-snug">
                {label}
              </Label>
              <Switch
                id={`disp-${key}`}
                checked={display[key]}
                onCheckedChange={(checked) => updateDisplay({ [key]: checked })}
              />
            </div>
          ))}
        </CardContent>
      </Card>

      {/* D. Customer-Side Live Preview */}
      <Card className="border-teal-200 dark:border-teal-900">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Eye className="h-4 w-4 text-teal-600" />
            Customer-Side Live Preview
          </CardTitle>
          <CardDescription>
            Preview how customers experience your enquiry CTA and support contacts once published.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 md:grid-cols-2">
          <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                WhatsApp Enquiry Message Preview
              </p>
              <Badge variant={membershipActive ? "default" : "secondary"}>
                {membershipActive ? "Channel Active" : "Unavailable State"}
              </Badge>
            </div>
            <pre className="whitespace-pre-wrap break-words rounded border bg-background p-3 font-mono text-xs">
              {previewMessage}
            </pre>
            <div className="flex flex-wrap gap-2">
              {previewWhatsAppHref ? (
                <a
                  href={previewWhatsAppHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  Continue to WhatsApp
                </a>
              ) : (
                <span className="inline-flex items-center gap-2 rounded-md border bg-muted px-3 py-2 text-xs text-muted-foreground">
                  WhatsApp enquiry disabled or unconfigured
                </span>
              )}
              {previewMailHref && (
                <a
                  href={previewMailHref}
                  className="inline-flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-xs font-medium hover:bg-muted"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Email Membership Team
                </a>
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Customer Support Block Preview
              </p>
              <Badge variant={supportActive ? "default" : "secondary"}>
                {supportActive ? "Configured" : "No Support Active"}
              </Badge>
            </div>
            {supportActive ? (
              <div className="space-y-2 text-xs">
                {previewSupportWaHref && (
                  <p className="flex items-center gap-2">
                    <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                    WhatsApp Support: <span className="font-mono">{support.whatsappNumber}</span>
                  </p>
                )}
                {previewSupportMailHref && (
                  <p className="flex items-center gap-2">
                    <Mail className="h-3.5 w-3.5 text-teal-600" />
                    Email Support: <span className="font-mono">{support.email}</span>
                  </p>
                )}
                {previewSupportPhoneHref && (
                  <p className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 text-navy-700 dark:text-slate-300" />
                    Phone Support: <span className="font-mono">{support.phoneNumber}</span>
                  </p>
                )}
                {support.supportHours && (
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" />
                    Hours: {support.supportHours}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Support channels are currently disabled. Customers will see a safe unavailable notice rather than broken links.
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
