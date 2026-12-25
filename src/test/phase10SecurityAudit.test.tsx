import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { validateSvgSafety } from "@/lib/validation";
import { PublicPharmacySitePage } from "@/modules/public-site/PublicPharmacySitePage";
import { canAssignMemberRole, hasPermission } from "@/lib/rbac";

const mockFetchPublishedWebsiteBundle = vi.fn();

vi.mock("@/services/websiteService", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/services/websiteService")>();
  return {
    ...original,
    fetchPublishedWebsiteBundle: (...args: unknown[]) => mockFetchPublishedWebsiteBundle(...args),
  };
});

describe("Phase 10 Final Security Audit — XSS, SVG, Secrets, Edge Function Auth & RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks executable SVG payloads (<script>, event handlers, foreignObject, javascript:) while allowing safe vector logos", () => {
    expect(
      validateSvgSafety(`<svg xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="8"/></svg>`)
        .valid
    ).toBe(true);

    expect(
      validateSvgSafety(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)
        .valid
    ).toBe(false);

    expect(
      validateSvgSafety(`<svg onload="fetch('https://evil.example')"></svg>`).valid
    ).toBe(false);

    expect(
      validateSvgSafety(`<svg><foreignObject><body xmlns="http://www.w3.org/1999/xhtml"></body></foreignObject></svg>`)
        .valid
    ).toBe(false);

    expect(
      validateSvgSafety(`<svg><a href="javascript:alert(1)">click</a></svg>`).valid
    ).toBe(false);
  });

  it("escapes HTML close sequences inside JSON-LD structured data scripts rendered on public websites", async () => {
    mockFetchPublishedWebsiteBundle.mockResolvedValueOnce({
      site: {
        pharmacy_id: "p-1",
        slug: "safe-pharmacy",
        pharmacy_name: "Safe Pharmacy </script><script>alert(1)</script>",
        pharmacy_type: "retail",
        organization_name: "Safe Healthcare",
        public_email: null,
        public_phone: null,
        address_line1: "1 Main St",
        address_line2: null,
        city: "Mumbai",
        state: "Maharashtra",
        postal_code: "400001",
        country: "India",
        platform_verification_status: "platform_verified",
        regulatory_disclaimer: "Regulatory disclaimer.",
        compliance_module_config: { ptrPtcEnabled: false, stockDisclosureEnabled: true },
        primary_domain: "safepharmacy.in",
      },
      branding: {
        designPreset: "clinical-modern",
        businessName: "Safe Pharmacy </script><script>alert(1)</script>",
        tagline: "Healthcare",
        logoUrl: null,
        faviconUrl: null,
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
        showContactInHeader: true,
        ctaLabel: "Contact",
        copyrightText: "© Safe Pharmacy",
      },
      sections: [],
      pages: [
        {
          page_slug: "home",
          page_title: "Home",
          is_home: true,
          seo_title: "Safe Pharmacy",
          meta_description: null,
          og_image_url: null,
          robots_directive: "index,follow",
          structured_data: {},
        },
      ],
      disclosures: [],
      lastPublishedAt: "2026-06-01T00:00:00Z",
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <PublicPharmacySitePage
          resolution={{
            status: "tenant_active",
            hostname: "safepharmacy.in",
            classification: "tenant",
            source: "server_api",
            errorMessage: null,
            tenant: {
              pharmacy_id: "p-1",
              slug: "safe-pharmacy",
              pharmacy_name: "Safe Pharmacy",
              pharmacy_type: "retail",
              organization_name: "Safe Healthcare",
              primary_domain: "safepharmacy.in",
              design_preset: "clinical-modern",
              business_name: "Safe Pharmacy",
              logo_url: null,
              favicon_url: null,
              primary_color: "#0B1F3A",
              secondary_color: "#0D9488",
              seo_title: "Safe Pharmacy",
              meta_description: null,
              og_image_url: null,
              robots_directive: "index,follow",
              platform_verification_status: "platform_verified",
              regulatory_disclaimer: "Regulatory disclaimer.",
            },
          }}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      const script = document.querySelector('script[data-priosis-seo="true"]');
      expect(script).not.toBeNull();
      expect(script?.textContent).not.toContain("</script>");
      expect(script?.textContent).toContain("\\u003c/script>");
    });
  });

  it("enforces strict RBAC boundaries preventing cross-org and co-admin privilege escalation", () => {
    expect(hasPermission("pharmacy_staff", "billing:manage_own")).toBe(false);
    expect(hasPermission("pharmacy_staff", "seo:manage")).toBe(false);
    expect(hasPermission("pharmacy_staff", "gbp:manage")).toBe(false);
    expect(hasPermission("pharmacy_admin", "billing:manage")).toBe(false);
    expect(hasPermission("organization_admin", "billing:manage")).toBe(false);

    const pharmAdmin = {
      id: "pa-1",
      email: "admin@a.in",
      full_name: "Admin",
      phone: null,
      avatar_url: null,
      role: "pharmacy_admin" as const,
      organization_id: null,
      is_active: true,
      last_sign_in_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };

    const memberships = [
      {
        id: "m-1",
        pharmacy_id: "pharm-1",
        user_id: "pa-1",
        role: "pharmacy_admin" as const,
        is_primary_owner: true,
        is_active: true,
        assigned_by: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];

    expect(canAssignMemberRole(pharmAdmin, memberships, "pharmacy_admin", null, "pharm-1")).toBe(false);
    expect(canAssignMemberRole(pharmAdmin, memberships, "super_admin", null, "pharm-1")).toBe(false);
    expect(canAssignMemberRole(pharmAdmin, memberships, "pharmacy_staff", null, "pharm-2")).toBe(false);
    expect(canAssignMemberRole(pharmAdmin, memberships, "pharmacy_staff", null, "pharm-1")).toBe(true);
  });

  it("verifies Supabase Edge Function admin-users checks existing member role on PATCH and enforces origin-scoped CORS", () => {
    const adminUsersCode = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/functions/admin-users/index.ts"),
      "utf8"
    );
    const corsCode = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/functions/_shared/cors.ts"),
      "utf8"
    );
    expect(adminUsersCode).toContain("existingMember.role !== \"pharmacy_staff\"");
    expect(adminUsersCode).toContain("publicEndpoint: false");
    expect(corsCode).toContain("isAllowedAdminOrigin");
    expect(corsCode).toContain("getCorsHeaders");
  });

  it("verifies vercel.json enforces HSTS and security headers", () => {
    const vercelConfig = fs.readFileSync(
      path.resolve(process.cwd(), "vercel.json"),
      "utf8"
    );
    expect(vercelConfig).toContain("Strict-Transport-Security");
    expect(vercelConfig).toContain("X-Content-Type-Options");
    expect(vercelConfig).toContain("X-Frame-Options");
  });
});
