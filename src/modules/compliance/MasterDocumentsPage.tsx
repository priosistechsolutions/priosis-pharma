import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ExternalLink, FileText, Lock, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  getSignedComplianceDocumentUrl,
  listAllComplianceDocuments,
  reviewComplianceDocument,
  type DocumentWithPharmacy,
} from "@/services/documentService";
import type { VerificationStatus } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function MasterDocumentsPage() {
  const { userId } = useAuth();
  const [docs, setDocs] = useState<DocumentWithPharmacy[]>([]);
  const [category, setCategory] = useState("all");
  const [statusFilter, setStatusFilter] = useState<VerificationStatus | "all">("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDocs = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const rows = await listAllComplianceDocuments({
        category,
        verificationStatus: statusFilter,
      });
      setDocs(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents.");
    } finally {
      setIsLoading(false);
    }
  }, [category, statusFilter]);

  useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  const handleViewSigned = async (doc: DocumentWithPharmacy) => {
    try {
      const url = await getSignedComplianceDocumentUrl(doc, 60);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to open signed URL.");
    }
  };

  const handleReview = async (
    doc: DocumentWithPharmacy,
    status: "platform_verified" | "rejected"
  ) => {
    if (!userId) return;
    try {
      await reviewComplianceDocument(
        doc.id,
        doc.pharmacy_id,
        status,
        userId,
        status === "platform_verified"
          ? "Verified by Master Document Manager"
          : "Document unclear or incomplete; please re-upload."
      );
      toast.success(status === "platform_verified" ? "Document verified." : "Document rejected.");
      await loadDocs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Review failed.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Compliance Document Manager"
        description="Inspect private regulatory uploads via 60-second signed URLs and record verification decisions."
        actions={
          <Badge variant="teal" className="gap-1">
            <Lock className="h-3.5 w-3.5" />
            Private Bucket Only
          </Badge>
        }
      />

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2">
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger aria-label="Filter document category">
              <SelectValue placeholder="Category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Categories</SelectItem>
              <SelectItem value="drug_licence">Drug Licence</SelectItem>
              <SelectItem value="pharmacist_registration">Pharmacist Registration</SelectItem>
              <SelectItem value="compliance_evidence">Compliance Evidence</SelectItem>
              <SelectItem value="renewal_document">Renewal Document</SelectItem>
              <SelectItem value="stock_sheet">Stock Sheet</SelectItem>
              <SelectItem value="hospital_ptr_ptc">Hospital PTR/PTC</SelectItem>
              <SelectItem value="other">Other</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as VerificationStatus | "all")}
          >
            <SelectTrigger aria-label="Filter verification status">
              <SelectValue placeholder="Verification Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Verification States</SelectItem>
              <SelectItem value="pending">Pending Review</SelectItem>
              <SelectItem value="platform_verified">Platform Verified</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {error ? <ErrorState message={error} onRetry={() => void loadDocs()} /> : null}

      {isLoading ? (
        <DashboardLoadingSkeleton />
      ) : docs.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No compliance documents found"
          description="Uploaded pharmacy drug licences, pharmacist registrations, and renewal scans appear here."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Document &amp; Pharmacy</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Verification</TableHead>
                  <TableHead>Uploaded</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {docs.map((doc) => (
                  <TableRow key={doc.id}>
                    <TableCell>
                      <div className="font-medium text-navy-900">{doc.file_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {doc.pharmacy?.pharmacy_name ?? doc.pharmacy_id}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs capitalize">
                      {doc.category.replace(/_/g, " ")}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={doc.verification_status} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(doc.created_at)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleViewSigned(doc)}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          View
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Verify ${doc.file_name}`}
                          onClick={() => void handleReview(doc, "platform_verified")}
                        >
                          <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Reject ${doc.file_name}`}
                          onClick={() => void handleReview(doc, "rejected")}
                        >
                          <XCircle className="h-4 w-4 text-destructive" />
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
    </div>
  );
}
