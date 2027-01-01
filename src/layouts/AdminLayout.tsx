import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Activity,
  BarChart3,
  Building2,
  CreditCard,
  FileCheck2,
  FileText,
  Globe,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Paintbrush,
  PlusCircle,
  Search,
  Settings,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { signOutCurrentUser } from "@/modules/auth/authService";
import { formatRoleLabel } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import { ConfigBanner } from "@/components/common/StatusBadge";
import { cn } from "@/lib/cn";
import { toast } from "sonner";

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
}

const ADMIN_NAV_ITEMS: NavItem[] = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/admin/pharmacies", label: "Pharmacies", icon: Building2, end: true },
  { to: "/admin/pharmacies/new", label: "Add Pharmacy", icon: PlusCircle },
  { to: "/admin/organizations", label: "Organizations", icon: Building2 },
  { to: "/admin/website-builder", label: "Website Builder", icon: Paintbrush },
  { to: "/admin/domains", label: "Domain Manager", icon: Globe },
  { to: "/admin/google-search-console", label: "Google Search Console", icon: Search },
  { to: "/admin/google-business", label: "Google Business Profile", icon: MapPin },
  { to: "/admin/compliance", label: "Compliance Manager", icon: FileCheck2 },
  { to: "/admin/documents", label: "Document Manager", icon: FileText },
  { to: "/admin/users", label: "Users & Roles", icon: Users },
  { to: "/admin/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/admin/subscriptions", label: "Subscription Management", icon: CreditCard },
  { to: "/admin/audit-logs", label: "Audit Logs", icon: Activity },
  { to: "/admin/settings", label: "Settings", icon: Settings },
];

export function AdminLayout() {
  const { profile, email } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileMenuOpen]);

  const handleSignOut = async () => {
    try {
      await signOutCurrentUser();
      toast.success("Signed out cleanly.");
      navigate("/login");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to sign out.");
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-navy-900 text-white">
      <div className="flex items-center justify-between border-b border-navy-700 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <img
            src="/favicon.svg"
            alt="PRIOSIS PHARMA emblem"
            className="h-9 w-9 shrink-0 rounded-lg"
          />
          <div>
            <p className="text-sm font-bold tracking-wide text-white">PRIOSIS PHARMA</p>
            <p className="text-[11px] font-medium text-teal-100/80">Master Admin Console</p>
          </div>
        </div>
        <button
          type="button"
          className="rounded p-1 text-slate-300 hover:bg-navy-800 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Master Admin Navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {ADMIN_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                cn(
                  "flex min-h-[44px] items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-teal-600 text-white shadow-sm"
                    : "text-slate-200 hover:bg-navy-800 hover:text-white"
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-navy-700 p-4">
        <div className="mb-3 rounded-md bg-navy-800/80 p-3">
          <p className="truncate text-xs font-semibold text-white">
            {profile?.full_name || email || "Authenticated Admin"}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-slate-300">{email}</p>
          {profile ? (
            <Badge variant="teal" className="mt-2">
              {formatRoleLabel(profile.role)}
            </Badge>
          ) : null}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void handleSignOut()}
          className="w-full border-navy-700 bg-navy-800 text-white hover:bg-navy-700 hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh-safe flex-col bg-background">
      <ConfigBanner />
      <div className="flex flex-1">
        <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

        {mobileMenuOpen ? (
          <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Master Admin navigation drawer">
            <div
              className="fixed inset-0 bg-navy-950/60 backdrop-blur-[1px]"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 w-72 max-w-[85vw] overscroll-contain pt-safe pb-safe">{sidebarContent}</div>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 backdrop-blur sm:px-4 lg:px-8">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <Button
                variant="ghost"
                size="icon"
                className="min-h-[44px] min-w-[44px] shrink-0 lg:hidden"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
              >
                <Menu className="h-5 w-5" />
              </Button>
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm font-semibold text-foreground">PRIOSIS PHARMA</span>
                <Badge variant="outline" className="hidden sm:inline-flex">
                  Central Platform Governance
                </Badge>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:gap-3 text-xs text-muted-foreground">
              <span className="hidden md:inline">RLS &amp; Server Authorization Active</span>
              <ThemeToggle />
            </div>
          </header>

          <main className="flex-1 p-3 pb-safe sm:p-4 lg:p-8">
            <div className="mx-auto min-w-0 max-w-7xl">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
