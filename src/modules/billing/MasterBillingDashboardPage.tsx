import { useContext } from "react";
import { AuthContext } from "@/modules/auth/auth-context";
import { MasterMembershipEnquiriesPanel } from "@/modules/billing/MasterMembershipEnquiriesPanel";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  DollarSign,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import {
  assignOrAdjustSubscription,
  getMasterBillingOverview,
  issueTransactionRefund,
  type MasterBillingOverviewBundle,
  updatePlatformBillingSettings,
  upsertSubscriptionPlan,
} from "@/services/billingService";
import type {
  BillingInvoice,
  PaymentTransaction,
  PharmacyType,
  SubscriptionPlan,
  SubscriptionStatus,
} from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import {
  ManualPaymentAndLifecyclePanel,
  MasterEntitlementSettingsPanel,
  MasterPharmacyEnquiriesManager,
} from "@/modules/billing/MasterManualMembershipTools";
import type { PharmacyMembershipEnquiryRecord } from "@/services/billingService";
import { InvoiceModal } from "@/modules/billing/InvoiceModal";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function formatInr(amount: number): string {
  return `INR ${Number(amount || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function MasterMembershipEnquiriesTab({
  plans,
}: {
  plans: ReadonlyArray<{ id: string; name: string }>;
}) {
  const auth = useContext(AuthContext);

  const accountId = auth?.userId;

  const authorization =
    auth?.isAuthenticated === true &&
    auth.isLoading === false &&
    auth.profile?.role === "super_admin" &&
    auth.profile.is_active === true &&
    auth.profile.id === accountId &&
    auth.paymentReady === true &&
    accountId
      ? auth.capturePaymentSession?.(accountId)
      : null;

  if (
    !accountId ||
    !authorization ||
    authorization.accountId !== accountId ||
    !authorization.isCurrent()
  ) {
    return (
      <div
        role="status"
        className="rounded-lg border p-6 text-sm text-muted-foreground"
      >
        Waiting for a verified administrator session.
      </div>
    );
  }

  return (
    <MasterMembershipEnquiriesPanel
      accountId={accountId}
      authorization={authorization}
      plans={plans}
    />
  );
}

export function MasterBillingDashboardPage() {
  const [overview, setOverview] = useState<MasterBillingOverviewBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [activeTab, setActiveTab] = useState("subscriptions");
  const [preselectedEnquiry, setPreselectedEnquiry] = useState<PharmacyMembershipEnquiryRecord | null>(null);
  const [search, setSearch] = useState("");
  const [orgFilter, setOrgFilter] = useState("all");
  const [planFilter, setPlanFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");

  // Modals
  const [selectedInvoice, setSelectedInvoice] = useState<BillingInvoice | null>(null);
  const [refundTarget, setRefundTarget] = useState<PaymentTransaction | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [issuingRefund, setIssuingRefund] = useState(false);

  // Plan Dialog
  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string | undefined>(undefined);
  const [planCode, setPlanCode] = useState("");
  const [planName, setPlanName] = useState("");
  const [planDesc, setPlanDesc] = useState("");
  const [planMonthly, setPlanMonthly] = useState("1499");
  const [planAnnual, setPlanAnnual] = useState("14990");
  const [planTrialDays, setPlanTrialDays] = useState("14");
  const [planMaxDomains, setPlanMaxDomains] = useState("1");
  const [planMaxStaff, setPlanMaxStaff] = useState("3");
  const [planMaxWebsites, setPlanMaxWebsites] = useState("1");
  const [planMaxStorage, setPlanMaxStorage] = useState("500");
  const [planSupport, setPlanSupport] = useState<"community" | "standard" | "priority" | "dedicated">("standard");
  const [planRetail, setPlanRetail] = useState(true);
  const [planHospital, setPlanHospital] = useState(true);
  const [planGsc, setPlanGsc] = useState(false);
  const [planGbp, setPlanGbp] = useState(false);
  const [planHospitalPricing, setPlanHospitalPricing] = useState(false);
  const [planFeaturesText, setPlanFeaturesText] = useState("");
  const [planActive, setPlanActive] = useState(true);
  const [savingPlan, setSavingPlan] = useState(false);

  // Assign Subscription Dialog
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignPharmacyId, setAssignPharmacyId] = useState("");
  const [assignPlanId, setAssignPlanId] = useState("");
  const [assignStatus, setAssignStatus] = useState<SubscriptionStatus>("active");
  const [assignCycle, setAssignCycle] = useState<"monthly" | "annual">("monthly");
  const [assignNotes, setAssignNotes] = useState("");
  const [assigning, setAssigning] = useState(false);

  // Billing Settings State
  const [graceDays, setGraceDays] = useState("7");
  const [taxEnabled, setTaxEnabled] = useState(false);
  const [taxLabel, setTaxLabel] = useState("Tax (Configurable)");
  const [taxRate, setTaxRate] = useState("0");
  const [taxRegNo, setTaxRegNo] = useState("");
  const [sellerName, setSellerName] = useState("PRIOSIS PHARMA");
  const [invoicePrefix, setInvoicePrefix] = useState("INV");
  const [savingSettings, setSavingSettings] = useState(false);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getMasterBillingOverview();
      setOverview(data);
      const bs = data.billingSettings;
      setGraceDays(String(bs.grace_period_days));
      setTaxEnabled(bs.tax_enabled);
      setTaxLabel(bs.tax_label);
      setTaxRate(String(bs.tax_rate_percent));
      setTaxRegNo(bs.tax_registration_number ?? "");
      setSellerName(bs.seller_legal_name);
      setInvoicePrefix(bs.invoice_prefix);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Master Billing Dashboard.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openPlanEditor = (plan?: SubscriptionPlan) => {
    if (!plan) {
      setEditingPlanId(undefined);
      setPlanCode("");
      setPlanName("");
      setPlanDesc("");
      setPlanMonthly("1999");
      setPlanAnnual("19990");
      setPlanTrialDays("14");
      setPlanMaxDomains("1");
      setPlanMaxStaff("5");
      setPlanMaxWebsites("1");
      setPlanMaxStorage("1024");
      setPlanSupport("standard");
      setPlanRetail(true);
      setPlanHospital(true);
      setPlanGsc(false);
      setPlanGbp(false);
      setPlanHospitalPricing(false);
      setPlanFeaturesText("Custom Domain & SSL\nStructured Website Builder");
      setPlanActive(true);
    } else {
      setEditingPlanId(plan.id);
      setPlanCode(plan.code);
      setPlanName(plan.name);
      setPlanDesc(plan.description ?? "");
      setPlanMonthly(String(plan.monthly_price_inr));
      setPlanAnnual(String(plan.annual_price_inr));
      setPlanTrialDays(String(plan.trial_days ?? 14));
      setPlanMaxDomains(String(plan.max_custom_domains));
      setPlanMaxStaff(String(plan.max_staff_members));
      setPlanMaxWebsites(String(plan.max_websites ?? 1));
      setPlanMaxStorage(String(plan.max_storage_mb ?? 500));
      setPlanSupport(plan.support_level ?? "standard");
      const types = plan.supported_pharmacy_types ?? ["retail", "hospital"];
      setPlanRetail(types.includes("retail"));
      setPlanHospital(types.includes("hospital"));
      setPlanGsc(Boolean(plan.feature_flags?.googleSearchConsole));
      setPlanGbp(Boolean(plan.feature_flags?.googleBusinessProfile));
      setPlanHospitalPricing(Boolean(plan.feature_flags?.hospitalPricing));
      setPlanFeaturesText((plan.features ?? []).join("\n"));
      setPlanActive(plan.is_active);
    }
    setPlanDialogOpen(true);
  };

  const handleSavePlan = async () => {
    const supportedTypes: PharmacyType[] = [];
    if (planRetail) supportedTypes.push("retail");
    if (planHospital) supportedTypes.push("hospital");
    if (supportedTypes.length === 0) {
      toast.error("Select at least Retail or Hospital pharmacy support.");
      return;
    }

    setSavingPlan(true);
    try {
      await upsertSubscriptionPlan(
        {
          code: planCode.trim().toLowerCase(),
          name: planName.trim(),
          description: planDesc.trim() || null,
          monthly_price_inr: Number(planMonthly) || 0,
          annual_price_inr: Number(planAnnual) || 0,
          trial_days: Number.parseInt(planTrialDays, 10) || 0,
          max_custom_domains: Number.parseInt(planMaxDomains, 10) || 1,
          max_staff_members: Number.parseInt(planMaxStaff, 10) || 1,
          max_websites: Number.parseInt(planMaxWebsites, 10) || 1,
          max_storage_mb: Number.parseInt(planMaxStorage, 10) || 500,
          support_level: planSupport,
          supported_pharmacy_types: supportedTypes,
          feature_flags: {
            customDomains: true,
            googleSearchConsole: planGsc,
            googleBusinessProfile: planGbp,
            seoAuditEngine: true,
            hospitalPricing: planHospitalPricing,
            prioritySupport: planSupport === "priority" || planSupport === "dedicated",
          },
          features: planFeaturesText
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
          is_active: planActive,
          sort_order: 0,
        },
        editingPlanId
      );
      toast.success(editingPlanId ? "Subscription plan updated." : "Subscription plan created.");
      setPlanDialogOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save subscription plan.");
    } finally {
      setSavingPlan(false);
    }
  };

  const handleAssignSubscription = async () => {
    if (!assignPharmacyId || !assignPlanId) return;
    setAssigning(true);
    try {
      await assignOrAdjustSubscription({
        pharmacyId: assignPharmacyId,
        planId: assignPlanId,
        status: assignStatus,
        billingCycle: assignCycle,
        notes: assignNotes.trim() || undefined,
      });
      toast.success("Pharmacy subscription updated by Master Admin.");
      setAssignOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to assign subscription.");
    } finally {
      setAssigning(false);
    }
  };

  const handleSaveSettings = async () => {
    const normalizedInvoicePrefix = invoicePrefix.trim().toUpperCase();

    if (!/^[A-Z0-9]{2,3}$/.test(normalizedInvoicePrefix)) {
      toast.error("Invoice prefix must contain 2-3 uppercase letters or digits.");
      return;
    }

    setSavingSettings(true);
    try {
      await updatePlatformBillingSettings({
        grace_period_days: Number.parseInt(graceDays, 10) || 0,
        tax_enabled: taxEnabled,
        tax_label: taxLabel.trim() || "Tax (Configurable)",
        tax_rate_percent: Number(taxRate) || 0,
        tax_registration_number: taxRegNo.trim() || null,
        seller_legal_name: sellerName.trim() || "PRIOSIS PHARMA",
        invoice_prefix: normalizedInvoicePrefix,
      });
      toast.success("Billing, grace period, and tax configuration saved.");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update billing settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleIssueRefund = async () => {
    if (!refundTarget) return;
    setIssuingRefund(true);
    try {
      await issueTransactionRefund({
        pharmacyId: refundTarget.pharmacy_id,
        transactionId: refundTarget.id,
        amountInr: refundAmount.trim() ? Number(refundAmount) : undefined,
        reason: refundReason.trim(),
      });
      toast.success("Refund processed and confirmed with payment provider.");
      setRefundTarget(null);
      setRefundAmount("");
      setRefundReason("");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Refund request failed.");
    } finally {
      setIssuingRefund(false);
    }
  };

  const subscriptionRows = useMemo(() => {
    if (!overview) return [];
    const planMap = new Map(overview.plans.map((p) => [p.id, p]));
    const subMap = new Map(overview.subscriptions.map((s) => [s.pharmacy_id, s]));
    const term = search.trim().toLowerCase();

    return overview.pharmacies
      .map((pharmacy) => {
        const sub = subMap.get(pharmacy.id) ?? null;
        const plan = sub ? planMap.get(sub.plan_id) ?? null : null;
        return { pharmacy, sub, plan };
      })
      .filter(({ pharmacy, sub, plan }) => {
        if (orgFilter !== "all" && pharmacy.organization_id !== orgFilter) return false;
        if (planFilter !== "all" && sub?.plan_id !== planFilter) return false;
        if (statusFilter !== "all" && (sub?.status ?? "none") !== statusFilter) return false;
        if (paymentFilter !== "all" && (sub?.payment_status ?? "none") !== paymentFilter) return false;
        if (!term) return true;
        return (
          pharmacy.pharmacy_name.toLowerCase().includes(term) ||
          pharmacy.pharmacy_code.toLowerCase().includes(term) ||
          pharmacy.email.toLowerCase().includes(term) ||
          (pharmacy.owner_name ?? "").toLowerCase().includes(term) ||
          (pharmacy.phone ?? "").toLowerCase().includes(term) ||
          (pharmacy.city ?? "").toLowerCase().includes(term) ||
          (pharmacy.slug ?? "").toLowerCase().includes(term) ||
          (plan?.name ?? "").toLowerCase().includes(term)
        );
      });
  }, [overview, search, orgFilter, planFilter, statusFilter, paymentFilter]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (error || !overview) {
    return <ErrorState message={error || "Unable to load Master Billing Dashboard."} />;
  }

  const pharmacyNameMap = new Map(overview.pharmacies.map((p) => [p.id, p.pharmacy_name]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription & Billing Management"
        description="Manage configurable plans, pharmacy subscriptions, verified Razorpay payments, refunds, invoices, and configurable tax policies."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => openPlanEditor()}>
              <Plus className="mr-1.5 h-4 w-4" />
              New Plan
            </Button>
            <Button variant="outline" size="sm" onClick={() => void loadData()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Refresh
            </Button>
          </div>
        }
      />

      {!overview.gatewayStatus.configured && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">
              Payment Provider Adapter ({overview.gatewayStatus.provider}) Not Configured
            </p>
            <p className="mt-1 text-amber-800">
              Missing server credentials:{" "}
              <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">
                {overview.gatewayStatus.missing.join(", ")}
              </code>
              . Revenue calculations strictly exclude pending, failed, or unverified payments.
            </p>
          </div>
        </div>
      )}

      {/* Revenue Metrics Strictly Derived from Confirmed Transactions */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Gross Confirmed Collected"
          value={formatInr(overview.metrics.grossCollected)}
          subtitle={`Refunds: ${formatInr(overview.metrics.totalRefunds)}`}
          icon={DollarSign}
          accent="teal"
        />
        <StatCard
          title="Net Collected Revenue"
          value={formatInr(overview.metrics.netCollected)}
          subtitle="Gross minus processed refunds"
          icon={CreditCard}
          accent="navy"
        />
        <StatCard
          title="Active / Trial Subscriptions"
          value={`${overview.metrics.activeSubscriptions} / ${overview.metrics.trialSubscriptions}`}
          subtitle={`${overview.metrics.totalSubscriptions} total tracked`}
          icon={CheckCircle2}
          accent="teal"
        />
        <StatCard
          title="Expired / Cancelled / Failures"
          value={`${overview.metrics.expiredSubscriptions} / ${overview.metrics.canceledSubscriptions} / ${overview.metrics.paymentFailures}`}
          subtitle={`${overview.metrics.pastDueSubscriptions} in grace/past due`}
          icon={ShieldAlert}
          accent="amber"
        />
      </div>

      {/* Super Admin Membership Lifecycle KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] font-medium text-muted-foreground">Active Free Trials</p>
          <p className="mt-1 text-xl font-bold text-teal-700">
            {overview.metrics.activeFreeTrials ?? overview.metrics.trialSubscriptions}
          </p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] font-medium text-muted-foreground">Paid Plans (1M / 6M / 12M)</p>
          <p className="mt-1 text-xl font-bold">
            {overview.metrics.monthlyMembers ?? 0} / {overview.metrics.sixMonthMembers ?? 0} /{" "}
            {overview.metrics.yearlyMembers ?? 0}
          </p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] font-medium text-muted-foreground">Complimentary (Excluded Revenue)</p>
          <p className="mt-1 text-xl font-bold text-indigo-700 dark:text-indigo-400">
            {overview.metrics.complimentaryAccounts ?? 0}
          </p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] font-medium text-muted-foreground">Pending Enquiries / Expiring 7d</p>
          <p className="mt-1 text-xl font-bold text-amber-700 dark:text-amber-400">
            {overview.metrics.pendingEnquiries ?? 0} / {overview.metrics.upcomingExpirations ?? 0}
          </p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] font-medium text-muted-foreground">Trial-to-Paid Conversion</p>
          <p className="mt-1 text-xl font-bold">
            {overview.metrics.trialToPaidConversionPercent ?? 0}%
          </p>
        </div>
      </div>

      {/* Plan Counts Summary */}
      <div className="flex flex-wrap gap-2">
        {overview.planCounts.map((pc) => (
          <Badge key={pc.planId} variant="secondary" className="px-3 py-1 text-xs">
            {pc.planName}: {pc.count} active/trial
          </Badge>
        ))}
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="flex h-auto flex-wrap">
          <TabsTrigger value="subscriptions">Pharmacy Subscriptions</TabsTrigger>
          <TabsTrigger value="manual-activation">Manual Verification &amp; Expiry</TabsTrigger>
          <TabsTrigger value="whatsapp-enquiries">
            WhatsApp Enquiries ({(overview.pharmacyEnquiries ?? []).length})
          </TabsTrigger>
          <TabsTrigger value="entitlements">Entitlements &amp; Expiry Policy</TabsTrigger>
          <TabsTrigger value="plans">Plans ({overview.plans.length})</TabsTrigger>
          <TabsTrigger value="transactions">
            Transactions &amp; Refunds ({overview.transactions.length})
          </TabsTrigger>
          <TabsTrigger value="invoices">Invoices ({overview.invoices.length})</TabsTrigger>
          <TabsTrigger value="status-history">
            Status History ({(overview.statusHistory ?? []).length})
          </TabsTrigger>
          <TabsTrigger value="settings">Tax &amp; Grace Settings</TabsTrigger>
          <TabsTrigger value="membership-enquiries">
            Legacy Onboarding Enquiries
          </TabsTrigger>
        </TabsList>

        <TabsContent value="subscriptions" className="pt-4">
          <Card>
            <CardContent className="space-y-4 pt-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Input
                  className="max-w-xs"
                  placeholder="Search pharmacy or plan..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="flex flex-wrap gap-2">
                  <Select value={orgFilter} onValueChange={setOrgFilter}>
                    <SelectTrigger className="w-44">
                      <SelectValue placeholder="Organization" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Organizations</SelectItem>
                      {overview.organizations.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={planFilter} onValueChange={setPlanFilter}>
                    <SelectTrigger className="w-40">
                      <SelectValue placeholder="Plan" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Plans</SelectItem>
                      {overview.plans.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-40">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Statuses</SelectItem>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="trialing">Trialing</SelectItem>
                      <SelectItem value="past_due">Past Due</SelectItem>
                      <SelectItem value="canceled">Cancelled</SelectItem>
                      <SelectItem value="expired">Expired</SelectItem>
                      <SelectItem value="paused">Paused</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={paymentFilter} onValueChange={setPaymentFilter}>
                    <SelectTrigger className="w-40">
                      <SelectValue placeholder="Payment" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Payment States</SelectItem>
                      <SelectItem value="paid">Paid</SelectItem>
                      <SelectItem value="pending">Pending</SelectItem>
                      <SelectItem value="failed">Failed</SelectItem>
                      <SelectItem value="refunded">Refunded</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setAssignPharmacyId(overview.pharmacies[0]?.id ?? "");
                      setAssignPlanId(overview.plans[0]?.id ?? "");
                      setAssignOpen(true);
                    }}
                  >
                    Assign / Adjust
                  </Button>
                </div>
              </div>

              {subscriptionRows.length === 0 ? (
                <EmptyState
                  title="No Matching Pharmacy Subscriptions"
                  description="Adjust filters or assign a subscription plan."
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pharmacy</TableHead>
                      <TableHead>Plan &amp; Cycle</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead>Next Billing / Renewal</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {subscriptionRows.map(({ pharmacy, sub, plan }) => (
                      <TableRow key={pharmacy.id}>
                        <TableCell>
                          <p className="font-medium text-navy-900">{pharmacy.pharmacy_name}</p>
                          <p className="text-xs text-slate-500">
                            {pharmacy.pharmacy_code} · {pharmacy.pharmacy_type}
                          </p>
                        </TableCell>
                        <TableCell className="text-xs">
                          <p className="font-semibold text-navy-900">{plan?.name || "None"}</p>
                          {sub && <p className="capitalize text-slate-500">{sub.billing_cycle}</p>}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={sub?.status ?? "none"} />
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={sub?.payment_status ?? "none"} />
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          {sub?.renewal_date ? sub.renewal_date.slice(0, 10) : "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="plans" className="pt-4">
          <Card>
            <CardContent className="pt-6">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Plan</TableHead>
                    <TableHead>Pricing (M / Y)</TableHead>
                    <TableHead>Limits</TableHead>
                    <TableHead>Pharmacy Types</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overview.plans.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <p className="font-semibold text-navy-900">{p.name}</p>
                        <p className="font-mono text-xs text-slate-500">
                          {p.code} · {p.trial_days ?? 14}d trial · {p.support_level ?? "standard"}
                        </p>
                      </TableCell>
                      <TableCell className="text-xs">
                        {formatInr(p.monthly_price_inr)} / {formatInr(p.annual_price_inr)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {p.max_custom_domains} domains · {p.max_staff_members} staff ·{" "}
                        {p.max_storage_mb ?? 500} MB
                      </TableCell>
                      <TableCell className="text-xs capitalize">
                        {(p.supported_pharmacy_types ?? ["retail", "hospital"]).join(", ")}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={p.is_active ? "active" : "inactive"} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" onClick={() => openPlanEditor(p)}>
                          Edit Plan
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="transactions" className="pt-4">
          <Card>
            <CardContent className="pt-6">
              {overview.transactions.length === 0 ? (
                <EmptyState
                  title="No Payment Transactions Recorded"
                  description="Verified payments, pending orders, and failed checkout attempts appear here."
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pharmacy</TableHead>
                      <TableHead>Provider Order / Payment</TableHead>
                      <TableHead>Total (Tax Incl.)</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {overview.transactions.map((tx) => (
                      <TableRow key={tx.id}>
                        <TableCell className="text-xs font-medium">
                          {pharmacyNameMap.get(tx.pharmacy_id) ?? tx.pharmacy_id}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          <p>{tx.provider_payment_id || tx.provider_order_id}</p>
                          <p className="font-sans text-slate-500">
                            {formatDateTime(tx.created_at)}
                          </p>
                        </TableCell>
                        <TableCell className="text-xs">
                          <p className="font-semibold">{formatInr(tx.total_amount)}</p>
                          {Number(tx.refunded_amount) > 0 && (
                            <p className="text-amber-700">
                              Refunded: {formatInr(tx.refunded_amount)}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            status={tx.status === "captured" ? "active" : tx.status}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          {(tx.status === "captured" || tx.status === "partially_refunded") && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setRefundTarget(tx);
                                setRefundAmount(
                                  String(Number(tx.total_amount) - Number(tx.refunded_amount))
                                );
                                setRefundReason("");
                              }}
                            >
                              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                              Refund
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="invoices" className="pt-4">
          <Card>
            <CardContent className="pt-6">
              {overview.invoices.length === 0 ? (
                <EmptyState
                  title="No Billing Invoices Yet"
                  description="Invoices are automatically issued from verified transactions."
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice #</TableHead>
                      <TableHead>Pharmacy</TableHead>
                      <TableHead>Plan &amp; Total</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Inspect</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {overview.invoices.map((inv) => (
                      <TableRow key={inv.id}>
                        <TableCell className="font-mono text-xs font-semibold">
                          {inv.invoice_number}
                        </TableCell>
                        <TableCell className="text-xs">
                          {pharmacyNameMap.get(inv.pharmacy_id) ?? inv.pharmacy_id}
                        </TableCell>
                        <TableCell className="text-xs">
                          {inv.plan_name} · {formatInr(inv.total_amount)}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            status={inv.payment_status === "paid" ? "verified" : inv.payment_status}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedInvoice(inv)}
                          >
                            View Invoice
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

        <TabsContent value="settings" className="pt-4">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Settings className="h-5 w-5 text-teal-600" />
                <CardTitle className="text-lg">Configurable Grace Period &amp; Tax Settings</CardTitle>
              </div>
              <CardDescription>
                Configure tax applicability manually according to verified accounting counsel.
                PRIOSIS does not hardcode or invent statutory GST rates.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bs-grace-days">Payment Grace Period (days)</Label>
                <Input
                  id="bs-grace-days"
                  type="number"
                  value={graceDays}
                  onChange={(e) => setGraceDays(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bs-invoice-prefix">Invoice Number Prefix (2-3 letters or digits)</Label>
                <Input
                  id="bs-invoice-prefix"
                  minLength={2}
                  maxLength={3}
                  pattern="[A-Z0-9]{2,3}"
                  placeholder="INV"
                  value={invoicePrefix}
                  onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase())}
                />
              </div>
              <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 sm:col-span-2">
                <div>
                  <p className="text-sm font-medium text-navy-900">Apply Configurable Tax</p>
                  <p className="text-xs text-slate-500">
                    Disabled by default until verified tax rules are supplied.
                  </p>
                </div>
                <Switch checked={taxEnabled} onCheckedChange={setTaxEnabled} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bs-tax-label">Tax Label</Label>
                <Input
                  id="bs-tax-label"
                  value={taxLabel}
                  onChange={(e) => setTaxLabel(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bs-tax-rate">Tax Rate (%)</Label>
                <Input
                  id="bs-tax-rate"
                  type="number"
                  step="0.01"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bs-seller-name">Seller Legal Name</Label>
                <Input
                  id="bs-seller-name"
                  value={sellerName}
                  onChange={(e) => setSellerName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bs-tax-reg">Tax Registration ID (optional)</Label>
                <Input
                  id="bs-tax-reg"
                  value={taxRegNo}
                  onChange={(e) => setTaxRegNo(e.target.value)}
                />
              </div>
              <div className="sm:col-span-2">
                <Button
                  type="button"
                  onClick={() => void handleSaveSettings()}
                  disabled={savingSettings}
                >
                  {savingSettings ? "Saving Settings..." : "Save Billing & Tax Configuration"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="manual-activation" className="pt-4">
          <ManualPaymentAndLifecyclePanel
            key={preselectedEnquiry?.id ?? "default"}
            overview={overview}
            preselectedEnquiry={preselectedEnquiry}
            onClearPreselectedEnquiry={() => setPreselectedEnquiry(null)}
            onUpdated={loadData}
          />
        </TabsContent>

        <TabsContent value="whatsapp-enquiries" className="pt-4">
          <MasterPharmacyEnquiriesManager
            overview={overview}
            onStartManualVerify={(enq) => {
              setPreselectedEnquiry(enq);
              setActiveTab("manual-activation");
            }}
            onUpdated={loadData}
          />
        </TabsContent>

        <TabsContent value="entitlements" className="pt-4">
          <MasterEntitlementSettingsPanel
            billingSettings={overview.billingSettings}
            onUpdated={loadData}
          />
        </TabsContent>

        <TabsContent value="status-history" className="pt-4">
          <Card>
            <CardContent className="pt-6">
              {(overview.statusHistory ?? []).length === 0 ? (
                <EmptyState
                  title="No Status Transitions Recorded Yet"
                  description="All trial activations, manual verifications, extensions, complimentary grants, and suspensions appear here."
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pharmacy</TableHead>
                      <TableHead>Action &amp; Transition</TableHead>
                      <TableHead>Expiry Change</TableHead>
                      <TableHead>Reason &amp; Timestamp</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(overview.statusHistory ?? []).map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="text-xs font-medium">
                          {pharmacyNameMap.get(item.pharmacy_id) ?? item.pharmacy_id}
                        </TableCell>
                        <TableCell className="text-xs">
                          <Badge variant="outline" className="mb-1">
                            {item.action_type.replace("_", " ")}
                          </Badge>
                          <p className="text-muted-foreground">
                            {item.old_status ?? "none"} →{" "}
                            <span className="font-semibold text-foreground">{item.new_status}</span>
                          </p>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {item.old_expires_at ? item.old_expires_at.slice(0, 10) : "—"} →{" "}
                          {item.new_expires_at ? item.new_expires_at.slice(0, 10) : "—"}
                        </TableCell>
                        <TableCell className="text-xs">
                          <p>{item.reason}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {formatDateTime(item.created_at)}
                          </p>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="membership-enquiries" className="pt-4">
          <MasterMembershipEnquiriesTab
            plans={overview.plans}
          />
        </TabsContent>
      </Tabs>

      {/* Plan Create / Edit Dialog */}
      <Dialog open={planDialogOpen} onOpenChange={setPlanDialogOpen}>
        <DialogContent className="max-h-[85vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingPlanId ? "Edit Subscription Plan" : "Create Subscription Plan"}
            </DialogTitle>
            <DialogDescription>
              Define configurable limits, supported pharmacy types, pricing, and trials.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2 text-xs sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Plan Code</Label>
              <Input
                value={planCode}
                onChange={(e) => setPlanCode(e.target.value)}
                placeholder="growth"
                disabled={Boolean(editingPlanId)}
              />
            </div>
            <div className="space-y-1">
              <Label>Plan Name</Label>
              <Input value={planName} onChange={(e) => setPlanName(e.target.value)} />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label>Description</Label>
              <Input value={planDesc} onChange={(e) => setPlanDesc(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Monthly Price (INR)</Label>
              <Input
                type="number"
                value={planMonthly}
                onChange={(e) => setPlanMonthly(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Annual Price (INR)</Label>
              <Input
                type="number"
                value={planAnnual}
                onChange={(e) => setPlanAnnual(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Trial Days</Label>
              <Input
                type="number"
                value={planTrialDays}
                onChange={(e) => setPlanTrialDays(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Support Level</Label>
              <Select
                value={planSupport}
                onValueChange={(v) =>
                  setPlanSupport(v as "community" | "standard" | "priority" | "dedicated")
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="community">Community</SelectItem>
                  <SelectItem value="standard">Standard</SelectItem>
                  <SelectItem value="priority">Priority</SelectItem>
                  <SelectItem value="dedicated">Dedicated</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Max Custom Domains</Label>
              <Input
                type="number"
                value={planMaxDomains}
                onChange={(e) => setPlanMaxDomains(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Max Staff Members</Label>
              <Input
                type="number"
                value={planMaxStaff}
                onChange={(e) => setPlanMaxStaff(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Max Websites</Label>
              <Input
                type="number"
                value={planMaxWebsites}
                onChange={(e) => setPlanMaxWebsites(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Max Storage (MB)</Label>
              <Input
                type="number"
                value={planMaxStorage}
                onChange={(e) => setPlanMaxStorage(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between rounded border p-2">
              <span>Retail Pharmacies</span>
              <Switch checked={planRetail} onCheckedChange={setPlanRetail} />
            </div>
            <div className="flex items-center justify-between rounded border p-2">
              <span>Hospital Pharmacies</span>
              <Switch checked={planHospital} onCheckedChange={setPlanHospital} />
            </div>
            <div className="flex items-center justify-between rounded border p-2">
              <span>Search Console Feature</span>
              <Switch checked={planGsc} onCheckedChange={setPlanGsc} />
            </div>
            <div className="flex items-center justify-between rounded border p-2">
              <span>Business Profile Feature</span>
              <Switch checked={planGbp} onCheckedChange={setPlanGbp} />
            </div>
            <div className="flex items-center justify-between rounded border p-2">
              <span>Hospital PTR/PTC Feature</span>
              <Switch checked={planHospitalPricing} onCheckedChange={setPlanHospitalPricing} />
            </div>
            <div className="flex items-center justify-between rounded border p-2">
              <span>Plan Active</span>
              <Switch checked={planActive} onCheckedChange={setPlanActive} />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label>Included Feature Highlights (one per line)</Label>
              <textarea
                className="flex min-h-[70px] w-full rounded-md border border-input bg-white px-3 py-2 text-xs"
                value={planFeaturesText}
                onChange={(e) => setPlanFeaturesText(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPlanDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void handleSavePlan()} disabled={savingPlan}>
              {savingPlan ? "Saving..." : "Save Plan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Master Admin Assign/Adjust Subscription Modal */}
      <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign / Adjust Pharmacy Subscription</DialogTitle>
            <DialogDescription>
              Authoritative server-side governance override audited cleanly in audit logs.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label>Pharmacy</Label>
              <Select value={assignPharmacyId} onValueChange={setAssignPharmacyId}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose pharmacy" />
                </SelectTrigger>
                <SelectContent>
                  {overview.pharmacies.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.pharmacy_name} ({p.pharmacy_code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Plan</Label>
              <Select value={assignPlanId} onValueChange={setAssignPlanId}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose plan" />
                </SelectTrigger>
                <SelectContent>
                  {overview.plans.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} ({formatInr(p.monthly_price_inr)}/mo)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Status</Label>
                <Select
                  value={assignStatus}
                  onValueChange={(v) => setAssignStatus(v as SubscriptionStatus)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="trialing">Trialing</SelectItem>
                    <SelectItem value="past_due">Past Due</SelectItem>
                    <SelectItem value="paused">Paused</SelectItem>
                    <SelectItem value="expired">Expired</SelectItem>
                    <SelectItem value="canceled">Cancelled</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Cycle</Label>
                <Select
                  value={assignCycle}
                  onValueChange={(v) => setAssignCycle(v as "monthly" | "annual")}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly">Monthly</SelectItem>
                    <SelectItem value="annual">Annual</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label>Admin Note</Label>
              <Input
                value={assignNotes}
                onChange={(e) => setAssignNotes(e.target.value)}
                placeholder="Reason for adjustment..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAssignOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleAssignSubscription()}
              disabled={assigning}
            >
              {assigning ? "Updating..." : "Save Assignment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Refund Confirmation Modal */}
      <Dialog open={Boolean(refundTarget)} onOpenChange={(open) => !open && setRefundTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Issue Gateway Refund</DialogTitle>
            <DialogDescription>
              Submits refund to payment gateway for{" "}
              <code>{refundTarget?.provider_payment_id}</code>. Never creates unverified refunds.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label>Refund Amount (INR)</Label>
              <Input
                type="number"
                step="0.01"
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Refund Reason</Label>
              <Input
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Customer requested cancellation within policy"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRefundTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={issuingRefund || refundReason.trim().length < 3}
              onClick={() => void handleIssueRefund()}
            >
              {issuingRefund ? "Processing Refund..." : "Confirm & Issue Refund"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <InvoiceModal
        invoice={selectedInvoice}
        open={Boolean(selectedInvoice)}
        onOpenChange={(open) => !open && setSelectedInvoice(null)}
      />
    </div>
  );
}
