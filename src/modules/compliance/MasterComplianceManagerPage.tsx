import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useIsMobileViewport } from "@/hooks/useIsMobileViewport";
import { COMPLIANCE_REVIEW_STATUS_META } from "@/lib/regulatoryKnowledge";
import {
  Activity,
  AlertTriangle,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileCheck2,
  FileWarning,
  PlusCircle,
  Search,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  createRequirementDefinition,
  getMasterComplianceDashboard,
  listRequirementDefinitions,
  type MasterComplianceDashboardBundle,
} from "@/services/complianceService";
import { listOrganizations } from "@/services/organizationService";
import type {
  ComplianceCategory,
  ComplianceRequirementDefinition,
  ComplianceReviewStatus,
  Organization,
  PharmacyType,
} from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { ComplianceDisclaimerBanner } from "@/modules/compliance/ComplianceDisclaimerBanner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const PAGE_SIZE = 15;

export function MasterComplianceManagerPage() {
  const { userId } = useAuth();
  const isMobile = useIsMobileViewport();
  const [bundle, setBundle] = useState<MasterComplianceDashboardBundle | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [templates, setTemplates] = useState<ComplianceRequirementDefinition[]>([]);
  const [search, setSearch] = useState("");
  const [pharmacyType, setPharmacyType] = useState<PharmacyType | "all">("all");
  const [organizationId, setOrganizationId] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");
  const [reviewStatusFilter, setReviewStatusFilter] = useState<ComplianceReviewStatus | "all">("all");
  const [complianceFilter, setComplianceFilter] = useState<
    "all" | "expiring" | "expired" | "missing_info" | "pending_docs" | "compliant"
  >("all");
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tplOpen, setTplOpen] = useState(false);
  const [tplCode, setTplCode] = useState("");
  const [tplTitle, setTplTitle] = useState("");
  const [tplCat, setTplCat] = useState<ComplianceCategory>("state_specific");
  const [tplState, setTplState] = useState("ALL");
  const [tplPharmScope, setTplPharmScope] = useState<"all" | "retail" | "hospital">("all");
  const [tplDesc, setTplDesc] = useState("");
  const [isSavingTpl, setIsSavingTpl] = useState(false);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [dash, orgs, defs] = await Promise.all([
        getMasterComplianceDashboard({
          search,
          pharmacyType,
          organizationId,
          state: stateFilter,
          complianceFilter,
          reviewStatus: reviewStatusFilter,
          page,
          pageSize: PAGE_SIZE,
        }),
        listOrganizations(),
        listRequirementDefinitions(),
      ]);
      setBundle(dash);
      setOrganizations(orgs);
      setTemplates(defs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load compliance dashboard.");
    } finally {
      setIsLoading(false);
    }
  }, [search, pharmacyType, organizationId, stateFilter, complianceFilter, reviewStatusFilter, page]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateTemplate = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsSavingTpl(true);
    try {
      await createRequirementDefinition(
        {
          code: tplCode,
          title: tplTitle,
          category: tplCat,
          state_scope: tplState,
          pharmacy_type_scope: tplPharmScope,
          description: tplDesc,
        },
        userId
      );
      toast.success("Configurable compliance requirement template created.");
      setTplOpen(false);
      setTplCode("");
      setTplTitle("");
      setTplDesc("");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create template.");
    } finally {
      setIsSavingTpl(false);
    }
  };

  if (isLoading && !bundle) return <DashboardLoadingSkeleton />;

  const metrics = bundle?.metrics ?? {
    totalPharmacies: 0,
    pharmaciesWithLicences: 0,
    expiringLicences: 0,
    expiredLicences: 0,
    missingComplianceInfo: 0,
    pendingDocumentReviews: 0,
    recentComplianceUpdates: 0,
  };
  const totalPages = Math.max(1, Math.ceil((bundle?.totalFiltered ?? 0) / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <PageHeader
        title="FSDA Compliance Manager"
        description="Real database-derived licence expiry, compliance coverage, and configurable state requirement templates."
      />

      <ComplianceDisclaimerBanner showTemplateNote />

      {error ? <ErrorState message={error} onRetry={() => void loadData()} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Total Pharmacies" value={metrics.totalPharmacies} icon={Building2} accent="navy" />
        <StatCard title="With Licence Records" value={metrics.pharmaciesWithLicences} icon={FileCheck2} accent="teal" />
        <StatCard title="Expiring Licences (≤30d)" value={metrics.expiringLicences} icon={Clock} accent="amber" />
        <StatCard title="Expired Licences" value={metrics.expiredLicences} icon={AlertTriangle} accent="amber" />
        <StatCard title="Missing Compliance Info" value={metrics.missingComplianceInfo} icon={ShieldAlert} accent="amber" />
        <StatCard title="Pending Document Reviews" value={metrics.pendingDocumentReviews} icon={FileWarning} accent="amber" />
        <StatCard title="Recent Updates" value={metrics.recentComplianceUpdates} icon={Activity} accent="teal" />
      </div>

      <Tabs defaultValue="pharmacies">
        <TabsList>
          <TabsTrigger value="pharmacies">Pharmacies Compliance</TabsTrigger>
          <TabsTrigger value="templates">Configurable Requirement Templates</TabsTrigger>
          <TabsTrigger value="activity">Recent Compliance Updates</TabsTrigger>
        </TabsList>

        <TabsContent value="pharmacies" className="space-y-4">
          <Card>
            <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
              <div className="relative lg:col-span-2">
                <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  aria-label="Search compliance pharmacies"
                  className="pl-9"
                  placeholder="Search pharmacy name, PRX-XXXXXXXX code, licence #, city, or state..."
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
                <SelectTrigger aria-label="Filter pharmacy type">
                  <SelectValue placeholder="Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="retail">Retail Pharmacy</SelectItem>
                  <SelectItem value="hospital">Hospital Pharmacy</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={stateFilter}
                onValueChange={(v) => {
                  setStateFilter(v);
                  setPage(1);
                }}
              >
                <SelectTrigger aria-label="Filter state">
                  <SelectValue placeholder="State" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All States</SelectItem>
                  {(bundle?.availableStates ?? []).map((st) => (
                    <SelectItem key={st} value={st}>
                      {st}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={complianceFilter}
                onValueChange={(v) => {
                  setComplianceFilter(
                    v as "all" | "expiring" | "expired" | "missing_info" | "pending_docs" | "compliant"
                  );
                  setPage(1);
                }}
              >
                <SelectTrigger aria-label="Filter compliance status">
                  <SelectValue placeholder="Compliance Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Compliance States</SelectItem>
                  <SelectItem value="expiring">Expiring Licences</SelectItem>
                  <SelectItem value="expired">Expired Licences</SelectItem>
                  <SelectItem value="missing_info">Missing Compliance Info</SelectItem>
                  <SelectItem value="pending_docs">Pending Document Review</SelectItem>
                  <SelectItem value="compliant">Baseline Records Complete</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={organizationId}
                onValueChange={(v) => {
                  setOrganizationId(v);
                  setPage(1);
                }}
              >
                <SelectTrigger aria-label="Filter organization" className="lg:col-span-2">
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

              <Select
                value={reviewStatusFilter}
                onValueChange={(v) => {
                  setReviewStatusFilter(v as ComplianceReviewStatus | "all");
                  setPage(1);
                }}
              >
                <SelectTrigger aria-label="Filter internal review status" className="lg:col-span-3">
                  <SelectValue placeholder="Internal Review Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Internal Review Statuses</SelectItem>
                  {(Object.keys(COMPLIANCE_REVIEW_STATUS_META) as ComplianceReviewStatus[]).map(
                    (statusKey) => (
                      <SelectItem key={statusKey} value={statusKey}>
                        {COMPLIANCE_REVIEW_STATUS_META[statusKey].label}
                      </SelectItem>
                    )
                  )}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          {(bundle?.rows ?? []).length === 0 ? (
            <EmptyState
              icon={FileCheck2}
              title="No pharmacies matched compliance filters"
              description="Adjust filters or create pharmacies to track drug licences, pharmacists, and disclosures."
            />
          ) : (
            <Card>
              <CardContent className="p-0">
                {isMobile ? (
                  <div className="divide-y divide-border">
                    {(bundle?.rows ?? []).map((row) => {
                      const revStatus = row.pharmacy.compliance_review_status ?? "not_submitted";
                      const revMeta = COMPLIANCE_REVIEW_STATUS_META[revStatus];
                      return (
                        <div key={row.pharmacy.id} className="space-y-2.5 p-4 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-navy-900">
                                {row.pharmacy.pharmacy_name}
                              </p>
                              <p className="font-mono text-muted-foreground">
                                {row.pharmacy.pharmacy_code} • {row.pharmacy.state}
                              </p>
                            </div>
                            <Badge variant={revMeta.tone === "danger" ? "destructive" : revMeta.tone === "amber" ? "warning" : revMeta.tone === "teal" ? "teal" : "secondary"}>
                              {revMeta.label}
                            </Badge>
                          </div>
                          <div className="flex flex-wrap gap-3 text-muted-foreground">
                            <span>Licences: {row.licenseCount}</span>
                            <span>Pharmacists: {row.pharmacistCount}</span>
                            <span>Pending Docs: {row.pendingDocCount}</span>
                          </div>
                          <Button asChild size="sm" variant="outline" className="w-full">
                            <Link to={`/admin/compliance/${row.pharmacy.id}`}>
                              Inspect &amp; Review
                            </Link>
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Pharmacy</TableHead>
                        <TableHead>Review Status</TableHead>
                        <TableHead>Licences</TableHead>
                        <TableHead>Pharmacists</TableHead>
                        <TableHead>Records</TableHead>
                        <TableHead>Pending Docs</TableHead>
                        <TableHead className="text-right">Review</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(bundle?.rows ?? []).map((row) => {
                        const revStatus = row.pharmacy.compliance_review_status ?? "not_submitted";
                        const revMeta = COMPLIANCE_REVIEW_STATUS_META[revStatus];
                        return (
                          <TableRow key={row.pharmacy.id}>
                            <TableCell>
                              <div className="font-medium text-navy-900">
                                {row.pharmacy.pharmacy_name}
                              </div>
                              <div className="text-xs text-muted-foreground capitalize">
                                <span className="font-mono">{row.pharmacy.pharmacy_code}</span> •{" "}
                                {row.pharmacy.pharmacy_type} • {row.pharmacy.state}
                              </div>
                            </TableCell>
                            <TableCell className="text-xs">
                              <Badge
                                variant={
                                  revMeta.tone === "danger"
                                    ? "destructive"
                                    : revMeta.tone === "amber"
                                      ? "warning"
                                      : revMeta.tone === "teal"
                                        ? "teal"
                                        : "secondary"
                                }
                              >
                                {revMeta.label}
                              </Badge>
                              {row.pharmacy.compliance_publishing_restricted ? (
                                <div className="mt-1">
                                  <Badge variant="destructive">Publish Held</Badge>
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-xs">
                              <div>{row.licenseCount} total</div>
                              {row.expiredLicenseCount > 0 ? (
                                <Badge variant="destructive">{row.expiredLicenseCount} expired</Badge>
                              ) : row.expiringLicenseCount > 0 ? (
                                <Badge variant="warning">{row.expiringLicenseCount} expiring</Badge>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-xs">{row.pharmacistCount}</TableCell>
                            <TableCell className="text-xs">
                              {row.complianceRecordCount}
                              {row.missingComplianceInfo ? (
                                <div>
                                  <Badge variant="warning">Missing Baseline</Badge>
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-xs">{row.pendingDocCount}</TableCell>
                            <TableCell className="text-right">
                              <Button asChild size="sm" variant="outline">
                                <Link to={`/admin/compliance/${row.pharmacy.id}`}>
                                  Inspect &amp; Review
                                </Link>
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}

                <div className="flex items-center justify-between border-t px-4 py-3 text-xs text-muted-foreground">
                  <span>
                    Page {page} of {totalPages} ({bundle?.totalFiltered ?? 0} pharmacies)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Prev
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
        </TabsContent>

        <TabsContent value="templates" className="space-y-4">
          <div className="flex justify-end">
            <Button variant="teal" size="sm" onClick={() => setTplOpen(true)}>
              <PlusCircle className="h-4 w-4" />
              Add Requirement Template
            </Button>
          </div>
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Template Title</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>State Scope</TableHead>
                    <TableHead>Pharmacy Type</TableHead>
                    <TableHead>Legal Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {templates.map((tpl) => (
                    <TableRow key={tpl.id}>
                      <TableCell>
                        <div className="font-medium text-navy-900">{tpl.title}</div>
                        <div className="text-xs text-muted-foreground">{tpl.description}</div>
                      </TableCell>
                      <TableCell className="text-xs capitalize">
                        {tpl.category.replace(/_/g, " ")}
                      </TableCell>
                      <TableCell className="text-xs">{tpl.state_scope}</TableCell>
                      <TableCell className="text-xs capitalize">{tpl.pharmacy_type_scope}</TableCell>
                      <TableCell>
                        <Badge variant="warning">Configurable Template</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="activity">
          <Card>
            <CardContent className="p-0">
              {(bundle?.recentLogs ?? []).length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    title="No compliance updates logged yet"
                    description="Licence, pharmacist, compliance, stock, and document updates appear here."
                  />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Action</TableHead>
                      <TableHead>Resource</TableHead>
                      <TableHead>Actor Role</TableHead>
                      <TableHead>Timestamp</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(bundle?.recentLogs ?? []).map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className="font-mono text-xs">{log.action}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {log.resource_type}
                        </TableCell>
                        <TableCell>
                          {log.actor_role ? <StatusBadge status={log.actor_role} /> : "system"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatDateTime(log.created_at)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={tplOpen} onOpenChange={setTplOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Configurable Requirement Template</DialogTitle>
            <DialogDescription>
              Templates are labeled configurable until verified against official State FDA/FSDA rules.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreateTemplate(e)} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="tpl-code">Template Code *</Label>
              <Input
                id="tpl-code"
                value={tplCode}
                onChange={(e) => setTplCode(e.target.value.toLowerCase())}
                placeholder="mh-retail-schedule-h-notice"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-title">Template Title *</Label>
              <Input id="tpl-title" value={tplTitle} onChange={(e) => setTplTitle(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tpl-cat">Category</Label>
                <Select value={tplCat} onValueChange={(v) => setTplCat(v as ComplianceCategory)}>
                  <SelectTrigger id="tpl-cat">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="licence_info">Licence Info</SelectItem>
                    <SelectItem value="pharmacist_info">Pharmacist Info</SelectItem>
                    <SelectItem value="display_info">Display Info</SelectItem>
                    <SelectItem value="documentation">Documentation</SelectItem>
                    <SelectItem value="stock_disclosure">Stock Disclosure</SelectItem>
                    <SelectItem value="hospital_pricing">Hospital Pricing</SelectItem>
                    <SelectItem value="state_specific">State Specific</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tpl-type">Pharmacy Type Scope</Label>
                <Select
                  value={tplPharmScope}
                  onValueChange={(v) => setTplPharmScope(v as "all" | "retail" | "hospital")}
                >
                  <SelectTrigger id="tpl-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Pharmacies</SelectItem>
                    <SelectItem value="retail">Retail Only</SelectItem>
                    <SelectItem value="hospital">Hospital Only</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-state">State Scope</Label>
              <Input
                id="tpl-state"
                value={tplState}
                onChange={(e) => setTplState(e.target.value)}
                placeholder="ALL or Maharashtra"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-desc">Description</Label>
              <Input id="tpl-desc" value={tplDesc} onChange={(e) => setTplDesc(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTplOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="teal" disabled={isSavingTpl}>
                {isSavingTpl ? "Saving..." : "Create Template"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
