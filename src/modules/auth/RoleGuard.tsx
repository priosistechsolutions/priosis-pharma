import React from "react";
import { Navigate, Link } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { canAccessMasterAdmin, canAccessOwnerPortal, getDefaultDashboardPath } from "@/lib/rbac";
import type { AppRole } from "@/types/database";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export function RoleGuard({
  allowedRoles,
  requirePharmacyMembership = false,
  redirectOnDenied = false,
  children,
}: {
  allowedRoles: AppRole[];
  requirePharmacyMembership?: boolean;
  redirectOnDenied?: boolean;
  children: React.ReactNode;
}) {
  const { profile, memberships } = useAuth();

  if (!profile || !profile.is_active) {
    return (
      <AccessDeniedCard message="Your account profile is missing or inactive. Contact a platform administrator." />
    );
  }

  const roleAllowed = allowedRoles.includes(profile.role);
  const masterOk = allowedRoles.includes("super_admin")
    ? canAccessMasterAdmin(profile) || roleAllowed
    : roleAllowed;
  const membershipOk =
    !requirePharmacyMembership || canAccessOwnerPortal(profile, memberships);

  if (!masterOk || !membershipOk) {
    const fallbackPath = getDefaultDashboardPath(profile, memberships);
    const safeFallback =
      fallbackPath !== "/unauthorized" ? fallbackPath : "/";

    if (redirectOnDenied && safeFallback !== "/") {
      return <Navigate to={safeFallback} replace />;
    }

    return (
      <AccessDeniedCard
        message="You do not have server-verified authorization for this workspace section."
        fallbackPath={safeFallback}
      />
    );
  }

  return <>{children}</>;
}

export function AccessDeniedCard({
  message,
  fallbackPath = "/",
}: {
  message: string;
  fallbackPath?: string;
}) {
  return (
    <div className="mx-auto max-w-lg py-16">
      <Card className="border-red-200">
        <CardContent className="flex flex-col items-center p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-destructive">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-navy-900">Access Denied</h2>
          <p className="mt-2 text-sm text-muted-foreground">{message}</p>
          <Button asChild className="mt-6" variant="default">
            <Link to={fallbackPath}>Return to Authorized Workspace</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
