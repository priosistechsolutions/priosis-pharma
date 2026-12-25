import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, ExternalLink, History, Radio, RotateCcw, Send, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { hasPermission } from "@/lib/rbac";
import {
  getWebsiteBuilderBundle,
  publishWebsite,
  restoreWebsiteVersionToDraft,
  submitWebsiteForReview,
  unpublishWebsite,
  type WebsiteBuilderBundle,
} from "@/services/websiteService";
import type { WebsiteVersion } from "@/types/database";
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
      const data = await getWebsiteBuilderBundle(targetPharmacyId);
      setBundle(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load publication status.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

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

      <Card>
        <CardHeader>
          <CardTitle>Release Controls</CardTitle>
          <CardDescription>
            Last published:{" "}
            <strong>{formatDateTime(settings.last_published_at)}</strong> • Approval policy:{" "}
            <strong>{pharmacy.require_publish_approval ? "Master Admin Approval Required" : "Direct Owner Publish"}</strong>
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Button asChild variant="outline">
            <Link to="/portal/preview">Preview Draft</Link>
          </Button>

          {canPublishRole ? (
            requiresApproval ? (
              <Button variant="teal" onClick={() => void handleSubmitReview()}>
                <Send className="h-4 w-4" />
                Submit Draft for Approval
              </Button>
            ) : (
              <Button variant="teal" onClick={() => setConfirmAction({ type: "publish" })}>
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
