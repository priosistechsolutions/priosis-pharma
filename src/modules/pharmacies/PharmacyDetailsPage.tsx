import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Archive,
  Building2,
  FileBadge,
  Globe,
  Hospital,
  MapPin,
  Paintbrush,
  Pencil,
  Power,
  Store,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  archivePharmacy,
  getPharmacyDetailsBundle,
  setPharmacyAccountStatus,
  type PharmacyDetailsBundle,
} from "@/services/pharmacyService";
import { canManagePharmacy } from "@/lib/rbac";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
import { PharmacyMembersCard } from "@/modules/pharmacies/PharmacyMembersCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function PharmacyDetailsPage() {
  const { pharmacyId } = useParams<{ pharmacyId: string }>();
  const { profile, memberships } = useAuth();
  const [bundle, setBundle] = useState<PharmacyDetailsBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmMode, setConfirmMode] = useState<"activate" | "deactivate" | "archive" | null>(null);

  const loadDetails = useCallback(async () => {
    if (!pharmacyId) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await getPharmacyDetailsBundle(pharmacyId);
      setBundle(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pharmacy details.");
    } finally {
      setIsLoading(false);
    }
  }, [pharmacyId]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  const handleConfirm = async () => {
    if (!bundle || !confirmMode) return;
    const mode = confirmMode;
    setConfirmMode(null);

    try {
      if (mode === "archive") {
        await archivePharmacy(bundle.pharmacy.id);
        toast.success("Pharmacy archived safely with audit history preserved.");
      } else if (mode === "activate") {
        await setPharmacyAccountStatus(bundle.pharmacy.id, "active");
        toast.success("Pharmacy account activated.");
      } else {
        await setPharmacyAccountStatus(bundle.pharmacy.id, "inactive", "inactive");
        toast.success("Pharmacy account deactivated.");
      }
      await loadDetails();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Operation failed.");
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (error || !bundle) {
    return <ErrorState message={error ?? "Pharmacy details unavailable."} onRetry={() => void loadDetails()} />;
  }

  const { pharmacy, organization, domains, websiteSettings, licenseCount, auditLogs } = bundle;
  const canManage = canManagePharmacy(profile, memberships, pharmacy.id, pharmacy.organization_id);
  const isSuperAdmin = profile?.role === "super_admin";
  const primaryDomain = domains.find((d) => d.is_primary) ?? domains[0] ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={pharmacy.pharmacy_name}
        description={`Code: ${pharmacy.pharmacy_code} • Slug: /${pharmacy.slug}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin ? (
              <Button asChild variant="outline" size="sm">
                <Link to={`/admin/pharmacies/${pharmacy.id}/edit`}>
                  <Pencil className="h-4 w-4" />
                  Edit Pharmacy
                </Link>
              </Button>
            ) : null}
            {!pharmacy.archived_at && (isSuperAdmin || profile?.role === "organization_admin") ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setConfirmMode(pharmacy.account_status === "active" ? "deactivate" : "activate")
                }
              >
                <Power className="h-4 w-4" />
                {pharmacy.account_status === "active" ? "Deactivate" : "Activate"}
              </Button>
            ) : null}
            {!pharmacy.archived_at && isSuperAdmin ? (
              <Button variant="destructive" size="sm" onClick={() => setConfirmMode("archive")}>
                <Archive className="h-4 w-4" />
                Archive
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* 1. Basic Information */}
        <Card>
          <CardHeader>
            <CardTitle>Basic Information</CardTitle>
            <CardDescription>Core tenant identifiers and lifecycle statuses.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs text-muted-foreground">Pharmacy Code</p>
              <p className="font-mono font-semibold text-navy-900">{pharmacy.pharmacy_code}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">URL Slug</p>
              <p className="font-mono text-navy-900">/{pharmacy.slug}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Account Status</p>
              <div className="mt-1">
                <StatusBadge status={pharmacy.account_status} />
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Website Status</p>
              <div className="mt-1">
                <StatusBadge status={pharmacy.website_status} />
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Platform Verification</p>
              <div className="mt-1">
                <StatusBadge status={pharmacy.platform_verification_status} />
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Publish Approval Gate</p>
              <p className="mt-1 font-medium text-navy-900">
                {pharmacy.require_publish_approval ? "Admin Approval Required" : "Direct Owner Publish"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Created</p>
              <p className="text-xs font-medium">{formatDateTime(pharmacy.created_at)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Last Updated</p>
              <p className="text-xs font-medium">{formatDateTime(pharmacy.updated_at)}</p>
            </div>
          </CardContent>
        </Card>

        {/* 2. Pharmacy Type & 3. Organization */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {pharmacy.pharmacy_type === "hospital" ? (
                  <Hospital className="h-5 w-5 text-teal-600" />
                ) : (
                  <Store className="h-5 w-5 text-teal-600" />
                )}
                Pharmacy Type &amp; Module Scope
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center gap-2">
                <Badge variant="teal" className="capitalize">
                  {pharmacy.pharmacy_type} Pharmacy
                </Badge>
                {pharmacy.is_main_branch ? <Badge variant="outline">Main Branch</Badge> : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {pharmacy.pharmacy_type === "hospital"
                  ? `Hospital PTR/PTC Pricing Disclosure Module: ${
                      pharmacy.compliance_module_config?.ptrPtcEnabled ? "Enabled" : "Disabled"
                    }.`
                  : "Retail pharmacies do not receive hospital-specific PTR/PTC disclosure modules."}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-navy-900" />
                Organization
              </CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-4 text-sm">
              <div>
                <p className="font-semibold text-navy-900">
                  {organization?.name ?? pharmacy.organization_name}
                </p>
                <p className="text-xs text-muted-foreground">
                  {organization
                    ? `Slug: /${organization.slug} • ${organization.is_active ? "Active" : "Inactive"}`
                    : "Standalone pharmacy (not linked to a multi-branch organization)"}
                </p>
              </div>
              {organization && isSuperAdmin ? (
                <Button asChild variant="outline" size="sm">
                  <Link to={`/admin/organizations/${organization.id}`}>View Branches</Link>
                </Button>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 4. Address and Contact */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MapPin className="h-5 w-5 text-teal-600" />
            Address &amp; Contact Information
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <p className="text-xs text-muted-foreground">Registered Premises Address</p>
            <p className="mt-1 font-medium text-navy-900">
              {pharmacy.address_line1}
              {pharmacy.address_line2 ? `, ${pharmacy.address_line2}` : ""}
            </p>
            <p className="text-muted-foreground">
              {pharmacy.city}, {pharmacy.district}, {pharmacy.state} — {pharmacy.postal_code} (
              {pharmacy.country})
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Primary Account Contact</p>
            <p className="mt-1 font-medium text-navy-900">{pharmacy.owner_name}</p>
            <p className="text-xs text-muted-foreground">{pharmacy.email}</p>
            <p className="text-xs text-muted-foreground">{pharmacy.phone}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Public Storefront Contact</p>
            <p className="mt-1 text-xs text-navy-900">{pharmacy.public_email || "Not configured"}</p>
            <p className="text-xs text-muted-foreground">{pharmacy.public_phone || "Not configured"}</p>
          </div>
        </CardContent>
      </Card>

      {/* 5. Owner and Staff */}
      <PharmacyMembersCard
        pharmacyId={pharmacy.id}
        organizationId={pharmacy.organization_id}
        canManageMembers={canManage}
      />

      {/* 6, 7, 8: Phase Placeholders backed by live DB status counts */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="border-dashed">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <FileBadge className="h-4 w-4 text-teal-600" />
              Licence Information
            </CardTitle>
            <CardDescription>Phase 5 — FSDA Compliance Integration</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Recorded drug licences in database:{" "}
              <strong className="text-navy-900">{licenseCount}</strong>
            </p>
            <p>Full drug licence, pharmacist, stock, and document workflows arrive in Phase 5.</p>
          </CardContent>
        </Card>

        <Card className="border-dashed">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Paintbrush className="h-4 w-4 text-teal-600" />
              Website Configuration
            </CardTitle>
            <CardDescription>Phase 3 — Custom Website Builder</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Preset:{" "}
              <strong className="text-navy-900">
                {websiteSettings?.design_preset ?? "Pending Phase 3 initialization"}
              </strong>
            </p>
            <p>
              Publication state:{" "}
              <strong className="text-navy-900">
                {websiteSettings?.publication_status ?? "draft"}
              </strong>
            </p>
          </CardContent>
        </Card>

        <Card className="border-dashed">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Globe className="h-4 w-4 text-teal-600" />
              Domain Information
            </CardTitle>
            <CardDescription>Phase 4 — Multi-Domain &amp; SSL Manager</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Primary domain:{" "}
              <strong className="font-mono text-navy-900">
                {primaryDomain?.hostname ?? "None assigned"}
              </strong>
            </p>
            <p>
              Mapped domains: <strong className="text-navy-900">{domains.length}</strong>
            </p>
          </CardContent>
        </Card>
      </div>

      {/* 9. Activity History */}
      <Card>
        <CardHeader>
          <CardTitle>Activity History</CardTitle>
          <CardDescription>Immutable audit events recorded for this pharmacy.</CardDescription>
        </CardHeader>
        <CardContent>
          {auditLogs.length === 0 ? (
            <EmptyState
              title="No activity logged yet"
              description="Creation, edits, status changes, and member assignments will appear here."
            />
          ) : (
            <ul className="divide-y divide-border text-sm">
              {auditLogs.map((log) => (
                <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <span className="font-mono text-xs font-semibold text-navy-900">{log.action}</span>
                    <p className="text-xs text-muted-foreground">
                      {log.resource_type}
                      {log.resource_id ? ` • ${log.resource_id.slice(0, 8)}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {log.actor_role ? <StatusBadge status={log.actor_role} /> : null}
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(log.created_at)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(confirmMode)}
        onOpenChange={(open) => {
          if (!open) setConfirmMode(null);
        }}
        title={
          confirmMode === "archive"
            ? "Archive Pharmacy Safely?"
            : confirmMode === "activate"
              ? "Activate Pharmacy Account?"
              : "Deactivate Pharmacy Account?"
        }
        description={
          confirmMode === "archive"
            ? `Archiving ${pharmacy.pharmacy_name} preserves audit and compliance history while disabling active operations.`
            : confirmMode === "activate"
              ? `Reactivate ${pharmacy.pharmacy_name}?`
              : `Deactivating ${pharmacy.pharmacy_name} sets its account and public website inactive.`
        }
        confirmLabel={
          confirmMode === "archive"
            ? "Archive Pharmacy"
            : confirmMode === "activate"
              ? "Activate"
              : "Deactivate"
        }
        destructive={confirmMode === "archive" || confirmMode === "deactivate"}
        onConfirm={() => void handleConfirm()}
      />
    </div>
  );
}
