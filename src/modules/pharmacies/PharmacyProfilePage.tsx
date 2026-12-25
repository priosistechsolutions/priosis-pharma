import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { getPharmacyById, updatePharmacySelfProfile } from "@/services/pharmacyService";
import { canManagePharmacy } from "@/lib/rbac";
import type { Pharmacy } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PharmacyMembersCard } from "@/modules/pharmacies/PharmacyMembersCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function PharmacyProfilePage() {
  const { activePharmacyId, memberships, profile } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [pharmacy, setPharmacy] = useState<Pharmacy | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [pharmacyName, setPharmacyName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [phone, setPhone] = useState("");
  const [publicEmail, setPublicEmail] = useState("");
  const [publicPhone, setPublicPhone] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [city, setCity] = useState("");
  const [district, setDistrict] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");

  const loadPharmacy = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getPharmacyById(targetPharmacyId);
      setPharmacy(data);
      setPharmacyName(data.pharmacy_name);
      setOwnerName(data.owner_name);
      setPhone(data.phone);
      setPublicEmail(data.public_email ?? "");
      setPublicPhone(data.public_phone ?? "");
      setAddressLine1(data.address_line1);
      setAddressLine2(data.address_line2 ?? "");
      setCity(data.city);
      setDistrict(data.district);
      setState(data.state);
      setPostalCode(data.postal_code);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pharmacy profile.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadPharmacy();
  }, [loadPharmacy]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId || !pharmacy) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Pharmacy Profile"
          description="Manage business contact details and team assignments."
        />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadPharmacy()} />
        ) : (
          <EmptyState
            title="No pharmacy selected"
            description="Select or get assigned to a pharmacy to manage its profile."
          />
        )}
      </div>
    );
  }

  const canManage = canManagePharmacy(profile, memberships, pharmacy.id, pharmacy.organization_id);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage) return;
    setIsSaving(true);
    try {
      const updated = await updatePharmacySelfProfile(pharmacy.id, {
        pharmacy_name: pharmacyName,
        owner_name: ownerName,
        phone,
        public_email: publicEmail,
        public_phone: publicPhone,
        address_line1: addressLine1,
        address_line2: addressLine2,
        city,
        district,
        state,
        postal_code: postalCode,
      });
      setPharmacy(updated);
      toast.success("Pharmacy profile saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save pharmacy profile.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pharmacy Profile & Team"
        description={`Code: ${pharmacy.pharmacy_code} • Slug: /${pharmacy.slug}`}
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge status={pharmacy.account_status} />
            <StatusBadge status={pharmacy.website_status} />
          </div>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Business &amp; Premises Details</CardTitle>
          <CardDescription>
            {canManage
              ? "Update authorized business contact details. Governance fields like type and account status remain admin-managed."
              : "Read-only view for staff members."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSave(e)} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="owner-pharm-name">Pharmacy Name</Label>
              <Input
                id="owner-pharm-name"
                value={pharmacyName}
                onChange={(e) => setPharmacyName(e.target.value)}
                disabled={!canManage}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner-contact-name">Owner Name</Label>
              <Input
                id="owner-contact-name"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                disabled={!canManage}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner-phone">Primary Phone</Label>
              <Input
                id="owner-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                disabled={!canManage}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner-pub-email">Public Storefront Email</Label>
              <Input
                id="owner-pub-email"
                type="email"
                value={publicEmail}
                onChange={(e) => setPublicEmail(e.target.value)}
                disabled={!canManage}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner-pub-phone">Public Storefront Phone</Label>
              <Input
                id="owner-pub-phone"
                value={publicPhone}
                onChange={(e) => setPublicPhone(e.target.value)}
                disabled={!canManage}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="owner-addr1">Address Line 1</Label>
              <Input
                id="owner-addr1"
                value={addressLine1}
                onChange={(e) => setAddressLine1(e.target.value)}
                disabled={!canManage}
                required
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="owner-addr2">Address Line 2</Label>
              <Input
                id="owner-addr2"
                value={addressLine2}
                onChange={(e) => setAddressLine2(e.target.value)}
                disabled={!canManage}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner-city">City</Label>
              <Input
                id="owner-city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                disabled={!canManage}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner-district">District</Label>
              <Input
                id="owner-district"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                disabled={!canManage}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner-state">State</Label>
              <Input
                id="owner-state"
                value={state}
                onChange={(e) => setState(e.target.value)}
                disabled={!canManage}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner-pin">PIN Code</Label>
              <Input
                id="owner-pin"
                maxLength={6}
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                disabled={!canManage}
                required
              />
            </div>
            {canManage ? (
              <div className="sm:col-span-2 flex justify-end pt-2">
                <Button type="submit" variant="teal" disabled={isSaving}>
                  {isSaving ? "Saving..." : "Save Profile Changes"}
                </Button>
              </div>
            ) : null}
          </form>
        </CardContent>
      </Card>

      <PharmacyMembersCard
        pharmacyId={pharmacy.id}
        organizationId={pharmacy.organization_id}
        canManageMembers={canManage}
      />
    </div>
  );
}
