import React, { useCallback, useEffect, useState } from "react";
import { UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  inviteOrAssignMember,
  listPharmacyMembers,
  updateMemberViaEdgeFunction,
  type PharmacyMemberWithProfile,
} from "@/services/memberService";
import { formatRoleLabel } from "@/lib/rbac";
import type { AppRole } from "@/types/database";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/common/StatusBadge";
import { EmptyState, ErrorState } from "@/components/common/States";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function PharmacyMembersCard({
  pharmacyId,
  organizationId,
  canManageMembers,
}: {
  pharmacyId: string;
  organizationId: string | null;
  canManageMembers: boolean;
}) {
  const { profile } = useAuth();
  const [members, setMembers] = useState<PharmacyMemberWithProfile[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<"pharmacy_admin" | "pharmacy_staff">(
    profile?.role === "pharmacy_admin" ? "pharmacy_staff" : "pharmacy_admin"
  );
  const [isPrimaryOwner, setIsPrimaryOwner] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const canAssignAdmin =
    profile?.role === "super_admin" || profile?.role === "organization_admin";

  const loadMembers = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const rows = await listPharmacyMembers(pharmacyId);
      setMembers(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pharmacy members.");
    } finally {
      setIsLoading(false);
    }
  }, [pharmacyId]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const handleInviteSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsSubmitting(true);
    try {
      const assignedRole: AppRole = canAssignAdmin ? role : "pharmacy_staff";
      const result = await inviteOrAssignMember({
        email,
        fullName,
        role: assignedRole,
        organizationId,
        pharmacyId,
        isPrimaryOwner: assignedRole === "pharmacy_admin" ? isPrimaryOwner : false,
      });
      toast.success(
        result.invitedNewUser
          ? `Invitation sent to ${result.email} as ${formatRoleLabel(assignedRole)}.`
          : `${result.email} assigned to pharmacy.`
      );
      setEmail("");
      setFullName("");
      setIsPrimaryOwner(false);
      setDialogOpen(false);
      await loadMembers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to assign member.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleMember = async (member: PharmacyMemberWithProfile) => {
    try {
      await updateMemberViaEdgeFunction({
        memberId: member.id,
        pharmacyId,
        role: member.role,
        isActive: !member.is_active,
      });
      toast.success(member.is_active ? "Member access paused." : "Member access restored.");
      await loadMembers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update member status.");
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <div>
          <CardTitle>Owner &amp; Staff Assignments</CardTitle>
          <CardDescription>
            Authorized pharmacy owners and staff managed via server-verified Edge Function.
          </CardDescription>
        </div>

        {canManageMembers ? (
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button variant="teal" size="sm">
                <UserPlus className="h-4 w-4" />
                Invite / Assign Member
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Invite or Assign Pharmacy Member</DialogTitle>
                <DialogDescription>
                  Server-side authorization verifies your role and organization scope before
                  provisioning access.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={(e) => void handleInviteSubmit(e)} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="member-fullname">Full Name *</Label>
                  <Input
                    id="member-fullname"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Priya Nair"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="member-email">Work Email *</Label>
                  <Input
                    id="member-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="priya@citypharmacy.in"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="member-role">Pharmacy Role</Label>
                  <Select
                    value={canAssignAdmin ? role : "pharmacy_staff"}
                    onValueChange={(v) => setRole(v as "pharmacy_admin" | "pharmacy_staff")}
                    disabled={!canAssignAdmin}
                  >
                    <SelectTrigger id="member-role">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {canAssignAdmin ? (
                        <SelectItem value="pharmacy_admin">Pharmacy Admin (Owner)</SelectItem>
                      ) : null}
                      <SelectItem value="pharmacy_staff">Pharmacy Staff</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {canAssignAdmin && role === "pharmacy_admin" ? (
                  <div className="flex items-center justify-between rounded-md border p-3">
                    <Label htmlFor="primary-owner" className="text-xs">
                      Mark as Primary Pharmacy Owner
                    </Label>
                    <Switch
                      id="primary-owner"
                      checked={isPrimaryOwner}
                      onCheckedChange={setIsPrimaryOwner}
                    />
                  </div>
                ) : null}

                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="teal" disabled={isSubmitting}>
                    {isSubmitting ? "Assigning..." : "Send Invite / Assign"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </CardHeader>

      <CardContent>
        {error ? <ErrorState message={error} onRetry={() => void loadMembers()} /> : null}
        {!isLoading && members.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No owner or staff assigned yet"
            description="Assign a pharmacy owner (pharmacy_admin) or staff member to grant dashboard access."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Member</TableHead>
                <TableHead>Pharmacy Role</TableHead>
                <TableHead>Status</TableHead>
                {canManageMembers ? <TableHead className="text-right">Action</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((member) => (
                <TableRow key={member.id}>
                  <TableCell>
                    <div className="font-medium text-navy-900">
                      {member.profile?.full_name || member.profile?.email || member.user_id}
                    </div>
                    <div className="text-xs text-muted-foreground">{member.profile?.email}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{formatRoleLabel(member.role)}</Badge>
                      {member.is_primary_owner ? <Badge variant="teal">Primary Owner</Badge> : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={member.is_active ? "active" : "inactive"} />
                  </TableCell>
                  {canManageMembers ? (
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleToggleMember(member)}
                      >
                        {member.is_active ? "Deactivate" : "Activate"}
                      </Button>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
