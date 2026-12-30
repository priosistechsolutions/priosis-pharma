import { canRemoveCustomDomain, getDomainOwnershipLabel } from "@/lib/domainLifecycle";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, Power, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  activateDomain,
  deactivateDomain,
  getDomainDetailsBundle,
  removeDomain,
  setPrimaryDomain,
  verifyDomainOwnershipAndSsl,
  type DomainDetailsBundle,
} from "@/services/domainService";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
import { DnsInstructionsPanel } from "@/modules/domains/DnsInstructionsPanel";
import { SslStatusCard } from "@/modules/domains/SslStatusCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function DomainDetailsPage() {
  const { domainId } = useParams<{ domainId: string }>();
  const navigate = useNavigate();

  const [bundle, setBundle] = useState<DomainDetailsBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmMode, setConfirmMode] = useState<"activate" | "deactivate" | "remove" | null>(null);

  const loadDetails = useCallback(async () => {
    if (!domainId) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await getDomainDetailsBundle(domainId);
      setBundle(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load domain details.");
    } finally {
      setIsLoading(false);
    }
  }, [domainId]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  const handleVerify = async () => {
    if (!bundle) return;
    setIsVerifying(true);
    try {
      const res = await verifyDomainOwnershipAndSsl(bundle.domain.id);
      if (res.domain.vercel_verified) {
        toast.success("DNS and Vercel verification succeeded.");
      } else {
        toast.warning(res.domain.last_error || "Verification still pending.");
      }
      await loadDetails();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verification check failed.");
    } finally {
      setIsVerifying(false);
    }
  };

  const handleSetPrimary = async () => {
    if (!bundle) return;
    try {
      await setPrimaryDomain(bundle.domain.id);
      toast.success(`${bundle.domain.hostname} is now the primary domain.`);
      await loadDetails();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update primary domain.");
    }
  };

  const handleConfirm = async () => {
    if (!bundle || !confirmMode) return;
    const mode = confirmMode;

    if (
      mode === "remove" &&
      !canRemoveCustomDomain(bundle.domain)
    ) {
      setConfirmMode(null);
      toast.error("This domain is protected from custom domain removal.");
      return;
    }
    setConfirmMode(null);

    try {
      if (mode === "activate") {
        await activateDomain(bundle.domain.id);
        toast.success("Domain activated.");
        await loadDetails();
      } else if (mode === "deactivate") {
        await deactivateDomain(bundle.domain.id);
        toast.success("Domain deactivated.");
        await loadDetails();
      } else {
        await removeDomain(bundle.domain.id);
        toast.success("Domain removed cleanly.");
        navigate("/admin/domains");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed.");
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (error || !bundle) {
    return <ErrorState message={error ?? "Domain not found."} onRetry={() => void loadDetails()} />;
  }

  const { domain, pharmacy, verifications, auditLogs } = bundle;

  return (
    <div className="space-y-6">
      <PageHeader
        title={domain.hostname}
        description={`Pharmacy: ${pharmacy?.pharmacy_name ?? domain.pharmacy_id} • Redirect: ${domain.www_redirect_mode}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {domain.is_primary ? <Badge variant="teal">Primary Domain</Badge> : null}
            <Badge variant="outline">
              {getDomainOwnershipLabel(domain)}
            </Badge>
            {!domain.is_primary && domain.vercel_verified ? (
              <Button variant="outline" size="sm" onClick={() => void handleSetPrimary()}>
                <Star className="h-4 w-4" />
                Set Primary
              </Button>
            ) : null}
            {domain.status === "active" ? (
              <Button variant="outline" size="sm" onClick={() => setConfirmMode("deactivate")}>
                <Power className="h-4 w-4" />
                Deactivate
              </Button>
            ) : domain.vercel_verified ? (
              <Button variant="teal" size="sm" onClick={() => setConfirmMode("activate")}>
                <CheckCircle2 className="h-4 w-4" />
                Activate Domain
              </Button>
            ) : null}
            <Button
              variant="destructive"
              size="sm"
              disabled={!canRemoveCustomDomain(domain)}
              title={
                canRemoveCustomDomain(domain)
                  ? "Remove custom domain"
                  : "Protected domain"
              }
              onClick={() => setConfirmMode("remove")}
            >
              <Trash2 className="h-4 w-4" />
              Remove
            </Button>
          </div>
        }
      />

      <SslStatusCard
        domain={domain}
        isVerifying={isVerifying}
        onVerify={() => void handleVerify()}
        canVerify
      />

      <DnsInstructionsPanel domain={domain} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>DNS &amp; Vercel Verification History</CardTitle>
            <CardDescription>Server-executed verification checks.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {verifications.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No verification checks run yet"
                  description="Run Verify DNS & SSL above to test live DNS records and Vercel state."
                />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Check</TableHead>
                    <TableHead>Result</TableHead>
                    <TableHead>Checked</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {verifications.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell>
                        <span className="font-mono text-xs">{v.check_type}</span>
                        {v.error_message ? (
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{v.error_message}</p>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={v.status} />
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(v.checked_at)}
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
            <CardTitle>Domain Activity History</CardTitle>
            <CardDescription>Audit log events recorded for this domain.</CardDescription>
          </CardHeader>
          <CardContent>
            {auditLogs.length === 0 ? (
              <EmptyState
                title="No activity logged yet"
                description="Domain additions, verifications, and status changes appear here."
              />
            ) : (
              <ul className="divide-y divide-border text-sm">
                {auditLogs.map((log) => (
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
      </div>

      <ConfirmDialog
        open={Boolean(confirmMode)}
        onOpenChange={(open) => {
          if (!open) setConfirmMode(null);
        }}
        title={
          confirmMode === "activate"
            ? "Activate Custom Domain?"
            : confirmMode === "deactivate"
              ? "Deactivate Custom Domain?"
              : "Remove Custom Domain?"
        }
        description={
          confirmMode === "activate"
            ? `Activating ${domain.hostname} serves the published website for ${pharmacy?.pharmacy_name ?? "this pharmacy"}.`
            : confirmMode === "deactivate"
              ? `Deactivating ${domain.hostname} stops public domain routing immediately.`
              : `Removing ${domain.hostname} detaches it from Vercel and archives the record.`
        }
        confirmLabel={
          confirmMode === "activate"
            ? "Activate"
            : confirmMode === "deactivate"
              ? "Deactivate"
              : "Remove"
        }
        destructive={confirmMode === "remove" || confirmMode === "deactivate"}
        onConfirm={() => void handleConfirm()}
      />
    </div>
  );
}
