import type { WebsiteBrandingConfig } from "@/types/database";

export interface DesignPresetDefinition {
  code: string;
  name: string;
  description: string;
  brandingDefaults: Partial<WebsiteBrandingConfig>;
}

export const DESIGN_PRESETS: DesignPresetDefinition[] = [
  {
    code: "clinical-modern",
    name: "Clinical Modern",
    description:
      "Clean medical navy and teal healthcare aesthetic with structured disclosure panels.",
    brandingDefaults: {
      designPreset: "clinical-modern",
      primaryColor: "#0B1F3A",
      secondaryColor: "#0D9488",
      accentColor: "#14B8A6",
      backgroundColor: "#FFFFFF",
      textColor: "#0F172A",
      headingFont: "Inter",
      bodyFont: "Inter",
      headerStyle: "standard",
      footerStyle: "detailed",
      buttonStyle: "rounded",
      layoutDensity: "comfortable",
    },
  },
  {
    code: "neighborhood-apothecary",
    name: "Neighborhood Apothecary",
    description:
      "Warm community pharmacy layout emphasizing local care, pharmacist availability, and accessibility.",
    brandingDefaults: {
      designPreset: "neighborhood-apothecary",
      primaryColor: "#134E4A",
      secondaryColor: "#0F766E",
      accentColor: "#2DD4BF",
      backgroundColor: "#F8FAFC",
      textColor: "#1E293B",
      headingFont: "Plus Jakarta Sans",
      bodyFont: "Inter",
      headerStyle: "centered",
      footerStyle: "compact",
      buttonStyle: "pill",
      layoutDensity: "comfortable",
    },
  },
  {
    code: "hospital-portal",
    name: "Hospital Pharmacy Portal",
    description:
      "Institutional medical center layout built for clinical departments, licences, and pricing transparency.",
    brandingDefaults: {
      designPreset: "hospital-portal",
      primaryColor: "#1E3A8A",
      secondaryColor: "#0284C7",
      accentColor: "#0D9488",
      backgroundColor: "#FFFFFF",
      textColor: "#0F172A",
      headingFont: "IBM Plex Sans",
      bodyFont: "Inter",
      headerStyle: "minimal",
      footerStyle: "detailed",
      buttonStyle: "sharp",
      layoutDensity: "compact",
    },
  },
];

export const FONT_OPTIONS = [
  "Inter",
  "Plus Jakarta Sans",
  "IBM Plex Sans",
  "DM Sans",
  "Merriweather",
  "System Sans",
] as const;

export function getPresetByCode(code: string | null | undefined): DesignPresetDefinition {
  return DESIGN_PRESETS.find((preset) => preset.code === code) ?? DESIGN_PRESETS[0];
}
