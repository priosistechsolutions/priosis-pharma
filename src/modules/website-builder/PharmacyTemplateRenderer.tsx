import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Building2,
  CheckCircle2,
  Clock,
  FileBadge,
  Mail,
  MapPin,
  Menu,
  Phone,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  X,
} from "lucide-react";
import type {
  PublicPharmacySite,
  WebsiteBrandingConfig,
  WebsiteSectionConfig,
} from "@/types/database";
import type { PublicDisclosureItem } from "@/services/websiteService";
import { PUBLIC_NAV_ITEMS, type PublicPageKey } from "@/modules/website-builder/publicNav";
import { isSafeHttpUrl, isSafeNavigationTarget } from "@/lib/validation";
import { cn } from "@/lib/cn";

interface PharmacyTemplateRendererProps {
  site: PublicPharmacySite;
  branding: WebsiteBrandingConfig;
  sections: WebsiteSectionConfig[];
  disclosures: PublicDisclosureItem[];
  activePage: PublicPageKey;
  basePath?: string;
  previewMode?: boolean;
  onPreviewNavigate?: (page: PublicPageKey) => void;
}

export function PharmacyTemplateRenderer({
  site,
  branding,
  sections,
  disclosures,
  activePage,
  basePath = "",
  previewMode = false,
  onPreviewNavigate,
}: PharmacyTemplateRendererProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const orderedSections = [...sections]
    .filter((section) => section.enabled)
    .sort((a, b) => a.order - b.order);

  const findSection = (type: WebsiteSectionConfig["type"]) =>
    orderedSections.find((s) => s.type === type);

  const licenseDisclosures = disclosures.filter((d) => d.disclosure_kind === "license");
  const pharmacistDisclosures = disclosures.filter((d) => d.disclosure_kind === "pharmacist");
  const complianceDisclosures = disclosures.filter(
    (d) => d.disclosure_kind === "compliance_record" || d.disclosure_kind === "stock_update"
  );
  const hospitalPriceDisclosures =
    site.pharmacy_type === "hospital"
      ? disclosures.filter((d) => d.disclosure_kind === "hospital_price")
      : [];

  const buttonRadiusClass =
    branding.buttonStyle === "pill"
      ? "rounded-full"
      : branding.buttonStyle === "sharp"
        ? "rounded-none"
        : "rounded-md";

  const verticalPadClass =
    branding.layoutDensity === "compact" ? "py-8" : "py-12";

  const safeLogo = branding.logoUrl && isSafeHttpUrl(branding.logoUrl) ? branding.logoUrl : null;

  const buildHref = (slug: string) => {
    const cleanBase = basePath.replace(/\/$/, "");
    return slug ? `${cleanBase}/${slug}` : cleanBase || "/";
  };

  const renderNavLink = (item: { key: PublicPageKey; label: string; slug: string }) => {
    const isActive = activePage === item.key;
    if (previewMode && onPreviewNavigate) {
      return (
        <button
          key={item.key}
          type="button"
          onClick={() => {
            onPreviewNavigate(item.key);
            setMobileNavOpen(false);
          }}
          className={cn(
            "px-2.5 py-1.5 text-sm font-medium transition-opacity",
            isActive ? "underline underline-offset-4 opacity-100" : "opacity-85 hover:opacity-100"
          )}
        >
          {item.label}
        </button>
      );
    }

    return (
      <Link
        key={item.key}
        to={buildHref(item.slug)}
        onClick={() => setMobileNavOpen(false)}
        className={cn(
          "px-2.5 py-1.5 text-sm font-medium transition-opacity",
          isActive ? "underline underline-offset-4 opacity-100" : "opacity-85 hover:opacity-100"
        )}
      >
        {item.label}
      </Link>
    );
  };

  const fullAddress = [
    site.address_line1,
    site.address_line2,
    site.city,
    site.state,
    site.postal_code,
    site.country,
  ]
    .filter(Boolean)
    .join(", ");

  const renderSectionBlock = (section: WebsiteSectionConfig) => {
    const content = section.content ?? {};
    const safeImage =
      typeof content.imageUrl === "string" && isSafeHttpUrl(content.imageUrl)
        ? content.imageUrl
        : null;
    const safeCtaPath =
      typeof content.ctaPath === "string" && isSafeNavigationTarget(content.ctaPath)
        ? content.ctaPath
        : "/contact";

    switch (section.type) {
      case "hero":
        return (
          <section
            key={section.id}
            aria-label={section.title}
            className="border-b"
            style={{
              background: `linear-gradient(135deg, ${branding.primaryColor} 0%, ${branding.secondaryColor} 100%)`,
              color: "#FFFFFF",
            }}
          >
            <div className={cn("mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 lg:grid-cols-12 lg:items-center", verticalPadClass)}>
              <div className={cn("space-y-4", safeImage ? "lg:col-span-7" : "lg:col-span-10")}>
                {content.badgeText ? (
                  <span
                    className={cn("inline-block px-3 py-1 text-xs font-semibold uppercase tracking-wider", buttonRadiusClass)}
                    style={{ backgroundColor: branding.accentColor, color: "#FFFFFF" }}
                  >
                    {String(content.badgeText)}
                  </span>
                ) : null}
                <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
                  {String(content.headline || branding.businessName)}
                </h1>
                {content.description ? (
                  <p className="max-w-2xl text-base text-white/90 sm:text-lg">
                    {String(content.description)}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-3 pt-2">
                  {content.ctaLabel ? (
                    previewMode && onPreviewNavigate ? (
                      <button
                        type="button"
                        onClick={() => onPreviewNavigate("services")}
                        className={cn("px-5 py-2.5 text-sm font-semibold text-white shadow-sm", buttonRadiusClass)}
                        style={{ backgroundColor: branding.accentColor }}
                      >
                        {String(content.ctaLabel)}
                      </button>
                    ) : (
                      <Link
                        to={safeCtaPath.startsWith("http") ? safeCtaPath : buildHref(safeCtaPath.replace(/^\//, ""))}
                        className={cn("px-5 py-2.5 text-sm font-semibold text-white shadow-sm", buttonRadiusClass)}
                        style={{ backgroundColor: branding.accentColor }}
                      >
                        {String(content.ctaLabel)}
                      </Link>
                    )
                  ) : null}
                </div>
              </div>
              {safeImage ? (
                <div className="lg:col-span-5">
                  <img
                    src={safeImage}
                    alt={String(content.imageAlt || content.headline || branding.businessName)}
                    className="max-h-72 w-full rounded-xl object-cover shadow-lg"
                  />
                </div>
              ) : null}
            </div>
          </section>
        );

      case "about":
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div className="grid gap-8 rounded-xl border border-slate-200 bg-white/80 p-6 sm:p-8 lg:grid-cols-12 lg:items-center">
              <div className={cn("space-y-3", safeImage ? "lg:col-span-7" : "lg:col-span-12")}>
                <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: branding.secondaryColor }}>
                  {section.title}
                </p>
                <h2 className="text-2xl font-bold" style={{ color: branding.primaryColor }}>
                  {String(content.headline || `About ${branding.businessName}`)}
                </h2>
                <p className="leading-relaxed opacity-85">
                  {String(content.description || "")}
                </p>
              </div>
              {safeImage ? (
                <div className="lg:col-span-5">
                  <img
                    src={safeImage}
                    alt={String(content.imageAlt || content.headline || "About pharmacy")}
                    className="max-h-60 w-full rounded-lg object-cover"
                  />
                </div>
              ) : null}
            </div>
          </section>
        );

      case "pharmacy_details":
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div className="space-y-4">
              <h2 className="text-2xl font-bold" style={{ color: branding.primaryColor }}>
                {String(content.headline || section.title)}
              </h2>
              {content.description ? <p className="text-sm opacity-80">{String(content.description)}</p> : null}
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-200 bg-white p-5">
                  <p className="text-xs font-semibold uppercase text-slate-500">Organization</p>
                  <p className="mt-1 font-semibold">{site.organization_name}</p>
                  <p className="mt-1 text-xs capitalize text-slate-600">{site.pharmacy_type} Pharmacy</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-5">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase text-slate-500">
                    <Clock className="h-3.5 w-3.5" style={{ color: branding.secondaryColor }} />
                    Hours
                  </div>
                  <p className="mt-1 text-sm font-medium">
                    {String(content.hoursSummary || "Standard operating hours")}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-5">
                  <p className="text-xs font-semibold uppercase text-slate-500">Platform Profile Status</p>
                  <p className="mt-1 text-sm font-medium capitalize">
                    {site.platform_verification_status.replace(/_/g, " ")}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Domain identity verification only</p>
                </div>
              </div>
            </div>
          </section>
        );

      case "services": {
        const highlights = Array.isArray(content.highlights) ? content.highlights : [];
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider" style={{ color: branding.secondaryColor }}>
                <Stethoscope className="h-4 w-4" />
                <span>{section.title}</span>
              </div>
              <h2 className="text-2xl font-bold" style={{ color: branding.primaryColor }}>
                {String(content.headline || "Pharmacy Services")}
              </h2>
              {content.description ? <p className="text-sm opacity-80">{String(content.description)}</p> : null}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {highlights.map((item, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
                    <CheckCircle2 className="mb-2 h-5 w-5" style={{ color: branding.secondaryColor }} />
                    <p className="text-sm font-medium">{String(item)}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        );
      }

      case "licence_info":
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider" style={{ color: branding.secondaryColor }}>
                <FileBadge className="h-4 w-4" />
                <span>{section.title}</span>
              </div>
              <h2 className="text-2xl font-bold" style={{ color: branding.primaryColor }}>
                {String(content.headline || "Drug Licence Disclosures")}
              </h2>
              {content.description ? <p className="text-sm opacity-80">{String(content.description)}</p> : null}
              {licenseDisclosures.length === 0 ? (
                <p className="rounded-md bg-slate-50 p-4 text-sm text-slate-600">
                  No public drug licence disclosures have been published yet.
                </p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {licenseDisclosures.map((lic) => (
                    <div key={lic.record_id} className="rounded-lg border border-slate-200 p-4 text-sm">
                      <p className="font-semibold" style={{ color: branding.primaryColor }}>{lic.title}</p>
                      <p className="mt-1 text-xs text-slate-600">
                        Licence No: <span className="font-mono">{String(lic.disclosure_data.license_number ?? "—")}</span>
                      </p>
                      <p className="text-xs text-slate-600">
                        Authority: {String(lic.disclosure_data.issuing_authority ?? "—")}
                      </p>
                      <p className="text-xs text-slate-600">
                        Holder: {String(lic.disclosure_data.holder_name ?? "—")}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        );

      case "pharmacist_info":
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider" style={{ color: branding.secondaryColor }}>
                <UserCheck className="h-4 w-4" />
                <span>{section.title}</span>
              </div>
              <h2 className="text-2xl font-bold" style={{ color: branding.primaryColor }}>
                {String(content.headline || "Registered Pharmacists")}
              </h2>
              {content.description ? <p className="text-sm opacity-80">{String(content.description)}</p> : null}
              {pharmacistDisclosures.length === 0 ? (
                <p className="rounded-md bg-slate-50 p-4 text-sm text-slate-600">
                  No public registered pharmacist credentials have been published yet.
                </p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {pharmacistDisclosures.map((ph) => (
                    <div key={ph.record_id} className="rounded-lg border border-slate-200 p-4 text-sm">
                      <p className="font-semibold" style={{ color: branding.primaryColor }}>{ph.title}</p>
                      <p className="mt-1 text-xs text-slate-600">
                        Reg. No: <span className="font-mono">{String(ph.disclosure_data.registration_number ?? "—")}</span>
                      </p>
                      <p className="text-xs text-slate-600">
                        Council: {String(ph.disclosure_data.registration_council ?? "—")}
                      </p>
                      <p className="text-xs text-slate-600">
                        Role: {String(ph.disclosure_data.role_title ?? "Registered Pharmacist")}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        );

      case "compliance_info":
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider" style={{ color: branding.secondaryColor }}>
                <ShieldCheck className="h-4 w-4" />
                <span>{section.title}</span>
              </div>
              <h2 className="text-xl font-bold" style={{ color: branding.primaryColor }}>
                {String(content.headline || "Regulatory Transparency")}
              </h2>
              <p className="text-sm text-slate-700">{String(content.description || site.regulatory_disclaimer)}</p>
              {complianceDisclosures.length > 0 ? (
                <div className="pt-2">
                  <p className="mb-2 text-xs font-semibold uppercase text-slate-600">
                    Approved Public Compliance Disclosures
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {complianceDisclosures.map((item) => (
                      <div key={item.record_id} className="rounded border bg-white p-3 text-xs">
                        <p className="font-semibold">{item.title}</p>
                        <p className="text-slate-600 capitalize">
                          {item.disclosure_kind.replace(/_/g, " ")} •{" "}
                          {String(item.disclosure_data.jurisdiction ?? item.disclosure_data.reporting_period_end ?? "")}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {hospitalPriceDisclosures.length > 0 ? (
                <div className="pt-2">
                  <p className="mb-2 text-xs font-semibold uppercase text-slate-600">
                    Hospital PTR / PTC Pricing Disclosures
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {hospitalPriceDisclosures.map((item) => (
                      <div key={item.record_id} className="rounded border bg-white p-3 text-xs">
                        <p className="font-semibold">{item.title}</p>
                        <p className="text-slate-600">
                          PTR: {String(item.disclosure_data.ptr_amount ?? "—")} • PTC:{" "}
                          {String(item.disclosure_data.ptc_amount ?? "—")}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        );

      case "contact":
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div className="grid gap-6 rounded-xl border border-slate-200 bg-white p-6 sm:grid-cols-2">
              <div className="space-y-2">
                <h2 className="text-2xl font-bold" style={{ color: branding.primaryColor }}>
                  {String(content.headline || "Contact Information")}
                </h2>
                <p className="text-sm opacity-80">{String(content.description || "")}</p>
              </div>
              <div className="space-y-3 text-sm">
                <div className="flex items-center gap-2">
                  <Phone className="h-4 w-4 shrink-0" style={{ color: branding.secondaryColor }} />
                  <span>{site.public_phone || "Available at pharmacy counter"}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Mail className="h-4 w-4 shrink-0" style={{ color: branding.secondaryColor }} />
                  <span>{site.public_email || "Inquiries via in-store desk"}</span>
                </div>
              </div>
            </div>
          </section>
        );

      case "location":
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider" style={{ color: branding.secondaryColor }}>
                <MapPin className="h-4 w-4" />
                <span>{section.title}</span>
              </div>
              <h2 className="text-2xl font-bold" style={{ color: branding.primaryColor }}>
                {String(content.headline || "Visit Us")}
              </h2>
              <p className="text-sm font-medium text-slate-800">{fullAddress}</p>
              {content.mapEmbedNote ? (
                <p className="text-xs text-slate-500">{String(content.mapEmbedNote)}</p>
              ) : null}
            </div>
          </section>
        );

      case "footer":
        return null;
    }
  };

  const renderPageContent = () => {
    switch (activePage) {
      case "home":
        return orderedSections.map((section) => renderSectionBlock(section));

      case "about": {
        const aboutSec = findSection("about");
        const pharmSec = findSection("pharmacy_details");
        return (
          <>
            {aboutSec ? renderSectionBlock(aboutSec) : null}
            {pharmSec ? renderSectionBlock(pharmSec) : null}
          </>
        );
      }

      case "pharmacy-details": {
        const pharmSec = findSection("pharmacy_details");
        const locSec = findSection("location");
        return (
          <>
            {pharmSec ? renderSectionBlock(pharmSec) : null}
            {locSec ? renderSectionBlock(locSec) : null}
          </>
        );
      }

      case "services": {
        const servSec = findSection("services");
        return servSec ? (
          renderSectionBlock(servSec)
        ) : (
          <div className="mx-auto max-w-6xl px-4 py-12 text-sm text-slate-600">
            Services overview is currently hidden by the pharmacy administrator.
          </div>
        );
      }

      case "licence-information": {
        const licSec = findSection("licence_info");
        const compSec = findSection("compliance_info");
        return (
          <>
            {licSec ? renderSectionBlock(licSec) : null}
            {compSec ? renderSectionBlock(compSec) : null}
          </>
        );
      }

      case "pharmacist-information": {
        const pharmacistSec = findSection("pharmacist_info");
        return pharmacistSec ? (
          renderSectionBlock(pharmacistSec)
        ) : (
          <div className="mx-auto max-w-6xl px-4 py-12 text-sm text-slate-600">
            Pharmacist information is currently hidden by the pharmacy administrator.
          </div>
        );
      }

      case "contact": {
        const contactSec = findSection("contact");
        const locSec = findSection("location");
        return (
          <>
            {contactSec ? renderSectionBlock(contactSec) : null}
            {locSec ? renderSectionBlock(locSec) : null}
          </>
        );
      }

      case "privacy-policy":
        return (
          <section className="mx-auto max-w-4xl space-y-4 px-4 py-12 sm:px-6">
            <h1 className="text-3xl font-bold" style={{ color: branding.primaryColor }}>
              Privacy Policy — {branding.businessName}
            </h1>
            <p className="text-sm leading-relaxed text-slate-700">
              {branding.businessName} respects patient confidentiality and publishes only statutory
              pharmacy details, operating address, and approved compliance disclosures on this
              website.
            </p>
            <p className="text-sm leading-relaxed text-slate-700">
              Private prescription records, staff personal contact details, and internal regulatory
              uploads are never published through public website pages.
            </p>
            <p className="rounded-md border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
              {site.regulatory_disclaimer}
            </p>
          </section>
        );
    }
  };

  const footerSection = findSection("footer");

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{
        backgroundColor: branding.backgroundColor,
        color: branding.textColor,
        fontFamily: `${branding.bodyFont}, Inter, system-ui, sans-serif`,
      }}
    >
      <header
        className="sticky top-0 z-20 border-b text-white shadow-sm"
        style={{ backgroundColor: branding.primaryColor }}
      >
        <div
          className={cn(
            "mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6",
            branding.headerStyle === "centered" && "flex-col text-center md:flex-row md:text-left"
          )}
        >
          <div className="flex items-center gap-3">
            {safeLogo ? (
              <img
                src={safeLogo}
                alt={branding.businessName}
                className="h-10 w-10 rounded bg-white p-1 object-contain"
              />
            ) : (
              <div
                className="flex h-10 w-10 items-center justify-center rounded text-white"
                style={{ backgroundColor: branding.secondaryColor }}
              >
                <Building2 className="h-5 w-5" />
              </div>
            )}
            <div>
              <p className="text-base font-bold leading-tight">{branding.businessName}</p>
              {branding.tagline && branding.headerStyle !== "minimal" ? (
                <p className="text-[11px] text-white/80">{branding.tagline}</p>
              ) : null}
            </div>
          </div>

          <nav aria-label="Pharmacy Website Navigation" className="hidden items-center gap-1 md:flex">
            {PUBLIC_NAV_ITEMS.map(renderNavLink)}
          </nav>

          <div className="flex items-center gap-2">
            {branding.showContactInHeader && site.public_phone ? (
              <span className="hidden text-xs text-white/90 lg:inline">{site.public_phone}</span>
            ) : null}
            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="rounded p-1.5 text-white hover:bg-white/10 md:hidden"
              aria-label="Toggle pharmacy navigation"
            >
              {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileNavOpen ? (
          <nav
            aria-label="Mobile Pharmacy Navigation"
            className="flex flex-col border-t border-white/15 px-4 py-3 md:hidden"
          >
            {PUBLIC_NAV_ITEMS.map(renderNavLink)}
          </nav>
        ) : null}
      </header>

      <main className="flex-1">{renderPageContent()}</main>

      <footer
        className="border-t px-4 py-8 text-white sm:px-6"
        style={{ backgroundColor: branding.primaryColor }}
      >
        <div className="mx-auto max-w-6xl space-y-4">
          {branding.footerStyle === "detailed" ? (
            <div className="grid gap-6 border-b border-white/15 pb-6 text-xs text-white/85 sm:grid-cols-3">
              <div>
                <p className="font-semibold text-white">{branding.businessName}</p>
                <p className="mt-1">
                  {String(footerSection?.content?.description ?? fullAddress)}
                </p>
              </div>
              <div>
                <p className="font-semibold text-white">Public Disclosures</p>
                <div className="mt-2 flex flex-col gap-1">
                  {renderNavLink({
                    key: "licence-information",
                    label: "Licence Information",
                    slug: "licence-information",
                  })}
                  {renderNavLink({
                    key: "pharmacist-information",
                    label: "Pharmacist Information",
                    slug: "pharmacist-information",
                  })}
                  {renderNavLink({
                    key: "privacy-policy",
                    label: "Privacy Policy",
                    slug: "privacy-policy",
                  })}
                </div>
              </div>
              <div>
                <p className="font-semibold text-white">Regulatory Notice</p>
                <p className="mt-1 text-white/75">{site.regulatory_disclaimer}</p>
              </div>
            </div>
          ) : null}
          <div className="flex flex-col justify-between gap-2 text-xs text-white/80 sm:flex-row sm:items-center">
            <p>{branding.copyrightText || `© ${new Date().getFullYear()} ${branding.businessName}`}</p>
            {renderNavLink({
              key: "privacy-policy",
              label: "Privacy Policy",
              slug: "privacy-policy",
            })}
          </div>
        </div>
      </footer>
    </div>
  );
}
