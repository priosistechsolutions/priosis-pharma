import { Link, Outlet, useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { ConfigBanner } from "@/components/common/StatusBadge";

export function AuthLayout() {
  const { pathname } = useLocation();
  const isOnboarding = /^\/onboarding\/?$/.test(pathname);
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <ConfigBanner />
      <header className="border-b border-border bg-white px-6 py-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-navy-900 text-white">
              <ShieldCheck className="h-5 w-5 text-teal-400" />
            </div>
            <div>
              <span className="block text-sm font-bold tracking-wide text-navy-900">
                PRIOSIS PHARMA
              </span>
              <span className="block text-[11px] text-muted-foreground">
                Enterprise Pharmacy Platform
              </span>
            </div>
          </Link>
          <Link to="/" className="text-sm font-medium text-teal-600 hover:underline">
            Back to Platform
          </Link>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className={isOnboarding ? "w-full max-w-5xl" : "w-full max-w-md"}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
