import React, { useCallback, useEffect, useState } from "react";
import { PackageCheck, PlusCircle } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  getPharmacyComplianceBundle,
  saveStockUpdate,
  type PharmacyComplianceBundle,
} from "@/services/complianceService";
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
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function OwnerStockPage() {
  const { activePharmacyId, memberships, userId } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<PharmacyComplianceBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [summary, setSummary] = useState("");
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
      setError(err instanceof Error ? err.message : "Failed to load stock disclosures.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!targetPharmacyId) return;
    setIsSaving(true);
    try {
      await saveStockUpdate(
        targetPharmacyId,
        {
          reporting_period_start: startDate,
          reporting_period_end: endDate,
          summary,
          items: [],
          is_public: isPublic,
        },
        userId,
        submitReview
      );
      toast.success("Stock disclosure update recorded.");
      setDialogOpen(false);
      setSummary("");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to record stock update.");
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (!targetPharmacyId || !bundle) {
    return (
      <div className="space-y-6">
        <PageHeader title="Stock Disclosure" description="Record periodic stock disclosures." />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadData()} />
        ) : (
          <EmptyState icon={PackageCheck} title="No pharmacy selected" description="Select a pharmacy first." />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Periodic Stock Disclosure Log"
        description="Maintain timestamped stock disclosure attestations. Records stay private unless explicitly approved."
        actions={
          <Button variant="teal" onClick={() => setDialogOpen(true)}>
            <PlusCircle className="h-4 w-4" />
            Record Stock Disclosure
          </Button>
        }
      />

      <ComplianceDisclaimerBanner />

      {bundle.stockUpdates.length === 0 ? (
        <EmptyState
          icon={PackageCheck}
          title="No stock disclosures recorded yet"
          description="Submit weekly or periodic stock disclosure logs for compliance review."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reporting Period</TableHead>
                  <TableHead>Summary</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Visibility</TableHead>
                  <TableHead>Submitted</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bundle.stockUpdates.map((su) => (
                  <TableRow key={su.id}>
                    <TableCell className="font-mono text-xs">
                      {su.reporting_period_start} → {su.reporting_period_end}
                    </TableCell>
                    <TableCell className="text-sm">{su.summary || "—"}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge status={su.verification_status} />
                        <StatusBadge status={su.publication_status} />
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={su.is_public ? "teal" : "secondary"}>
                        {su.is_public ? "Public Eligible" : "Private Only"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(su.submitted_at ?? su.created_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Stock Disclosure Update</DialogTitle>
            <DialogDescription>
              Internal stock records remain strictly private unless approved for public disclosure.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="su-start">Period Start *</Label>
                <Input id="su-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="su-end">Period End *</Label>
                <Input id="su-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="su-summary">Disclosure Summary *</Label>
              <Input
                id="su-summary"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Weekly essential medicines stock review submitted"
                required
              />
            </div>
            <div className="flex items-center justify-between rounded-md border p-3">
              <Label htmlFor="su-public" className="text-xs">
                Permit Public Website Summary (requires review)
              </Label>
              <Switch id="su-public" checked={isPublic} onCheckedChange={setIsPublic} />
            </div>
            <div className="flex items-center justify-between rounded-md border p-3">
              <Label htmlFor="su-review" className="text-xs">
                Submit for Review
              </Label>
              <Switch id="su-review" checked={submitReview} onCheckedChange={setSubmitReview} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="teal" disabled={isSaving}>
                {isSaving ? "Saving..." : "Record Update"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
