import type { DesignPresetDefinition } from "@/modules/website-builder/templateRegistry";

export function TemplatePreviewCard({
  template,
  compact = false,
}: {
  template: DesignPresetDefinition;
  compact?: boolean;
}) {
  const primary = template.brandingDefaults.primaryColor || "#0B1F3A";
  const secondary = template.brandingDefaults.secondaryColor || "#0D9488";
  const accent = template.brandingDefaults.accentColor || "#14B8A6";
  const bg = template.brandingDefaults.backgroundColor || "#FFFFFF";

  const isCenteredHero =
    template.heroStyle === "editorial" ||
    template.heroStyle === "botanical" ||
    template.heroStyle === "framed";
  const isSplitHero = template.heroStyle === "clinical-split";
  const isDarkHero = template.heroStyle === "dark-slate";
  const radius =
    template.borderRadiusScale === "pill"
      ? 10
      : template.borderRadiusScale === "sharp"
        ? 0
        : template.borderRadiusScale === "medium"
          ? 4
          : 7;

  return (
    <div
      className="overflow-hidden rounded-lg border border-border/80 shadow-xs"
      style={{ backgroundColor: bg }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 280 156"
        className={compact ? "h-24 w-full object-cover" : "h-36 w-full object-cover"}
        role="img"
        aria-label={`${template.name} layout thumbnail`}
      >
        <rect x="0" y="0" width="280" height="156" fill={bg} />

        {/* Header Strip */}
        {template.headerLayout === "utility-bar" ? (
          <>
            <rect x="0" y="0" width="280" height="8" fill={secondary} />
            <rect x="0" y="8" width="280" height="18" fill={primary} />
          </>
        ) : template.headerLayout === "stacked" ? (
          <>
            <rect x="0" y="0" width="280" height="16" fill={primary} />
            <rect x="0" y="16" width="280" height="10" fill={secondary} opacity="0.2" />
          </>
        ) : (
          <rect x="0" y="0" width="280" height="22" fill={primary} />
        )}

        {/* Header Title / Nav dots */}
        <circle
          cx={template.headerLayout === "centered" ? 116 : 16}
          cy={template.headerLayout === "utility-bar" ? 17 : 11}
          r="5"
          fill={accent}
        />
        <rect
          x={template.headerLayout === "centered" ? 126 : 26}
          y={template.headerLayout === "utility-bar" ? 14 : 8}
          width="48"
          height="5"
          rx="2"
          fill="#FFFFFF"
          opacity="0.92"
        />

        {/* Hero Block */}
        <rect
          x="10"
          y="30"
          width="260"
          height="56"
          rx={radius}
          fill={
            isDarkHero
              ? "#0F172A"
              : template.heroStyle === "compact-card"
                ? "#F1F5F9"
                : primary
          }
          opacity={template.heroStyle === "compact-card" ? 1 : 0.94}
        />
        {isSplitHero ? (
          <rect x="174" y="38" width="84" height="40" rx={radius} fill={secondary} opacity="0.85" />
        ) : null}

        <rect
          x={isCenteredHero ? 74 : 22}
          y="40"
          width={isCenteredHero ? 132 : 124}
          height="8"
          rx="2"
          fill={template.heroStyle === "compact-card" ? primary : "#FFFFFF"}
        />
        <rect
          x={isCenteredHero ? 92 : 22}
          y="53"
          width={isCenteredHero ? 96 : 112}
          height="4"
          rx="2"
          fill={template.heroStyle === "compact-card" ? "#64748B" : "#E2E8F0"}
        />
        <rect
          x={isCenteredHero ? 116 : 22}
          y="65"
          width="48"
          height="12"
          rx={radius}
          fill={accent}
        />

        {/* Section / Cards layout preview */}
        {template.servicesLayout === "list-cards" ? (
          <>
            <rect x="12" y="96" width="256" height="12" rx={radius} fill="#E2E8F0" />
            <rect x="12" y="112" width="256" height="12" rx={radius} fill="#E2E8F0" />
            <rect x="12" y="128" width="256" height="12" rx={radius} fill="#E2E8F0" />
          </>
        ) : template.servicesLayout === "grid-2" ? (
          <>
            <rect x="12" y="96" width="124" height="42" rx={radius} fill="#FFFFFF" stroke="#CBD5E1" />
            <rect x="144" y="96" width="124" height="42" rx={radius} fill="#FFFFFF" stroke="#CBD5E1" />
          </>
        ) : template.servicesLayout === "grid-3" ? (
          <>
            <rect x="12" y="96" width="80" height="42" rx={radius} fill="#FFFFFF" stroke="#CBD5E1" />
            <rect x="100" y="96" width="80" height="42" rx={radius} fill="#FFFFFF" stroke="#CBD5E1" />
            <rect x="188" y="96" width="80" height="42" rx={radius} fill="#FFFFFF" stroke="#CBD5E1" />
          </>
        ) : (
          <>
            <rect x="12" y="96" width="58" height="42" rx={radius} fill="#FFFFFF" stroke="#CBD5E1" />
            <rect x="78" y="96" width="58" height="42" rx={radius} fill="#FFFFFF" stroke="#CBD5E1" />
            <rect x="144" y="96" width="58" height="42" rx={radius} fill="#FFFFFF" stroke="#CBD5E1" />
            <rect x="210" y="96" width="58" height="42" rx={radius} fill="#FFFFFF" stroke="#CBD5E1" />
          </>
        )}

        {/* Footer Strip */}
        <rect x="0" y="144" width="280" height="12" fill={primary} opacity="0.92" />
      </svg>
    </div>
  );
}
