import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  BarChart3,
  Building2,
  ClipboardCheck,
  Copy,
  CreditCard,
  ExternalLink,
  FileBadge,
  FileText,
  Globe,
  History,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  PackageCheck,
  Paintbrush,
  Palette,
  Radio,
  Search,
  Settings,
  Settings2,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { signOutCurrentUser } from "@/modules/auth/authService";
import { canAccessHospitalPricingModule, formatRoleLabel, hasPermission } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfigBanner } from "@/components/common/StatusBadge";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import { cn } from "@/lib/cn";
import { toast } from "sonner";

interface OwnerNavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
  hospitalOnly?: boolean;
  orgAdminOnly?: boolean;
  seoManageOnly?: boolean;
  gbpManageOnly?: boolean;
  billingOwnOnly?: boolean;
}

const OWNER_NAV_ITEMS: OwnerNavItem[] = [
  { to: "/portal", label: "Dashboard Overview", icon: LayoutDashboard, end: true },
  { to: "/portal/profile", label: "Pharmacy Profile", icon: Building2 },
  { to: "/portal/branches", label: "Organization Branches", icon: Building2, orgAdminOnly: true },
  { to: "/portal/branding", label: "Branding", icon: Palette },
  { to: "/portal/website-builder", label: "Website Builder", icon: Paintbrush },
  { to: "/portal/domain", label: "Domain Status", icon: Globe },
  { to: "/portal/seo", label: "SEO Manager", icon: Settings2, seoManageOnly: true },
  { to: "/portal/analytics", label: "SEO & Analytics", icon: BarChart3, seoManageOnly: true },
  { to: "/portal/google-search-console", label: "Search Console", icon: Search, seoManageOnly: true },
  {
    to: "/portal/google-business-profile",
    label: "Business Profile",
    icon: MapPin,
    gbpManageOnly: true,
  },
  { to: "/portal/billing", label: "Subscription & Billing", icon: CreditCard, billingOwnOnly: true },
  { to: "/portal/compliance-center", label: "Compliance Center", icon: ShieldCheck },
  { to: "/portal/licences", label: "Licence Details", icon: FileBadge },
  { to: "/portal/pharmacists", label: "Pharmacist Details", icon: UserCheck },
  { to: "/portal/compliance", label: "Compliance Records", icon: ClipboardCheck },
  { to: "/portal/stock", label: "Stock Disclosure", icon: PackageCheck },
  {
    to: "/portal/hospital-pricing",
    label: "Hospital Pricing Disclosure",
    icon: IndianRupee,
    hospitalOnly: true,
  },
  { to: "/portal/documents", label: "Document Upload", icon: FileText },
  { to: "/portal/preview", label: "Website Preview", icon: ExternalLink },
  { to: "/portal/publication", label: "Publication Status", icon: Radio },
  { to: "/portal/history", label: "Update History", icon: History },
  { to: "/portal/settings", label: "Account Settings", icon: Settings },
];

export function OwnerLayout() {
  const { profile, email, memberships, activePharmacyId, setActivePharmacyId } = useAuth();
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

  const activeMembership = memberships.find((m) => m.pharmacy_id === activePharmacyId) ?? memberships[0];
  const activePharmacy = activeMembership?.pharmacy;
  const showHospitalPricing = canAccessHospitalPricingModule(activePharmacy?.pharmacy_type);
  const showOrgBranches =
    profile?.role === "organization_admin" && Boolean(profile.organization_id);
  const showSearchConsole = hasPermission(profile?.role, "seo:manage");
  const showBusinessProfile = hasPermission(profile?.role, "gbp:manage");
  const showBillingOwn = hasPermission(profile?.role, "billing:manage_own");

  const visibleNavItems = OWNER_NAV_ITEMS.filter(
    (item) =>
      (!item.hospitalOnly || showHospitalPricing) &&
      (!item.orgAdminOnly || showOrgBranches) &&
      (!item.seoManageOnly || showSearchConsole) &&
      (!item.gbpManageOnly || showBusinessProfile) &&
      (!item.billingOwnOnly || showBillingOwn)
  );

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
            className="h-8 w-8 shrink-0 rounded-lg"
          />
          <div>
            <p className="text-sm font-bold tracking-wide text-white">PRIOSIS PHARMA</p>
            <p className="text-[11px] text-teal-100/80">Pharmacy Owner Portal</p>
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

      {memberships.length > 0 ? (
        <div className="border-b border-navy-700 p-3">
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-300">
            Active Pharmacy
          </p>
          <Select value={activePharmacy?.id ?? ""} onValueChange={setActivePharmacyId}>
            <SelectTrigger className="border-navy-700 bg-navy-800 text-white">
              <SelectValue placeholder="Select pharmacy" />
            </SelectTrigger>
            <SelectContent>
              {memberships.map((member) => (
                <SelectItem key={member.pharmacy_id} value={member.pharmacy_id}>
                  {member.pharmacy?.pharmacy_name ?? member.pharmacy_id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {activePharmacy ? (
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="teal" className="capitalize">
                  {activePharmacy.pharmacy_type}
                </Badge>
                <span className="font-mono text-[11px] text-slate-200">
                  {activePharmacy.pharmacy_code}
                </span>
              </div>
              <button
                type="button"
                aria-label="Copy Pharmacy Account ID"
                title="Copy Account ID"
                onClick={() => {
                  void navigator.clipboard.writeText(activePharmacy.pharmacy_code);
                  toast.success(`Copied ${activePharmacy.pharmacy_code}`);
                }}
                className="rounded p-1 text-slate-300 hover:bg-navy-700 hover:text-white"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <nav aria-label="Pharmacy Owner Navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {visibleNavItems.map((item) => {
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
            {profile?.full_name || email || "Pharmacy Member"}
          </p>
          {profile ? (
            <Badge variant="outline" className="mt-2 border-teal-500/40 bg-transparent text-teal-100">
              {formatRoleLabel(activeMembership?.role ?? profile.role)}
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
          <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Pharmacy Owner navigation drawer">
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
              <span className="truncate text-sm font-semibold text-foreground">
                {activePharmacy?.pharmacy_name ?? "Pharmacy Owner Workspace"}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <ThemeToggle />
              {profile?.role === "super_admin" ? (
                <Button variant="outline" size="sm" onClick={() => navigate("/admin")}>
                  Master Admin
                </Button>
              ) : null}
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
