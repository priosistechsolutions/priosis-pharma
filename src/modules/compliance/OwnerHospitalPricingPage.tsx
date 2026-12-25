import React, { useCallback, useEffect, useState } from "react";
import { IndianRupee, PlusCircle } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  getPharmacyComplianceBundle,
  saveHospitalPriceRecord,
  type PharmacyComplianceBundle,
} from "@/services/complianceService";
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

export function OwnerHospitalPricingPage() {
  const { activePharmacyId, memberships, userId } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<PharmacyComplianceBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [itemName, setItemName] = useState("");
  const [genericName, setGenericName] = useState("");
  const [packSize, setPackSize] = useState("");
  const [manufacturer, setManufacturer] = useState("");
  const [ptrAmount, setPtrAmount] = useState("");
  const [ptcAmount, setPtcAmount] = useState("");
  const [mrpAmount, setMrpAmount] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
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
      setError(err instanceof Error ? err.message : "Failed to load hospital pricing records.");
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
      await saveHospitalPriceRecord(
        bundle.pharmacy,
        {
          item_name: itemName,
          generic_name: genericName,
          pack_size: packSize,
          manufacturer,
          ptr_amount: ptrAmount ? Number(ptrAmount) : null,
          ptc_amount: ptcAmount ? Number(ptcAmount) : null,
          mrp_amount: mrpAmount ? Number(mrpAmount) : null,
          effective_date: effectiveDate,
          is_public: isPublic,
        },
        userId,
        undefined,
        submitReview
      );
      toast.success("Hospital PTR/PTC disclosure record saved.");
      setDialogOpen(false);
      setItemName("");
      setGenericName("");
      setPtrAmount("");
      setPtcAmount("");
      setMrpAmount("");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save hospital pricing record.");
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (!targetPharmacyId || !bundle) {
    return (
      <div className="space-y-6">
        <PageHeader title="Hospital PTR / PTC Disclosure" description="Hospital pharmacy pricing disclosures." />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadData()} />
        ) : (
          <EmptyState icon={IndianRupee} title="No hospital pharmacy selected" description="Select a hospital pharmacy." />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Hospital Pricing Disclosure (PTR / PTC)"
        description="Restricted exclusively to Hospital Pharmacies. Record applicable PTR, PTC, and MRP values."
        actions={
          <Button variant="teal" onClick={() => setDialogOpen(true)}>
            <PlusCircle className="h-4 w-4" />
            Add PTR / PTC Record
          </Button>
        }
      />

      <ComplianceDisclaimerBanner showTemplateNote />

      {bundle.hospitalPrices.length === 0 ? (
        <EmptyState
          icon={IndianRupee}
          title="No hospital PTR/PTC records added yet"
          description="Record Price to Retailer (PTR) and Price to Consumer (PTC) items where legally applicable."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Medicine / Item</TableHead>
                  <TableHead>PTR (INR)</TableHead>
                  <TableHead>PTC (INR)</TableHead>
                  <TableHead>MRP (INR)</TableHead>
                  <TableHead>Effective Date</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bundle.hospitalPrices.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <div className="font-medium text-navy-900">{row.item_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {[row.generic_name, row.pack_size, row.manufacturer].filter(Boolean).join(" • ") || "—"}
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">{row.ptr_amount ?? "—"}</TableCell>
                    <TableCell className="tabular-nums">{row.ptc_amount ?? "—"}</TableCell>
                    <TableCell className="tabular-nums">{row.mrp_amount ?? "—"}</TableCell>
                    <TableCell className="text-xs">{row.effective_date}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge status={row.verification_status} />
                        <StatusBadge status={row.publication_status} />
                        <Badge variant={row.is_public ? "teal" : "secondary"}>
                          {row.is_public ? "Public" : "Private"}
                        </Badge>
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
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Hospital PTR / PTC Record</DialogTitle>
            <DialogDescription>
              Values are stored per hospital pharmacy and require approval before public display.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="hp-item">Item / Medicine Name *</Label>
              <Input id="hp-item" value={itemName} onChange={(e) => setItemName(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="hp-generic">Generic Name</Label>
                <Input id="hp-generic" value={genericName} onChange={(e) => setGenericName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hp-pack">Pack Size</Label>
                <Input id="hp-pack" value={packSize} onChange={(e) => setPackSize(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hp-ptr">PTR Amount (INR)</Label>
                <Input id="hp-ptr" type="number" step="0.01" min="0" value={ptrAmount} onChange={(e) => setPtrAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hp-ptc">PTC Amount (INR)</Label>
                <Input id="hp-ptc" type="number" step="0.01" min="0" value={ptcAmount} onChange={(e) => setPtcAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hp-mrp">MRP Amount (INR)</Label>
                <Input id="hp-mrp" type="number" step="0.01" min="0" value={mrpAmount} onChange={(e) => setMrpAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hp-date">Effective Date *</Label>
                <Input id="hp-date" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} required />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hp-mfg">Manufacturer</Label>
              <Input id="hp-mfg" value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} />
            </div>
            <div className="flex items-center justify-between rounded-md border p-3">
              <Label htmlFor="hp-public" className="text-xs">
                Allow Public Hospital Website Display (after approval)
              </Label>
              <Switch id="hp-public" checked={isPublic} onCheckedChange={setIsPublic} />
            </div>
            <div className="flex items-center justify-between rounded-md border p-3">
              <Label htmlFor="hp-review" className="text-xs">
                Submit for Review
              </Label>
              <Switch id="hp-review" checked={submitReview} onCheckedChange={setSubmitReview} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="teal" disabled={isSaving}>
                {isSaving ? "Saving..." : "Save Price Record"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
