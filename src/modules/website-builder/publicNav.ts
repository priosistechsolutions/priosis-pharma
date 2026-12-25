export type PublicPageKey =
  | "home"
  | "about"
  | "pharmacy-details"
  | "services"
  | "licence-information"
  | "pharmacist-information"
  | "contact"
  | "privacy-policy";

export const PUBLIC_NAV_ITEMS: Array<{ key: PublicPageKey; label: string; slug: string }> = [
  { key: "home", label: "Home", slug: "" },
  { key: "about", label: "About", slug: "about" },
  { key: "pharmacy-details", label: "Pharmacy Details", slug: "pharmacy-details" },
  { key: "services", label: "Services", slug: "services" },
  { key: "licence-information", label: "Licences", slug: "licence-information" },
  { key: "pharmacist-information", label: "Pharmacists", slug: "pharmacist-information" },
  { key: "contact", label: "Contact", slug: "contact" },
];
