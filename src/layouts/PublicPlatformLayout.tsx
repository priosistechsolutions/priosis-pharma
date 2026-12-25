import { Link, Outlet } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfigBanner } from "@/components/common/StatusBadge";
import { useAuth } from "@/hooks/useAuth";
import { getDefaultDashboardPath } from "@/lib/rbac";

export function PublicPlatformLayout() {
  const { isAuthenticated, profile, memberships } = useAuth();
  const dashboardPath = getDefaultDashboardPath(profile, memberships);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <ConfigBanner />
      <header className="sticky top-0 z-30 border-b border-border bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-navy-900 text-white">
              <ShieldCheck className="h-5 w-5 text-teal-400" />
            </div>
            <div>
              <span className="block text-sm font-bold tracking-wide text-navy-900">
                PRIOSIS PHARMA
              </span>
              <span className="block text-[11px] text-muted-foreground">
                Multi-Tenant Healthcare Infrastructure
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-3">
            {isAuthenticated ? (
              <Button asChild variant="teal" size="sm">
                <Link to={dashboardPath}>Open Dashboard</Link>
              </Button>
            ) : (
              <Button asChild variant="default" size="sm">
                <Link to="/login">Sign In</Link>
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-border bg-white py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <p>© {new Date().getFullYear()} PRIOSIS PHARMA. Multi-tenant pharmacy web &amp; compliance infrastructure.</p>
          <p>Platform verification confirms tenant identity only and does not replace official FSDA regulatory approval.</p>
        </div>
      </footer>
    </div>
  );
}
