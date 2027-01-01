import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  FileBadge,
  FileCheck2,
  FileLock2,
  Scale,
  ShieldCheck,
  Upload,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canAccessHospitalPricingModule, canManagePharmacy } from "@/lib/rbac";
import { evaluateLicenseRetentionOrExpiry } from "@/lib/complianceExpiry";
import {
  COMPLIANCE_REVIEW_STATUS_META,
  filterRegulatoryGuidanceByPharmacyType,
} from "@/lib/regulatoryKnowledge";
import {
  getPharmacyComplianceBundle,
  savePharmacist,
  savePharmacyLicense,
  type PharmacyComplianceBundle,
} from "@/services/complianceService";
import {
  getSignedComplianceDocumentUrl,
  uploadComplianceDocument,
} from "@/services/documentService";
import {
  listPharmacyLegalPolicies,
  publishPharmacyLegalPolicy,
  savePharmacyLegalPolicyDraft,
} from "@/services/websiteService";
import type {
  DocumentRecord,
  LicenseValidityMode,
  PharmacyLegalPolicy,
  PharmacyLegalPolicyType,
} from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { ComplianceDisclaimerBanner } from "@/modules/compliance/ComplianceDisclaimerBanner";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const PHARMACY_POLICY_META: Record<
  PharmacyLegalPolicyType,
  { label: string; starterTitle: string; starterBody: string }
> = {
  privacy_notice: {
    label: "Pharmacy Privacy Notice",
    starterTitle: "Patient & Visitor Privacy Notice",
    starterBody:
      "We respect visitor privacy. Enquiries shared by phone or at the pharmacy counter are used solely to assist with lawful dispensing and operating schedule enquiries. Private medical records are never published publicly.",
  },
  website_terms: {
    label: "Website Terms of Use",
    starterTitle: "Pharmacy Informational Website Terms",
    starterBody:
      "This website provides verified store details, operating hours, location information, and statutory disclosures. Medicine dispensing occurs only under registered pharmacist supervision upon valid prescription where applicable.",
  },
  medical_disclaimer: {
    label: "Medical & Prescription Disclaimer",
    starterTitle: "Medical Information & Dispensing Disclaimer",
    starterBody:
      "Content on this website is informational and does not replace consultation with a licensed medical practitioner. Prescription-only medicines are dispensed strictly against valid prescriptions at the licensed premises.",
  },
  grievance_disclosure: {
    label: "Customer & Regulatory Grievance Desk",
    starterTitle: "Pharmacy Customer Care & Grievance Officer",
    starterBody:
      "For inquiries regarding bills, store hours, or disclosed licence details, contact our in-charge pharmacist directly at the registered pharmacy address or store phone.",
  },
};

