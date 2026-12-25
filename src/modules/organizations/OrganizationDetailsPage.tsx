import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Building2, CheckCircle2, Globe, Hospital, PlusCircle, Power, Store } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  getOrganizationWithBranches,
  type OrganizationWithBranches,
} from "@/services/organizationService";
import {
  createPharmacy,
  setPharmacyAccountStatus,
  type PharmacyFormInput,
} from "@/services/pharmacyService";
import { canChangePharmacyAccountStatus, canManageOrganizationBranches } from "@/lib/rbac";
import type { Pharmacy } from "@/types/database";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
import { AccessDeniedCard } from "@/modules/auth/RoleGuard";
import { PharmacyForm } from "@/modules/pharmacies/PharmacyForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function OrganizationDetailsPage() {
  const { orgId: routeOrgId } = useParams<{ orgId: string }>();
  const { profile, userId } = useAuth();
  const navigate = useNavigate();

  const targetOrgId = routeOrgId ?? profile?.organization_id ?? null;
  const isSuperAdmin = profile?.role === "super_admin";

  const [bundle, setBundle] = useState<OrganizationWithBranches | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateBranch, setShowCreateBranch] = useState(false);
  const [isSubmittingBranch, setIsSubmittingBranch] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);
  const [pendingBranchToggle, setPendingBranchToggle] = useState<Pharmacy | null>(null);

  const authorized = canManageOrganizationBranches(profile, targetOrgId);

  const loadOrganization = useCallback(async () => {
    if (!targetOrgId || !authorized) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getOrganizationWithBranches(targetOrgId);
      setBundle(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load organization branches.");
    } finally {
      setIsLoading(false);
    }
  }, [targetOrgId, authorized]);

  useEffect(() => {
    void loadOrganization();
  }, [loadOrganization]);

  if (!authorized || !targetOrgId) {
    return (
      <AccessDeniedCard
        message="You are not authorized to access this organization's branches."
        fallbackPath={isSuperAdmin ? "/admin" : "/portal"}
      />
    );
  }

  const handleCreateBranch = async (values: PharmacyFormInput) => {
    setIsSubmittingBranch(true);
    setBranchError(null);
    try {
      const created = await createPharmacy(
        {
          ...values,
          organization_id: targetOrgId,
          organization_name: bundle?.organization.name ?? values.organization_name,
        },
        userId
      );
      toast.success(`Branch ${created.pharmacy_name} (${created.pharmacy_code}) created.`);
      setShowCreateBranch(false);
      await loadOrganization();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to create pharmacy branch.";
      setBranchError(msg);
      toast.error(msg);
    } finally {
      setIsSubmittingBranch(false);
    }
  };

  const handleConfirmBranchToggle = async () => {
    if (!pendingBranchToggle) return;
    const branch = pendingBranchToggle;
    setPendingBranchToggle(null);
    try {
      if (branch.account_status === "active") {
        await setPharmacyAccountStatus(branch.id, "inactive", "inactive");
        toast.success(`${branch.pharmacy_name} deactivated.`);
      } else {
        await setPharmacyAccountStatus(branch.id, "active");
        toast.success(`${branch.pharmacy_name} activated.`);
      }
      await loadOrganization();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to toggle branch status.");
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (error || !bundle) {
    return (
      <ErrorState
        message={error ?? "Organization details unavailable."}
        onRetry={() => void loadOrganization()}
      />
    );
  }

  const { organization, branches, stats } = bundle;

  return (
    <div className="space-y-6">
      <PageHeader
        title={organization.name}
        description={`Organization Branch Management • Slug: /${organization.slug}`}
        actions={
          <Button variant="teal" onClick={() => setShowCreateBranch((v) => !v)}>
            <PlusCircle className="h-4 w-4" />
            {showCreateBranch ? "Close Branch Form" : "Add Pharmacy Branch"}
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard title="Total Branches" value={stats.totalBranches} icon={Building2} accent="navy" />
        <StatCard title="Retail Branches" value={stats.retailBranches} icon={Store} accent="teal" />
        <StatCard title="Hospital Branches" value={stats.hospitalBranches} icon={Hospital} accent="navy" />
        <StatCard title="Active Accounts" value={stats.activeAccounts} icon={CheckCircle2} accent="teal" />
        <StatCard title="Active Websites" value={stats.activeWebsites} icon={Globe} accent="slate" />
      </div>

      {showCreateBranch ? (
        <div className="rounded-xl border border-teal-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold text-navy-900">
            Create New Branch under {organization.name}
          </h2>
          <PharmacyForm
            mode="create"
            organizations={[organization]}
            lockedOrganizationId={organization.id}
            isSubmitting={isSubmittingBranch}
            errorMessage={branchError}
            onSubmit={handleCreateBranch}
            onCancel={() => setShowCreateBranch(false)}
          />
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Organization Pharmacy Branches</CardTitle>
          <CardDescription>
            All branches scoped to {organization.name} under PostgreSQL organization boundary checks.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {branches.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No pharmacy branches in this organization"
                description="Create the first retail or hospital branch under this organization."
              />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Branch</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead>Website</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {branches.map((branch) => {
                  const canToggle = canChangePharmacyAccountStatus(profile, branch.organization_id);
                  return (
                    <TableRow key={branch.id}>
                      <TableCell>
                        <div className="flex items-center gap-2 font-medium text-navy-900">
                          {isSuperAdmin ? (
                            <Link
                              to={`/admin/pharmacies/${branch.id}`}
                              className="hover:text-teal-600 hover:underline"
                            >
                              {branch.pharmacy_name}
                            </Link>
                          ) : (
                            <span>{branch.pharmacy_name}</span>
                          )}
                          {branch.is_main_branch ? <Badge variant="teal">Main Branch</Badge> : null}
                        </div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {branch.pharmacy_code} • /{branch.slug}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize">
                          {branch.pharmacy_type}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {branch.city}, {branch.district}, {branch.state}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={branch.account_status} />
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={branch.website_status} />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              navigate(
                                isSuperAdmin
                                  ? `/admin/pharmacies/${branch.id}`
                                  : "/portal/profile"
                              )
                            }
                          >
                            Details
                          </Button>
                          {canToggle && !branch.archived_at ? (
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={
                                branch.account_status === "active"
                                  ? `Deactivate ${branch.pharmacy_name}`
                                  : `Activate ${branch.pharmacy_name}`
                              }
                              onClick={() => setPendingBranchToggle(branch)}
                            >
                              <Power className="h-4 w-4" />
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(pendingBranchToggle)}
        onOpenChange={(open) => {
          if (!open) setPendingBranchToggle(null);
        }}
        title={
          pendingBranchToggle?.account_status === "active"
            ? "Deactivate Branch?"
            : "Activate Branch?"
        }
        description={`Confirm account status update for branch ${pendingBranchToggle?.pharmacy_name ?? ""}.`}
        confirmLabel={pendingBranchToggle?.account_status === "active" ? "Deactivate" : "Activate"}
        destructive={pendingBranchToggle?.account_status === "active"}
        onConfirm={() => void handleConfirmBranchToggle()}
      />
    </div>
  );
}
