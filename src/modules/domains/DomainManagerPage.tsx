import { canRemoveCustomDomain, getDomainOwnershipLabel } from "@/lib/domainLifecycle";
import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  CheckCircle2,
  Clock,
  Eye,
  Globe,
  Lock,
  PlusCircle,
  Power,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  activateDomain,
  deactivateDomain,
  listDomains,
  removeDomain,
  requestOrAddDomain,
  verifyDomainOwnershipAndSsl,
  type DomainWithPharmacy,
} from "@/services/domainService";
import { listPharmacies } from "@/services/pharmacyService";
import type { DomainStatus, Pharmacy, SslStatus, WwwRedirectMode } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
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
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function DomainManagerPage() {
  const [domains, setDomains] = useState<DomainWithPharmacy[]>([]);
  const [pharmacies, setPharmacies] = useState<Pharmacy[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<DomainStatus | "all">("all");
  const [sslFilter, setSslFilter] = useState<SslStatus | "all">("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [verifyingDomainId, setVerifyingDomainId] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [newPharmacyId, setNewPharmacyId] = useState("");
  const [newHostname, setNewHostname] = useState("");
  const [newRedirectMode, setNewRedirectMode] = useState<WwwRedirectMode>("none");
  const [newIsPrimary, setNewIsPrimary] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [confirmAction, setConfirmAction] = useState<{
    mode: "activate" | "deactivate" | "remove";
    domain: DomainWithPharmacy;
  } | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [domainRows, pharmResult] = await Promise.all([
        listDomains({ search, status: statusFilter, sslStatus: sslFilter }),
        listPharmacies({ pageSize: 100 }),
      ]);
      setDomains(domainRows);
      setPharmacies(pharmResult.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load domains.");
    } finally {
      setIsLoading(false);
    }
  }, [search, statusFilter, sslFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAddDomain = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsSubmitting(true);
    try {
      const res = await requestOrAddDomain({
        pharmacyId: newPharmacyId,
        hostname: newHostname,
        isPrimary: newIsPrimary,
        wwwRedirectMode: newRedirectMode,
      });
      toast.success(
        res.vercelConfigured
          ? `${res.domain.hostname} added and queued on Vercel for DNS verification.`
          : `${res.domain.hostname} added with DNS instructions (Vercel credentials not yet configured).`
      );
      setAddOpen(false);
      setNewHostname("");
      setNewIsPrimary(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to add domain.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerify = async (domain: DomainWithPharmacy) => {
    setVerifyingDomainId(domain.id);
    try {
      const res = await verifyDomainOwnershipAndSsl(domain.id);
      if (res.domain.vercel_verified) {
        toast.success(`${res.domain.hostname} verified cleanly.`);
      } else {
        toast.warning(res.domain.last_error || "Verification still pending DNS/provider checks.");
      }
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verification check failed.");
    } finally {
      setVerifyingDomainId(null);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    const { mode, domain } = confirmAction;

    if (mode === "remove" && !canRemoveCustomDomain(domain)) {
      setConfirmAction(null);
      toast.error("This domain is protected from custom domain removal.");
      return;
    }
    setConfirmAction(null);

    try {
      if (mode === "activate") {
        await activateDomain(domain.id);
        toast.success(`${domain.hostname} is now active.`);
      } else if (mode === "deactivate") {
        await deactivateDomain(domain.id);
        toast.success(`${domain.hostname} deactivated.`);
      } else {
        await removeDomain(domain.id);
        toast.success(`${domain.hostname} removed safely.`);
      }
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Domain operation failed.");
    }
  };

  const activeCount = domains.filter((d) => d.status === "active").length;
  const pendingCount = domains.filter((d) => ["pending_dns", "verifying"].includes(d.status)).length;
  const sslActiveCount = domains.filter((d) => d.ssl_status === "active").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Custom Domain & SSL Manager"
        description="Associate custom domains to pharmacies, inspect server DNS checks, and manage Vercel SSL routing."
        actions={
          <Dialog open={addOpen} onOpenChange={setAddOpen}>
            <DialogTrigger asChild>
              <Button variant="teal">
                <PlusCircle className="h-4 w-4" />
                Add Custom Domain
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Associate Custom Domain</DialogTitle>
                <DialogDescription>
                  Enter a unique domain hostname (e.g., medicalstore1.in). Domains remain inactive
                  until real DNS and Vercel verification pass.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={(e) => void handleAddDomain(e)} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="domain-pharmacy">Target Pharmacy *</Label>
                  <Select value={newPharmacyId} onValueChange={setNewPharmacyId} required>
                    <SelectTrigger id="domain-pharmacy">
                      <SelectValue placeholder="Select pharmacy" />
                    </SelectTrigger>
                    <SelectContent>
                      {pharmacies.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.pharmacy_name} ({p.pharmacy_code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="domain-hostname">Custom Hostname *</Label>
                  <Input
                    id="domain-hostname"
                    value={newHostname}
                    onChange={(e) => setNewHostname(e.target.value.toLowerCase())}
                    placeholder="medicalstore1.in"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="www-mode">WWW Handling</Label>
                  <Select
                    value={newRedirectMode}
                    onValueChange={(v) => setNewRedirectMode(v as WwwRedirectMode)}
                  >
                    <SelectTrigger id="www-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Exact Hostname Only</SelectItem>
                      <SelectItem value="redirect_to_apex">Redirect WWW to Apex</SelectItem>
                      <SelectItem value="redirect_to_www">Redirect Apex to WWW</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center justify-between rounded-md border p-3">
                  <Label htmlFor="set-primary-on-add" className="text-xs">
                    Designate as Primary Domain
                  </Label>
                  <Switch
                    id="set-primary-on-add"
                    checked={newIsPrimary}
                    onCheckedChange={setNewIsPrimary}
                  />
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="teal" disabled={isSubmitting || !newPharmacyId}>
                    {isSubmitting ? "Adding..." : "Add Domain"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Mapped Domains" value={domains.length} icon={Globe} accent="navy" />
        <StatCard title="Active Domains" value={activeCount} icon={CheckCircle2} accent="teal" />
        <StatCard title="Pending Verification" value={pendingCount} icon={Clock} accent="amber" />
        <StatCard title="SSL Active" value={sslActiveCount} icon={Lock} accent="teal" />
      </div>

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-4">
          <div className="relative sm:col-span-2">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Search domains"
              className="pl-9"
              placeholder="Search hostname (e.g., medicalstore1.in)..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as DomainStatus | "all")}
          >
            <SelectTrigger aria-label="Filter by domain status">
              <SelectValue placeholder="Domain Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="pending_dns">Pending DNS</SelectItem>
              <SelectItem value="verifying">Verifying</SelectItem>
              <SelectItem value="verified">Verified</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
            </SelectContent>
          </Select>
          <Select value={sslFilter} onValueChange={(v) => setSslFilter(v as SslStatus | "all")}>
            <SelectTrigger aria-label="Filter by SSL status">
              <SelectValue placeholder="SSL Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All SSL Statuses</SelectItem>
              <SelectItem value="not_configured">Not Configured</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="provisioning">Provisioning</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {error ? <ErrorState message={error} onRetry={() => void loadData()} /> : null}

      {isLoading ? (
        <DashboardLoadingSkeleton />
      ) : domains.length === 0 ? (
        <EmptyState
          icon={Globe}
          title="No custom domains mapped"
          description="Associate a custom pharmacy domain to generate DNS records and verify ownership."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Hostname &amp; Pharmacy</TableHead>
                  <TableHead>Domain Status</TableHead>
                  <TableHead>SSL / HTTPS</TableHead>
                  <TableHead>Last Checked</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {domains.map((domain) => (
                  <TableRow key={domain.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Link
                          to={`/admin/domains/${domain.id}`}
                          className="font-mono font-medium text-navy-900 hover:text-teal-600 hover:underline"
                        >
                          {domain.hostname}
                        </Link>
                        {domain.is_primary ? <Badge variant="teal">Primary</Badge> : null}
                        <Badge variant="outline">
                          {getDomainOwnershipLabel(domain)}
                        </Badge>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {domain.pharmacy?.pharmacy_name ?? domain.pharmacy_id}
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={domain.status} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={domain.ssl_status} />
                        {domain.https_available ? (
                          <Badge variant="success">HTTPS</Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(domain.last_checked_at)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        <Button asChild size="icon" variant="ghost" aria-label={`Inspect ${domain.hostname}`}>
                          <Link to={`/admin/domains/${domain.id}`}>
                            <Eye className="h-4 w-4" />
                          </Link>
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Verify ${domain.hostname}`}
                          disabled={verifyingDomainId === domain.id}
                          onClick={() => void handleVerify(domain)}
                        >
                          <RefreshCw
                            className={`h-4 w-4 ${verifyingDomainId === domain.id ? "animate-spin" : ""}`}
                          />
                        </Button>
                        {domain.status === "active" ? (
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Deactivate ${domain.hostname}`}
                            onClick={() => setConfirmAction({ mode: "deactivate", domain })}
                          >
                            <Power className="h-4 w-4 text-amber-700" />
                          </Button>
                        ) : domain.vercel_verified ? (
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Activate ${domain.hostname}`}
                            onClick={() => setConfirmAction({ mode: "activate", domain })}
                          >
                            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                          </Button>
                        ) : null}
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Remove ${domain.hostname}`}
                          disabled={!canRemoveCustomDomain(domain)}
                          title={
                            canRemoveCustomDomain(domain)
                              ? "Remove custom domain"
                              : "Protected domain"
                          }
                          onClick={() => setConfirmAction({ mode: "remove", domain })}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(confirmAction)}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        title={
          confirmAction?.mode === "activate"
            ? "Activate Custom Domain?"
            : confirmAction?.mode === "deactivate"
              ? "Deactivate Custom Domain?"
              : "Remove Custom Domain?"
        }
        description={
          confirmAction?.mode === "activate"
            ? `Routing traffic for ${confirmAction.domain.hostname} will serve the pharmacy's published website.`
            : confirmAction?.mode === "deactivate"
              ? `Deactivating ${confirmAction?.domain.hostname} stops tenant routing immediately.`
              : `Removing ${confirmAction?.domain.hostname} detaches it from Vercel and archives the domain while preserving verification history.`
        }
        confirmLabel={
          confirmAction?.mode === "activate"
            ? "Activate"
            : confirmAction?.mode === "deactivate"
              ? "Deactivate"
              : "Remove Domain"
        }
        destructive={confirmAction?.mode === "remove" || confirmAction?.mode === "deactivate"}
        onConfirm={() => void handleConfirmAction()}
      />
    </div>
  );
}
