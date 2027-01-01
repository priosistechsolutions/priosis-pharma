import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { ConfigBanner } from "@/components/common/StatusBadge";
import { CookieConsentBanner } from "@/components/common/CookieConsentBanner";
import { PlatformSupportCard } from "@/components/common/PlatformSupportCard";
import { isSupabaseConfigured } from "@/lib/env";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "@/modules/platform-settings/defaultConfig";
import { fetchPublicPlatformSettings } from "@/modules/platform-settings/platformSiteService";
import type { PlatformContactSettings } from "@/modules/platform-settings/types";

export function AuthLayout() {
  const { pathname } = useLocation();
  const isOnboarding = /^\/onboarding\/?$/.test(pathname);
  const [contactSettings, setContactSettings] = useState<PlatformContactSettings>(
    DEFAULT_PLATFORM_SITE_CONFIG.contactSettings
  );

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true;
    fetchPublicPlatformSettings()
      .then((cfg) => {
        if (active) setContactSettings(cfg.contactSettings);
      })
      .catch(() => {
        // Non-blocking fallback on auth layout
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="flex min-h-dvh-safe flex-col overflow-x-clip bg-background">
      <ConfigBanner />
      <header className="border-b border-border bg-card px-4 py-3 pt-safe sm:px-6 sm:py-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 sm:gap-4">
          <Link to="/" className="flex min-w-0 items-center gap-2.5">
            <img
              src="/favicon.svg"
              alt="PRIOSIS PHARMA emblem"
              className="h-9 w-9 shrink-0 rounded-lg"
            />
            <div className="min-w-0">
              <span className="block truncate text-sm font-bold tracking-wide text-foreground">
                PRIOSIS PHARMA
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">
                Enterprise Pharmacy Platform
              </span>
            </div>
          </Link>
          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            <PlatformSupportCard contactSettings={contactSettings} surface="header" />
            <Link to="/" className="whitespace-nowrap text-xs font-medium text-teal-600 hover:underline sm:text-sm">
              Back to Platform
            </Link>
          </div>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center px-3 py-6 sm:px-4 sm:py-10">
        <div className={isOnboarding ? "w-full max-w-5xl" : "w-full max-w-md"}>
          <Outlet />
        </div>
      </main>
      <footer className="border-t border-border bg-card/60 px-4 py-4 pb-safe sm:px-6">
        <div className="mx-auto max-w-5xl space-y-2 text-center">
          <PlatformSupportCard contactSettings={contactSettings} surface="auth" />
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <Link to="/privacy-policy" className="hover:underline">Privacy Policy</Link>
            <Link to="/terms-and-conditions" className="hover:underline">Terms &amp; Conditions</Link>
            <Link to="/subscription-policy" className="hover:underline">Subscription Policy</Link>
            <Link to="/refund-policy" className="hover:underline">Refund Policy</Link>
            <Link to="/disclaimer" className="hover:underline">Disclaimer</Link>
            <Link to="/contact" className="hover:underline">Contact</Link>
          </div>
          <p className="text-[11px] text-muted-foreground">
            PRIOSIS PHARMA Multi-Tenant Healthcare SaaS · Automatic 7-Day Free Trial Available
          </p>
        </div>
      </footer>
      <CookieConsentBanner />
    </div>
  );
}
