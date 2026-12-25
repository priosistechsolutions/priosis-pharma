import React, { useCallback, useEffect, useState } from "react";
import { Globe, PlusCircle } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canManagePharmacy } from "@/lib/rbac";
import {
  listPharmacyDomains,
  requestOrAddDomain,
  verifyDomainOwnershipAndSsl,
} from "@/services/domainService";
import type { Domain, WwwRedirectMode } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { DnsInstructionsPanel } from "@/modules/domains/DnsInstructionsPanel";
import { SslStatusCard } from "@/modules/domains/SslStatusCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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

export function OwnerDomainPage() {
  const { activePharmacyId, memberships, profile } = useAuth();
  const activeMembership =
    memberships.find((m) => m.pharmacy_id === activePharmacyId) ?? memberships[0];
  const targetPharmacyId = activeMembership?.pharmacy_id ?? null;
  const targetOrgId = activeMembership?.pharmacy?.organization_id ?? null;

  const [domains, setDomains] = useState<Domain[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const [requestOpen, setRequestOpen] = useState(false);
  const [hostname, setHostname] = useState("");
  const [redirectMode, setRedirectMode] = useState<WwwRedirectMode>("none");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const canManage = targetPharmacyId
    ? canManagePharmacy(profile, memberships, targetPharmacyId, targetOrgId)
    : false;

  const loadDomains = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const rows = await listPharmacyDomains(targetPharmacyId);
      setDomains(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pharmacy domains.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadDomains();
  }, [loadDomains]);

  const handleRequestDomain = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!targetPharmacyId || !canManage) return;
    setIsSubmitting(true);
    try {
      const res = await requestOrAddDomain({
        pharmacyId: targetPharmacyId,
        hostname,
        isPrimary: false,
        wwwRedirectMode: redirectMode,
      });
      toast.success(
        `Domain ${res.domain.hostname} requested. Configure the DNS records below and run verification.`
      );
      setRequestOpen(false);
      setHostname("");
      await loadDomains();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to request custom domain.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerify = async (domainId: string) => {
    setVerifyingId(domainId);
    try {
      const res = await verifyDomainOwnershipAndSsl(domainId);
      if (res.domain.vercel_verified) {
        toast.success("DNS verification passed. Awaiting Master Admin activation if not yet active.");
      } else {
        toast.warning(res.domain.last_error || "Verification still pending DNS propagation.");
      }
      await loadDomains();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verification check failed.");
    } finally {
      setVerifyingId(null);
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Domain & SSL Status"
          description="View your custom domain configuration, DNS instructions, and HTTPS certificate status."
        />
        <EmptyState
          icon={Globe}
          title="No pharmacy selected"
          description="Select an assigned pharmacy to view or request custom domains."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Custom Domain & SSL Status"
        description="View DNS records, check server verification status, and monitor HTTPS availability."
        actions={
          canManage ? (
            <Dialog open={requestOpen} onOpenChange={setRequestOpen}>
              <DialogTrigger asChild>
                <Button variant="teal">
                  <PlusCircle className="h-4 w-4" />
                  Request Custom Domain
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Request Custom Domain</DialogTitle>
                  <DialogDescription>
                    Enter your pharmacy domain (e.g., citypharmacy.in). After DNS verification,
                    a Master Admin activates live routing.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={(e) => void handleRequestDomain(e)} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="owner-domain-host">Domain Hostname *</Label>
                    <Input
                      id="owner-domain-host"
                      value={hostname}
                      onChange={(e) => setHostname(e.target.value.toLowerCase())}
                      placeholder="citypharmacy.in"
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="owner-www-mode">WWW Redirect Preference</Label>
                    <Select
                      value={redirectMode}
                      onValueChange={(v) => setRedirectMode(v as WwwRedirectMode)}
                    >
                      <SelectTrigger id="owner-www-mode">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Exact Hostname Only</SelectItem>
                        <SelectItem value="redirect_to_apex">Redirect WWW to Apex</SelectItem>
                        <SelectItem value="redirect_to_www">Redirect Apex to WWW</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setRequestOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="teal" disabled={isSubmitting}>
                      {isSubmitting ? "Submitting..." : "Submit Domain Request"}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          ) : null
        }
      />

      {error ? <ErrorState message={error} onRetry={() => void loadDomains()} /> : null}

      {domains.length === 0 ? (
        <EmptyState
          icon={Globe}
          title="No custom domain assigned yet"
          description="Request a custom domain to receive DNS setup instructions and SSL monitoring."
        />
      ) : (
        <div className="space-y-8">
          {domains.map((domain) => (
            <div key={domain.id} className="space-y-4 rounded-xl border border-border bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-4">
                <div className="flex items-center gap-2">
                  <h2 className="font-mono text-lg font-bold text-navy-900">{domain.hostname}</h2>
                  {domain.is_primary ? <Badge variant="teal">Primary Domain</Badge> : null}
                </div>
                <StatusBadge status={domain.status} />
              </div>

              <SslStatusCard
                domain={domain}
                isVerifying={verifyingId === domain.id}
                onVerify={() => void handleVerify(domain.id)}
                canVerify={canManage}
              />

              <DnsInstructionsPanel domain={domain} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
