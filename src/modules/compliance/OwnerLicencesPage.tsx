import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, FileBadge, Pencil, PlusCircle } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  getPharmacyComplianceBundle,
  savePharmacyLicense,
  type PharmacyComplianceBundle,
} from "@/services/complianceService";
import { evaluateExpiryStatus } from "@/lib/complianceExpiry";
import type { LicenseStatus, PharmacyLicense } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { ComplianceDisclaimerBanner } from "@/modules/compliance/ComplianceDisclaimerBanner";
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

export function OwnerLicencesPage() {
  const { activePharmacyId, memberships } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<PharmacyComplianceBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PharmacyLicense | null>(null);
  const [licenseType, setLicenseType] = useState("");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [issuingAuthority, setIssuingAuthority] = useState("");
  const [stateVal, setStateVal] = useState("");
  const [holderName, setHolderName] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatus>("active");
  const [renewalRef, setRenewalRef] = useState("");
  const [supportingDocId, setSupportingDocId] = useState<string>("none");
  const [notes, setNotes] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [submitForReview, setSubmitForReview] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const loadData = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getPharmacyComplianceBundle(targetPharmacyId);
      setBundle(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pharmacy licences.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openModal = (lic?: PharmacyLicense) => {
    if (lic) {
      setEditing(lic);
      setLicenseType(lic.license_type);
      setLicenseNumber(lic.license_number);
      setIssuingAuthority(lic.issuing_authority);
      setStateVal(lic.state ?? bundle?.pharmacy.state ?? "");
      setHolderName(lic.holder_name);
      setValidFrom(lic.valid_from ?? "");
      setValidUntil(lic.valid_until ?? "");
      setLicenseStatus(lic.license_status);
      setRenewalRef(lic.renewal_reference ?? "");
      setSupportingDocId(lic.supporting_document_id ?? "none");
      setNotes(lic.notes ?? "");
      setIsPublic(lic.is_public);
    } else {
      setEditing(null);
      setLicenseType("");
      setLicenseNumber("");
      setIssuingAuthority("");
      setStateVal(bundle?.pharmacy.state ?? "");
      setHolderName(bundle?.pharmacy.owner_name ?? "");
      setValidFrom("");
      setValidUntil("");
      setLicenseStatus("active");
      setRenewalRef("");
      setSupportingDocId("none");
      setNotes("");
      setIsPublic(false);
    }
    setSubmitForReview(false);
    setDialogOpen(true);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!targetPharmacyId) return;
    setIsSaving(true);
    try {
      await savePharmacyLicense(
        targetPharmacyId,
        {
          license_type: licenseType,
          license_number: licenseNumber,
          issuing_authority: issuingAuthority,
          state: stateVal,
          holder_name: holderName,
          valid_from: validFrom,
          valid_until: validUntil,
          license_status: licenseStatus,
          renewal_reference: renewalRef,
          supporting_document_id: supportingDocId === "none" ? null : supportingDocId,
          notes,
          is_public: isPublic,
        },
        editing?.id,
        submitForReview
      );
      toast.success(
        submitForReview
          ? "Licence saved and submitted for platform review."
          : "Drug licence draft saved."
      );
      setDialogOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save drug licence.");
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (!targetPharmacyId || !bundle) {
    return (
      <div className="space-y-6">
        <PageHeader title="Drug Licence Details" description="Manage applicable pharmacy licences and renewals." />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadData()} />
        ) : (
          <EmptyState icon={FileBadge} title="No pharmacy selected" description="Select a pharmacy first." />
        )}
      </div>
    );
  }

  const expiryAlerts = bundle.licenses
    .map((lic) => ({ lic, eval: evaluateExpiryStatus(lic.valid_until, lic.license_status) }))
    .filter((item) => item.eval.state !== "valid");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Drug Licence Management"
        description={`Track applicable state licences, expiry dates, renewals, and public disclosure consent for ${bundle.pharmacy.pharmacy_name}.`}
        actions={
          <Button variant="teal" onClick={() => openModal()}>
            <PlusCircle className="h-4 w-4" />
            Add Licence
          </Button>
        }
      />

      <ComplianceDisclaimerBanner showTemplateNote />

      {expiryAlerts.length > 0 ? (
        <Card className="border-amber-200 bg-amber-50/50">
          <CardContent className="flex items-start gap-3 p-4 text-xs text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">
                Expiry &amp; Renewal Attention ({expiryAlerts.length} licence
                {expiryAlerts.length > 1 ? "s" : ""})
              </p>
              <ul className="mt-1 list-disc pl-4 space-y-0.5">
                {expiryAlerts.map(({ lic, eval: ev }) => (
                  <li key={lic.id}>
                    <strong>{lic.license_type}</strong> ({lic.license_number}): {ev.label}
                  </li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {bundle.licenses.length === 0 ? (
        <EmptyState
          icon={FileBadge}
          title="No drug licences recorded yet"
          description="Add applicable drug licence records and attach private supporting scans via Document Upload."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Licence Type &amp; Number</TableHead>
                  <TableHead>Authority &amp; State</TableHead>
                  <TableHead>Validity / Expiry</TableHead>
                  <TableHead>Verification</TableHead>
                  <TableHead>Public Opt-In</TableHead>
                  <TableHead className="text-right">Edit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bundle.licenses.map((lic) => {
                  const ev = evaluateExpiryStatus(lic.valid_until, lic.license_status);
                  return (
                    <TableRow key={lic.id}>
                      <TableCell>
                        <div className="font-medium text-navy-900">{lic.license_type}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {lic.license_number}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        <div>{lic.issuing_authority}</div>
                        <div>{lic.state || "—"}</div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={
                            ev.state === "expired"
                              ? "failed"
                              : ev.state === "expiring_soon" || ev.state === "renewal_pending"
                                ? "pending"
                                : "active"
                          }
                        />
                        <p className="mt-1 text-[11px] text-muted-foreground">{ev.label}</p>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <StatusBadge status={lic.verification_status} />
                          <StatusBadge status={lic.publication_status} />
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={lic.is_public ? "teal" : "secondary"}>
                          {lic.is_public ? "Public Eligible" : "Private Only"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="icon" variant="ghost" onClick={() => openModal(lic)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Drug Licence" : "Add Drug Licence"}</DialogTitle>
            <DialogDescription>
              Licences remain private by default until public display is enabled and approved by review.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="lic-type">Licence Category / Type *</Label>
                <Input
                  id="lic-type"
                  value={licenseType}
                  onChange={(e) => setLicenseType(e.target.value)}
                  placeholder="e.g., Retail Drug Licence (Form 20/21)"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lic-number">Licence Number *</Label>
                <Input
                  id="lic-number"
                  value={licenseNumber}
                  onChange={(e) => setLicenseNumber(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lic-auth">Issuing Authority *</Label>
                <Input
                  id="lic-auth"
                  value={issuingAuthority}
                  onChange={(e) => setIssuingAuthority(e.target.value)}
                  placeholder="State FDA / Drugs Control Dept"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lic-state">Applicable State *</Label>
                <Input
                  id="lic-state"
                  value={stateVal}
                  onChange={(e) => setStateVal(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="lic-holder">Licence Holder Name *</Label>
                <Input
                  id="lic-holder"
                  value={holderName}
                  onChange={(e) => setHolderName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lic-from">Issue Date</Label>
                <Input
                  id="lic-from"
                  type="date"
                  value={validFrom}
                  onChange={(e) => setValidFrom(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lic-until">Expiry Date</Label>
                <Input
                  id="lic-until"
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lic-status">Licence Operational Status</Label>
                <Select
                  value={licenseStatus}
                  onValueChange={(v) => setLicenseStatus(v as LicenseStatus)}
                >
                  <SelectTrigger id="lic-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="expiring_soon">Expiring Soon</SelectItem>
                    <SelectItem value="renewal_pending">Renewal Pending</SelectItem>
                    <SelectItem value="expired">Expired</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lic-renewal">Renewal Reference (Optional)</Label>
                <Input
                  id="lic-renewal"
                  value={renewalRef}
                  onChange={(e) => setRenewalRef(e.target.value)}
                  placeholder="Challan / application ID"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="lic-doc">Supporting Private Document</Label>
                <Select value={supportingDocId} onValueChange={setSupportingDocId}>
                  <SelectTrigger id="lic-doc">
                    <SelectValue placeholder="Optional supporting document" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No document linked</SelectItem>
                    {bundle.documents.map((doc) => (
                      <SelectItem key={doc.id} value={doc.id}>
                        {doc.file_name} ({doc.category})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="lic-notes">Internal Notes</Label>
                <Input
                  id="lic-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md border p-3">
              <div>
                <p className="text-xs font-medium">Permit Public Website Disclosure</p>
                <p className="text-[11px] text-muted-foreground">
                  Displays sanitized licence number &amp; authority only after review approval (never document scans).
                </p>
              </div>
              <Switch checked={isPublic} onCheckedChange={setIsPublic} />
            </div>

            <div className="flex items-center justify-between rounded-md border p-3">
              <Label htmlFor="lic-submit-review" className="text-xs">
                Submit for Master Compliance Review now
              </Label>
              <Switch
                id="lic-submit-review"
                checked={submitForReview}
                onCheckedChange={setSubmitForReview}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="teal" disabled={isSaving}>
                {isSaving ? "Saving..." : "Save Licence"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
