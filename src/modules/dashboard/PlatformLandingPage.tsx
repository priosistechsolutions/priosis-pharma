import { Link } from "react-router-dom";
import { Building2, FileCheck2, Globe, LockKeyhole, ShieldCheck, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/useAuth";
import { getDefaultDashboardPath } from "@/lib/rbac";

const PLATFORM_PILLARS = [
  {
    icon: Building2,
    title: "Multi-Tenant Pharmacy Engine",
    description:
      "Manage independent retail and hospital pharmacies from a single central platform without duplicating codebases.",
  },
  {
    icon: Globe,
    title: "Server-Verified Custom Domains",
    description:
      "Each pharmacy runs on its own verified custom domain (e.g., medicalstore1.in) with SSL and zero cross-tenant leakage.",
  },
  {
    icon: FileCheck2,
    title: "FSDA & Regulatory Compliance",
    description:
      "Configurable licence, registered pharmacist, stock disclosure, and hospital PTR/PTC modules separated from platform verification.",
  },
  {
    icon: LockKeyhole,
    title: "PostgreSQL RLS Isolation",
    description:
      "Server-enforced Row Level Security, role-based access control, private document storage, and immutable audit logging.",
  },
];

export function PlatformLandingPage() {
  const { isAuthenticated, profile, memberships } = useAuth();
  const dashboardPath = getDefaultDashboardPath(profile, memberships);

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <section className="rounded-2xl bg-gradient-to-br from-navy-900 via-navy-800 to-navy-950 p-8 text-white shadow-lg sm:p-12">
        <div className="max-w-3xl space-y-5">
          <Badge variant="teal" className="bg-teal-500/20 text-teal-100 border-teal-400/30">
            PRIOSIS PHARMA • Enterprise Multi-Tenant Pharmacy Infrastructure
          </Badge>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Centralized Pharmacy Website, Domain &amp; FSDA Compliance Platform
          </h1>
          <p className="text-base text-slate-200 sm:text-lg">
            Operate independently branded websites for retail and hospital pharmacies under one secure
            PostgreSQL-isolated governance layer.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            {isAuthenticated ? (
              <Button asChild variant="teal" size="lg">
                <Link to={dashboardPath}>Go to Dashboard</Link>
              </Button>
            ) : (
              <Button asChild variant="teal" size="lg">
                <Link to="/login">Sign In to Console</Link>
              </Button>
            )}
            <Button
              asChild
              variant="outline"
              size="lg"
              className="border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white"
            >
              <Link to="/login">Pharmacy Owner Portal</Link>
            </Button>
          </div>
        </div>
      </section>

      <section className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        {PLATFORM_PILLARS.map((pillar) => {
          const Icon = pillar.icon;
          return (
            <Card key={pillar.title} className="border-border/80">
              <CardHeader>
                <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50 text-teal-600">
                  <Icon className="h-5 w-5" />
                </div>
                <CardTitle className="text-navy-900">{pillar.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <CardDescription className="leading-relaxed">{pillar.description}</CardDescription>
              </CardContent>
            </Card>
          );
        })}
      </section>

      <section className="mt-12 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2 text-teal-600">
              <Stethoscope className="h-5 w-5" />
              <span className="text-xs font-semibold uppercase tracking-wider">Supported Profiles</span>
            </div>
            <CardTitle className="text-navy-900">Retail &amp; Hospital Pharmacy Separation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>
              <strong>Retail Pharmacies:</strong> Receive branded storefront sections, drug licence
              disclosures, registered pharmacist credentials, and stock logs without irrelevant
              hospital pricing workflows.
            </p>
            <p>
              <strong>Hospital Pharmacies:</strong> Unlock configurable PTR (Price to Retailer) and
              PTC (Price to Consumer) disclosures enforced at both database and UI boundaries.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2 text-navy-900">
              <ShieldCheck className="h-5 w-5 text-teal-600" />
              <span className="text-xs font-semibold uppercase tracking-wider">Regulatory Integrity</span>
            </div>
            <CardTitle className="text-navy-900">Verified Tenant vs Official Licensing</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>
              Creating a pharmacy profile or verifying a custom domain on PRIOSIS PHARMA confirms
              domain ownership and platform record status only.
            </p>
            <p>
              Official FSDA licensing and regulatory approvals remain strictly governed by the
              respective state licensing authority.
            </p>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
