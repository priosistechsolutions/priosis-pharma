import React, { useCallback, useEffect, useState } from "react";
import { Archive, Pencil, PlusCircle, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  deactivatePharmacist,
  getPharmacyComplianceBundle,
  savePharmacist,
  type PharmacyComplianceBundle,
} from "@/services/complianceService";
import type { Pharmacist, PharmacistRegistrationStatus } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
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

export function OwnerPharmacistsPage() {
  const { activePharmacyId, memberships } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<PharmacyComplianceBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Pharmacist | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState<Pharmacist | null>(null);

  const [fullName, setFullName] = useState("");
  const [regNumber, setRegNumber] = useState("");
  const [council, setCouncil] = useState("");
  const [qualification, setQualification] = useState("");
  const [roleTitle, setRoleTitle] = useState("Registered Pharmacist");
  const [isInCharge, setIsInCharge] = useState(false);
  const [privateEmail, setPrivateEmail] = useState("");
  const [privatePhone, setPrivatePhone] = useState("");
  const [regDate, setRegDate] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [regStatus, setRegStatus] = useState<PharmacistRegistrationStatus>("active");
  const [supportingDocId, setSupportingDocId] = useState("none");
  const [isPublic, setIsPublic] = useState(false);
  const [submitReview, setSubmitReview] = useState(false);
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
      setError(err instanceof Error ? err.message : "Failed to load pharmacists.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openModal = (ph?: Pharmacist) => {
    if (ph) {
      setEditing(ph);
      setFullName(ph.full_name);
      setRegNumber(ph.registration_number);
      setCouncil(ph.registration_council);
      setQualification(ph.qualification ?? "");
      setRoleTitle(ph.role_title);
      setIsInCharge(ph.is_in_charge);
      setPrivateEmail(ph.private_email ?? "");
      setPrivatePhone(ph.private_phone ?? "");
      setRegDate(ph.registration_date ?? "");
      setValidUntil(ph.valid_until ?? "");
      setRegStatus(ph.registration_status);
      setSupportingDocId(ph.supporting_document_id ?? "none");
      setIsPublic(ph.is_public);
    } else {
      setEditing(null);
      setFullName("");
      setRegNumber("");
      setCouncil("");
      setQualification("");
      setRoleTitle("Registered Pharmacist");
      setIsInCharge(false);
      setPrivateEmail("");
      setPrivatePhone("");
      setRegDate("");
      setValidUntil("");
      setRegStatus("active");
      setSupportingDocId("none");
      setIsPublic(false);
    }
    setSubmitReview(false);
    setDialogOpen(true);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!targetPharmacyId) return;
    setIsSaving(true);
    try {
      await savePharmacist(
        targetPharmacyId,
        {
          full_name: fullName,
          registration_number: regNumber,
          registration_council: council,
          qualification,
          role_title: roleTitle,
          is_in_charge: isInCharge,
          private_email: privateEmail,
          private_phone: privatePhone,
          registration_date: regDate,
          valid_until: validUntil,
          registration_status: regStatus,
          supporting_document_id: supportingDocId === "none" ? null : supportingDocId,
          is_public: isPublic,
        },
        editing?.id,
        submitReview
      );
      toast.success("Pharmacist record saved.");
      setDialogOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save pharmacist record.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeactivate = async () => {
    if (!confirmDeactivate || !targetPharmacyId) return;
    const target = confirmDeactivate;
    setConfirmDeactivate(null);
    try {
      await deactivatePharmacist(target.id, targetPharmacyId);
      toast.success(`${target.full_name} deactivated and removed from public display.`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to deactivate pharmacist.");
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (!targetPharmacyId || !bundle) {
    return (
      <div className="space-y-6">
        <PageHeader title="Pharmacist Details" description="Manage registered pharmacist credentials." />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadData()} />
        ) : (
          <EmptyState icon={UserCheck} title="No pharmacy selected" description="Select a pharmacy first." />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Registered Pharmacists"
        description="Private personal contact fields stay RLS-protected and are never included in public views."
        actions={
          <Button variant="teal" onClick={() => openModal()}>
            <PlusCircle className="h-4 w-4" />
            Add Pharmacist
          </Button>
        }
      />

      <ComplianceDisclaimerBanner />

      {bundle.pharmacists.length === 0 ? (
        <EmptyState
          icon={UserCheck}
          title="No registered pharmacists recorded"
          description="Add supervising pharmacist credentials. Public visibility is off by default."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pharmacist</TableHead>
                  <TableHead>Registration &amp; Council</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Disclosure Permission</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bundle.pharmacists.map((ph) => (
                  <TableRow key={ph.id}>
                    <TableCell>
                      <div className="flex items-center gap-2 font-medium text-navy-900">
                        <span>{ph.full_name}</span>
                        {ph.is_in_charge ? <Badge variant="teal">In-Charge</Badge> : null}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {ph.qualification || ph.role_title}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <div className="font-mono text-navy-900">{ph.registration_number}</div>
                      <div>{ph.registration_council}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <StatusBadge status={ph.registration_status} />
                        <StatusBadge status={ph.verification_status} />
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={ph.is_public ? "teal" : "secondary"}>
                        {ph.is_public ? "Public Consent Enabled" : "Private Only"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button size="icon" variant="ghost" onClick={() => openModal(ph)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => setConfirmDeactivate(ph)}
                        >
                          <Archive className="h-4 w-4 text-amber-700" />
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

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Pharmacist" : "Add Registered Pharmacist"}</DialogTitle>
            <DialogDescription>
              Personal phone/email are never exposed publicly even when disclosure consent is enabled.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ph-name">Full Name *</Label>
                <Input id="ph-name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ph-reg">Registration Number *</Label>
                <Input id="ph-reg" value={regNumber} onChange={(e) => setRegNumber(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ph-council">Registration Authority / Council *</Label>
                <Input
                  id="ph-council"
                  value={council}
                  onChange={(e) => setCouncil(e.target.value)}
                  placeholder="State Pharmacy Council"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ph-qual">Qualification</Label>
                <Input
                  id="ph-qual"
                  value={qualification}
                  onChange={(e) => setQualification(e.target.value)}
                  placeholder="B.Pharm / D.Pharm"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ph-role">Role Title</Label>
                <Input id="ph-role" value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ph-status">Registration Status</Label>
                <Select
                  value={regStatus}
                  onValueChange={(v) => setRegStatus(v as PharmacistRegistrationStatus)}
                >
                  <SelectTrigger id="ph-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="expiring_soon">Expiring Soon</SelectItem>
                    <SelectItem value="expired">Expired</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ph-reg-date">Registration Date</Label>
                <Input id="ph-reg-date" type="date" value={regDate} onChange={(e) => setRegDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ph-valid-until">Registration Valid Until</Label>
                <Input id="ph-valid-until" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ph-email">Private Email (Internal Only)</Label>
                <Input id="ph-email" type="email" value={privateEmail} onChange={(e) => setPrivateEmail(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ph-phone">Private Phone (Internal Only)</Label>
                <Input id="ph-phone" value={privatePhone} onChange={(e) => setPrivatePhone(e.target.value)} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="ph-doc">Supporting Private Document</Label>
                <Select value={supportingDocId} onValueChange={setSupportingDocId}>
                  <SelectTrigger id="ph-doc">
                    <SelectValue placeholder="Optional certificate scan" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No document linked</SelectItem>
                    {bundle.documents.map((doc) => (
                      <SelectItem key={doc.id} value={doc.id}>
                        {doc.file_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md border p-3">
              <Label htmlFor="ph-in-charge" className="text-xs">
                Pharmacist In-Charge
              </Label>
              <Switch id="ph-in-charge" checked={isInCharge} onCheckedChange={setIsInCharge} />
            </div>

            <div className="flex items-center justify-between rounded-md border p-3">
              <div>
                <p className="text-xs font-medium">Public Website Disclosure Consent</p>
                <p className="text-[11px] text-muted-foreground">
                  Off by default. When enabled and approved, shows only name, reg number, council, and role.
                </p>
              </div>
              <Switch checked={isPublic} onCheckedChange={setIsPublic} />
            </div>

            <div className="flex items-center justify-between rounded-md border p-3">
              <Label htmlFor="ph-submit-review" className="text-xs">
                Submit for Compliance Review
              </Label>
              <Switch id="ph-submit-review" checked={submitReview} onCheckedChange={setSubmitReview} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="teal" disabled={isSaving}>
                {isSaving ? "Saving..." : "Save Pharmacist"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(confirmDeactivate)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeactivate(null);
        }}
        title="Deactivate Pharmacist Record?"
        description={`Deactivating ${confirmDeactivate?.full_name ?? ""} archives the record and immediately removes it from public website disclosures.`}
        confirmLabel="Deactivate"
        destructive
        onConfirm={() => void handleDeactivate()}
      />
    </div>
  );
}
