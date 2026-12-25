import React, { useCallback, useEffect, useState } from "react";
import { ExternalLink, FileText, Lock, Upload } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  getSignedComplianceDocumentUrl,
  listPharmacyDocuments,
  uploadComplianceDocument,
} from "@/services/documentService";
import type { DocumentRecord } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function OwnerDocumentsPage() {
  const { activePharmacyId, memberships, userId } = useAuth();
  const activeMembership =
    memberships.find((m) => m.pharmacy_id === activePharmacyId) ?? memberships[0];
  const targetPharmacyId = activeMembership?.pharmacy_id ?? null;
  const isHospital = activeMembership?.pharmacy?.pharmacy_type === "hospital";

  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [category, setCategory] =
    useState<Exclude<DocumentRecord["category"], "brand_asset">>("drug_licence");
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDocs = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const rows = await listPharmacyDocuments(targetPharmacyId);
      setDocuments(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load private documents.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !targetPharmacyId) return;

    setIsUploading(true);
    try {
      await uploadComplianceDocument({
        pharmacyId: targetPharmacyId,
        category,
        file,
        uploadedByUserId: userId,
      });
      toast.success("Document uploaded securely to private compliance vault.");
      await loadDocs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Document upload failed.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleOpenSignedUrl = async (doc: DocumentRecord) => {
    try {
      const signedUrl = await getSignedComplianceDocumentUrl(doc, 60);
      window.open(signedUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to generate signed URL.");
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId) {
    return (
      <div className="space-y-6">
        <PageHeader title="Private Document Vault" description="Upload compliance supporting documents." />
        <EmptyState icon={FileText} title="No pharmacy selected" description="Select a pharmacy first." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Private Compliance Document Vault"
        description="Files are stored strictly in private Supabase Storage (compliance-documents) and accessed via short-lived signed URLs."
        actions={
          <Badge variant="teal" className="gap-1">
            <Lock className="h-3.5 w-3.5" />
            Private Storage Only
          </Badge>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Upload Supporting Compliance Document</CardTitle>
          <CardDescription>
            Accepted: PDF, PNG, JPG, WEBP up to 10 MB. Files are never exposed through public routes.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          <div className="w-64 space-y-1.5">
            <Label htmlFor="doc-category">Document Category</Label>
            <Select
              value={category}
              onValueChange={(v) =>
                setCategory(v as Exclude<DocumentRecord["category"], "brand_asset">)
              }
            >
              <SelectTrigger id="doc-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="drug_licence">Drug Licence Scan</SelectItem>
                <SelectItem value="pharmacist_registration">Pharmacist Registration</SelectItem>
                <SelectItem value="compliance_evidence">Compliance Evidence</SelectItem>
                <SelectItem value="renewal_document">Renewal Application / Receipt</SelectItem>
                <SelectItem value="stock_sheet">Stock Disclosure Sheet</SelectItem>
                {isHospital ? (
                  <SelectItem value="hospital_ptr_ptc">Hospital PTR / PTC Sheet</SelectItem>
                ) : null}
                <SelectItem value="other">Other Authorized Document</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md bg-teal-600 px-4 text-sm font-medium text-white shadow-sm hover:bg-teal-500">
            <Upload className="h-4 w-4" />
            <span>{isUploading ? "Uploading..." : "Upload Private File"}</span>
            <input
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(e) => void handleFileUpload(e)}
              disabled={isUploading}
            />
          </label>
        </CardContent>
      </Card>

      {error ? <ErrorState message={error} onRetry={() => void loadDocs()} /> : null}

      {documents.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No compliance documents uploaded yet"
          description="Upload drug licence copies, pharmacist certificates, or renewal receipts securely."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>File Name</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Review Status</TableHead>
                  <TableHead>Uploaded</TableHead>
                  <TableHead className="text-right">Access (60s Signed URL)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {documents.map((doc) => (
                  <TableRow key={doc.id}>
                    <TableCell>
                      <div className="font-medium text-navy-900">{doc.file_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {Math.round(doc.file_size_bytes / 1024)} KB • {doc.mime_type}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs capitalize">
                      {doc.category.replace(/_/g, " ")}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={doc.verification_status} />
                      {doc.review_notes ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">{doc.review_notes}</p>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(doc.created_at)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleOpenSignedUrl(doc)}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        View Private File
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
