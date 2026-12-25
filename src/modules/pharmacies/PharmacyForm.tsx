import React, { useState } from "react";
import type { Organization, Pharmacy, PharmacyType, WebsiteStatus, AccountStatus } from "@/types/database";
import type { PharmacyFormInput } from "@/services/pharmacyService";
import { formatSlug } from "@/utils/formatting";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

interface PharmacyFormProps {
  mode: "create" | "edit";
  initialData?: Pharmacy | null;
  organizations: Organization[];
  lockedOrganizationId?: string | null;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (values: PharmacyFormInput) => Promise<void>;
  onCancel: () => void;
}

export function PharmacyForm({
  mode,
  initialData,
  organizations,
  lockedOrganizationId,
  isSubmitting,
  errorMessage,
  onSubmit,
  onCancel,
}: PharmacyFormProps) {
  const lockedOrg = lockedOrganizationId
    ? organizations.find((o) => o.id === lockedOrganizationId) ?? null
    : null;

  const [pharmacyName, setPharmacyName] = useState(initialData?.pharmacy_name ?? "");
  const [slug, setSlug] = useState(initialData?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(mode === "edit");
  const [pharmacyType, setPharmacyType] = useState<PharmacyType>(
    initialData?.pharmacy_type ?? "retail"
  );
  const [organizationId, setOrganizationId] = useState<string>(
    lockedOrganizationId ?? initialData?.organization_id ?? "none"
  );
  const [organizationName, setOrganizationName] = useState(
    lockedOrg?.name ?? initialData?.organization_name ?? ""
  );
  const [ownerName, setOwnerName] = useState(initialData?.owner_name ?? "");
  const [email, setEmail] = useState(initialData?.email ?? "");
  const [phone, setPhone] = useState(initialData?.phone ?? "");
  const [publicEmail, setPublicEmail] = useState(initialData?.public_email ?? "");
  const [publicPhone, setPublicPhone] = useState(initialData?.public_phone ?? "");
  const [addressLine1, setAddressLine1] = useState(initialData?.address_line1 ?? "");
  const [addressLine2, setAddressLine2] = useState(initialData?.address_line2 ?? "");
  const [city, setCity] = useState(initialData?.city ?? "");
  const [district, setDistrict] = useState(initialData?.district ?? "");
  const [state, setState] = useState(initialData?.state ?? "");
  const [postalCode, setPostalCode] = useState(initialData?.postal_code ?? "");
  const [websiteStatus, setWebsiteStatus] = useState<WebsiteStatus>(
    initialData?.website_status ?? "draft"
  );
  const [accountStatus, setAccountStatus] = useState<AccountStatus>(
    initialData?.account_status ?? "active"
  );
  const [isMainBranch, setIsMainBranch] = useState(initialData?.is_main_branch ?? false);
  const [requirePublishApproval, setRequirePublishApproval] = useState(
    initialData?.require_publish_approval ?? false
  );
  const [ptrPtcEnabled, setPtrPtcEnabled] = useState(
    initialData?.pharmacy_type === "hospital"
      ? Boolean(initialData.compliance_module_config?.ptrPtcEnabled)
      : false
  );

  const handleNameChange = (value: string) => {
    setPharmacyName(value);
    if (!slugTouched) {
      setSlug(formatSlug(value));
    }
  };

  const handleOrgChange = (value: string) => {
    setOrganizationId(value);
    if (value !== "none") {
      const selected = organizations.find((o) => o.id === value);
      if (selected) {
        setOrganizationName(selected.name);
      }
    }
  };

  const handleTypeChange = (value: PharmacyType) => {
    setPharmacyType(value);
    if (value === "retail") {
      setPtrPtcEnabled(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    await onSubmit({
      pharmacy_name: pharmacyName,
      pharmacy_type: pharmacyType,
      organization_id: organizationId === "none" ? null : organizationId,
      organization_name: organizationName,
      owner_name: ownerName,
      email,
      phone,
      public_email: publicEmail,
      public_phone: publicPhone,
      address_line1: addressLine1,
      address_line2: addressLine2,
      city,
      district,
      state,
      postal_code: postalCode,
      country: "India",
      slug,
      website_status: websiteStatus,
      account_status: accountStatus,
      is_main_branch: organizationId !== "none" ? isMainBranch : false,
      require_publish_approval: requirePublishApproval,
      ptr_ptc_enabled: pharmacyType === "hospital" ? ptrPtcEnabled : false,
    });
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
      {errorMessage ? (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {errorMessage}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Identity &amp; Pharmacy Classification</CardTitle>
          <CardDescription>
            Unique pharmacy code (PRX-XXXXXXXX) is generated automatically on save.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="pharmacy-name">Pharmacy Name *</Label>
            <Input
              id="pharmacy-name"
              value={pharmacyName}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="City Care Pharmacy"
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pharmacy-type">Pharmacy Type *</Label>
            <Select value={pharmacyType} onValueChange={(v) => handleTypeChange(v as PharmacyType)}>
              <SelectTrigger id="pharmacy-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="retail">Retail Pharmacy</SelectItem>
                <SelectItem value="hospital">Hospital Pharmacy</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="pharmacy-slug">Unique URL Slug *</Label>
            <Input
              id="pharmacy-slug"
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value.toLowerCase());
              }}
              placeholder="city-care-pharmacy"
              required
            />
            <p className="text-xs text-muted-foreground">
              Lowercase letters, numbers, and hyphens only.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="organization-select">Parent Organization</Label>
            <Select
              value={organizationId}
              onValueChange={handleOrgChange}
              disabled={Boolean(lockedOrganizationId)}
            >
              <SelectTrigger id="organization-select">
                <SelectValue placeholder="Standalone / Select Organization" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Standalone Pharmacy (No Parent Org)</SelectItem>
                {organizations.map((org) => (
                  <SelectItem key={org.id} value={org.id}>
                    {org.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="organization-name">Organization / Legal Entity Name *</Label>
            <Input
              id="organization-name"
              value={organizationName}
              onChange={(e) => setOrganizationName(e.target.value)}
              placeholder="City Healthcare Pvt Ltd"
              required
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Owner &amp; Contact Information</CardTitle>
          <CardDescription>
            Primary contact details are stored securely; public storefront details are optional.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="owner-name">Owner / Primary Contact Name *</Label>
            <Input
              id="owner-name"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="Dr. Rajesh Sharma"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="primary-email">Account Email *</Label>
            <Input
              id="primary-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="owner@citypharmacy.in"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="primary-phone">Account Phone *</Label>
            <Input
              id="primary-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="public-email">Public Storefront Email (Optional)</Label>
            <Input
              id="public-email"
              type="email"
              value={publicEmail}
              onChange={(e) => setPublicEmail(e.target.value)}
              placeholder="care@citypharmacy.in"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="public-phone">Public Storefront Phone (Optional)</Label>
            <Input
              id="public-phone"
              value={publicPhone}
              onChange={(e) => setPublicPhone(e.target.value)}
              placeholder="+91 22 4000 1234"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Premises Address</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="address-line1">Address Line 1 *</Label>
            <Input
              id="address-line1"
              value={addressLine1}
              onChange={(e) => setAddressLine1(e.target.value)}
              placeholder="Shop 14, Ground Floor, Health Plaza"
              required
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="address-line2">Address Line 2 (Optional)</Label>
            <Input
              id="address-line2"
              value={addressLine2}
              onChange={(e) => setAddressLine2(e.target.value)}
              placeholder="Near Civil Hospital Main Gate"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="city">City *</Label>
            <Input id="city" value={city} onChange={(e) => setCity(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="district">District *</Label>
            <Input
              id="district"
              value={district}
              onChange={(e) => setDistrict(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="state">State *</Label>
            <Input id="state" value={state} onChange={(e) => setState(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="postal-code">PIN Code *</Label>
            <Input
              id="postal-code"
              value={postalCode}
              onChange={(e) => setPostalCode(e.target.value)}
              placeholder="400001"
              maxLength={6}
              required
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Status &amp; Module Configuration</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="account-status">Account Status</Label>
              <Select
                value={accountStatus}
                onValueChange={(v) => setAccountStatus(v as AccountStatus)}
              >
                <SelectTrigger id="account-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="website-status">Website Status</Label>
              <Select
                value={websiteStatus}
                onValueChange={(v) => setWebsiteStatus(v as WebsiteStatus)}
              >
                <SelectTrigger id="website-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-md border border-border p-4">
            <div>
              <p className="text-sm font-medium text-navy-900">Require Master Admin Publish Approval</p>
              <p className="text-xs text-muted-foreground">
                Require administrator approval before pharmacy owner website drafts go public.
              </p>
            </div>
            <Switch checked={requirePublishApproval} onCheckedChange={setRequirePublishApproval} />
          </div>

          {organizationId !== "none" ? (
            <div className="flex items-center justify-between rounded-md border border-border p-4">
              <div>
                <p className="text-sm font-medium text-navy-900">Primary Organization Branch</p>
                <p className="text-xs text-muted-foreground">
                  Mark this pharmacy as the headquarters/main branch for the selected organization.
                </p>
              </div>
              <Switch checked={isMainBranch} onCheckedChange={setIsMainBranch} />
            </div>
          ) : null}

          {pharmacyType === "hospital" ? (
            <div className="flex items-center justify-between rounded-md border border-teal-200 bg-teal-50/40 p-4">
              <div>
                <p className="text-sm font-medium text-navy-900">
                  Hospital PTR / PTC Disclosure Module
                </p>
                <p className="text-xs text-muted-foreground">
                  Enable Price to Retailer (PTR) and Price to Consumer (PTC) compliance disclosures
                  for this hospital pharmacy.
                </p>
              </div>
              <Switch checked={ptrPtcEnabled} onCheckedChange={setPtrPtcEnabled} />
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Retail pharmacies do not receive hospital-specific PTR/PTC disclosure requirements.
            </p>
          )}
        </CardContent>
      </Card>

      <div className="flex items-center justify-end gap-3">
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" variant="teal" disabled={isSubmitting}>
          {isSubmitting
            ? mode === "create"
              ? "Creating Pharmacy..."
              : "Saving Changes..."
            : mode === "create"
              ? "Create Pharmacy"
              : "Save Pharmacy"}
        </Button>
      </div>
    </form>
  );
}
