import { describe, expect, it } from "vitest";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "./defaultConfig";
import { normalizePlatformSiteConfig } from "./configNormalizer";

describe("normalizePlatformSiteConfig", () => {
  it("returns defaults for null or malformed input", () => {
    expect(normalizePlatformSiteConfig(null)).toEqual(
      DEFAULT_PLATFORM_SITE_CONFIG,
    );
    expect(normalizePlatformSiteConfig("invalid")).toEqual(
      DEFAULT_PLATFORM_SITE_CONFIG,
    );
  });

  it("fills missing sections with safe defaults", () => {
    const result = normalizePlatformSiteConfig({
      brand: { name: "Custom Platform" },
    });

    expect(result.brand.name).toBe("Custom Platform");
    expect(result.brand.tagline).toBe(
      DEFAULT_PLATFORM_SITE_CONFIG.brand.tagline,
    );
    expect(result.hero).toEqual(DEFAULT_PLATFORM_SITE_CONFIG.hero);
    expect(result.features).toEqual(
      DEFAULT_PLATFORM_SITE_CONFIG.features,
    );
  });

  it("preserves valid custom configuration", () => {
    const result = normalizePlatformSiteConfig({
      brand: {
        name: "Custom",
        tagline: "Custom tagline",
        primaryColor: "#123456",
        secondaryColor: "#ABCDEF",
        logoUrl: "https://example.com/logo.png",
      },
      seo: { title: "Custom SEO" },
      hero: { headline: "Custom headline" },
    });

    expect(result.brand.name).toBe("Custom");
    expect(result.brand.primaryColor).toBe("#123456");
    expect(result.brand.secondaryColor).toBe("#ABCDEF");
    expect(result.brand.logoUrl).toBe("https://example.com/logo.png");
    expect(result.seo.title).toBe("Custom SEO");
    expect(result.hero.headline).toBe("Custom headline");
  });

  it("replaces invalid colors with defaults", () => {
    const result = normalizePlatformSiteConfig({
      brand: {
        primaryColor: "red",
        secondaryColor: "url(javascript:alert(1))",
      },
    });

    expect(result.brand.primaryColor).toBe(
      DEFAULT_PLATFORM_SITE_CONFIG.brand.primaryColor,
    );
    expect(result.brand.secondaryColor).toBe(
      DEFAULT_PLATFORM_SITE_CONFIG.brand.secondaryColor,
    );
  });

  it("rejects unsafe and invalid asset URLs", () => {
    const result = normalizePlatformSiteConfig({
      brand: {
        logoUrl: "javascript:alert(1)",
        faviconUrl: "data:text/html,unsafe",
      },
      seo: { ogImageUrl: "not-a-url" },
    });

    expect(result.brand.logoUrl).toBeNull();
    expect(result.brand.faviconUrl).toBeNull();
    expect(result.seo.ogImageUrl).toBeNull();
  });

  it("filters malformed feature and section entries", () => {
    const result = normalizePlatformSiteConfig({
      features: [
        null,
        {
          id: "custom-feature",
          icon: "globe",
          title: "Custom Feature",
          description: "Description",
        },
      ],
      sections: [
        "invalid",
        {
          id: "custom-section",
          title: "Custom Section",
          paragraphs: ["First paragraph", 123, "Second paragraph"],
        },
      ],
    });

    expect(result.features).toHaveLength(1);
    expect(result.features[0].title).toBe("Custom Feature");
    expect(result.sections).toHaveLength(1);
    expect(result.sections[0].paragraphs).toEqual([
      "First paragraph",
      "Second paragraph",
    ]);
  });
});
