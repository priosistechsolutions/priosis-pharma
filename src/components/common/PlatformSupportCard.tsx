import { Clock, HeadphonesIcon, Mail, MessageCircle, Phone } from "lucide-react";
import {
  buildMailtoUrl,
  buildTelUrl,
  buildWhatsAppRedirectUrl,
  hasActiveSupportChannel,
} from "@/modules/platform-settings/contactUtils";
import type { PlatformContactSettings } from "@/modules/platform-settings/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface PlatformSupportCardProps {
  contactSettings: PlatformContactSettings;
  surface: "public_section" | "header" | "footer" | "dashboard" | "auth" | "floating";
  className?: string;
}

export function PlatformSupportCard({
  contactSettings,
  surface,
  className = "",
}: PlatformSupportCardProps) {
  const { support, display } = contactSettings;

  const isVisibleOnSurface =
    (surface === "public_section" && display.showPublicSupportSection) ||
    (surface === "header" && display.showInHeader) ||
    (surface === "footer" && display.showInFooter) ||
    (surface === "dashboard" && display.showInPharmacyDashboard) ||
    (surface === "auth" && display.showOnAuthPages) ||
    (surface === "floating" && display.showFloatingWhatsapp);

  if (!isVisibleOnSurface) return null;

  const hasSupport = hasActiveSupportChannel(contactSettings);
  const waHref = support.whatsappEnabled
    ? buildWhatsAppRedirectUrl(
        support.whatsappNumber,
        "Hello PRIOSIS PHARMA Support, I need assistance with my pharmacy account."
      )
    : null;
  const mailHref = support.emailEnabled
    ? buildMailtoUrl(support.email, "PRIOSIS PHARMA Customer Support")
    : null;
  const telHref = support.phoneEnabled ? buildTelUrl(support.phoneNumber) : null;

  if (surface === "floating") {
    if (!waHref) return null;
    return (
      <a
        href={waHref}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Chat with PRIOSIS PHARMA Support on WhatsApp"
        className={`fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-105 hover:bg-emerald-700 ${className}`}
      >
        <MessageCircle className="h-4 w-4" />
        <span className="hidden sm:inline">Support</span>
      </a>
    );
  }

  if (surface === "header") {
    if (!hasSupport) return null;
    return (
      <div className={`hidden items-center gap-3 text-xs text-muted-foreground lg:flex ${className}`}>
        {waHref && (
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-foreground"
          >
            <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
            WhatsApp Support
          </a>
        )}
        {telHref && (
          <a href={telHref} className="inline-flex items-center gap-1 hover:text-foreground">
            <Phone className="h-3.5 w-3.5 text-teal-600" />
            {support.phoneNumber}
          </a>
        )}
        {mailHref && (
          <a href={mailHref} className="inline-flex items-center gap-1 hover:text-foreground">
            <Mail className="h-3.5 w-3.5 text-teal-600" />
            {support.email}
          </a>
        )}
      </div>
    );
  }

  if (surface === "footer" || surface === "auth") {
    return (
      <div
        className={`flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground ${className}`}
      >
        {hasSupport ? (
          <>
            {waHref && (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-emerald-700 hover:underline dark:text-emerald-400"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp Support
              </a>
            )}
            {mailHref && (
              <a
                href={mailHref}
                className="inline-flex items-center gap-1.5 hover:text-foreground hover:underline"
              >
                <Mail className="h-3.5 w-3.5" />
                {support.email}
              </a>
            )}
            {telHref && (
              <a
                href={telHref}
                className="inline-flex items-center gap-1.5 hover:text-foreground hover:underline"
              >
                <Phone className="h-3.5 w-3.5" />
                {support.phoneNumber}
              </a>
            )}
            {support.supportHours && (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {support.supportHours}
              </span>
            )}
          </>
        ) : (
          <span>Support channels are currently not published. Contact your administrator.</span>
        )}
      </div>
    );
  }

  return (
    <Card className={className}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <HeadphonesIcon className="h-4 w-4 text-teal-600" />
          Customer Support & Helpdesk
        </CardTitle>
        <CardDescription>
          Reach PRIOSIS PHARMA support through any currently active channel.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {hasSupport ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2.5">
              {waHref && (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp Support
                </a>
              )}
              {telHref && (
                <a
                  href={telHref}
                  className="inline-flex items-center gap-2 rounded-md border bg-background px-3.5 py-2 text-xs font-medium hover:bg-muted"
                >
                  <Phone className="h-3.5 w-3.5 text-teal-600" />
                  Call {support.phoneNumber}
                </a>
              )}
              {mailHref && (
                <a
                  href={mailHref}
                  className="inline-flex items-center gap-2 rounded-md border bg-background px-3.5 py-2 text-xs font-medium hover:bg-muted"
                >
                  <Mail className="h-3.5 w-3.5 text-teal-600" />
                  Email {support.email}
                </a>
              )}
            </div>
            {support.supportHours && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />
                Support hours: {support.supportHours}
              </p>
            )}
          </div>
        ) : (
          <p className="rounded-md border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
            Customer support contact options are currently unavailable. Check back later or contact your administrator.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
