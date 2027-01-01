import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Eye, LayoutGrid, Paintbrush, PlusCircle } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useIsMobileViewport } from "@/hooks/useIsMobileViewport";
import {
  ensureWebsiteConfiguration,
  listAllWebsiteTemplatesForAdmin,
  listMasterWebsiteSummaries,
  publishWebsite,
  unpublishWebsite,
  updatePublishApprovalPolicy,
  updateWebsiteTemplateAdmin,
  type MasterWebsiteSummaryRow,
} from "@/services/websiteService";
import { fetchRecentAuditLogs } from "@/services/auditService";
import { getPresetByCode, mergeTemplateCatalog } from "@/modules/website-builder/presets";
import { TemplatePreviewCard } from "@/modules/website-builder/TemplatePreviewCard";
import type { AuditLog, WebsiteTemplate } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function MasterWebsiteBuilderPage() {
  const { userId } = useAuth();
  const isMobile = useIsMobileViewport();
  const [rows, setRows] = useState<MasterWebsiteSummaryRow[]>([]);
  const [dbTemplates, setDbTemplates] = useState<WebsiteTemplate[]>([]);
  const [websiteLogs, setWebsiteLogs] = useState<AuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingTemplateCode, setUpdatingTemplateCode] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{
    mode: "publish" | "unpublish";
    row: MasterWebsiteSummaryRow;
  } | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [summaries, logs, templates] = await Promise.all([
        listMasterWebsiteSummaries(),
        fetchRecentAuditLogs(40),
        listAllWebsiteTemplatesForAdmin().catch(() => []),
      ]);
      setRows(summaries);
      setWebsiteLogs(logs.filter((l) => l.action.startsWith("website.")));
      setDbTemplates(templates);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load website builder overview.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const templateUsageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const code = row.settings?.design_preset;
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return counts;
  }, [rows]);

  const mergedTemplates = useMemo(
    () => mergeTemplateCatalog(dbTemplates),
    [dbTemplates]
  );

  const handleInitialize = async (row: MasterWebsiteSummaryRow) => {
    try {
      await ensureWebsiteConfiguration(row.pharmacy);
      toast.success(`Website configuration initialized for ${row.pharmacy.pharmacy_name}.`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to initialize website.");
    }
  };

  const handleToggleApproval = async (row: MasterWebsiteSummaryRow, checked: boolean) => {
    try {
      await updatePublishApprovalPolicy(row.pharmacy.id, checked);
      toast.success(
        checked
          ? `Master Admin approval now required for ${row.pharmacy.pharmacy_name}.`
          : `Direct owner publish enabled for ${row.pharmacy.pharmacy_name}.`
      );
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update approval policy.");
    }
  };

  const handleTemplateUpdate = async (
    templateCode: string,
    patch: Partial<
      Pick<
        WebsiteTemplate,
        | "is_active"
        | "available_in_trial"
        | "available_in_premium"
        | "is_featured"
        | "is_default"
        | "is_retired"
      >
    >
  ) => {
    setUpdatingTemplateCode(templateCode);
    try {
      await updateWebsiteTemplateAdmin(templateCode, patch);
      toast.success(`Updated template settings for "${templateCode}".`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update template flags.");
    } finally {
      setUpdatingTemplateCode(null);
    }
  };

  const handleConfirmPublish = async () => {
    if (!confirmTarget || !userId) return;
    const { mode, row } = confirmTarget;
    setConfirmTarget(null);

    try {
      if (mode === "publish") {
        await publishWebsite(row.pharmacy, userId, "super_admin", "Approved by Master Admin");
        toast.success(`${row.pharmacy.pharmacy_name} published.`);
      } else {
        await unpublishWebsite(row.pharmacy, userId, "Unpublished by Master Admin");
        toast.success(`${row.pharmacy.pharmacy_name} unpublished.`);
      }
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Operation failed.");
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;

  const configuredCount = rows.filter((r) => Boolean(r.settings)).length;
  const unconfiguredCount = rows.length - configuredCount;
  const publishedCount = rows.filter((r) => r.settings?.publication_status === "published").length;
  const pendingReviewCount = rows.filter(
    (r) => r.settings?.publication_status === "pending_review"
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Master Website Builder Governance"
        description="Monitor branding, publication state, approval permissions, and manage all 20 platform templates."
      />

      {error ? <ErrorState message={error} onRetry={() => void loadData()} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Configured Websites" value={configuredCount} icon={Paintbrush} accent="teal" />
        <StatCard title="Missing Configuration" value={unconfiguredCount} icon={PlusCircle} accent="amber" />
        <StatCard title="Published Sites" value={publishedCount} icon={CheckCircle2} accent="teal" />
        <StatCard title="Pending Review" value={pendingReviewCount} icon={Eye} accent="navy" />
      </div>

      <Tabs defaultValue="websites">
        <TabsList className="flex h-auto flex-wrap justify-start">
          <TabsTrigger value="websites" className="gap-1.5">
            <Paintbrush className="h-3.5 w-3.5" />
            Pharmacy Websites ({rows.length})
          </TabsTrigger>
          <TabsTrigger value="templates" className="gap-1.5">
            <LayoutGrid className="h-3.5 w-3.5" />
            Website Templates → Template Management ({mergedTemplates.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="websites" className="mt-4 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Pharmacy Website Configurations</CardTitle>
              <CardDescription>
                Each pharmacy owns an isolated configuration and branding profile.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {rows.length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    title="No pharmacies found"
                    description="Create a pharmacy in Phase 2 Pharmacies Directory before configuring websites."
                  />
                </div>
              ) : isMobile ? (
                <div className="divide-y divide-border">
                  {rows.map((row) => (
                    <div key={row.pharmacy.id} className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-navy-900">
                            {row.pharmacy.pharmacy_name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {row.pharmacy.pharmacy_code} • {row.pageCount} pages
                          </p>
                        </div>
                        {row.settings ? (
                          <StatusBadge status={row.settings.publication_status} />
                        ) : (
                          <Badge variant="warning">Not Configured</Badge>
                        )}
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">Require Publish Approval</span>
                        <Switch
                          aria-label={`Require publish approval for ${row.pharmacy.pharmacy_name}`}
                          checked={row.pharmacy.require_publish_approval}
                          onCheckedChange={(checked) => void handleToggleApproval(row, checked)}
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {!row.settings ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleInitialize(row)}
                          >
                            Initialize
                          </Button>
                        ) : (
                          <>
                            <Button asChild size="sm" variant="outline">
                              <Link to={`/admin/website-builder/${row.pharmacy.id}/preview`}>
                                <Eye className="h-3.5 w-3.5" />
                                Preview
                              </Link>
                            </Button>
                            {row.settings.publication_status !== "published" ? (
                              <Button
                                size="sm"
                                variant="teal"
                                onClick={() => setConfirmTarget({ mode: "publish", row })}
                              >
                                Approve &amp; Publish
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => setConfirmTarget({ mode: "unpublish", row })}
                              >
                                Unpublish
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pharmacy</TableHead>
                      <TableHead>Branding Status</TableHead>
                      <TableHead>Website Status</TableHead>
                      <TableHead>Publication</TableHead>
                      <TableHead>Require Approval</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.pharmacy.id}>
                        <TableCell>
                          <div className="font-medium text-navy-900">
                            {row.pharmacy.pharmacy_name}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {row.pharmacy.pharmacy_code} • {row.pageCount} pages
                          </div>
                        </TableCell>
                        <TableCell>
                          {row.settings ? (
                            <div className="flex items-center gap-2">
                              <span
                                className="inline-block h-3.5 w-3.5 rounded-full border border-border"
                                style={{ backgroundColor: row.settings.primary_color }}
                              />
                              <Badge variant="outline">{row.settings.design_preset}</Badge>
                            </div>
                          ) : (
                            <Badge variant="warning">Not Configured</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={row.pharmacy.website_status} />
                        </TableCell>
                        <TableCell>
                          {row.settings ? (
                            <StatusBadge status={row.settings.publication_status} />
                          ) : (
                            <Badge variant="secondary">None</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <Switch
                            aria-label={`Require publish approval for ${row.pharmacy.pharmacy_name}`}
                            checked={row.pharmacy.require_publish_approval}
                            onCheckedChange={(checked) => void handleToggleApproval(row, checked)}
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-end gap-2">
                            {!row.settings ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void handleInitialize(row)}
                              >
                                Initialize
                              </Button>
                            ) : (
                              <>
                                <Button asChild size="sm" variant="outline">
                                  <Link to={`/admin/website-builder/${row.pharmacy.id}/preview`}>
                                    <Eye className="h-3.5 w-3.5" />
                                    Preview
                                  </Link>
                                </Button>
                                {row.settings.publication_status !== "published" ? (
                                  <Button
                                    size="sm"
                                    variant="teal"
                                    onClick={() => setConfirmTarget({ mode: "publish", row })}
                                  >
                                    Approve &amp; Publish
                                  </Button>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    onClick={() => setConfirmTarget({ mode: "unpublish", row })}
                                  >
                                    Unpublish
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Website Update History</CardTitle>
              <CardDescription>
                Recent branding, section, media, and publication events.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {websiteLogs.length === 0 ? (
                <EmptyState
                  title="No website activity recorded yet"
                  description="Website draft edits, uploads, and publications appear here automatically."
                />
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {websiteLogs.slice(0, 15).map((log) => (
                    <li key={log.id} className="flex items-center justify-between py-2.5">
                      <span className="font-mono text-xs text-navy-900">{log.action}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTime(log.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="templates" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Website Templates → Template Management</CardTitle>
              <CardDescription>
                Control template availability across Trial vs Premium memberships. Retiring a
                template hides it from new selections without affecting any pharmacy already using
                it live.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(dbTemplates.length > 0
                ? dbTemplates
                : mergedTemplates.map((m) => ({
                    id: m.code,
                    code: m.code,
                    name: m.name,
                    description: m.description,
                    category: m.category,
                    layout_variant: m.heroStyle,
                    available_in_trial: m.availableInTrial,
                    available_in_premium: m.availableInPremium,
                    is_featured: m.isFeatured,
                    is_default: m.isDefault,
                    is_retired: Boolean(m.isRetired),
                    sort_order: m.sortOrder,
                    supported_pharmacy_types: m.supportedPharmacyTypes,
                    default_branding: m.brandingDefaults,
                    default_sections: [],
                    is_active: true,
                    created_at: new Date(0).toISOString(),
                    updated_at: new Date(0).toISOString(),
                  }))
              ).map((tplRow) => {
                const preset = getPresetByCode(tplRow.code, dbTemplates);
                const usageCount = templateUsageCounts.get(tplRow.code) ?? 0;
                const busy = updatingTemplateCode === tplRow.code;

                return (
                  <Card key={tplRow.code} className="overflow-hidden">
                    <CardContent className="space-y-3 p-4">
                      <TemplatePreviewCard template={preset} compact />
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{tplRow.name}</p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {tplRow.code} • {usageCount} pharmacy site(s)
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {tplRow.is_default ? <Badge variant="teal">Default</Badge> : null}
                          {tplRow.is_retired ? <Badge variant="secondary">Retired</Badge> : null}
                        </div>
                      </div>

                      <div className="space-y-2 border-t pt-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span>Active</span>
                          <Switch
                            disabled={busy}
                            checked={tplRow.is_active}
                            onCheckedChange={(v) =>
                              void handleTemplateUpdate(tplRow.code, { is_active: v })
                            }
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Free Trial Eligible</span>
                          <Switch
                            disabled={busy}
                            checked={Boolean(tplRow.available_in_trial)}
                            onCheckedChange={(v) =>
                              void handleTemplateUpdate(tplRow.code, { available_in_trial: v })
                            }
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Premium Eligible</span>
                          <Switch
                            disabled={busy}
                            checked={tplRow.available_in_premium !== false}
                            onCheckedChange={(v) =>
                              void handleTemplateUpdate(tplRow.code, { available_in_premium: v })
                            }
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Featured</span>
                          <Switch
                            disabled={busy}
                            checked={Boolean(tplRow.is_featured)}
                            onCheckedChange={(v) =>
                              void handleTemplateUpdate(tplRow.code, { is_featured: v })
                            }
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Default Starter</span>
                          <Switch
                            disabled={busy}
                            checked={Boolean(tplRow.is_default)}
                            onCheckedChange={(v) =>
                              void handleTemplateUpdate(tplRow.code, { is_default: v })
                            }
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Safely Retired</span>
                          <Switch
                            disabled={busy}
                            checked={Boolean(tplRow.is_retired)}
                            onCheckedChange={(v) =>
                              void handleTemplateUpdate(tplRow.code, { is_retired: v })
                            }
                          />
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        onOpenChange={(open) => {
          if (!open) setConfirmTarget(null);
        }}
        title={
          confirmTarget?.mode === "publish"
            ? "Approve and Publish Pharmacy Website?"
            : "Unpublish Pharmacy Website?"
        }
        description={
          confirmTarget?.mode === "publish"
            ? `Publish draft branding and sections for ${confirmTarget.row.pharmacy.pharmacy_name}?`
            : `Take ${confirmTarget?.row.pharmacy.pharmacy_name ?? ""} offline from public routes?`
        }
        confirmLabel={confirmTarget?.mode === "publish" ? "Publish" : "Unpublish"}
        destructive={confirmTarget?.mode === "unpublish"}
        onConfirm={() => void handleConfirmPublish()}
      />
    </div>
  );
}
