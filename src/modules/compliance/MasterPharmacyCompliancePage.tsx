import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { CheckCircle2, ExternalLink, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  getPharmacyComplianceBundle,
  reviewComplianceRecord,
  reviewHospitalPriceRecord,
  reviewPharmacist,
  reviewPharmacyLicense,
  reviewStockUpdate,
  type PharmacyComplianceBundle,
} from "@/services/complianceService";
import {
  getSignedComplianceDocumentUrl,
  reviewComplianceDocument,
} from "@/services/documentService";
import { evaluateExpiryStatus } from "@/lib/complianceExpiry";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { ComplianceDisclaimerBanner } from "@/modules/compliance/ComplianceDisclaimerBanner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function MasterPharmacyCompliancePage() {
  const { pharmacyId } = useParams<{ pharmacyId: string }>();
  const { userId } = useAuth();
  const [bundle, setBundle] = useState<PharmacyComplianceBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!pharmacyId) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await getPharmacyComplianceBundle(pharmacyId);
      setBundle(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load compliance details.");
    } finally {
      setIsLoading(false);
    }
  }, [pharmacyId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (error || !bundle || !userId) {
    return (
      <ErrorState
        message={error ?? "Pharmacy compliance details unavailable."}
        onRetry={() => void loadData()}
      />
    );
  }

  const { pharmacy, licenses, pharmacists, complianceRecords, stockUpdates, hospitalPrices, documents } =
    bundle;

  const handleOpenSignedDoc = async (docId: string) => {
    const doc = documents.find((d) => d.id === docId);
    if (!doc) return;
    try {
      const url = await getSignedComplianceDocumentUrl(doc, 60);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to open private file.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Compliance Review — ${pharmacy.pharmacy_name}`}
        description={`${pharmacy.pharmacy_code} • ${pharmacy.pharmacy_type.toUpperCase()} • ${pharmacy.state}`}
        actions={<Badge variant="teal" className="capitalize">{pharmacy.pharmacy_type} Pharmacy</Badge>}
      />

      <ComplianceDisclaimerBanner />

      <Tabs defaultValue="licences">
        <TabsList className="flex-wrap">
          <TabsTrigger value="licences">Licences ({licenses.length})</TabsTrigger>
          <TabsTrigger value="pharmacists">Pharmacists ({pharmacists.length})</TabsTrigger>
          <TabsTrigger value="records">Records ({complianceRecords.length})</TabsTrigger>
          <TabsTrigger value="stock">Stock ({stockUpdates.length})</TabsTrigger>
          {pharmacy.pharmacy_type === "hospital" ? (
            <TabsTrigger value="hospital">Hospital PTR/PTC ({hospitalPrices.length})</TabsTrigger>
          ) : null}
          <TabsTrigger value="documents">Documents ({documents.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="licences">
          <Card>
            <CardContent className="p-0">
              {licenses.length === 0 ? (
                <div className="p-6">
                  <EmptyState title="No licences submitted" description="No drug licence records found." />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Licence</TableHead>
                      <TableHead>Expiry</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Review</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {licenses.map((lic) => {
                      const ev = evaluateExpiryStatus(lic.valid_until, lic.license_status);
                      return (
                        <TableRow key={lic.id}>
                          <TableCell>
                            <div className="font-medium">{lic.license_type}</div>
                            <div className="font-mono text-xs text-muted-foreground">
                              {lic.license_number} • {lic.issuing_authority}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs">{ev.label}</TableCell>
                          <TableCell>
                            <div className="flex gap-1">
                              <StatusBadge status={lic.verification_status} />
                              <StatusBadge status={lic.publication_status} />
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              <Button
                                size="sm"
                                variant="teal"
                                onClick={() =>
                                  void reviewPharmacyLicense(
                                    lic.id,
                                    pharmacy.id,
                                    {
                                      verification_status: "platform_verified",
                                      publication_status: lic.is_public ? "published" : "approved",
                                      review_notes: "Verified by Master Compliance Reviewer",
                                    },
                                    userId
                                  )
                                    .then(() => {
                                      toast.success("Licence verified.");
                                      return loadData();
                                    })
                                    .catch((e) => toast.error(e instanceof Error ? e.message : "Failed"))
                                }
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Verify
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  void reviewPharmacyLicense(
                                    lic.id,
                                    pharmacy.id,
                                    {
                                      verification_status: "rejected",
                                      publication_status: "rejected",
                                      review_notes: "Supporting licence information incomplete.",
                                    },
                                    userId
                                  )
                                    .then(() => {
                                      toast.warning("Licence rejected.");
                                      return loadData();
                                    })
                                    .catch((e) => toast.error(e instanceof Error ? e.message : "Failed"))
                                }
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                Reject
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="pharmacists">
          <Card>
            <CardContent className="p-0">
              {pharmacists.length === 0 ? (
                <div className="p-6">
                  <EmptyState title="No pharmacists listed" description="No pharmacist records found." />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pharmacist</TableHead>
                      <TableHead>Registration</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Review</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pharmacists.map((ph) => (
                      <TableRow key={ph.id}>
                        <TableCell className="font-medium">{ph.full_name}</TableCell>
                        <TableCell className="text-xs">
                          {ph.registration_number} ({ph.registration_council})
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <StatusBadge status={ph.verification_status} />
                            <StatusBadge status={ph.publication_status} />
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="teal"
                            onClick={() =>
                              void reviewPharmacist(ph.id, pharmacy.id, {
                                verification_status: "platform_verified",
                                publication_status: ph.is_public ? "published" : "approved",
                                review_notes: "Pharmacist registration verified.",
                              })
                                .then(() => {
                                  toast.success("Pharmacist verified.");
                                  return loadData();
                                })
                                .catch((e) => toast.error(e instanceof Error ? e.message : "Failed"))
                            }
                          >
                            Verify
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="records">
          <Card>
            <CardContent className="p-0">
              {complianceRecords.length === 0 ? (
                <div className="p-6">
                  <EmptyState title="No compliance records" description="No records submitted yet." />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Record</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {complianceRecords.map((rec) => (
                      <TableRow key={rec.id}>
                        <TableCell>
                          <div className="font-medium">{rec.title}</div>
                          <div className="text-xs text-muted-foreground">{rec.category}</div>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <StatusBadge status={rec.status} />
                            <StatusBadge status={rec.verification_status} />
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="teal"
                            onClick={() =>
                              void reviewComplianceRecord(
                                rec.id,
                                pharmacy.id,
                                {
                                  status: "complete",
                                  verification_status: "platform_verified",
                                  publication_status: rec.is_public ? "published" : "approved",
                                  review_notes: "Reviewed by Master Admin.",
                                },
                                userId
                              )
                                .then(() => {
                                  toast.success("Compliance record approved.");
                                  return loadData();
                                })
                                .catch((e) => toast.error(e instanceof Error ? e.message : "Failed"))
                            }
                          >
                            Mark Complete &amp; Verify
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="stock">
          <Card>
            <CardContent className="p-0">
              {stockUpdates.length === 0 ? (
                <div className="p-6">
                  <EmptyState title="No stock disclosures" description="No stock updates submitted." />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Period</TableHead>
                      <TableHead>Summary</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stockUpdates.map((su) => (
                      <TableRow key={su.id}>
                        <TableCell className="font-mono text-xs">
                          {su.reporting_period_start} → {su.reporting_period_end}
                        </TableCell>
                        <TableCell className="text-xs">{su.summary}</TableCell>
                        <TableCell>
                          <StatusBadge status={su.verification_status} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="teal"
                            onClick={() =>
                              void reviewStockUpdate(
                                su.id,
                                pharmacy.id,
                                {
                                  verification_status: "platform_verified",
                                  publication_status: su.is_public ? "published" : "approved",
                                },
                                userId
                              )
                                .then(() => {
                                  toast.success("Stock update verified.");
                                  return loadData();
                                })
                                .catch((e) => toast.error(e instanceof Error ? e.message : "Failed"))
                            }
                          >
                            Approve
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {pharmacy.pharmacy_type === "hospital" ? (
          <TabsContent value="hospital">
            <Card>
              <CardContent className="p-0">
                {hospitalPrices.length === 0 ? (
                  <div className="p-6">
                    <EmptyState title="No hospital PTR/PTC records" description="No pricing rows submitted." />
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Item</TableHead>
                        <TableHead>PTR / PTC</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {hospitalPrices.map((hp) => (
                        <TableRow key={hp.id}>
                          <TableCell className="font-medium">{hp.item_name}</TableCell>
                          <TableCell className="text-xs">
                            PTR: {hp.ptr_amount ?? "—"} • PTC: {hp.ptc_amount ?? "—"}
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={hp.verification_status} />
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant="teal"
                              onClick={() =>
                                void reviewHospitalPriceRecord(
                                  hp.id,
                                  pharmacy.id,
                                  {
                                    verification_status: "platform_verified",
                                    publication_status: hp.is_public ? "published" : "approved",
                                  },
                                  userId
                                )
                                  .then(() => {
                                    toast.success("Hospital pricing approved.");
                                    return loadData();
                                  })
                                  .catch((e) => toast.error(e instanceof Error ? e.message : "Failed"))
                              }
                            >
                              Approve
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        ) : null}

        <TabsContent value="documents">
          <Card>
            <CardContent className="p-0">
              {documents.length === 0 ? (
                <div className="p-6">
                  <EmptyState title="No uploaded documents" description="No compliance files uploaded yet." />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>File</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {documents.map((doc) => (
                      <TableRow key={doc.id}>
                        <TableCell className="font-medium">{doc.file_name}</TableCell>
                        <TableCell className="text-xs capitalize">
                          {doc.category.replace(/_/g, " ")}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={doc.verification_status} />
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleOpenSignedDoc(doc.id)}
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Signed View
                            </Button>
                            <Button
                              size="sm"
                              variant="teal"
                              onClick={() =>
                                void reviewComplianceDocument(
                                  doc.id,
                                  pharmacy.id,
                                  "platform_verified",
                                  userId,
                                  "Verified in Compliance Review"
                                )
                                  .then(() => {
                                    toast.success("Document verified.");
                                    return loadData();
                                  })
                                  .catch((e) => toast.error(e instanceof Error ? e.message : "Failed"))
                              }
                            >
                              Verify
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