export function ComplianceCenterPage() {
  const { activePharmacyId, memberships, profile, userId } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [bundle, setBundle] = useState<PharmacyComplianceBundle | null>(null);
  const [legalPolicies, setLegalPolicies] = useState<PharmacyLegalPolicy[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Quick Licence entry state (supports Rule 63 perpetual + 5-yr retention)
  const [licType, setLicType] = useState("Form 20 Retail Drug Licence");
  const [licNumber, setLicNumber] = useState("");
  const [licAuthority, setLicAuthority] = useState("UP FSDA / State Drugs Control Authority");
  const [licFormNumber, setLicFormNumber] = useState("Form 20 / 21");
  const [licValidityMode, setLicValidityMode] =
    useState<LicenseValidityMode>("perpetual_5yr_retention");
  const [licRetentionDue, setLicRetentionDue] = useState("");
  const [licFixedExpiry, setLicFixedExpiry] = useState("");
  const [licPortalRef, setLicPortalRef] = useState("");
  const [licPublic, setLicPublic] = useState(false);
  const [isSavingLicence, setIsSavingLicence] = useState(false);

  // Quick Pharmacist entry state
  const [phName, setPhName] = useState("");
  const [phRegNo, setPhRegNo] = useState("");
  const [phCouncil, setPhCouncil] = useState("UP State Pharmacy Council");
  const [phInCharge, setPhInCharge] = useState(true);
  const [phPublic, setPhPublic] = useState(false);
  const [isSavingPharmacist, setIsSavingPharmacist] = useState(false);

  // Document Vault state
  const [docCategory, setDocCategory] =
    useState<Exclude<DocumentRecord["category"], "brand_asset">>("drug_licence");
  const [replacesDocId, setReplacesDocId] = useState<string>("none");
  const [isUploadingDoc, setIsUploadingDoc] = useState(false);

  // Pharmacy-specific legal policy state
  const [selectedPolicyType, setSelectedPolicyType] =
    useState<PharmacyLegalPolicyType>("privacy_notice");
  const [policyTitle, setPolicyTitle] = useState(
    PHARMACY_POLICY_META.privacy_notice.starterTitle
  );
  const [policyVersion, setPolicyVersion] = useState("1.0");
  const [policyContent, setPolicyContent] = useState(
    PHARMACY_POLICY_META.privacy_notice.starterBody
  );
  const [policyAck, setPolicyAck] = useState(false);
  const [isSavingPolicy, setIsSavingPolicy] = useState(false);

  const loadCenter = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const [compData, policies] = await Promise.all([
        getPharmacyComplianceBundle(targetPharmacyId),
        listPharmacyLegalPolicies(targetPharmacyId).catch(() => []),
      ]);
      setBundle(compData);
      setLegalPolicies(policies);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Compliance Center.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadCenter();
  }, [loadCenter]);

  useEffect(() => {
    const existing = legalPolicies.find(
      (p) => p.policy_type === selectedPolicyType && (p.status === "draft" || p.status === "published")
    );
    if (existing) {
      setPolicyTitle(existing.title);
      setPolicyVersion(existing.version);
      setPolicyContent(existing.document_content);
      setPolicyAck(existing.review_acknowledged);
    } else {
      setPolicyTitle(PHARMACY_POLICY_META[selectedPolicyType].starterTitle);
      setPolicyVersion("1.0");
      setPolicyContent(PHARMACY_POLICY_META[selectedPolicyType].starterBody);
      setPolicyAck(false);
    }
  }, [selectedPolicyType, legalPolicies]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId || !bundle) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Pharmacy Compliance Center"
          description="UP FSDA & Drugs Rules 1945 records, private document vault, and pharmacy legal disclosures."
        />
        {error ? (
          <ErrorState message={error} onRetry={() => void loadCenter()} />
        ) : (
          <EmptyState
            icon={ShieldCheck}
            title="No pharmacy selected"
            description="Select a pharmacy to manage drug licences, registered pharmacists, and disclosures."
          />
        )}
      </div>
    );
  }

  const { pharmacy, licenses, pharmacists, documents } = bundle;
  const canEdit = canManagePharmacy(profile, memberships, pharmacy.id, pharmacy.organization_id);
  const reviewStatus = pharmacy.compliance_review_status ?? "not_submitted";
  const reviewMeta = COMPLIANCE_REVIEW_STATUS_META[reviewStatus];
  const guidanceItems = filterRegulatoryGuidanceByPharmacyType(pharmacy.pharmacy_type);
  const isHospital = canAccessHospitalPricingModule(pharmacy.pharmacy_type);

  const handleSaveQuickLicence = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEdit) return;
    setIsSavingLicence(true);
    try {
      await savePharmacyLicense(
        pharmacy.id,
        {
          license_type: licType,
          license_number: licNumber,
          issuing_authority: licAuthority,
          state: pharmacy.state,
          holder_name: pharmacy.owner_name,
          validity_mode: licValidityMode,
          form_number: licFormNumber,
          retention_fee_due_date:
            licValidityMode === "perpetual_5yr_retention" ? licRetentionDue : "",
          valid_until: licValidityMode === "fixed_expiry" ? licFixedExpiry : "",
          authority_portal_reference: licPortalRef,
          license_status: "active",
          is_public: licPublic,
        },
        undefined,
        true
      );
      toast.success("Drug licence recorded cleanly.");
      setLicNumber("");
      setLicPortalRef("");
      await loadCenter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save drug licence.");
    } finally {
      setIsSavingLicence(false);
    }
  };

  const handleSaveQuickPharmacist = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEdit) return;
    setIsSavingPharmacist(true);
    try {
      await savePharmacist(
        pharmacy.id,
        {
          full_name: phName,
          registration_number: phRegNo,
          registration_council: phCouncil,
          council_state: pharmacy.state,
          is_in_charge: phInCharge,
          is_public: phPublic,
          registration_status: "active",
        },
        undefined,
        true
      );
      toast.success("Registered pharmacist recorded cleanly.");
      setPhName("");
      setPhRegNo("");
      await loadCenter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save pharmacist record.");
    } finally {
      setIsSavingPharmacist(false);
    }
  };

  const handleVaultUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !canEdit) return;
    setIsUploadingDoc(true);
    try {
      await uploadComplianceDocument({
        pharmacyId: pharmacy.id,
        category: docCategory,
        file,
        uploadedByUserId: userId,
        replacesDocumentId: replacesDocId !== "none" ? replacesDocId : null,
      });
      toast.success("Document uploaded strictly to private compliance-documents vault.");
      setReplacesDocId("none");
      await loadCenter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Document upload failed.");
    } finally {
      setIsUploadingDoc(false);
    }
  };

  const handleOpenPrivateDoc = async (doc: DocumentRecord) => {
    try {
      const signed = await getSignedComplianceDocumentUrl(doc, 60);
      window.open(signed, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to generate signed link.");
    }
  };

  const handleSaveLegalDraft = async (publishNow = false) => {
    if (!canEdit || !userId) return;
    setIsSavingPolicy(true);
    try {
      const saved = await savePharmacyLegalPolicyDraft(pharmacy.id, userId, {
        policy_type: selectedPolicyType,
        title: policyTitle,
        version: policyVersion,
        document_content: policyContent,
        review_acknowledged: policyAck,
      });
      if (publishNow) {
        if (!policyAck) {
          toast.error("Confirm review acknowledgement before publishing this pharmacy policy.");
          setIsSavingPolicy(false);
          return;
        }
        await publishPharmacyLegalPolicy(pharmacy.id, saved.id, userId);
        toast.success(`${PHARMACY_POLICY_META[selectedPolicyType].label} published to your pharmacy website.`);
      } else {
        toast.success("Pharmacy legal policy draft saved.");
      }
      await loadCenter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save pharmacy policy.");
    } finally {
      setIsSavingPolicy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pharmacy Compliance Center"
        description={`${pharmacy.pharmacy_name} (${pharmacy.pharmacy_code}) • ${pharmacy.pharmacy_type.toUpperCase()} • ${pharmacy.state}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={
                reviewMeta.tone === "danger"
                  ? "destructive"
                  : reviewMeta.tone === "amber"
                    ? "warning"
                    : reviewMeta.tone === "teal"
                      ? "teal"
                      : "secondary"
              }
            >
              Review: {reviewMeta.label}
            </Badge>
            <Button asChild size="sm" variant="outline">
              <Link to="/portal/documents">All Documents</Link>
            </Button>
          </div>
        }
      />

      <ComplianceDisclaimerBanner />

      {pharmacy.compliance_publishing_restricted ? (
        <Card className="border-red-300 bg-red-50/70">
          <CardContent className="flex items-start gap-3 p-4 text-xs text-red-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
            <div>
              <p className="font-semibold">Public Website Publishing Hold Active</p>
              <p className="mt-0.5">
                {pharmacy.compliance_restriction_reason ||
                  "Master Compliance requested updates before live publishing. You can continue updating drafts and compliance uploads safely."}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Drug Licences</p>
              <p className="text-2xl font-bold text-navy-900">{licenses.length}</p>
            </div>
            <FileBadge className="h-6 w-6 text-teal-600" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Registered Pharmacists</p>
              <p className="text-2xl font-bold text-navy-900">{pharmacists.length}</p>
            </div>
            <UserCheck className="h-6 w-6 text-teal-600" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Private Vault Files</p>
              <p className="text-2xl font-bold text-navy-900">{documents.length}</p>
            </div>
            <FileLock2 className="h-6 w-6 text-teal-600" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Published Legal Policies</p>
              <p className="text-2xl font-bold text-navy-900">
                {legalPolicies.filter((p) => p.status === "published").length}
              </p>
            </div>
            <Scale className="h-6 w-6 text-teal-600" />
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="guidance">
        <TabsList className="flex h-auto flex-wrap justify-start gap-1">
          <TabsTrigger value="guidance">UP FSDA &amp; Regulatory Rules</TabsTrigger>
          <TabsTrigger value="licences">Licences &amp; 5-Yr Retention ({licenses.length})</TabsTrigger>
          <TabsTrigger value="pharmacists">Pharmacists ({pharmacists.length})</TabsTrigger>
          <TabsTrigger value="vault">Private Vault ({documents.length})</TabsTrigger>
          <TabsTrigger value="legal">Pharmacy Legal Notices ({legalPolicies.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="guidance" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>
                Applicable Pharmacy Regulatory References ({pharmacy.pharmacy_type.toUpperCase()})
              </CardTitle>
              <CardDescription>
                Authoritative Indian statutes and Drugs Rules 1945 guidance. Official licensing
                status rests strictly with UP FSDA / State Drugs Authorities.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {guidanceItems.map((item) => (
                <div key={item.id} className="rounded-lg border p-4 text-sm space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold text-navy-900">{item.title}</h3>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="outline" className="capitalize">
                        {item.requirementNature.replace(/_/g, " ")}
                      </Badge>
                      <a
                        href={item.officialSourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:underline"
                      >
                        Official Source <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                  <p className="text-xs font-medium text-muted-foreground">{item.legalBasis}</p>
                  <p className="text-xs leading-relaxed text-slate-700">{item.summary}</p>
                  <p className="text-xs text-teal-800 bg-teal-50/70 rounded px-2.5 py-1.5">
                    Platform behavior: {item.websiteImpact}
                  </p>
                  {item.legalReviewNote ? (
                    <p className="text-[11px] text-amber-800">
                      Counsel advisory: {item.legalReviewNote}
                    </p>
                  ) : null}
                </div>
              ))}

              {isHospital ? (
                <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-4 text-xs">
                  <strong>Hospital Pharmacy Module Active:</strong> Manage Hospital PTR/PTC
                  transparency records separately in{" "}
                  <Link to="/portal/hospital-pricing" className="font-semibold text-teal-700 underline">
                    Hospital Pricing Disclosure
                  </Link>
                  .
                </div>
              ) : (
                <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
                  Retail Pharmacy Note: Hospital-specific PTR/PTC modules are disabled automatically
                  for retail pharmacy accounts.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="licences" className="mt-4 space-y-4">
          {canEdit ? (
            <Card>
              <CardHeader>
                <CardTitle>Add Drug Licence (Supports Perpetual Rule 63 + 5-Yr Retention)</CardTitle>
                <CardDescription>
                  Under G.S.R. 1337(E), Form 20/21/20B/21B licences remain perpetually valid with
                  5-year retention fee filing. Fixed-expiry permits remain supported cleanly.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={(e) => void handleSaveQuickLicence(e)} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="cc-lic-type">Licence Category</Label>
                    <Input
                      id="cc-lic-type"
                      value={licType}
                      onChange={(e) => setLicType(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cc-lic-num">Licence Number *</Label>
                    <Input
                      id="cc-lic-num"
                      placeholder="UP-LKO-20-123456"
                      value={licNumber}
                      onChange={(e) => setLicNumber(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cc-form-num">Form Reference</Label>
                    <Input
                      id="cc-form-num"
                      placeholder="Form 20 / Form 21"
                      value={licFormNumber}
                      onChange={(e) => setLicFormNumber(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cc-authority">Issuing Authority</Label>
                    <Input
                      id="cc-authority"
                      value={licAuthority}
                      onChange={(e) => setLicAuthority(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Validity Mode (Rule 63)</Label>
                    <Select
                      value={licValidityMode}
                      onValueChange={(v) => setLicValidityMode(v as LicenseValidityMode)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="perpetual_5yr_retention">
                          Perpetual Validity + 5-Year Retention (Rule 63)
                        </SelectItem>
                        <SelectItem value="fixed_expiry">Fixed Expiry Date</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {licValidityMode === "perpetual_5yr_retention" ? (
                    <div className="space-y-1.5">
                      <Label htmlFor="cc-ret-due">Next 5-Year Retention Due Date</Label>
                      <Input
                        id="cc-ret-due"
                        type="date"
                        value={licRetentionDue}
                        onChange={(e) => setLicRetentionDue(e.target.value)}
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <Label htmlFor="cc-fixed-exp">Expiry Date</Label>
                      <Input
                        id="cc-fixed-exp"
                        type="date"
                        value={licFixedExpiry}
                        onChange={(e) => setLicFixedExpiry(e.target.value)}
                      />
                    </div>
                  )}
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="cc-portal-ref">UP FSDA / ONDLS Filing Reference (Optional)</Label>
                    <Input
                      id="cc-portal-ref"
                      value={licPortalRef}
                      onChange={(e) => setLicPortalRef(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center gap-3 pt-5">
                    <Switch
                      id="cc-lic-pub"
                      checked={licPublic}
                      onCheckedChange={setLicPublic}
                    />
                    <Label htmlFor="cc-lic-pub" className="text-xs">
                      Request Public Summary Display
                    </Label>
                  </div>
                  <div className="sm:col-span-3">
                    <Button type="submit" variant="teal" disabled={isSavingLicence}>
                      {isSavingLicence ? "Saving Licence..." : "Save & Submit Licence"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardContent className="divide-y divide-border p-0">
              {licenses.length === 0 ? (
                <div className="p-6 text-sm text-muted-foreground">
                  No drug licences recorded yet.{" "}
                  <Link to="/portal/licences" className="text-teal-600 underline">
                    Manage in full Licence view
                  </Link>
                  .
                </div>
              ) : (
                licenses.map((lic) => {
                  const evalState = evaluateLicenseRetentionOrExpiry(lic);
                  return (
                    <div key={lic.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                      <div>
                        <p className="font-semibold text-navy-900">
                          {lic.license_type} {lic.form_number ? `(${lic.form_number})` : ""}
                        </p>
                        <p className="font-mono text-xs text-muted-foreground">
                          {lic.license_number} • {lic.issuing_authority}
                        </p>
                        <p className="mt-1 text-xs text-slate-600">{evalState.label}</p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <StatusBadge status={lic.verification_status} />
                        <StatusBadge status={lic.publication_status} />
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="pharmacists" className="mt-4 space-y-4">
          {canEdit ? (
            <Card>
              <CardHeader>
                <CardTitle>Record Registered Pharmacist</CardTitle>
                <CardDescription>
                  Private contact details stay excluded from public websites unless explicit opt-in
                  name/registration summary is enabled.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={(e) => void handleSaveQuickPharmacist(e)} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="cc-ph-name">Registered Pharmacist Name *</Label>
                    <Input
                      id="cc-ph-name"
                      value={phName}
                      onChange={(e) => setPhName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cc-ph-reg">Council Registration Number *</Label>
                    <Input
                      id="cc-ph-reg"
                      value={phRegNo}
                      onChange={(e) => setPhRegNo(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cc-ph-council">State Pharmacy Council *</Label>
                    <Input
                      id="cc-ph-council"
                      value={phCouncil}
                      onChange={(e) => setPhCouncil(e.target.value)}
                      required
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <Switch id="cc-ph-ic" checked={phInCharge} onCheckedChange={setPhInCharge} />
                    <Label htmlFor="cc-ph-ic" className="text-xs">
                      Pharmacist In-Charge
                    </Label>
                  </div>
                  <div className="flex items-center gap-3">
                    <Switch id="cc-ph-pub" checked={phPublic} onCheckedChange={setPhPublic} />
                    <Label htmlFor="cc-ph-pub" className="text-xs">
                      Display Name &amp; Reg. No. Publicly
                    </Label>
                  </div>
                  <div>
                    <Button type="submit" variant="teal" disabled={isSavingPharmacist}>
                      {isSavingPharmacist ? "Saving..." : "Save Pharmacist"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardContent className="divide-y divide-border p-0">
              {pharmacists.map((ph) => (
                <div key={ph.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                  <div>
                    <p className="font-semibold text-navy-900">{ph.full_name}</p>
                    <p className="text-xs text-muted-foreground">
                      Reg: <span className="font-mono">{ph.registration_number}</span> •{" "}
                      {ph.registration_council}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    {ph.is_in_charge ? <Badge variant="teal">In-Charge</Badge> : null}
                    <StatusBadge status={ph.publication_status} />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="vault" className="mt-4 space-y-4">
          <Card className="border-amber-200 bg-amber-50/40">
            <CardContent className="flex items-start gap-3 p-4 text-xs text-amber-950">
              <FileLock2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <p>
                Private Compliance Vault (`compliance-documents` bucket): encrypted server-side,
                accessible only via short-lived signed URLs. Do NOT upload personal Aadhaar or PAN
                cards unless explicitly required by a lawful authority request.
              </p>
            </CardContent>
          </Card>

          {canEdit ? (
            <Card>
              <CardHeader>
                <CardTitle>Upload Compliance Evidence or Document Replacement</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Document Category</Label>
                  <Select
                    value={docCategory}
                    onValueChange={(v) =>
                      setDocCategory(v as Exclude<DocumentRecord["category"], "brand_asset">)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="drug_licence">Drug Licence Certificate</SelectItem>
                      <SelectItem value="pharmacist_registration">Pharmacist Registration</SelectItem>
                      <SelectItem value="renewal_document">5-Year Retention Fee Receipt</SelectItem>
                      <SelectItem value="compliance_evidence">Inspection / Storage Evidence</SelectItem>
                      {isHospital ? (
                        <SelectItem value="hospital_ptr_ptc">Hospital PTR/PTC Document</SelectItem>
                      ) : null}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Replaces Previous Document (Optional Lineage)</Label>
                  <Select value={replacesDocId} onValueChange={setReplacesDocId}>
                    <SelectTrigger>
                      <SelectValue placeholder="New standalone upload" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">New document upload</SelectItem>
                      {documents.map((d) => (
                        <SelectItem key={d.id} value={d.id}>
                          Replaces: {d.file_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-end">
                  <label className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-500">
                    <Upload className="h-4 w-4" />
                    <span>{isUploadingDoc ? "Uploading Private File..." : "Upload to Private Vault"}</span>
                    <input
                      type="file"
                      accept="application/pdf,image/png,image/jpeg,image/webp"
                      className="sr-only"
                      disabled={isUploadingDoc}
                      onChange={(e) => void handleVaultUpload(e)}
                    />
                  </label>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardContent className="divide-y divide-border p-0">
              {documents.map((doc) => (
                <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-navy-900">{doc.file_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {doc.category} • Uploaded {formatDateTime(doc.created_at)}
                      {doc.replaces_document_id ? " • Replaces earlier upload" : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={doc.verification_status} />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleOpenPrivateDoc(doc)}
                    >
                      Open Signed URL
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="legal" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Building2 className="h-5 w-5 text-teal-600" />
                    Pharmacy-Specific Website Legal Notices (Tenant-Isolated)
                  </CardTitle>
                  <CardDescription>
                    Published exclusively on {pharmacy.pharmacy_name}&apos;s public website. Separate
                    from PRIOSIS PHARMA SaaS platform billing terms.
                  </CardDescription>
                </div>
                <Badge variant="teal">Strictly Per-Pharmacy</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {(Object.keys(PHARMACY_POLICY_META) as PharmacyLegalPolicyType[]).map((type) => {
                  const hasPublished = legalPolicies.some(
                    (p) => p.policy_type === type && p.status === "published"
                  );
                  return (
                    <Button
                      key={type}
                      type="button"
                      size="sm"
                      variant={selectedPolicyType === type ? "teal" : "outline"}
                      onClick={() => setSelectedPolicyType(type)}
                      className="gap-1.5"
                    >
                      {hasPublished ? <CheckCircle2 className="h-3.5 w-3.5" /> : <FileCheck2 className="h-3.5 w-3.5" />}
                      {PHARMACY_POLICY_META[type].label}
                    </Button>
                  );
                })}
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="pol-title">Policy Title</Label>
                  <Input
                    id="pol-title"
                    value={policyTitle}
                    onChange={(e) => setPolicyTitle(e.target.value)}
                    disabled={!canEdit}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pol-ver">Version</Label>
                  <Input
                    id="pol-ver"
                    value={policyVersion}
                    onChange={(e) => setPolicyVersion(e.target.value)}
                    disabled={!canEdit}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pol-body">Pharmacy Policy Text (Safe Plain Text — No Scripts)</Label>
                <textarea
                  id="pol-body"
                  rows={6}
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  value={policyContent}
                  onChange={(e) => setPolicyContent(e.target.value)}
                  disabled={!canEdit}
                />
              </div>

              <div className="flex items-center gap-3 rounded-lg border p-3">
                <Switch
                  id="pol-ack"
                  checked={policyAck}
                  onCheckedChange={setPolicyAck}
                  disabled={!canEdit}
                />
                <Label htmlFor="pol-ack" className="text-xs">
                  I confirm this notice accurately reflects {pharmacy.pharmacy_name}&apos;s store
                  operations and privacy practices.
                </Label>
              </div>

              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSavingPolicy}
                    onClick={() => void handleSaveLegalDraft(false)}
                  >
                    Save Policy Draft
                  </Button>
                  <Button
                    type="button"
                    variant="teal"
                    disabled={isSavingPolicy}
                    onClick={() => void handleSaveLegalDraft(true)}
                  >
                    Publish to Pharmacy Website
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
