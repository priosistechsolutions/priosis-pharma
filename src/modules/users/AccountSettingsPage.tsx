import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import {
  CheckCircle2,
  Download,
  FileWarning,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { updateOwnProfile } from "@/services/memberService";
import {
  exportMyPrivacyData,
  fetchMyPrivacyState,
  recordLegalConsent,
  submitPrivacyRequest,
  type MyPrivacyStateResponse,
} from "@/services/legalService";
import { formatRoleLabel } from "@/lib/rbac";
import { PageHeader } from "@/components/common/StatCard";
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
import { Textarea } from "@/components/ui/textarea";

export function AccountSettingsPage() {
  const { profile, userId, activePharmacyId, memberships, refreshAuth } = useAuth();
  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [isSaving, setIsSaving] = useState(false);

  const [privacyState, setPrivacyState] = useState<MyPrivacyStateResponse | null>(null);
  const [requestType, setRequestType] = useState<
    "access_export" | "correction" | "account_deletion" | "consent_withdrawal" | "grievance"
  >("access_export");
  const [requestDetails, setRequestDetails] = useState("");
  const [submittingReq, setSubmittingReq] = useState(false);
  const [exportingData, setExportingData] = useState(false);
  const [reaccepting, setReaccepting] = useState(false);

  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const loadPrivacyState = useCallback(async () => {
    try {
      const state = await fetchMyPrivacyState();
      setPrivacyState(state);
    } catch {
      // Non-blocking fallback when unconfigured
    }
  }, []);

  useEffect(() => {
    void loadPrivacyState();
  }, [loadPrivacyState]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!userId) return;
    setIsSaving(true);
    try {
      await updateOwnProfile(userId, { full_name: fullName, phone });
      await refreshAuth();
      toast.success("Account settings updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update account settings.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadData = async () => {
    setExportingData(true);
    try {
      const data = await exportMyPrivacyData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `priosis-pharma-account-data-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success("Redacted personal account data exported.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to export personal data.");
    } finally {
      setExportingData(false);
    }
  };

  const handleSubmitPrivacyRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (requestDetails.trim().length < 5) {
      toast.error("Provide details describing your privacy or data request (minimum 5 characters).");
      return;
    }
    setSubmittingReq(true);
    try {
      const res = await submitPrivacyRequest({
        requestType,
        pharmacyId: targetPharmacyId,
        details: requestDetails.trim(),
      });
      setRequestDetails("");
      toast.success(`Privacy request ${res.request.request_code} submitted for review.`);
      await loadPrivacyState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit privacy request.");
    } finally {
      setSubmittingReq(false);
    }
  };

  const handleReacceptPolicies = async () => {
    setReaccepting(true);
    try {
      await recordLegalConsent({
        consentKind: "policy_reacceptance",
        sourceFlow: "account_settings_reacceptance",
        pharmacyId: targetPharmacyId,
      });
      toast.success("Updated Terms & Conditions and Privacy Policy accepted.");
      await loadPrivacyState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to record policy re-acceptance.");
    } finally {
      setReaccepting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Account Settings & Privacy Rights"
        description="Update your personal profile details, download personal data, and submit DPDP privacy or deletion requests."
      />

      {privacyState?.requiresReacceptance && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <div className="space-y-0.5">
            <p className="font-semibold">Material Policy Update Requires Re-Acceptance</p>
            <p>
              Terms (v{privacyState.activeTermsVersion}) / Privacy Policy (v
              {privacyState.activePrivacyVersion}) were updated. Please review and confirm acceptance.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="teal"
            disabled={reaccepting}
            onClick={() => void handleReacceptPolicies()}
          >
            {reaccepting ? "Recording..." : "Accept Updated Policies"}
          </Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Personal Profile</CardTitle>
            <CardDescription>
              Role:{" "}
              {profile ? <Badge variant="teal">{formatRoleLabel(profile.role)}</Badge> : "Unknown"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="acct-email">Email</Label>
                <Input id="acct-email" value={profile?.email ?? ""} disabled />
              </div>
              <div className="space-y-2">
                <Label htmlFor="acct-name">Full Name</Label>
                <Input
                  id="acct-name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="acct-phone">Phone</Label>
                <Input
                  id="acct-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                />
              </div>
              <Button type="submit" variant="teal" disabled={isSaving}>
                {isSaving ? "Saving..." : "Save Account Settings"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-teal-600" />
              DPDP Data Export &amp; Consent Controls
            </CardTitle>
            <CardDescription>
              Export a server-redacted copy of your account data or adjust optional communications consent.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 p-3 text-xs">
              <div>
                <p className="font-semibold text-foreground">Personal Data Summary Export</p>
                <p className="text-muted-foreground">
                  Excludes secrets, OAuth credentials, and other tenants&apos; private files.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={exportingData}
                onClick={() => void handleDownloadData()}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                {exportingData ? "Preparing..." : "Download Data JSON"}
              </Button>
            </div>

            <div className="space-y-2 rounded-lg border p-3 text-xs">
              <p className="font-semibold text-foreground">Recent Recorded Consents</p>
              {!privacyState?.consents.length ? (
                <p className="text-muted-foreground">No server-side consent logs loaded yet.</p>
              ) : (
                <div className="max-h-40 space-y-1.5 overflow-y-auto">
                  {privacyState.consents.slice(0, 8).map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 border-b pb-1 last:border-0">
                      <span className="flex items-center gap-1.5">
                        <CheckCircle2 className="h-3 w-3 text-teal-600" />
                        <span>{c.policy_type}</span>
                        <Badge variant="outline" className="text-[10px]">
                          v{c.policy_version}
                        </Badge>
                      </span>
                      <span className="text-muted-foreground">
                        {new Date(c.accepted_at).toLocaleDateString("en-IN")}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-3 pt-1 text-[11px]">
                <Link to="/privacy-policy" className="text-teal-600 hover:underline">
                  Privacy Policy
                </Link>
                <Link to="/terms-and-conditions" className="text-teal-600 hover:underline">
                  Terms &amp; Conditions
                </Link>
                <Link to="/data-deletion" className="text-teal-600 hover:underline">
                  Data Deletion Guide
                </Link>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Trash2 className="h-4 w-4 text-teal-600" />
            Submit Data Correction, Access, Withdrawal or Account Deletion Request
          </CardTitle>
          <CardDescription>
            Finalized financial invoices, UTR payment verification records, and compliance audit logs may remain retained strictly under statutory law.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <form onSubmit={(e) => void handleSubmitPrivacyRequest(e)} className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="priv-req-type">Request Type</Label>
              <Select
                value={requestType}
                onValueChange={(v) => setRequestType(v as typeof requestType)}
              >
                <SelectTrigger id="priv-req-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="access_export">Data Access Clarification</SelectItem>
                  <SelectItem value="correction">Data Correction Request</SelectItem>
                  <SelectItem value="consent_withdrawal">Withdraw Optional Consent</SelectItem>
                  <SelectItem value="account_deletion">Account Deletion / Erasure</SelectItem>
                  <SelectItem value="grievance">Privacy Grievance</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="priv-req-details">Request Details</Label>
              <Textarea
                id="priv-req-details"
                rows={3}
                value={requestDetails}
                onChange={(e) => setRequestDetails(e.target.value)}
                placeholder="Describe the data fields to correct, delete, or clarify..."
              />
            </div>
            <div className="md:col-span-3">
              <Button type="submit" variant="default" disabled={submittingReq}>
                {submittingReq ? "Submitting..." : "Submit Privacy Request"}
              </Button>
            </div>
          </form>

          {privacyState && privacyState.requests.length > 0 && (
            <div className="space-y-2 border-t pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Your Privacy Request History
              </p>
              <div className="space-y-2">
                {privacyState.requests.map((req) => (
                  <div key={req.id} className="rounded-lg border p-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold">{req.request_code}</span>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">{req.request_type}</Badge>
                        <Badge variant={req.status === "fulfilled" ? "teal" : "secondary"}>
                          {req.status}
                        </Badge>
                      </div>
                    </div>
                    <p className="text-muted-foreground">{req.details}</p>
                    {req.admin_response && (
                      <p className="text-foreground">
                        <strong>Response:</strong> {req.admin_response}
                      </p>
                    )}
                    {req.retention_hold_reason && (
                      <p className="flex items-center gap-1 text-amber-700 dark:text-amber-300">
                        <FileWarning className="h-3.5 w-3.5 shrink-0" />
                        <span>Statutory Retention Note: {req.retention_hold_reason}</span>
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
