import { useEffect, useState } from "react";
import { Link, Outlet } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ConfigBanner } from "@/components/common/StatusBadge";
import { CookieConsentBanner, OPEN_COOKIE_BANNER_EVENT } from "@/components/common/CookieConsentBanner";
import { PlatformSupportCard } from "@/components/common/PlatformSupportCard";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import { LEGAL_POLICY_META, LEGAL_POLICY_TYPES } from "@/lib/legalDocuments";
import { useAuth } from "@/hooks/useAuth";
import { getPostLoginPath } from "@/lib/rbac";
import { fetchPublicPlatformSettings } from "@/modules/platform-settings/platformSiteService";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "@/modules/platform-settings/defaultConfig";
import type { PlatformSiteConfig } from "@/modules/platform-settings/types";

export function PublicPlatformLayout() {
  const { isAuthenticated, profile, memberships } = useAuth();
  const dashboardPath = getPostLoginPath(profile, memberships);

  const [config, setConfig] = useState<PlatformSiteConfig>(
    DEFAULT_PLATFORM_SITE_CONFIG,
  );

  useEffect(() => {
    let active = true;

    fetchPublicPlatformSettings()
      .then((publishedConfig) => {
        if (active && publishedConfig) {
          setConfig(publishedConfig);
        }
      })
      .catch((error) => {
        console.warn("Platform branding unavailable; using defaults.", error);
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="flex min-h-dvh-safe flex-col overflow-x-clip bg-background">
      <ConfigBanner />

      <header className="sticky top-0 z-30 border-b border-border bg-card/95 pt-safe backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-8">
          <Link to="/" className="flex min-w-0 items-center gap-2.5">
            {config.brand.logoUrl ? (
              <img
                src={config.brand.logoUrl}
                alt={`${config.brand.name} logo`}
                className="h-9 max-w-36 object-contain"
              />
            ) : (
              <img
                src="/favicon.svg"
                alt={`${config.brand.name} emblem`}
                className="h-9 w-9 shrink-0 rounded-lg"
              />
            )}

            <div className="min-w-0">
              <span className="block truncate text-sm font-bold tracking-wide text-foreground">
                {config.brand.name}
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {config.brand.tagline}
              </span>
            </div>
          </Link>

          <div className="flex shrink-0 items-center gap-2.5">
            <PlatformSupportCard
              contactSettings={config.contactSettings}
              surface="header"
              className="mr-2"
            />
            <ThemeToggle />
            {isAuthenticated ? (
              <Button asChild variant="teal" size="sm">
                <Link to={dashboardPath}>Open Dashboard</Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="outline" size="sm" className="hidden sm:inline-flex">
                  <Link to="/register">Start Free Trial</Link>
                </Button>
                <Button asChild variant="default" size="sm">
                  <Link to="/login">Sign In</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-border bg-card py-8 pb-safe">
        <div className="mx-auto max-w-7xl space-y-5 px-4 text-xs text-muted-foreground sm:px-6 lg:px-8">
          <PlatformSupportCard
            contactSettings={config.contactSettings}
            surface="footer"
            className="justify-start border-b border-border pb-4"
          />

          <nav
            aria-label="Platform Legal and Informational Links"
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-4"
          >
            {LEGAL_POLICY_TYPES.map((type) => {
              const item = LEGAL_POLICY_META[type];
              return (
                <Link
                  key={type}
                  to={item.route}
                  className="font-medium text-muted-foreground transition-colors hover:text-foreground hover:underline"
                >
                  {item.title}
                </Link>
              );
            })}
            <Link
              to="/contact"
              className="font-medium text-muted-foreground transition-colors hover:text-foreground hover:underline"
            >
              Contact &amp; Support
            </Link>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent(OPEN_COOKIE_BANNER_EVENT))}
              className="font-medium text-teal-600 hover:underline"
            >
              Cookie Preferences
            </button>
          </nav>

          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <p>
              © {new Date().getFullYear()} {config.brand.name}. Multi-tenant
              pharmacy web &amp; compliance infrastructure.
            </p>
            <p>
              Platform verification confirms tenant identity only and does not
              replace official FSDA regulatory approval or license medicines dispensing.
            </p>
          </div>
        </div>
      </footer>

      <CookieConsentBanner />
      <PlatformSupportCard contactSettings={config.contactSettings} surface="floating" />
    </div>
  );
}
