import React, { useCallback, useEffect, useState } from "react";
import { Power, Search, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import {
  inviteOrAssignMember,
  listPlatformUsers,
  updateMemberViaEdgeFunction,
} from "@/services/memberService";
import { listOrganizations } from "@/services/organizationService";
import { listPharmacies } from "@/services/pharmacyService";
import { formatRoleLabel } from "@/lib/rbac";
import { formatDateTime } from "@/utils/formatting";
import type { AppRole, Organization, Pharmacy, Profile } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function UsersRolesPage() {
  const [users, setUsers] = useState<Profile[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [pharmacies, setPharmacies] = useState<Pharmacy[]>([]);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<AppRole | "all">("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<AppRole>("pharmacy_admin");
  const [orgId, setOrgId] = useState<string>("none");
  const [pharmacyId, setPharmacyId] = useState<string>("none");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingUserToggle, setPendingUserToggle] = useState<Profile | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [userRows, orgRows, pharmResult] = await Promise.all([
        listPlatformUsers(search, roleFilter),
        listOrganizations(),
        listPharmacies({ pageSize: 100 }),
      ]);
      setUsers(userRows);
      setOrganizations(orgRows);
      setPharmacies(pharmResult.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load user directory.");
    } finally {
      setIsLoading(false);
    }
  }, [search, roleFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsSubmitting(true);
    try {
      await inviteOrAssignMember({
        email,
        fullName,
        role,
        organizationId: orgId === "none" ? null : orgId,
        pharmacyId: pharmacyId === "none" ? null : pharmacyId,
        isPrimaryOwner: role === "pharmacy_admin",
      });
      toast.success(`User ${email} invited / assigned as ${formatRoleLabel(role)}.`);
      setInviteOpen(false);
      setEmail("");
      setFullName("");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to invite user.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!pendingUserToggle) return;
    const target = pendingUserToggle;
    setPendingUserToggle(null);
    try {
      await updateMemberViaEdgeFunction({
        userId: target.id,
        profileActive: !target.is_active,
      });
      toast.success(target.is_active ? "Account deactivated." : "Account activated.");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update user status.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users & Role Governance"
        description="Provision platform, organization, and pharmacy accounts via server-verified invitation workflows."
        actions={
          <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
            <DialogTrigger asChild>
              <Button variant="teal">
                <UserPlus className="h-4 w-4" />
                Invite User
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Invite User via Edge Function</DialogTitle>
                <DialogDescription>
                  Roles and tenant assignments are persisted exclusively on the backend and never
                  accept unverified browser role overrides.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={(e) => void handleInvite(e)} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="invite-name">Full Name *</Label>
                  <Input
                    id="invite-name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="invite-email">Email *</Label>
                  <Input
                    id="invite-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="invite-role">Role *</Label>
                  <Select value={role} onValueChange={(v) => setRole(v as AppRole)}>
                    <SelectTrigger id="invite-role">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="super_admin">Master Super Admin</SelectItem>
                      <SelectItem value="organization_admin">Organization Admin</SelectItem>
                      <SelectItem value="pharmacy_admin">Pharmacy Admin</SelectItem>
                      <SelectItem value="pharmacy_staff">Pharmacy Staff</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="invite-org">Organization (Optional)</Label>
                  <Select value={orgId} onValueChange={setOrgId}>
                    <SelectTrigger id="invite-org">
                      <SelectValue placeholder="Select organization" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No Organization</SelectItem>
                      {organizations.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {role === "pharmacy_admin" || role === "pharmacy_staff" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="invite-pharmacy">Assign Pharmacy</Label>
                    <Select value={pharmacyId} onValueChange={setPharmacyId}>
                      <SelectTrigger id="invite-pharmacy">
                        <SelectValue placeholder="Select pharmacy" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Assign later</SelectItem>
                        {pharmacies.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.pharmacy_name} ({p.pharmacy_code})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="teal" disabled={isSubmitting}>
                    {isSubmitting ? "Sending..." : "Send Invitation"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-3">
          <div className="relative sm:col-span-2">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Search users by name or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select value={roleFilter} onValueChange={(v) => setRoleFilter(v as AppRole | "all")}>
            <SelectTrigger aria-label="Filter by role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Roles</SelectItem>
              <SelectItem value="super_admin">Master Super Admin</SelectItem>
              <SelectItem value="organization_admin">Organization Admin</SelectItem>
              <SelectItem value="pharmacy_admin">Pharmacy Admin</SelectItem>
              <SelectItem value="pharmacy_staff">Pharmacy Staff</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {error ? <ErrorState message={error} onRetry={() => void loadData()} /> : null}

      {isLoading ? (
        <DashboardLoadingSkeleton />
      ) : users.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No users found"
          description="Invite organization admins, pharmacy owners, or staff to grant scoped platform access."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Authoritative Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell>
                      <div className="font-medium text-navy-900">{u.full_name || "Unnamed User"}</div>
                      <div className="text-xs text-muted-foreground">{u.email}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{formatRoleLabel(u.role)}</Badge>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={u.is_active ? "active" : "inactive"} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(u.created_at)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={u.is_active ? `Deactivate ${u.email}` : `Activate ${u.email}`}
                        onClick={() => setPendingUserToggle(u)}
                      >
                        <Power className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(pendingUserToggle)}
        onOpenChange={(open) => {
          if (!open) setPendingUserToggle(null);
        }}
        title={pendingUserToggle?.is_active ? "Deactivate User Account?" : "Activate User Account?"}
        description={`Confirm access change for ${pendingUserToggle?.email ?? "user"}.`}
        confirmLabel={pendingUserToggle?.is_active ? "Deactivate" : "Activate"}
        destructive={Boolean(pendingUserToggle?.is_active)}
        onConfirm={() => void handleConfirmToggle()}
      />
    </div>
  );
}
