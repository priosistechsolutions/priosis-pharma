import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useIsMobileViewport } from "@/hooks/useIsMobileViewport";
import {
  Archive,
  Building2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Pencil,
  PlusCircle,
  Power,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import {
  archivePharmacy,
  listPharmacies,
  setPharmacyAccountStatus,
} from "@/services/pharmacyService";
import { listOrganizations } from "@/services/organizationService";
import type { AccountStatus, Organization, Pharmacy, PharmacyType, WebsiteStatus } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const PAGE_SIZE = 15;

export function PharmaciesListPage() {
  const isMobile = useIsMobileViewport();
  const [pharmacies, setPharmacies] = useState<Pharmacy[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [pharmacyType, setPharmacyType] = useState<PharmacyType | "all">("all");
  const [websiteStatus, setWebsiteStatus] = useState<WebsiteStatus | "all">("all");
  const [accountStatus, setAccountStatus] = useState<AccountStatus | "all">("all");
  const [organizationId, setOrganizationId] = useState<string>("all");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [pendingAction, setPendingAction] = useState<{
    type: "activate" | "deactivate" | "archive";
    pharmacy: Pharmacy;
  } | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [pharmResult, orgs] = await Promise.all([
        listPharmacies({
          search,
          pharmacyType,
          websiteStatus,
          accountStatus,
          organizationId,
          includeArchived,
          page,
          pageSize: PAGE_SIZE,
        }),
        listOrganizations(),
      ]);
      setPharmacies(pharmResult.rows);
      setTotalCount(pharmResult.totalCount);
      setOrganizations(orgs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pharmacies.");
    } finally {
      setIsLoading(false);
    }
  }, [search, pharmacyType, websiteStatus, accountStatus, organizationId, includeArchived, page]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleConfirmAction = async () => {
    if (!pendingAction) return;
    const { type, pharmacy } = pendingAction;
    setPendingAction(null);

    try {
      if (type === "archive") {
        await archivePharmacy(pharmacy.id);
        toast.success(`${pharmacy.pharmacy_name} archived safely with history preserved.`);
      } else if (type === "activate") {
        await setPharmacyAccountStatus(pharmacy.id, "active");
        toast.success(`${pharmacy.pharmacy_name} activated.`);
      } else {
        await setPharmacyAccountStatus(pharmacy.id, "inactive", "inactive");
        toast.success(`${pharmacy.pharmacy_name} deactivated.`);
      }
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed.");
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pharmacies Directory"
        description="Create, inspect, activate, deactivate, and safely archive retail and hospital pharmacy tenants."
        actions={
          <Button asChild variant="teal">
            <Link to="/admin/pharmacies/new">
              <PlusCircle className="h-4 w-4" />
              Add Pharmacy
            </Link>
          </Button>
        }
      />

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Search pharmacies"
              className="pl-9"
              placeholder="Search name, PRX code, slug, city, district, or email..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <Select
            value={pharmacyType}
            onValueChange={(v) => {
              setPharmacyType(v as PharmacyType | "all");
              setPage(1);
            }}
          >
            <SelectTrigger aria-label="Filter by pharmacy type">
              <SelectValue placeholder="Pharmacy Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              <SelectItem value="retail">Retail Pharmacy</SelectItem>
              <SelectItem value="hospital">Hospital Pharmacy</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={accountStatus}
            onValueChange={(v) => {
              setAccountStatus(v as AccountStatus | "all");
              setPage(1);
            }}
          >
            <SelectTrigger aria-label="Filter by account status">
              <SelectValue placeholder="Account Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Account Status</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
              <SelectItem value="suspended">Suspended</SelectItem>
              <SelectItem value="archived">Archived</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={organizationId}
            onValueChange={(v) => {
              setOrganizationId(v);
              setPage(1);
            }}
          >
            <SelectTrigger aria-label="Filter by organization">
              <SelectValue placeholder="Organization" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Organizations</SelectItem>
              {organizations.map((org) => (
                <SelectItem key={org.id} value={org.id}>
                  {org.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-3">
            <Select
              value={websiteStatus}
              onValueChange={(v) => {
                setWebsiteStatus(v as WebsiteStatus | "all");
                setPage(1);
              }}
            >
              <SelectTrigger className="w-48" aria-label="Filter by website status">
                <SelectValue placeholder="Website Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Website Status</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
                <SelectItem value="suspended">Suspended</SelectItem>
              </SelectContent>
            </Select>

            <div className="flex items-center gap-2 pl-2">
              <Switch
                id="include-archived"
                checked={includeArchived}
                onCheckedChange={(checked) => {
                  setIncludeArchived(checked);
                  setPage(1);
                }}
              />
              <Label htmlFor="include-archived" className="text-xs text-muted-foreground">
                Show archived
              </Label>
            </div>
          </div>
        </CardContent>
      </Card>

      {error ? <ErrorState message={error} onRetry={() => void loadData()} /> : null}

      {isLoading ? (
        <DashboardLoadingSkeleton />
      ) : pharmacies.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No pharmacies matched your filters"
          description="Create your first retail or hospital pharmacy tenant, or adjust your search criteria."
          action={
            <Button asChild variant="teal">
              <Link to="/admin/pharmacies/new">Add Pharmacy</Link>
            </Button>
          }
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            {isMobile ? (
              <div className="divide-y divide-border">
                {pharmacies.map((pharmacy) => (
                  <div key={pharmacy.id} className="space-y-2.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          to={`/admin/pharmacies/${pharmacy.id}`}
                          className="block truncate font-semibold text-navy-900 hover:text-teal-600 hover:underline"
                        >
                          {pharmacy.pharmacy_name}
                        </Link>
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                          {pharmacy.pharmacy_code} • /{pharmacy.slug}
                        </p>
                      </div>
                      <Badge variant="outline" className="shrink-0 capitalize">
                        {pharmacy.pharmacy_type}
                      </Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {pharmacy.city}, {pharmacy.state} — {pharmacy.postal_code}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={pharmacy.account_status} />
                      <StatusBadge status={pharmacy.website_status} />
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button asChild size="sm" variant="outline">
                        <Link to={`/admin/pharmacies/${pharmacy.id}`}>
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </Link>
                      </Button>
                      <Button asChild size="sm" variant="outline">
                        <Link to={`/admin/pharmacies/${pharmacy.id}/edit`}>
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </Link>
                      </Button>
                      {!pharmacy.archived_at ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setPendingAction({
                                type: pharmacy.account_status === "active" ? "deactivate" : "activate",
                                pharmacy,
                              })
                            }
                          >
                            {pharmacy.account_status === "active" ? "Deactivate" : "Activate"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setPendingAction({ type: "archive", pharmacy })}
                          >
                            Archive
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code &amp; Pharmacy</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Location</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead>Website</TableHead>
                    <TableHead>Updated</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pharmacies.map((pharmacy) => (
                    <TableRow key={pharmacy.id}>
                      <TableCell>
                        <div className="font-medium text-navy-900">
                          <Link
                            to={`/admin/pharmacies/${pharmacy.id}`}
                            className="hover:text-teal-600 hover:underline"
                          >
                            {pharmacy.pharmacy_name}
                          </Link>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="font-mono">{pharmacy.pharmacy_code}</span>
                          <span>•</span>
                          <span>/{pharmacy.slug}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize">
                          {pharmacy.pharmacy_type}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        <div>
                          {pharmacy.city}, {pharmacy.district}
                        </div>
                        <div>
                          {pharmacy.state} — {pharmacy.postal_code}
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={pharmacy.account_status} />
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={pharmacy.website_status} />
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(pharmacy.updated_at)}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          <Button asChild size="icon" variant="ghost" aria-label={`View ${pharmacy.pharmacy_name}`}>
                            <Link to={`/admin/pharmacies/${pharmacy.id}`}>
                              <Eye className="h-4 w-4" />
                            </Link>
                          </Button>
                          <Button asChild size="icon" variant="ghost" aria-label={`Edit ${pharmacy.pharmacy_name}`}>
                            <Link to={`/admin/pharmacies/${pharmacy.id}/edit`}>
                              <Pencil className="h-4 w-4" />
                            </Link>
                          </Button>
                          {!pharmacy.archived_at ? (
                            <>
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label={
                                  pharmacy.account_status === "active"
                                    ? `Deactivate ${pharmacy.pharmacy_name}`
                                    : `Activate ${pharmacy.pharmacy_name}`
                                }
                                onClick={() =>
                                  setPendingAction({
                                    type: pharmacy.account_status === "active" ? "deactivate" : "activate",
                                    pharmacy,
                                  })
                                }
                              >
                                <Power className="h-4 w-4" />
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label={`Archive ${pharmacy.pharmacy_name}`}
                                onClick={() => setPendingAction({ type: "archive", pharmacy })}
                              >
                                <Archive className="h-4 w-4 text-amber-700" />
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
              <span>
                Showing page {page} of {totalPages} ({totalCount} total)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
        title={
          pendingAction?.type === "archive"
            ? "Archive Pharmacy Safely?"
            : pendingAction?.type === "activate"
              ? "Activate Pharmacy Account?"
              : "Deactivate Pharmacy Account?"
        }
        description={
          pendingAction?.type === "archive"
            ? `Archiving ${pendingAction.pharmacy.pharmacy_name} hides it from active operations and deactivates its website while preserving all compliance and audit history.`
            : pendingAction?.type === "activate"
              ? `Reactivate ${pendingAction?.pharmacy.pharmacy_name} for tenant access?`
              : `Deactivating ${pendingAction?.pharmacy.pharmacy_name} pauses its account and takes its public website offline.`
        }
        confirmLabel={
          pendingAction?.type === "archive"
            ? "Archive Pharmacy"
            : pendingAction?.type === "activate"
              ? "Activate"
              : "Deactivate"
        }
        destructive={pendingAction?.type === "archive" || pendingAction?.type === "deactivate"}
        onConfirm={() => void handleConfirmAction()}
      />
    </div>
  );
}
