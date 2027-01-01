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
  MessageCircle,
  Phone,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  X,
} from "lucide-react";
import { buildWhatsAppRedirectUrl } from "@/modules/platform-settings/contactUtils";
import { getPresetByCode } from "@/modules/website-builder/templateRegistry";
import type {
  PublicPharmacySite,
  WebsiteBrandingConfig,
  WebsiteSectionConfig,
} from "@/types/database";
import type { PublicDisclosureItem } from "@/services/websiteService";
import { PUBLIC_NAV_ITEMS, type PublicPageKey } from "@/modules/website-builder/publicNav";
import { isSafeHttpUrl, isSafeNavigationTarget } from "@/lib/validation";
import { cn } from "@/lib/cn";

export interface PublicPharmacyLegalNoticeItem {
  id: string;
  policyType: string;
  title: string;
  version: string;
  documentContent: string;
  effectiveDate?: string | null;
  publishedAt?: string | null;
}

interface PharmacyTemplateRendererProps {
  site: PublicPharmacySite;
  branding: WebsiteBrandingConfig;
  sections: WebsiteSectionConfig[];
  disclosures: PublicDisclosureItem[];
  activePage: PublicPageKey;
  basePath?: string;
  previewMode?: boolean;
  onPreviewNavigate?: (page: PublicPageKey) => void;
  legalNotices?: PublicPharmacyLegalNoticeItem[];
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
  legalNotices = [],
}: PharmacyTemplateRendererProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const presetMeta = getPresetByCode(branding.designPreset);
  const headerLayout = branding.headerLayout ?? presetMeta.headerLayout;
  const heroStyle = branding.heroStyle ?? presetMeta.heroStyle;
  const cardStyle = branding.cardStyle ?? presetMeta.cardStyle;
  const radiusScale = branding.borderRadiusScale ?? presetMeta.borderRadiusScale;
  const sectionSpacing = branding.sectionSpacing ?? presetMeta.sectionSpacing;
  const servicesLayout = branding.servicesLayout ?? presetMeta.servicesLayout;
  const galleryLayout = branding.galleryLayout ?? presetMeta.galleryLayout;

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

  const cardRadiusClass =
    radiusScale === "pill"
      ? "rounded-2xl"
      : radiusScale === "sharp"
        ? "rounded-none"
        : radiusScale === "medium"
          ? "rounded-md"
          : "rounded-xl";

  const cardVariantClass =
    cardStyle === "elevated"
      ? "border border-slate-200/80 bg-white shadow-md"
      : cardStyle === "flat-tint"
        ? "border border-slate-200/70 bg-slate-50/90"
        : cardStyle === "left-accent"
          ? "border border-slate-200 border-l-4 bg-white shadow-xs"
          : "border border-slate-200 bg-white shadow-xs";

  const verticalPadClass =
    sectionSpacing === "compact" || branding.layoutDensity === "compact"
      ? "py-6 sm:py-8"
      : sectionSpacing === "spacious"
        ? "py-10 sm:py-16"
        : "py-8 sm:py-12";

  const headingStyle = {
    fontFamily: `${branding.headingFont || "Inter"}, Inter, system-ui, sans-serif`,
  };

  const servicesGridClass =
    servicesLayout === "list-cards"
      ? "grid gap-3 sm:grid-cols-1"
      : servicesLayout === "grid-2"
        ? "grid gap-4 sm:grid-cols-2"
        : servicesLayout === "grid-3"
          ? "grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          : "grid gap-4 sm:grid-cols-2 lg:grid-cols-4";

  const galleryGridClass =
    galleryLayout === "strip"
      ? "flex gap-4 overflow-x-auto pb-2 snap-x"
      : galleryLayout === "grid-2"
        ? "grid gap-4 sm:grid-cols-2"
        : "grid gap-4 sm:grid-cols-2 lg:grid-cols-3";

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
      case "hero": {
        const heroThemeStyle =
          heroStyle === "compact-card"
            ? { backgroundColor: "#F1F5F9", color: branding.primaryColor }
            : heroStyle === "dark-slate"
              ? {
                  background: `linear-gradient(135deg, #0F172A 0%, ${branding.primaryColor} 100%)`,
                  color: "#FFFFFF",
                }
              : heroStyle === "botanical"
                ? {
                    background: `linear-gradient(155deg, ${branding.primaryColor} 0%, ${branding.secondaryColor} 85%)`,
                    color: "#FFFFFF",
                  }
                : {
                    background: `linear-gradient(135deg, ${branding.primaryColor} 0%, ${branding.secondaryColor} 100%)`,
                    color: "#FFFFFF",
                  };

        const isCenteredHero =
          heroStyle === "editorial" || heroStyle === "botanical" || heroStyle === "framed";

        return (
          <section
            key={section.id}
            aria-label={section.title}
            data-template-hero={heroStyle}
            className="border-b"
            style={heroThemeStyle}
          >
            <div className={cn("mx-auto grid max-w-6xl gap-6 px-4 sm:gap-8 sm:px-6 lg:grid-cols-12 lg:items-center", verticalPadClass)}>
              <div
                className={cn(
                  "min-w-0 space-y-4",
                  safeImage
                    ? "lg:col-span-7"
                    : isCenteredHero
                      ? "mx-auto max-w-3xl text-center lg:col-span-12"
                      : "lg:col-span-10",
                  heroStyle === "framed" && "rounded-xl border border-white/25 bg-black/15 p-5 sm:p-8 backdrop-blur-xs"
                )}
              >
                {content.badgeText ? (
                  <span
                    className={cn("inline-block px-3 py-1 text-xs font-semibold uppercase tracking-wider", buttonRadiusClass)}
                    style={{ backgroundColor: branding.accentColor, color: "#FFFFFF" }}
                  >
                    {String(content.badgeText)}
                  </span>
                ) : null}
                <h1 className="text-2xl font-bold tracking-tight sm:text-4xl" style={headingStyle}>
                  {String(content.headline || branding.businessName)}
                </h1>
                {content.description ? (
                  <p
                    className={cn(
                      "text-sm leading-relaxed sm:text-lg",
                      isCenteredHero && !safeImage ? "mx-auto max-w-2xl" : "max-w-2xl",
                      heroStyle === "compact-card" ? "text-slate-700" : "text-white/90"
                    )}
                  >
                    {String(content.description)}
                  </p>
                ) : null}
                <div className={cn("flex flex-wrap gap-3 pt-2", isCenteredHero && !safeImage && "justify-center")}>
                  {content.ctaLabel ? (
                    previewMode && onPreviewNavigate ? (
                      <button
                        type="button"
                        onClick={() => onPreviewNavigate("services")}
                        className={cn("inline-flex min-h-[44px] items-center px-5 py-2.5 text-sm font-semibold text-white shadow-sm", buttonRadiusClass)}
                        style={{ backgroundColor: branding.accentColor }}
                      >
                        {String(content.ctaLabel)}
                      </button>
                    ) : (
                      <Link
                        to={safeCtaPath.startsWith("http") ? safeCtaPath : buildHref(safeCtaPath.replace(/^\//, ""))}
                        className={cn("inline-flex min-h-[44px] items-center px-5 py-2.5 text-sm font-semibold text-white shadow-sm", buttonRadiusClass)}
                        style={{ backgroundColor: branding.accentColor }}
                      >
                        {String(content.ctaLabel)}
                      </Link>
                    )
                  ) : null}
                </div>
              </div>
              {safeImage ? (
                <div className="min-w-0 lg:col-span-5">
                  <img
                    src={safeImage}
                    alt={String(content.imageAlt || content.headline || branding.businessName)}
                    decoding="async"
                    className={cn("max-h-72 w-full object-cover shadow-lg", cardRadiusClass)}
                  />
                </div>
              ) : null}
            </div>
          </section>
        );
      }

      case "about":
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div
              className={cn("grid gap-6 p-5 sm:gap-8 sm:p-8 lg:grid-cols-12 lg:items-center", cardRadiusClass, cardVariantClass)}
              style={cardStyle === "left-accent" ? { borderLeftColor: branding.secondaryColor } : undefined}
            >
              <div className={cn("min-w-0 space-y-3", safeImage ? "lg:col-span-7" : "lg:col-span-12")}>
                <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: branding.secondaryColor }}>
                  {section.title}
                </p>
                <h2 className="text-xl font-bold sm:text-2xl" style={{ ...headingStyle, color: branding.primaryColor }}>
                  {String(content.headline || `About ${branding.businessName}`)}
                </h2>
                <p className="text-sm leading-relaxed opacity-85 sm:text-base">
                  {String(content.description || "")}
                </p>
              </div>
              {safeImage ? (
                <div className="min-w-0 lg:col-span-5">
                  <img
                    src={safeImage}
                    alt={String(content.imageAlt || content.headline || "About pharmacy")}
                    loading="lazy"
                    decoding="async"
                    className={cn("max-h-60 w-full object-cover", cardRadiusClass)}
                  />
                </div>
              ) : null}
            </div>
          </section>
        );

      case "gallery": {
        const galleryItems = Array.isArray(content.galleryItems) ? content.galleryItems : [];
        const safeItems = galleryItems.filter((item) => item?.imageUrl && isSafeHttpUrl(item.imageUrl));
        if (safeItems.length === 0) return null;
        return (
          <section
            key={section.id}
            aria-label={section.title}
            className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}
          >
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-bold sm:text-2xl" style={{ ...headingStyle, color: branding.primaryColor }}>
                  {String(content.headline || section.title)}
                </h2>
                {content.description ? (
                  <p className="mt-1 text-sm opacity-80">{String(content.description)}</p>
                ) : null}
              </div>
              <div className={galleryGridClass}>
                {safeItems.map((item, idx) => (
                  <figure
                    key={`${section.id}-gal-${idx}`}
                    className={cn(
                      "overflow-hidden",
                      cardRadiusClass,
                      cardVariantClass,
                      galleryLayout === "strip" && "min-w-[260px] max-w-[300px] shrink-0 snap-start"
                    )}
                    style={cardStyle === "left-accent" ? { borderLeftColor: branding.secondaryColor } : undefined}
                  >
                    <img
                      src={item.imageUrl}
                      alt={item.altText || item.caption || `${branding.businessName} photo ${idx + 1}`}
                      loading="lazy"
                      decoding="async"
                      className="h-48 w-full object-cover"
                    />
                    {item.caption ? (
                      <figcaption className="px-3 py-2 text-xs text-slate-600">
                        {item.caption}
                      </figcaption>
                    ) : null}
                  </figure>
                ))}
              </div>
            </div>
          </section>
        );
      }

      case "pharmacy_details":
        return (
          <section key={section.id} aria-label={section.title} className={cn("mx-auto max-w-6xl px-4 sm:px-6", verticalPadClass)}>
            <div className="space-y-4">
              <h2 className="text-xl font-bold sm:text-2xl" style={{ ...headingStyle, color: branding.primaryColor }}>
                {String(content.headline || section.title)}
              </h2>
              {content.description ? <p className="text-sm opacity-80">{String(content.description)}</p> : null}
              <div className="grid gap-4 sm:grid-cols-3">
                <div
                  className={cn("p-4 sm:p-5", cardRadiusClass, cardVariantClass)}
                  style={cardStyle === "left-accent" ? { borderLeftColor: branding.secondaryColor } : undefined}
                >
                  <p className="text-xs font-semibold uppercase text-slate-500">Organization</p>
                  <p className="mt-1 font-semibold">{site.organization_name}</p>
                  <p className="mt-1 text-xs capitalize text-slate-600">{site.pharmacy_type} Pharmacy</p>
                </div>
                <div
                  className={cn("p-4 sm:p-5", cardRadiusClass, cardVariantClass)}
                  style={cardStyle === "left-accent" ? { borderLeftColor: branding.secondaryColor } : undefined}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase text-slate-500">
                    <Clock className="h-3.5 w-3.5" style={{ color: branding.secondaryColor }} />
                    Hours
                  </div>
                  <p className="mt-1 text-sm font-medium">
                    {String(content.hoursSummary || branding.openingHours || "Standard operating hours")}
                  </p>
                </div>
                <div
                  className={cn("p-4 sm:p-5", cardRadiusClass, cardVariantClass)}
                  style={cardStyle === "left-accent" ? { borderLeftColor: branding.secondaryColor } : undefined}
                >
                  <p className="text-xs font-semibold uppercase text-slate-500">Platform Profile Status</p>
                  <p className="mt-1 text-sm font-medium capitalize">
                    {site.platform_verification_status.replace(/_/g, " ")}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Domain identity only (not FSDA certification)</p>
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
              <h2 className="text-xl font-bold sm:text-2xl" style={{ ...headingStyle, color: branding.primaryColor }}>
                {String(content.headline || "Pharmacy Services")}
              </h2>
              {content.description ? <p className="text-sm opacity-80">{String(content.description)}</p> : null}
              <div className={servicesGridClass}>
                {highlights.map((item, idx) => (
                  <div
                    key={idx}
                    className={cn("p-4 sm:p-5", cardRadiusClass, cardVariantClass)}
                    style={cardStyle === "left-accent" ? { borderLeftColor: branding.secondaryColor } : undefined}
                  >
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
          <section className="mx-auto max-w-4xl space-y-5 px-4 py-8 sm:px-6 sm:py-12">
            <h1 className="text-2xl font-bold sm:text-3xl" style={{ ...headingStyle, color: branding.primaryColor }}>
              Privacy &amp; Pharmacy Legal Notices — {branding.businessName}
            </h1>
            {legalNotices.length > 0 ? (
              <div className="space-y-4">
                {legalNotices.map((notice) => (
                  <article key={notice.id} className={cn("space-y-2 p-5", cardRadiusClass, cardVariantClass)}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-lg font-semibold" style={{ ...headingStyle, color: branding.primaryColor }}>
                        {notice.title}
                      </h2>
                      <span className="text-xs text-slate-500">v{notice.version}</span>
                    </div>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
                      {notice.documentContent}
                    </p>
                  </article>
                ))}
              </div>
            ) : (
              <>
                <p className="text-sm leading-relaxed text-slate-700">
                  {branding.businessName} respects patient confidentiality and publishes only statutory
                  pharmacy details, operating address, and approved compliance disclosures on this
                  website.
                </p>
                <p className="text-sm leading-relaxed text-slate-700">
                  Private prescription records, staff personal contact details, and internal regulatory
                  uploads are never published through public website pages.
                </p>
              </>
            )}
            <p className={cn("border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600", cardRadiusClass)}>
              {site.regulatory_disclaimer} Informational website only — prescription medicines require
              a valid registered medical practitioner prescription checked by an in-charge registered
              pharmacist at the licensed premises.
            </p>
          </section>
        );
    }
  };

  const footerSection = findSection("footer");

  return (
    <div
      data-template-code={presetMeta.code}
      className="flex min-h-dvh-safe flex-col overflow-x-clip"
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
        {headerLayout === "utility-bar" ? (
          <div
            className="border-b border-white/15 px-4 py-1 text-[11px] text-white/90 sm:px-6"
            style={{ backgroundColor: branding.secondaryColor }}
          >
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
              <span className="truncate">
                {branding.openingHours || `${site.city}, ${site.state}`}
              </span>
              {(branding.emergencyPhone || site.public_phone) ? (
                <span className="font-medium">
                  Helpline: {branding.emergencyPhone || site.public_phone}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
        <div
          className={cn(
            "mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6",
            (branding.headerStyle === "centered" || headerLayout === "centered") &&
              "flex-col text-center md:flex-row md:text-left",
            headerLayout === "stacked" && "flex-col items-start gap-2 md:flex-row md:items-center"
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            {safeLogo ? (
              <img
                src={safeLogo}
                alt={branding.businessName}
                className="h-10 w-10 shrink-0 rounded bg-white p-1 object-contain"
              />
            ) : (
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded text-white"
                style={{ backgroundColor: branding.secondaryColor }}
              >
                <Building2 className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-base font-bold leading-tight" style={headingStyle}>
                {branding.businessName}
              </p>
              {branding.tagline && branding.headerStyle !== "minimal" && headerLayout !== "minimal" ? (
                <p className="truncate text-[11px] text-white/80">{branding.tagline}</p>
              ) : null}
            </div>
          </div>

          <nav aria-label="Pharmacy Website Navigation" className="hidden items-center gap-1 md:flex">
            {PUBLIC_NAV_ITEMS.map(renderNavLink)}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            {branding.showContactInHeader && site.public_phone ? (
              <span className="hidden text-xs text-white/90 lg:inline">{site.public_phone}</span>
            ) : null}
            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded p-1.5 text-white hover:bg-white/10 md:hidden"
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
                {branding.openingHours ? (
                  <p className="mt-1 text-white/75">Hours: {branding.openingHours}</p>
                ) : null}
                {branding.socialLinks &&
                Object.values(branding.socialLinks).some((u) => u && isSafeHttpUrl(u)) ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {Object.entries(branding.socialLinks)
                      .filter(([, u]) => u && isSafeHttpUrl(u))
                      .map(([network, u]) => (
                        <a
                          key={network}
                          href={u}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded border border-white/25 px-2 py-0.5 capitalize hover:bg-white/10"
                        >
                          {network}
                        </a>
                      ))}
                  </div>
                ) : null}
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

      {branding.showWhatsappCta && (() => {
        const waUrl = buildWhatsAppRedirectUrl(
          branding.whatsappNumber,
          branding.whatsappPrefillText || `Hello ${branding.businessName}, I have an enquiry.`
        );
        if (!waUrl) return null;
        return (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Message ${branding.businessName} on WhatsApp`}
            className={cn(
              "fixed bottom-5 right-5 z-30 inline-flex items-center gap-2 bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-emerald-700",
              buttonRadiusClass
            )}
          >
            <MessageCircle className="h-4 w-4" />
            <span className="hidden sm:inline">WhatsApp Pharmacy</span>
          </a>
        );
      })()}
    </div>
  );
}
