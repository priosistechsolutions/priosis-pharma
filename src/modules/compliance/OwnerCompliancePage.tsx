import React, { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, PlusCircle } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  getPharmacyComplianceBundle,
  saveComplianceRecord,
  type PharmacyComplianceBundle,
} from "@/services/complianceService";
import type { ComplianceCategory, ComplianceRecordStatus } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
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

export function OwnerCompliancePage() {
  const { activePharmacyId, memberships, userId } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<PharmacyComplianceBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [category, setCategory] = useState<ComplianceCategory>("state_specific");
  const [title, setTitle] = useState("");
  const [jurisdiction, setJurisdiction] = useState("");
  const [status, setStatus] = useState<ComplianceRecordStatus>("pending");
  const [defId, setDefId] = useState("none");
  const [docId, setDocId] = useState("none");
  const [reminderAt, setReminderAt] = useState("");
  const [notes, setNotes] = useState("");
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
      setError(err instanceof Error ? err.message : "Failed to load compliance records.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!bundle) return;
    setIsSaving(true);
    try {
      await saveComplianceRecord(
        bundle.pharmacy,
        {
          category,
          record_type: category,
          title,
          jurisdiction: jurisdiction || bundle.pharmacy.state,
          status,
          requirement_definition_id: defId === "none" ? null : defId,
          supporting_document_id: docId === "none" ? null : docId,
          next_reminder_at: reminderAt ? new Date(reminderAt).toISOString() : undefined,
          payload: notes ? { summaryNotes: notes } : {},
          is_public: isPublic,
        },
        userId,
        undefined,
        submitReview
      );
      toast.success("Compliance record saved.");
      setDialogOpen(false);
      setTitle("");
      setNotes("");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save compliance record.");
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (!targetPharmacyId || !bundle) {
    return (
      <div className="space-y-6">
        <PageHeader title="Compliance Records" description="Manage structured compliance attestations." />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadData()} />
        ) : (
          <EmptyState icon={ClipboardCheck} title="No pharmacy selected" description="Select a pharmacy first." />
        )}
      </div>
    );
  }

  const isHospital = bundle.pharmacy.pharmacy_type === "hospital";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Compliance Records"
        description={`Configurable compliance records for ${bundle.pharmacy.pharmacy_name} (${bundle.pharmacy.state}).`}
        actions={
          <Button variant="teal" onClick={() => setDialogOpen(true)}>
            <PlusCircle className="h-4 w-4" />
            Add Compliance Record
          </Button>
        }
      />

      <ComplianceDisclaimerBanner showTemplateNote />

      {bundle.complianceRecords.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="No compliance records added yet"
          description="Create compliance records from configurable state and pharmacy-type templates."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title &amp; Category</TableHead>
                  <TableHead>Jurisdiction</TableHead>
                  <TableHead>Record Status</TableHead>
                  <TableHead>Review &amp; Visibility</TableHead>
                  <TableHead>Updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bundle.complianceRecords.map((rec) => (
                  <TableRow key={rec.id}>
                    <TableCell>
                      <div className="font-medium text-navy-900">{rec.title}</div>
                      <div className="text-xs text-muted-foreground capitalize">
                        {rec.category.replace(/_/g, " ")}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {rec.jurisdiction || bundle.pharmacy.state}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={rec.status} />
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge status={rec.verification_status} />
                        <StatusBadge status={rec.publication_status} />
                        <Badge variant={rec.is_public ? "teal" : "secondary"}>
                          {rec.is_public ? "Public" : "Private"}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(rec.updated_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Compliance Record</DialogTitle>
            <DialogDescription>
              Records remain private by default until approved for disclosure.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="cr-template">Configurable Requirement Template</Label>
              <Select
                value={defId}
                onValueChange={(v) => {
                  setDefId(v);
                  const found = bundle.definitions.find((d) => d.id === v);
                  if (found) {
                    setCategory(found.category);
                    if (!title) setTitle(found.title);
                  }
                }}
              >
                <SelectTrigger id="cr-template">
                  <SelectValue placeholder="Optional template" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Custom Record</SelectItem>
                  {bundle.definitions.map((def) => (
                    <SelectItem key={def.id} value={def.id}>
                      {def.title} ({def.state_scope})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cr-cat">Category</Label>
              <Select value={category} onValueChange={(v) => setCategory(v as ComplianceCategory)}>
                <SelectTrigger id="cr-cat">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="licence_info">Licence Information</SelectItem>
                  <SelectItem value="pharmacist_info">Pharmacist Information</SelectItem>
                  <SelectItem value="display_info">Required Display Information</SelectItem>
                  <SelectItem value="documentation">Pharmacy Documentation</SelectItem>
                  <SelectItem value="stock_disclosure">Stock Disclosure</SelectItem>
                  {isHospital ? (
                    <SelectItem value="hospital_pricing">Hospital Pricing Disclosure</SelectItem>
                  ) : null}
                  <SelectItem value="state_specific">State-Specific Requirement</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cr-title">Title *</Label>
              <Input id="cr-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cr-jur">Jurisdiction / State</Label>
                <Input
                  id="cr-jur"
                  value={jurisdiction}
                  onChange={(e) => setJurisdiction(e.target.value)}
                  placeholder={bundle.pharmacy.state}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cr-status">Completion Status</Label>
                <Select
                  value={status}
                  onValueChange={(v) => setStatus(v as ComplianceRecordStatus)}
                >
                  <SelectTrigger id="cr-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="complete">Complete</SelectItem>
                    <SelectItem value="attention_required">Attention Required</SelectItem>
                    <SelectItem value="expired">Expired</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cr-reminder">Next Update Reminder (Optional)</Label>
              <Input
                id="cr-reminder"
                type="date"
                value={reminderAt}
                onChange={(e) => setReminderAt(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cr-doc">Supporting Private Document</Label>
              <Select value={docId} onValueChange={setDocId}>
                <SelectTrigger id="cr-doc">
                  <SelectValue placeholder="Optional document" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {bundle.documents.map((doc) => (
                    <SelectItem key={doc.id} value={doc.id}>
                      {doc.file_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cr-notes">Record Notes</Label>
              <Input id="cr-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <div className="flex items-center justify-between rounded-md border p-3">
              <Label htmlFor="cr-public" className="text-xs">
                Allow Public Website Disclosure (requires approval)
              </Label>
              <Switch id="cr-public" checked={isPublic} onCheckedChange={setIsPublic} />
            </div>

            <div className="flex items-center justify-between rounded-md border p-3">
              <Label htmlFor="cr-review" className="text-xs">
                Submit for Compliance Review
              </Label>
              <Switch id="cr-review" checked={submitReview} onCheckedChange={setSubmitReview} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="teal" disabled={isSaving}>
                {isSaving ? "Saving..." : "Save Record"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
