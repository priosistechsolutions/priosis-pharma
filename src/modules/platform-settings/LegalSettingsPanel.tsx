import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Building,
  CheckCircle2,
  FileText,
  History,
  Lock,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import {
  DEFAULT_LEGAL_PROFILE,
  LEGAL_POLICY_META,
  LEGAL_POLICY_TYPES,
  buildDraftLegalDocument,
  findUnresolvedPlaceholders,
  interpolateLegalPlaceholders,
  type LegalPolicyType,
  type LegalReviewStatus,
  type PlatformLegalProfile,
} from "@/lib/legalDocuments";
import {
  fetchAdminLegalOverview,
  publishAdminPolicyVersion,
  restoreAdminPolicyVersion,
  saveAdminLegalProfile,
  saveAdminPolicyDraft,
  updateAdminPrivacyRequest,
  type AdminLegalOverviewResponse,
} from "@/services/legalService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Textarea } from "@/components/ui/textarea";

export function LegalSettingsPanel() {
  const [overview, setOverview] = useState<AdminLegalOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [legalProfile, setLegalProfile] = useState<PlatformLegalProfile>(DEFAULT_LEGAL_PROFILE);
  const [savingProfile, setSavingProfile] = useState(false);

  const [selectedType, setSelectedType] = useState<LegalPolicyType>("privacy_policy");
  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [version, setVersion] = useState("1.0");
  const [title, setTitle] = useState(LEGAL_POLICY_META.privacy_policy.title);
  const [effectiveDate, setEffectiveDate] = useState("");
  const [reviewStatus, setReviewStatus] = useState<LegalReviewStatus>("draft_pending_legal_review");
  const [requireReacceptance, setRequireReacceptance] = useState(false);
  const [changeSummary, setChangeSummary] = useState("");
  const [documentContent, setDocumentContent] = useState(() =>
    buildDraftLegalDocument("privacy_policy")
  );
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const [requestAdminNote, setRequestAdminNote] = useState<Record<string, string>>({});
  const [requestHoldReason, setRequestHoldReason] = useState<Record<string, string>>({});
  const [updatingReqId, setUpdatingReqId] = useState<string | null>(null);

  const hydratePolicyEditor = useCallback(
    (type: LegalPolicyType, data: AdminLegalOverviewResponse) => {
      setSelectedType(type);
      const matching = data.policies.filter((p) => p.policy_type === type);
      const activeDraft = matching.find((p) => p.status === "draft");
      const currentPublished = matching.find((p) => p.status === "published");
      const latest = activeDraft ?? currentPublished;

      if (activeDraft) {
        setDraftId(activeDraft.id);
        setVersion(activeDraft.version);
        setTitle(activeDraft.title || LEGAL_POLICY_META[type].title);
        setEffectiveDate(activeDraft.effective_date ?? "");
        setReviewStatus(activeDraft.legal_review_status);
        setRequireReacceptance(Boolean(activeDraft.require_reacceptance));
        setChangeSummary(activeDraft.change_summary ?? "");
        setDocumentContent(activeDraft.document_content);
      } else if (currentPublished) {
        setDraftId(undefined);
        setVersion(`${currentPublished.version}-next`);
        setTitle(currentPublished.title || LEGAL_POLICY_META[type].title);
        setEffectiveDate(currentPublished.effective_date ?? "");
        setReviewStatus("draft_pending_legal_review");
        setRequireReacceptance(false);
        setChangeSummary("");
        setDocumentContent(currentPublished.document_content);
      } else {
        setDraftId(undefined);
        setVersion("1.0");
        setTitle(LEGAL_POLICY_META[type].title);
        setEffectiveDate("");
        setReviewStatus("draft_pending_legal_review");
        setRequireReacceptance(false);
        setChangeSummary("");
        setDocumentContent(buildDraftLegalDocument(type));
      }
      void latest;
    },
    []
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAdminLegalOverview();
      setOverview(data);
      setLegalProfile(data.legalProfile);
      hydratePolicyEditor(selectedType, data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load legal configuration.");
    } finally {
      setLoading(false);
    }
  }, [hydratePolicyEditor, selectedType]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const resolvedPreviewContent = useMemo(
    () => interpolateLegalPlaceholders(documentContent, legalProfile),
    [documentContent, legalProfile]
  );
  const unresolvedPlaceholders = useMemo(
    () => findUnresolvedPlaceholders(resolvedPreviewContent),
    [resolvedPreviewContent]
  );

  const handleSaveLegalProfile = async () => {
    setSavingProfile(true);
    try {
      const res = await saveAdminLegalProfile(legalProfile);
      setLegalProfile(res.legalProfile);
      toast.success("Business legal identity and grievance configuration saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save legal profile.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveDraft = async () => {
    setSavingDraft(true);
    try {
      const res = await saveAdminPolicyDraft({
        draftId,
        policyType: selectedType,
        version: version.trim(),
        title: title.trim(),
        documentContent,
        effectiveDate: effectiveDate.trim() || null,
        legalReviewStatus: reviewStatus,
        requireReacceptance,
        changeSummary: changeSummary.trim() || null,
      });
      toast.success(
        res.unresolvedPlaceholders.length > 0
          ? `Draft saved with ${res.unresolvedPlaceholders.length} unresolved placeholder(s). Resolve before publishing.`
          : "Legal policy draft saved."
      );
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save policy draft.");
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublishDraft = async () => {
    if (!draftId) {
      toast.error("Save a draft version first before publishing.");
      return;
    }
    if (reviewStatus !== "counsel_reviewed_approved") {
      toast.error(
        "Qualified legal review sign-off ('Counsel Reviewed & Approved') is required before publication."
      );
      return;
    }
    if (unresolvedPlaceholders.length > 0) {
      toast.error(
        `Unresolved placeholders detected: ${unresolvedPlaceholders.join(", ")}. Complete Legal Identity settings or remove placeholders first.`
      );
      return;
    }

    setPublishing(true);
    try {
      await saveAdminPolicyDraft({
        draftId,
        policyType: selectedType,
        version: version.trim(),
        title: title.trim(),
        documentContent: resolvedPreviewContent,
        effectiveDate: effectiveDate.trim() || null,
        legalReviewStatus: reviewStatus,
        requireReacceptance,
        changeSummary: changeSummary.trim() || null,
      });
      await publishAdminPolicyVersion({ policyId: draftId, resolveEntityPlaceholders: true });
      toast.success(`${LEGAL_POLICY_META[selectedType].title} v${version} published.`);
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Policy publication blocked.");
    } finally {
      setPublishing(false);
    }
  };

  const handleRestoreVersion = async (sourcePolicyId: string) => {
    try {
      await restoreAdminPolicyVersion({ sourcePolicyId });
      toast.success("Historical policy version cloned into an editable draft.");
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to restore policy version.");
    }
  };

  const handleProcessRequest = async (
    requestId: string,
    status: "in_review" | "fulfilled" | "rejected"
  ) => {
    const adminResponse = (requestAdminNote[requestId] ?? "").trim();
    if (adminResponse.length < 3) {
      toast.error("Provide an administrative response note before updating status.");
      return;
    }
    setUpdatingReqId(requestId);
    try {
      await updateAdminPrivacyRequest({
        requestId,
        status,
        adminResponse,
        retentionHoldReason: (requestHoldReason[requestId] ?? "").trim() || null,
      });
      toast.success(`Privacy request updated to ${status}.`);
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update privacy request.");
    } finally {
      setUpdatingReqId(null);
    }
  };

  const historyForSelected = (overview?.policies ?? []).filter(
    (p) => p.policy_type === selectedType
  );

  if (loading && !overview) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          Loading legal CMS &amp; privacy governance workspace...
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Legal Entity & Grievance Settings */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building className="h-4 w-4 text-teal-600" />
            Business Legal Identity, Registered Address, Grievance Officer &amp; Cookie Governance
          </CardTitle>
          <CardDescription>
            Fields left blank remain unconfigured — PRIOSIS PHARMA never invents entity names, CIN/GST numbers, or officer identities.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="leg-entity-name">Legal Entity Name</Label>
              <Input
                id="leg-entity-name"
                placeholder="Official registered business name"
                value={legalProfile.legalEntityName ?? ""}
                onChange={(e) =>
                  setLegalProfile({ ...legalProfile, legalEntityName: e.target.value || null })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="leg-biz-type">Entity Structure</Label>
              <Select
                value={legalProfile.businessType ?? "unset"}
                onValueChange={(v) =>
                  setLegalProfile({
                    ...legalProfile,
                    businessType:
                      v === "unset"
                        ? null
                        : (v as PlatformLegalProfile["businessType"]),
                  })
                }
              >
                <SelectTrigger id="leg-biz-type">
                  <SelectValue placeholder="Select structure" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unset">Not Set</SelectItem>
                  <SelectItem value="sole_proprietorship">Sole Proprietorship</SelectItem>
                  <SelectItem value="partnership">Partnership Firm</SelectItem>
                  <SelectItem value="llp">Limited Liability Partnership (LLP)</SelectItem>
                  <SelectItem value="private_limited">Private Limited Company</SelectItem>
                  <SelectItem value="public_limited">Public Limited Company</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="leg-reg-no">Registration Number (CIN / LLPIN / MSME)</Label>
              <Input
                id="leg-reg-no"
                placeholder="Configured after entity verification"
                value={legalProfile.registrationNumber ?? ""}
                onChange={(e) =>
                  setLegalProfile({ ...legalProfile, registrationNumber: e.target.value || null })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="leg-gst">GSTIN (Optional / Advisor Confirmed)</Label>
              <Input
                id="leg-gst"
                placeholder="Leave blank until GST advisor review"
                value={legalProfile.gstNumber ?? ""}
                onChange={(e) =>
                  setLegalProfile({ ...legalProfile, gstNumber: e.target.value || null })
                }
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="leg-addr-1">Registered Office Address Line 1</Label>
              <Input
                id="leg-addr-1"
                value={legalProfile.registeredAddressLine1 ?? ""}
                onChange={(e) =>
                  setLegalProfile({
                    ...legalProfile,
                    registeredAddressLine1: e.target.value || null,
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="leg-city">City</Label>
              <Input
                id="leg-city"
                value={legalProfile.city ?? ""}
                onChange={(e) =>
                  setLegalProfile({ ...legalProfile, city: e.target.value || null })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="leg-state">State</Label>
              <Input
                id="leg-state"
                value={legalProfile.state ?? ""}
                onChange={(e) =>
                  setLegalProfile({ ...legalProfile, state: e.target.value || null })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="leg-pin">Postal PIN Code &amp; Jurisdiction City</Label>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  id="leg-pin"
                  placeholder="PIN"
                  value={legalProfile.postalCode ?? ""}
                  onChange={(e) =>
                    setLegalProfile({ ...legalProfile, postalCode: e.target.value || null })
                  }
                />
                <Input
                  placeholder="Court City"
                  value={legalProfile.jurisdictionCity ?? ""}
                  onChange={(e) =>
                    setLegalProfile({ ...legalProfile, jurisdictionCity: e.target.value || null })
                  }
                />
              </div>
            </div>
          </div>

          <div className="grid gap-4 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="leg-go-name">Grievance Officer Name</Label>
              <Input
                id="leg-go-name"
                placeholder="DPDP / IT Rules Grievance Officer"
                value={legalProfile.grievanceOfficerName ?? ""}
                onChange={(e) =>
                  setLegalProfile({
                    ...legalProfile,
                    grievanceOfficerName: e.target.value || null,
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="leg-go-role">Officer Designation</Label>
              <Input
                id="leg-go-role"
                placeholder="Grievance & Privacy Officer"
                value={legalProfile.grievanceOfficerDesignation ?? ""}
                onChange={(e) =>
                  setLegalProfile({
                    ...legalProfile,
                    grievanceOfficerDesignation: e.target.value || null,
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="leg-go-email">Grievance Contact Email</Label>
              <Input
                id="leg-go-email"
                type="email"
                value={legalProfile.grievanceEmail ?? ""}
                onChange={(e) =>
                  setLegalProfile({ ...legalProfile, grievanceEmail: e.target.value || null })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="leg-go-phone">Grievance Phone</Label>
              <Input
                id="leg-go-phone"
                value={legalProfile.grievancePhone ?? ""}
                onChange={(e) =>
                  setLegalProfile({ ...legalProfile, grievancePhone: e.target.value || null })
                }
              />
            </div>
          </div>

          <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 md:grid-cols-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">
                Essential Security &amp; Auth Storage
              </span>
              <Badge variant="outline" className="gap-1">
                <Lock className="h-3 w-3" /> Always Required
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="leg-cookie-banner" className="text-xs font-medium">
                Show Public Cookie Consent Notice
              </Label>
              <Switch
                id="leg-cookie-banner"
                checked={legalProfile.cookieSettings.consentBannerEnabled}
                onCheckedChange={(checked) =>
                  setLegalProfile({
                    ...legalProfile,
                    cookieSettings: {
                      ...legalProfile.cookieSettings,
                      consentBannerEnabled: checked,
                    },
                  })
                }
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="leg-cookie-analytics" className="text-xs font-medium">
                Optional Analytics Consent Supported
              </Label>
              <Switch
                id="leg-cookie-analytics"
                checked={legalProfile.cookieSettings.analyticsEnabled}
                onCheckedChange={(checked) =>
                  setLegalProfile({
                    ...legalProfile,
                    cookieSettings: {
                      ...legalProfile.cookieSettings,
                      analyticsEnabled: checked,
                    },
                  })
                }
              />
            </div>
          </div>

          <Button
            type="button"
            variant="teal"
            disabled={savingProfile}
            onClick={() => void handleSaveLegalProfile()}
          >
            <Save className="mr-2 h-4 w-4" />
            {savingProfile ? "Saving Legal Profile..." : "Save Business & Grievance Details"}
          </Button>
        </CardContent>
      </Card>

      {/* Policy & Legal Document Editor */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4 text-teal-600" />
            Legal &amp; Policy Document Version Manager
          </CardTitle>
          <CardDescription>
            Sanitized draft authoring with SHA-256 integrity, placeholder detection, legal review gating, version history, and restore.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="leg-doc-type">Document Type</Label>
              <Select
                value={selectedType}
                onValueChange={(val) => {
                  const typed = val as LegalPolicyType;
                  if (overview) {
                    hydratePolicyEditor(typed, overview);
                  } else {
                    setSelectedType(typed);
                    setTitle(LEGAL_POLICY_META[typed].title);
                    setDocumentContent(buildDraftLegalDocument(typed));
                  }
                }}
              >
                <SelectTrigger id="leg-doc-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LEGAL_POLICY_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {LEGAL_POLICY_META[type].title} ({LEGAL_POLICY_META[type].route})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="leg-doc-version">Version Identifier</Label>
              <Input
                id="leg-doc-version"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="1.0"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="leg-effective-date">Effective Date</Label>
              <Input
                id="leg-effective-date"
                type="date"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="leg-review-status">Legal Review Status</Label>
              <Select
                value={reviewStatus}
                onValueChange={(val) => setReviewStatus(val as LegalReviewStatus)}
              >
                <SelectTrigger id="leg-review-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="draft_pending_legal_review">
                    Draft — Pending Legal Review
                  </SelectItem>
                  <SelectItem value="under_legal_review">Under Legal Review</SelectItem>
                  <SelectItem value="counsel_reviewed_approved">
                    Counsel Reviewed &amp; Approved
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="leg-doc-title">Document Title</Label>
              <Input
                id="leg-doc-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label htmlFor="leg-reaccept" className="text-xs font-medium">
                  Require Re-Acceptance on Material Update
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Prompts existing users when a new Terms / Privacy version is published.
                </p>
              </div>
              <Switch
                id="leg-reaccept"
                checked={requireReacceptance}
                onCheckedChange={setRequireReacceptance}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="leg-doc-body">Document Markdown / Plain Content (XSS-Sanitized)</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDocumentContent(buildDraftLegalDocument(selectedType))}
              >
                Load Authoritative Draft Template
              </Button>
            </div>
            <Textarea
              id="leg-doc-body"
              rows={10}
              className="font-mono text-xs"
              value={documentContent}
              onChange={(e) => setDocumentContent(e.target.value)}
            />
          </div>

          {unresolvedPlaceholders.length > 0 ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">
                  Publication Blocked — Unresolved Mandatory Placeholders Detected:
                </p>
                <p className="mt-1 font-mono">{unresolvedPlaceholders.join(", ")}</p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                All entity/grievance placeholders resolved.{" "}
                {reviewStatus === "counsel_reviewed_approved"
                  ? "Ready for publication."
                  : "Set Legal Review Status to 'Counsel Reviewed & Approved' when legal review is complete."}
              </span>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={savingDraft || publishing}
              onClick={() => void handleSaveDraft()}
            >
              <Save className="mr-2 h-4 w-4" />
              {savingDraft ? "Saving Draft..." : draftId ? "Update Draft" : "Save New Draft"}
            </Button>
            <Button
              type="button"
              disabled={savingDraft || publishing || !draftId}
              onClick={() => void handlePublishDraft()}
            >
              <Send className="mr-2 h-4 w-4" />
              {publishing ? "Publishing..." : "Publish Approved Version"}
            </Button>
          </div>

          {historyForSelected.length > 0 && (
            <div className="space-y-2 border-t pt-4">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <History className="h-3.5 w-3.5" />
                Version History ({LEGAL_POLICY_META[selectedType].title})
              </p>
              <div className="space-y-2">
                {historyForSelected.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold">v{item.version}</span>
                        <Badge variant={item.status === "published" ? "teal" : "outline"}>
                          {item.status}
                        </Badge>
                        <Badge variant="outline">{item.legal_review_status}</Badge>
                      </div>
                      <p className="text-muted-foreground">
                        SHA-256: <span className="font-mono">{item.content_sha256.slice(0, 16)}…</span>
                        {item.published_at
                          ? ` · Published ${new Date(item.published_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`
                          : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleRestoreVersion(item.id)}
                    >
                      <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                      Restore to Draft
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* DPDP Privacy & Account Deletion Request Queue */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserCheck className="h-4 w-4 text-teal-600" />
            Data Rights, Deletion Requests &amp; Consent Ledger
          </CardTitle>
          <CardDescription>
            Process DPDP access, correction, consent withdrawal, grievance, and account deletion requests while preserving legally required financial invoices.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!overview?.privacyRequests.length ? (
            <p className="rounded-md border bg-muted/20 p-4 text-sm text-muted-foreground">
              No privacy or account deletion requests have been submitted yet.
            </p>
          ) : (
            <div className="space-y-3">
              {overview.privacyRequests.map((req) => (
                <div key={req.id} className="space-y-2 rounded-lg border p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold">{req.request_code}</span>
                      <Badge variant="outline">{req.request_type}</Badge>
                      <Badge variant={req.status === "fulfilled" ? "teal" : "secondary"}>
                        {req.status}
                      </Badge>
                    </div>
                    <span className="text-muted-foreground">
                      {req.requester_email} ·{" "}
                      {new Date(req.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                    </span>
                  </div>
                  <p className="text-sm text-foreground">{req.details}</p>
                  {req.status !== "fulfilled" && req.status !== "rejected" && (
                    <div className="grid gap-2 pt-2 md:grid-cols-2">
                      <Input
                        placeholder="Administrator action / resolution response"
                        value={requestAdminNote[req.id] ?? req.admin_response ?? ""}
                        onChange={(e) =>
                          setRequestAdminNote({ ...requestAdminNote, [req.id]: e.target.value })
                        }
                      />
                      <Input
                        placeholder="Statutory financial/audit retention hold note (if applicable)"
                        value={requestHoldReason[req.id] ?? req.retention_hold_reason ?? ""}
                        onChange={(e) =>
                          setRequestHoldReason({ ...requestHoldReason, [req.id]: e.target.value })
                        }
                      />
                      <div className="flex flex-wrap gap-2 md:col-span-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={updatingReqId === req.id}
                          onClick={() => void handleProcessRequest(req.id, "in_review")}
                        >
                          Mark In Review
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="teal"
                          disabled={updatingReqId === req.id}
                          onClick={() => void handleProcessRequest(req.id, "fulfilled")}
                        >
                          Fulfill Request
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={updatingReqId === req.id}
                          onClick={() => void handleProcessRequest(req.id, "rejected")}
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
            <ShieldAlert className="h-4 w-4 text-teal-600" />
            <span>
              Recorded consent events in ledger: <strong>{overview?.recentConsents.length ?? 0}</strong> recent entries. Essential legal disclosures remain enforced across auth, footer, and upgrade flows.
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
