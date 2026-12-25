import React, { useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { updateOwnProfile } from "@/services/memberService";
import { formatRoleLabel } from "@/lib/rbac";
import { PageHeader } from "@/components/common/StatCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function AccountSettingsPage() {
  const { profile, userId, refreshAuth } = useAuth();
  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!userId) return;
    setIsSaving(true);
    try {
      await updateOwnProfile(userId, { full_name: fullName, phone });
      await refreshAuth();
      toast.success("Account settings updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update account settings.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Account Settings"
        description="Update your personal profile details. Role and organization scopes remain locked to server governance."
      />

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Personal Profile</CardTitle>
          <CardDescription>
            Role:{" "}
            {profile ? <Badge variant="teal">{formatRoleLabel(profile.role)}</Badge> : "Unknown"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="acct-email">Email</Label>
              <Input id="acct-email" value={profile?.email ?? ""} disabled />
            </div>
            <div className="space-y-2">
              <Label htmlFor="acct-name">Full Name</Label>
              <Input
                id="acct-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="acct-phone">Phone</Label>
              <Input
                id="acct-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
              />
            </div>
            <Button type="submit" variant="teal" disabled={isSaving}>
              {isSaving ? "Saving..." : "Save Account Settings"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
