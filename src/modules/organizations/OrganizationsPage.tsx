import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Building2, PlusCircle, Power } from "lucide-react";
import { toast } from "sonner";
import {
  createOrganization,
  listOrganizations,
  setOrganizationActive,
} from "@/services/organizationService";
import type { Organization } from "@/types/database";
import { formatDateTime, formatSlug } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function OrganizationsPage() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [city, setCity] = useState("");
  const [district, setDistrict] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingToggleOrg, setPendingToggleOrg] = useState<Organization | null>(null);

  const loadOrganizations = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const rows = await listOrganizations();
      setOrganizations(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load organizations.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrganizations();
  }, [loadOrganizations]);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsSubmitting(true);
    try {
      await createOrganization({
        name,
        slug,
        city,
        district,
        state,
        postal_code: postalCode,
        contact_email: contactEmail,
      });
      toast.success(`Organization "${name}" created.`);
      setCreateOpen(false);
      setName("");
      setSlug("");
      setSlugEdited(false);
      setCity("");
      setDistrict("");
      setState("");
      setPostalCode("");
      setContactEmail("");
      await loadOrganizations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to create organization.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!pendingToggleOrg) return;
    const org = pendingToggleOrg;
    setPendingToggleOrg(null);
    try {
      await setOrganizationActive(org.id, !org.is_active);
      toast.success(org.is_active ? `${org.name} deactivated.` : `${org.name} activated.`);
      await loadOrganizations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to change organization status.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organizations & Branch Groups"
        description="Manage multi-branch retail chains and hospital groups that house multiple pharmacy branches."
        actions={
          <Dialog open={createOpen} onOpenChange={setCreateOpen}>
            <DialogTrigger asChild>
              <Button variant="teal">
                <PlusCircle className="h-4 w-4" />
                Add Organization
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Create Organization</DialogTitle>
                <DialogDescription>
                  Organizations group multiple retail or hospital pharmacy branches under scoped
                  organization admins.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={(e) => void handleCreate(e)} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="org-name">Organization Name *</Label>
                  <Input
                    id="org-name"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (!slugEdited) setSlug(formatSlug(e.target.value));
                    }}
                    placeholder="Apex Health Group"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="org-slug">Slug *</Label>
                  <Input
                    id="org-slug"
                    value={slug}
                    onChange={(e) => {
                      setSlugEdited(true);
                      setSlug(e.target.value.toLowerCase());
                    }}
                    placeholder="apex-health-group"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="org-email">Contact Email</Label>
                  <Input
                    id="org-email"
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="admin@apexhealth.in"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="org-city">City</Label>
                    <Input id="org-city" value={city} onChange={(e) => setCity(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="org-district">District</Label>
                    <Input
                      id="org-district"
                      value={district}
                      onChange={(e) => setDistrict(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="org-state">State</Label>
                    <Input id="org-state" value={state} onChange={(e) => setState(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="org-pin">PIN Code</Label>
                    <Input
                      id="org-pin"
                      maxLength={6}
                      value={postalCode}
                      onChange={(e) => setPostalCode(e.target.value)}
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="teal" disabled={isSubmitting}>
                    {isSubmitting ? "Creating..." : "Create Organization"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />

      {error ? <ErrorState message={error} onRetry={() => void loadOrganizations()} /> : null}

      {isLoading ? (
        <DashboardLoadingSkeleton />
      ) : organizations.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No organizations created yet"
          description="Create an organization to manage multiple pharmacy branches under one umbrella."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Organization</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead>Contact</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {organizations.map((org) => (
                  <TableRow key={org.id}>
                    <TableCell>
                      <Link
                        to={`/admin/organizations/${org.id}`}
                        className="font-medium text-navy-900 hover:text-teal-600 hover:underline"
                      >
                        {org.name}
                      </Link>
                      <div className="font-mono text-xs text-muted-foreground">/{org.slug}</div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {[org.city, org.district, org.state].filter(Boolean).join(", ") || "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {org.contact_email || "—"}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={org.is_active ? "active" : "inactive"} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(org.created_at)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button asChild size="sm" variant="outline">
                          <Link to={`/admin/organizations/${org.id}`}>Manage Branches</Link>
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={
                            org.is_active ? `Deactivate ${org.name}` : `Activate ${org.name}`
                          }
                          onClick={() => setPendingToggleOrg(org)}
                        >
                          <Power className="h-4 w-4" />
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
        open={Boolean(pendingToggleOrg)}
        onOpenChange={(open) => {
          if (!open) setPendingToggleOrg(null);
        }}
        title={pendingToggleOrg?.is_active ? "Deactivate Organization?" : "Activate Organization?"}
        description={`Confirm status update for ${pendingToggleOrg?.name ?? "organization"}.`}
        confirmLabel={pendingToggleOrg?.is_active ? "Deactivate" : "Activate"}
        destructive={Boolean(pendingToggleOrg?.is_active)}
        onConfirm={() => void handleConfirmToggle()}
      />
    </div>
  );
}
