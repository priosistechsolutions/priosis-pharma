import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  History,
  Radio,
  RotateCcw,
  Send,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { hasPermission } from "@/lib/rbac";
import { getOwnerBillingBundle } from "@/services/billingService";
import type { EvaluatedMembershipEntitlements } from "@/lib/billingValidation";
import { evaluateWebsitePublishReadiness } from "@/lib/prePublishChecks";
import {
  extractBrandingFromSettings,
  getWebsiteBuilderBundle,
  listPharmacyLegalPolicies,
  publishWebsite,
  restoreWebsiteVersionToDraft,
  submitWebsiteForReview,
  unpublishWebsite,
  type WebsiteBuilderBundle,
} from "@/services/websiteService";
import type { PharmacyLegalPolicy, WebsiteVersion } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function WebsitePublicationPage() {
  const { activePharmacyId, memberships, profile, userId } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<WebsiteBuilderBundle | null>(null);
  const [entitlements, setEntitlements] = useState<EvaluatedMembershipEntitlements | null>(null);
  const [legalPolicies, setLegalPolicies] = useState<PharmacyLegalPolicy[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { type: "publish" }
    | { type: "unpublish" }
    | { type: "restore"; version: WebsiteVersion }
    | null
  >(null);

  const loadState = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const [data, billingData, policies] = await Promise.all([
        getWebsiteBuilderBundle(targetPharmacyId),
        getOwnerBillingBundle(targetPharmacyId).catch(() => null),
        listPharmacyLegalPolicies(targetPharmacyId).catch(() => []),
      ]);
      setBundle(data);
      setEntitlements(billingData?.entitlements ?? null);
      setLegalPolicies(policies);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load publication status.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const readiness = useMemo(() => {
    if (!bundle) return null;
    const draftBranding = extractBrandingFromSettings(bundle.settings, bundle.pharmacy, "draft");
    return evaluateWebsitePublishReadiness({
      pharmacy: bundle.pharmacy,
      branding: draftBranding,
      pages: bundle.pages,
      legalPolicies,
      canPublishEntitlement: entitlements ? entitlements.canEditWebsite : true,
      entitlementMessage: entitlements?.restrictionReason ?? null,
    });
  }, [bundle, legalPolicies, entitlements]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId || !bundle || !profile || !userId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Website Publication Status"
          description="Control live publication, review workflows, and snapshot restoration."
        />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadState()} />
        ) : (
          <EmptyState
            icon={Radio}
            title="No pharmacy selected"
            description="Select an assigned pharmacy to manage website publication."
          />
        )}
      </div>
    );
  }

  const { pharmacy, settings, versions } = bundle;
  const activeMembership = memberships.find((m) => m.pharmacy_id === pharmacy.id);
  const effectiveRole = profile.role === "super_admin" ? "super_admin" : activeMembership?.role ?? profile.role;
  const canPublishRole = hasPermission(effectiveRole, "website:publish");
  const requiresApproval = pharmacy.require_publish_approval && profile.role !== "super_admin";

  const handleSubmitReview = async () => {
    try {
      await submitWebsiteForReview(pharmacy.id);
      toast.success("Website draft submitted for Master Admin review.");
      await loadState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit for review.");
    }
  };

  const handleConfirm = async () => {
    if (!confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);

    try {
      if (action.type === "publish") {
        await publishWebsite(pharmacy, userId, effectiveRole);
        toast.success("Website published cleanly.");
      } else if (action.type === "unpublish") {
        await unpublishWebsite(pharmacy, userId);
        toast.success("Website unpublished.");
      } else {
        await restoreWebsiteVersionToDraft(pharmacy.id, action.version);
        toast.success(`Version v${action.version.version_number} restored into Draft.`);
      }
      await loadState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Publication action failed.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Website Publication Status"
        description={`Manage draft-to-live release workflow for ${pharmacy.pharmacy_name}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={settings.publication_status} />
            {settings.publication_status === "published" && pharmacy.website_status === "active" ? (
              <Button asChild variant="outline" size="sm">
                <Link to={`/site/${pharmacy.slug}`} target="_blank" rel="noreferrer">
                  <ExternalLink className="h-4 w-4" />
                  Open Public Preview (/site/{pharmacy.slug})
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />

      <Card className="border-amber-200 bg-amber-50/40">
        <CardContent className="flex items-start gap-3 p-4 text-xs text-amber-950">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <p>
            Publishing a pharmacy website makes only approved public sections visible. Publication
            does not grant or imply official FSDA drug licensing or government certification.
          </p>
        </CardContent>
      </Card>

      {readiness ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Pre-Publish Compliance &amp; Readiness Checklist</CardTitle>
                <CardDescription>
                  Blocking issues prevent unsafe publishing; recommended items remain optional until
                  relevant to your pharmacy.
                </CardDescription>
              </div>
              <Badge variant={readiness.canPublish ? "success" : "destructive"}>
                {readiness.canPublish
                  ? "Ready to Publish"
                  : `${readiness.blockingErrors.length} Blocking Check(s)`}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {readiness.blockingErrors.map((item) => (
              <div
                key={item.id}
                className="flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50/60 p-3 text-red-950"
              >
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div>
                  <p className="font-semibold">[Blocking] {item.title}</p>
                  <p className="mt-0.5 text-red-900/90">{item.detail}</p>
                </div>
              </div>
            ))}

            {readiness.warnings.map((item) => (
              <div
                key={item.id}
                className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50/50 p-3 text-amber-950"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold">[Recommended] {item.title}</p>
                  <p className="mt-0.5 text-amber-900/90">{item.detail}</p>
                </div>
              </div>
            ))}

            {readiness.passedChecks.length > 0 ? (
              <div className="grid gap-2 pt-1 sm:grid-cols-2">
                {readiness.passedChecks.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start gap-2 rounded border border-emerald-200/80 bg-emerald-50/40 p-2.5 text-emerald-950"
                  >
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    <div>
                      <p className="font-medium">{item.title}</p>
                      <p className="text-[11px] text-emerald-900/80">{item.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Release Controls</CardTitle>
          <CardDescription>
            Last published:{" "}
            <strong>{formatDateTime(settings.last_published_at)}</strong> • Approval policy:{" "}
            <strong>
              {pharmacy.require_publish_approval
                ? "Master Admin Approval Required"
                : "Direct Owner Publish"}
            </strong>
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Button asChild variant="outline">
            <Link to="/portal/preview">Preview Draft</Link>
          </Button>

          {canPublishRole ? (
            requiresApproval ? (
              <Button
                variant="teal"
                disabled={Boolean(readiness && !readiness.canPublish)}
                onClick={() => void handleSubmitReview()}
              >
                <Send className="h-4 w-4" />
                Submit Draft for Approval
              </Button>
            ) : (
              <Button
                variant="teal"
                disabled={Boolean(readiness && !readiness.canPublish)}
                onClick={() => setConfirmAction({ type: "publish" })}
              >
                <CheckCircle2 className="h-4 w-4" />
                Publish Website
              </Button>
            )
          ) : (
            <Badge variant="secondary">Staff members cannot publish websites</Badge>
          )}

          {canPublishRole && settings.publication_status === "published" ? (
            <Button variant="destructive" onClick={() => setConfirmAction({ type: "unpublish" })}>
              Unpublish Website
            </Button>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-5 w-5 text-teal-600" />
            Publication Version History
          </CardTitle>
          <CardDescription>
            Restore any previous published snapshot back into Draft for safe review before re-publishing.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {versions.length === 0 ? (
            <EmptyState
              title="No published versions yet"
              description="Snapshots are created automatically whenever the website is published or unpublished."
            />
          ) : (
            <ul className="divide-y divide-border text-sm">
              {versions.map((ver) => (
                <li key={ver.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-navy-900">
                        v{ver.version_number}
                      </span>
                      <StatusBadge status={ver.action_type} />
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatDateTime(ver.created_at)}
                      {ver.notes ? ` • ${ver.notes}` : ""}
                    </p>
                  </div>

                  {canPublishRole ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirmAction({ type: "restore", version: ver })}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore to Draft
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        title={
          confirmAction?.type === "publish"
            ? "Publish Website Live?"
            : confirmAction?.type === "unpublish"
              ? "Unpublish Website?"
              : `Restore Version v${confirmAction?.version.version_number ?? ""} to Draft?`
        }
        description={
          confirmAction?.type === "publish"
            ? `This will publish your current draft branding and sections for ${pharmacy.pharmacy_name} to public routes.`
            : confirmAction?.type === "unpublish"
              ? `Unpublishing immediately removes ${pharmacy.pharmacy_name} from public routes until published again.`
              : "This replaces your current Draft configuration with the selected snapshot without altering the currently live site."
        }
        confirmLabel={
          confirmAction?.type === "publish"
            ? "Publish"
            : confirmAction?.type === "unpublish"
              ? "Unpublish"
              : "Restore to Draft"
        }
        destructive={confirmAction?.type === "unpublish"}
        onConfirm={() => void handleConfirm()}
      />
    </div>
  );
}
