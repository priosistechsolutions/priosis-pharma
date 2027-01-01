import { useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  CreditCard,
  Gift,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  BILLING_DURATIONS,
  PREMIUM_DURATION_CATALOG,
  computePremiumDurationPricing,
  formatInrExact,
  type BillingDuration,
} from "@/lib/membershipPricing";
import {
  DEFAULT_PREMIUM_ENTITLEMENTS,
  DEFAULT_TRIAL_ENTITLEMENTS,
} from "@/lib/billingValidation";
import {
  manageMembershipLifecycle,
  updateEntitlementPolicy,
  updatePharmacyEnquiryStatus,
  verifyManualPayment,
  type MasterBillingOverviewBundle,
  type PharmacyMembershipEnquiryRecord,
} from "@/services/billingService";
import type {
  BillingSettings,
  ExpiredPublicSiteMode,
  FeatureEntitlementMatrix,
} from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

const ENTITLEMENT_LABELS: Array<{ key: keyof FeatureEntitlementMatrix; label: string }> = [
  { key: "pharmacyDashboard", label: "Pharmacy Dashboard" },
  { key: "businessProfile", label: "Business Profile" },
  { key: "basicWebsiteBuilder", label: "Basic Website Builder" },
  { key: "basicTemplatesOnly", label: "Restrict to Basic Templates Only" },
  { key: "limitedCustomization", label: "Limit Advanced Customization" },
  { key: "websitePreview", label: "Website Preview" },
  { key: "basicHostedPublishing", label: "Hosted Slug Website Publishing" },
  { key: "premiumTemplates", label: "All Premium Templates" },
  { key: "advancedCustomization", label: "Advanced Typography & Design Controls" },
  { key: "advancedAnimations", label: "Configurable Animations" },
  { key: "customDomains", label: "Custom Domain & SSL" },
  { key: "advancedSeo", label: "Advanced SEO & Audit Engine" },
  { key: "googleSearchConsole", label: "Google Search Console" },
  { key: "googleBusinessProfile", label: "Google Business Profile" },
  { key: "staffManagement", label: "Staff Role Management" },
  { key: "advancedAnalytics", label: "Advanced Analytics" },
  { key: "removePlatformBranding", label: "Remove Platform Branding" },
];

export function ManualPaymentAndLifecyclePanel({
  overview,
  preselectedEnquiry,
  onClearPreselectedEnquiry,
  onUpdated,
}: {
  overview: MasterBillingOverviewBundle;
  preselectedEnquiry?: PharmacyMembershipEnquiryRecord | null;
  onClearPreselectedEnquiry?: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [accountQuery, setAccountQuery] = useState("");
  const [selectedPharmacyId, setSelectedPharmacyId] = useState<string>(
    preselectedEnquiry?.pharmacy_id ?? overview.pharmacies[0]?.id ?? ""
  );
  const [selectedEnquiryId, setSelectedEnquiryId] = useState<string>(
    preselectedEnquiry?.id ?? ""
  );
  const [duration, setDuration] = useState<BillingDuration>(
    (preselectedEnquiry?.billing_duration as BillingDuration) || "monthly"
  );

  const serverQuote = useMemo(
    () =>
      computePremiumDurationPricing(duration, {
        tax_enabled: overview.billingSettings.tax_enabled,
        tax_rate_percent: overview.billingSettings.tax_rate_percent,
        tax_configuration_status: overview.billingSettings.tax_configuration_status,
      }),
    [duration, overview.billingSettings]
  );

  const [amountReceived, setAmountReceived] = useState<string>(
    String(serverQuote.totalPayableInr)
  );
  const [paymentMethod, setPaymentMethod] = useState<
    "upi" | "qr" | "bank_transfer" | "cash" | "other"
  >("upi");
  const [utrReference, setUtrReference] = useState("");
  const [adminNotes, setAdminNotes] = useState("");
  const [preserveRemaining, setPreserveRemaining] = useState(true);
  const [customExpiry, setCustomExpiry] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Lifecycle Management State
  const [lifecycleOp, setLifecycleOp] = useState<
    | "extend_trial"
    | "extend_membership"
    | "adjust_expiry"
    | "grant_complimentary"
    | "suspend"
    | "reactivate"
  >("extend_trial");
  const [lifecycleDays, setLifecycleDays] = useState("7");
  const [lifecycleExpiry, setLifecycleExpiry] = useState("");
  const [lifecycleReason, setLifecycleReason] = useState("");
  const [submittingLifecycle, setSubmittingLifecycle] = useState(false);

  const matchingPharmacies = useMemo(() => {
    const q = accountQuery.trim().toLowerCase();
    if (!q) return overview.pharmacies;
    return overview.pharmacies.filter(
      (p) =>
        p.pharmacy_code.toLowerCase().includes(q) ||
        p.pharmacy_name.toLowerCase().includes(q) ||
        (p.owner_name ?? "").toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        (p.phone ?? "").toLowerCase().includes(q) ||
        (p.city ?? "").toLowerCase().includes(q) ||
        (p.slug ?? "").toLowerCase().includes(q)
    );
  }, [overview.pharmacies, accountQuery]);

  const activePharmacy = overview.pharmacies.find((p) => p.id === selectedPharmacyId) ?? null;
  const pharmacySub = overview.subscriptions.find((s) => s.pharmacy_id === selectedPharmacyId) ?? null;
  const openEnquiriesForPharmacy = (overview.pharmacyEnquiries ?? []).filter(
    (e) =>
      e.pharmacy_id === selectedPharmacyId &&
      ["initiated", "pending", "under_review", "payment_verified"].includes(e.status)
  );

  const handleSelectDuration = (next: BillingDuration) => {
    setDuration(next);
    const quote = computePremiumDurationPricing(next, {
      tax_enabled: overview.billingSettings.tax_enabled,
      tax_rate_percent: overview.billingSettings.tax_rate_percent,
      tax_configuration_status: overview.billingSettings.tax_configuration_status,
    });
    setAmountReceived(String(quote.totalPayableInr));
  };

  const handleVerifyManualPayment = async () => {
    if (!selectedPharmacyId) {
      toast.error("Select a pharmacy first.");
      return;
    }
    setSubmittingPayment(true);
    try {
      const res = await verifyManualPayment({
        pharmacyId: selectedPharmacyId,
        billingDuration: duration,
        amountReceivedInr: Number(amountReceived),
        paymentMethod,
        utrReference: utrReference.trim(),
        enquiryId: selectedEnquiryId || null,
        adminNotes: adminNotes.trim() || undefined,
        preserveRemainingTime: preserveRemaining,
        customExpiresAt: customExpiry ? new Date(customExpiry).toISOString() : null,
        overrideReason: overrideReason.trim() || undefined,
      });

      toast.success(
        `Payment verified! Invoice ${res.invoiceNumber} issued; active until ${res.periodEnd.slice(0, 10)}.`
      );
      setUtrReference("");
      setAdminNotes("");
      setOverrideReason("");
      setCustomExpiry("");
      setSelectedEnquiryId("");
      onClearPreselectedEnquiry?.();
      await onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Manual verification failed.");
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleLifecycleSubmit = async () => {
    if (!selectedPharmacyId) {
      toast.error("Select a pharmacy first.");
      return;
    }
    if (lifecycleReason.trim().length < 5) {
      toast.error("Provide a clear audit reason (minimum 5 characters).");
      return;
    }
    setSubmittingLifecycle(true);
    try {
      const res = await manageMembershipLifecycle({
        pharmacyId: selectedPharmacyId,
        operation: lifecycleOp,
        reason: lifecycleReason.trim(),
        days: ["extend_trial", "extend_membership"].includes(lifecycleOp)
          ? Number.parseInt(lifecycleDays, 10) || 7
          : null,
        targetExpiresAt:
          ["adjust_expiry", "grant_complimentary", "reactivate"].includes(lifecycleOp) &&
          lifecycleExpiry
            ? new Date(lifecycleExpiry).toISOString()
            : null,
        billingDuration: lifecycleOp === "grant_complimentary" ? duration : null,
      });
      toast.success(
        `Updated status to ${res.status}${res.expiresAt ? ` (expires ${res.expiresAt.slice(0, 10)})` : ""}.`
      );
      setLifecycleReason("");
      setLifecycleExpiry("");
      await onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Membership lifecycle update failed.");
    } finally {
      setSubmittingLifecycle(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Pharmacy Selector Card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Search className="h-4 w-4 text-teal-600" />
            Select Pharmacy by Account ID (PRX-...), Name, Email, Mobile, City, or Slug
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Quick Filter Pharmacies</Label>
            <Input
              placeholder="Search PRX-8F29A731, City Pharmacy, mobile, email..."
              value={accountQuery}
              onChange={(e) => setAccountQuery(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Target Pharmacy ({matchingPharmacies.length} matches)</Label>
            <Select
              value={selectedPharmacyId}
              onValueChange={(id) => {
                setSelectedPharmacyId(id);
                setSelectedEnquiryId("");
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Choose pharmacy" />
              </SelectTrigger>
              <SelectContent>
                {matchingPharmacies.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.pharmacy_code} — {p.pharmacy_name} ({p.city || p.pharmacy_type})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {activePharmacy && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3 text-xs md:col-span-2">
              <div className="space-y-0.5">
                <p className="font-semibold text-foreground">
                  {activePharmacy.pharmacy_name}{" "}
                  <span className="font-mono text-teal-700 dark:text-teal-400">
                    ({activePharmacy.pharmacy_code})
                  </span>
                </p>
                <p className="text-muted-foreground">
                  {activePharmacy.email} {activePharmacy.phone ? `· ${activePharmacy.phone}` : ""}
                  {activePharmacy.slug ? ` · /site/${activePharmacy.slug}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={pharmacySub?.status ?? "none"} />
                {pharmacySub?.is_complimentary && <Badge variant="secondary">Complimentary</Badge>}
                <span className="text-muted-foreground">
                  Expiry:{" "}
                  {pharmacySub?.status === "trialing" && pharmacySub.trial_ends_at
                    ? pharmacySub.trial_ends_at.slice(0, 10)
                    : pharmacySub?.current_period_end
                      ? pharmacySub.current_period_end.slice(0, 10)
                      : "—"}
                </span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Manual UPI / QR Verification Form */}
        <Card className="border-emerald-200 dark:border-emerald-900">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CreditCard className="h-4 w-4 text-emerald-600" />
              Verify Manual Payment &amp; Activate Membership
            </CardTitle>
            <CardDescription>
              Atomically records verified UPI/QR receipt, enforces UTR uniqueness, issues invoice, preserves valid remaining paid time, and unlocks Premium.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            {openEnquiriesForPharmacy.length > 0 && (
              <div className="space-y-1.5">
                <Label>Link Existing Enquiry (Optional)</Label>
                <Select
                  value={selectedEnquiryId || "none"}
                  onValueChange={(val) => {
                    if (val === "none") {
                      setSelectedEnquiryId("");
                    } else {
                      setSelectedEnquiryId(val);
                      const enq = openEnquiriesForPharmacy.find((x) => x.id === val);
                      if (enq?.billing_duration && BILLING_DURATIONS.includes(enq.billing_duration as BillingDuration)) {
                        handleSelectDuration(enq.billing_duration as BillingDuration);
                      }
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Standalone manual activation" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Standalone (no enquiry linked)</SelectItem>
                    {openEnquiriesForPharmacy.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.enquiry_code || e.id.slice(0, 8)} — {e.billing_duration} (
                        {formatInrExact((e.quoted_amount_paise || 0) / 100)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Billing Duration</Label>
                <Select
                  value={duration}
                  onValueChange={(v) => handleSelectDuration(v as BillingDuration)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BILLING_DURATIONS.map((d) => {
                      const def = PREMIUM_DURATION_CATALOG[d];
                      return (
                        <SelectItem key={d} value={d}>
                          {def.label} ({formatInrExact(def.netAmountPaise / 100)})
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Payment Method</Label>
                <Select
                  value={paymentMethod}
                  onValueChange={(v) =>
                    setPaymentMethod(v as "upi" | "qr" | "bank_transfer" | "cash" | "other")
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="upi">UPI Transfer</SelectItem>
                    <SelectItem value="qr">UPI QR Scan</SelectItem>
                    <SelectItem value="bank_transfer">Bank Transfer (IMPS/NEFT)</SelectItem>
                    <SelectItem value="cash">Cash Receipt</SelectItem>
                    <SelectItem value="other">Other Authorized</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Actual Payment Received (INR)</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={amountReceived}
                  onChange={(e) => setAmountReceived(e.target.value)}
                />
                <p className="text-[11px] text-muted-foreground">
                  Authoritative quote: {formatInrExact(serverQuote.totalPayableInr)}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label>UPI Transaction Reference / UTR *</Label>
                <Input
                  placeholder="e.g. UTR501928374651"
                  value={utrReference}
                  onChange={(e) => setUtrReference(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <p className="font-medium text-foreground">
                  Preserve Remaining Valid Paid Time
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Adds {serverQuote.durationMonths} calendar month(s) from current paid expiry if active.
                </p>
              </div>
              <Switch
                checked={preserveRemaining}
                onCheckedChange={setPreserveRemaining}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Custom Expiry Override (Optional)</Label>
                <Input
                  type="datetime-local"
                  value={customExpiry}
                  onChange={(e) => setCustomExpiry(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Override Audit Reason (if custom amount/expiry)</Label>
                <Input
                  placeholder="Reason if overriding calculated value..."
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Admin Verification Notes</Label>
              <Textarea
                rows={2}
                placeholder="Verified in bank statement / UPI app..."
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
              />
            </div>

            <Button
              type="button"
              disabled={submittingPayment || !selectedPharmacyId || utrReference.trim().length < 4}
              onClick={() => void handleVerifyManualPayment()}
              className="w-full gap-2 bg-emerald-600 text-white hover:bg-emerald-700"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submittingPayment
                ? "Verifying & Activating..."
                : "Confirm Payment & Activate Premium Membership"}
            </Button>
          </CardContent>
        </Card>

        {/* Lifecycle Controls (Trials, Expiry, Complimentary, Suspend) */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="h-4 w-4 text-teal-600" />
              Trial, Expiry, Complimentary &amp; Suspension Controls
            </CardTitle>
            <CardDescription>
              Every action requires a mandatory audit reason and logs before/after timestamps. Complimentary grants never inflate paid revenue.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <Label>Governance Operation</Label>
              <Select
                value={lifecycleOp}
                onValueChange={(v) => setLifecycleOp(v as typeof lifecycleOp)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="extend_trial">Extend Free Trial (days)</SelectItem>
                  <SelectItem value="extend_membership">Extend Membership (days)</SelectItem>
                  <SelectItem value="adjust_expiry">Set Specific Expiry Date</SelectItem>
                  <SelectItem value="grant_complimentary">
                    Grant Complimentary Access (Excluded from Paid Revenue)
                  </SelectItem>
                  <SelectItem value="suspend">Suspend Account / Access</SelectItem>
                  <SelectItem value="reactivate">Reactivate Account / Access</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {lifecycleOp === "grant_complimentary" && (
              <div className="flex items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-200">
                <Gift className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Complimentary Premium access unlocks full features without creating any payment transaction. Verified revenue metrics remain strictly unaffected.
                </span>
              </div>
            )}

            {["extend_trial", "extend_membership"].includes(lifecycleOp) && (
              <div className="space-y-1.5">
                <Label>Days to Extend</Label>
                <Input
                  type="number"
                  min={1}
                  max={1095}
                  value={lifecycleDays}
                  onChange={(e) => setLifecycleDays(e.target.value)}
                />
              </div>
            )}

            {["adjust_expiry", "grant_complimentary", "reactivate"].includes(lifecycleOp) && (
              <div className="space-y-1.5">
                <Label>
                  Target Expiry Date/Time{" "}
                  {lifecycleOp === "grant_complimentary" ? "(or defaults to selected duration)" : ""}
                </Label>
                <Input
                  type="datetime-local"
                  value={lifecycleExpiry}
                  onChange={(e) => setLifecycleExpiry(e.target.value)}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Mandatory Audit Reason (min 5 characters) *</Label>
              <Textarea
                rows={3}
                placeholder="Explain why this trial extension, complimentary access, override, or suspension is being applied..."
                value={lifecycleReason}
                onChange={(e) => setLifecycleReason(e.target.value)}
              />
            </div>

            <Button
              type="button"
              variant={lifecycleOp === "suspend" ? "destructive" : "default"}
              disabled={submittingLifecycle || !selectedPharmacyId || lifecycleReason.trim().length < 5}
              onClick={() => void handleLifecycleSubmit()}
              className="w-full"
            >
              {submittingLifecycle ? "Applying Update..." : "Apply Audited Membership Change"}
            </Button>

            {lifecycleOp === "suspend" && (
              <p className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400">
                <ShieldAlert className="h-3.5 w-3.5" />
                Suspending restricts editing/paid capabilities while preserving all pharmacy websites, compliance documents, and audit logs.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function MasterPharmacyEnquiriesManager({
  overview,
  onStartManualVerify,
  onUpdated,
}: {
  overview: MasterBillingOverviewBundle;
  onStartManualVerify: (enquiry: PharmacyMembershipEnquiryRecord) => void;
  onUpdated: () => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  const pharmacyMap = useMemo(
    () => new Map(overview.pharmacies.map((p) => [p.id, p])),
    [overview.pharmacies]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (overview.pharmacyEnquiries ?? []).filter((e) => {
      if (statusFilter !== "all" && e.status !== statusFilter) return false;
      if (!q) return true;
      const pharm = e.pharmacy_id ? pharmacyMap.get(e.pharmacy_id) : null;
      return (
        (e.enquiry_code ?? "").toLowerCase().includes(q) ||
        (e.pharmacy_account_id ?? "").toLowerCase().includes(q) ||
        (pharm?.pharmacy_name ?? "").toLowerCase().includes(q) ||
        (pharm?.email ?? "").toLowerCase().includes(q)
      );
    });
  }, [overview.pharmacyEnquiries, pharmacyMap, search, statusFilter]);

  const handleStatusChange = async (
    enquiryId: string,
    status: "pending" | "under_review" | "payment_verified" | "cancelled"
  ) => {
    setBusyId(enquiryId);
    try {
      await updatePharmacyEnquiryStatus({ enquiryId, status });
      toast.success(`Enquiry status updated to ${status.replace("_", " ")}.`);
      await onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update enquiry status.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">WhatsApp Pharmacy Membership Enquiries</CardTitle>
            <CardDescription>
              Review ENQ-YYYY-XXXX requests and jump straight into manual payment verification when payment arrives.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              className="w-60"
              placeholder="Search ENQ-..., PRX-..., pharmacy..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="initiated">Initiated</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="under_review">Under Review</SelectItem>
                <SelectItem value="payment_verified">Payment Verified</SelectItem>
                <SelectItem value="activated">Activated</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {filtered.length === 0 ? (
          <p className="rounded-md border bg-muted/30 p-4 text-xs text-muted-foreground">
            No post-onboarding WhatsApp membership enquiries match your filter.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Enquiry &amp; Account ID</TableHead>
                <TableHead>Pharmacy</TableHead>
                <TableHead>Duration &amp; Quote</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((enq) => {
                const pharm = enq.pharmacy_id ? pharmacyMap.get(enq.pharmacy_id) : null;
                return (
                  <TableRow key={enq.id}>
                    <TableCell className="font-mono text-xs">
                      <p className="font-semibold">{enq.enquiry_code || enq.id.slice(0, 8)}</p>
                      <p className="text-muted-foreground">{enq.pharmacy_account_id || pharm?.pharmacy_code}</p>
                    </TableCell>
                    <TableCell className="text-xs">
                      <p className="font-medium">{pharm?.pharmacy_name ?? "Pharmacy"}</p>
                      <p className="text-muted-foreground">{formatDateTime(enq.created_at)}</p>
                    </TableCell>
                    <TableCell className="text-xs">
                      <p className="capitalize">{(enq.billing_duration || "monthly").replace("_", " ")}</p>
                      <p className="font-semibold">
                        {formatInrExact((enq.quoted_amount_paise || 0) / 100)}
                      </p>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={enq.status === "activated" ? "verified" : enq.status}
                        label={enq.status.replace("_", " ")}
                      />
                    </TableCell>
                    <TableCell className="text-right space-x-1.5">
                      {["initiated", "pending", "under_review", "payment_verified"].includes(enq.status) && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyId === enq.id}
                            onClick={() => onStartManualVerify(enq)}
                          >
                            Verify &amp; Activate
                          </Button>
                          {enq.status === "initiated" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyId === enq.id}
                              onClick={() => void handleStatusChange(enq.id, "under_review")}
                            >
                              Mark Review
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyId === enq.id}
                            onClick={() => void handleStatusChange(enq.id, "cancelled")}
                          >
                            Cancel
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export function MasterEntitlementSettingsPanel({
  billingSettings,
  onUpdated,
}: {
  billingSettings: BillingSettings;
  onUpdated: () => Promise<void>;
}) {
  const [trialMatrix, setTrialMatrix] = useState<FeatureEntitlementMatrix>({
    ...DEFAULT_TRIAL_ENTITLEMENTS,
    ...(billingSettings.trial_entitlements ?? {}),
  });
  const [premiumMatrix, setPremiumMatrix] = useState<FeatureEntitlementMatrix>({
    ...DEFAULT_PREMIUM_ENTITLEMENTS,
    ...(billingSettings.premium_entitlements ?? {}),
  });
  const [expiredMode, setExpiredMode] = useState<ExpiredPublicSiteMode>(
    billingSettings.expired_public_site_mode ?? "show_expired_notice"
  );
  const [expiredAllowEdit, setExpiredAllowEdit] = useState(
    Boolean(billingSettings.expired_allow_editing)
  );
  const [manualUpiId, setManualUpiId] = useState(billingSettings.manual_upi_id ?? "");
  const [manualInstructions, setManualInstructions] = useState(
    billingSettings.manual_payment_instructions ?? ""
  );
  const [razorpayActive, setRazorpayActive] = useState(
    Boolean(billingSettings.razorpay_active)
  );
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await updateEntitlementPolicy({
        trial_entitlements: trialMatrix,
        premium_entitlements: premiumMatrix,
        expired_public_site_mode: expiredMode,
        expired_allow_editing: expiredAllowEdit,
        manual_upi_id: manualUpiId.trim() || null,
        manual_payment_instructions: manualInstructions.trim() || null,
        razorpay_active: razorpayActive,
      });
      toast.success("Server-side membership entitlements and expiry policies saved.");
      await onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save entitlement policy.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Settings2 className="h-4 w-4 text-teal-600" />
            Membership Feature Entitlements Matrix &amp; Expiry Policy
          </CardTitle>
          <CardDescription>
            Enforced server-side across backend APIs, domain creation, Google integrations, and Website Builder.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 text-xs">
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-2 rounded-lg border p-4">
              <h3 className="text-sm font-semibold">Free Trial Capabilities</h3>
              {ENTITLEMENT_LABELS.map(({ key, label }) => (
                <div key={`trial-${key}`} className="flex items-center justify-between py-1">
                  <span>{label}</span>
                  <Switch
                    checked={Boolean(trialMatrix[key])}
                    onCheckedChange={(checked) =>
                      setTrialMatrix((prev) => ({ ...prev, [key]: checked }))
                    }
                  />
                </div>
              ))}
            </div>

            <div className="space-y-2 rounded-lg border p-4">
              <h3 className="text-sm font-semibold">Premium Membership Capabilities</h3>
              {ENTITLEMENT_LABELS.map(({ key, label }) => (
                <div key={`prem-${key}`} className="flex items-center justify-between py-1">
                  <span>{label}</span>
                  <Switch
                    checked={Boolean(premiumMatrix[key])}
                    onCheckedChange={(checked) =>
                      setPremiumMatrix((prev) => ({ ...prev, [key]: checked }))
                    }
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-4 rounded-lg border bg-muted/20 p-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Expired Public Website Behavior</Label>
              <Select
                value={expiredMode}
                onValueChange={(v) => setExpiredMode(v as ExpiredPublicSiteMode)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="show_expired_notice">
                    Show Expired Membership Notice on Public Website
                  </SelectItem>
                  <SelectItem value="keep_live_read_only">
                    Keep Public Website Live (Read-Only Dashboard)
                  </SelectItem>
                  <SelectItem value="take_offline">
                    Temporarily Unpublish / Take Offline Until Renewed
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between rounded-lg border bg-card p-3">
              <div>
                <p className="font-medium">Allow Non-Premium Draft Editing After Expiry</p>
                <p className="text-[11px] text-muted-foreground">
                  Off by default; billing access and data preservation always remain enabled.
                </p>
              </div>
              <Switch
                checked={expiredAllowEdit}
                onCheckedChange={setExpiredAllowEdit}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Official Manual UPI ID (Optional Reference)</Label>
              <Input
                placeholder="priosispharma@upi"
                value={manualUpiId}
                onChange={(e) => setManualUpiId(e.target.value)}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border bg-card p-3">
              <div>
                <p className="font-medium">Enable Optional Online Razorpay Checkout</p>
                <p className="text-[11px] text-muted-foreground">
                  Inactive by default under the manual WhatsApp + UPI/QR model.
                </p>
              </div>
              <Switch
                checked={razorpayActive}
                onCheckedChange={setRazorpayActive}
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label>Manual Payment Instructions</Label>
              <Textarea
                rows={2}
                value={manualInstructions}
                onChange={(e) => setManualInstructions(e.target.value)}
              />
            </div>
          </div>

          <Button type="button" onClick={() => void handleSave()} disabled={saving}>
            <ShieldCheck className="mr-2 h-4 w-4" />
            {saving ? "Saving Policy..." : "Save Entitlement & Expiry Policy"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
