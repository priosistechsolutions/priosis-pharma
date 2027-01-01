import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  CreditCard,
  FileText,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canManagePharmacy, hasPermission } from "@/lib/rbac";
import { isPlanCompatibleWithPharmacyType } from "@/lib/billingValidation";
import {
  cancelPharmacySubscription,
  changePharmacyPlan,
  createCheckoutOrder,
  getOwnerBillingBundle,
  loadRazorpayCheckoutScript,
  markBillingNotificationsRead,
  type OwnerBillingBundle,
  startPharmacyTrial,
  verifyCheckoutPayment,
} from "@/services/billingService";
import type { BillingInvoice, SubscriptionPlan } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { InvoiceModal } from "@/modules/billing/InvoiceModal";
import { WhatsAppUpgradeSection } from "@/modules/billing/WhatsAppUpgradeSection";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface RazorpayCheckoutInstance {
  open: () => void;
}

interface RazorpayGlobal {
  new (options: Record<string, unknown>): RazorpayCheckoutInstance;
}

function formatInr(amount: number): string {
  return `INR ${Number(amount || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function OwnerBillingPage() {
  const { activePharmacyId, memberships, profile, email } = useAuth();
  const activeMembership =
    memberships.find((m) => m.pharmacy_id === activePharmacyId) ?? memberships[0];
  const targetPharmacyId = activeMembership?.pharmacy_id ?? null;
  const targetOrgId = activeMembership?.pharmacy?.organization_id ?? null;

  const canManage =
    Boolean(targetPharmacyId) &&
    hasPermission(profile?.role, "billing:manage_own") &&
    canManagePharmacy(profile, memberships, targetPharmacyId!, targetOrgId);

  const [bundle, setBundle] = useState<OwnerBillingBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<BillingInvoice | null>(null);

  const loadBilling = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getOwnerBillingBundle(targetPharmacyId);
      setBundle(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load subscription & billing.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  const handleStartTrial = async (plan: SubscriptionPlan) => {
    if (!targetPharmacyId || !canManage) return;
    setBusyPlanId(plan.id);
    try {
      await startPharmacyTrial(targetPharmacyId, plan.id);
      toast.success(`Started ${plan.trial_days}-day trial for ${plan.name}.`);
      await loadBilling();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to start trial.");
    } finally {
      setBusyPlanId(null);
    }
  };

  const handlePayForPlan = async (plan: SubscriptionPlan) => {
    if (!targetPharmacyId || !canManage) return;
    setBusyPlanId(plan.id);
    try {
      const order = await createCheckoutOrder({
        pharmacyId: targetPharmacyId,
        planId: plan.id,
        billingCycle,
      });

      const loaded = await loadRazorpayCheckoutScript(order.checkoutScriptUrl);
      const RazorpayCtor = (window as unknown as { Razorpay?: RazorpayGlobal }).Razorpay;
      if (!loaded || !RazorpayCtor) {
        toast.info(
          `Server order ${order.providerOrderId} created (${formatInr(order.breakdown.totalAmount)}), but provider Checkout.js could not be loaded in this browser.`
        );
        await loadBilling();
        return;
      }

      const instance = new RazorpayCtor({
        key: order.keyId,
        amount: order.amountSubunits,
        currency: order.currency,
        name: "PRIOSIS PHARMA",
        description: `${plan.name} (${billingCycle})`,
        order_id: order.providerOrderId,
        prefill: {
          name: bundle?.pharmacy.owner_name || bundle?.pharmacy.pharmacy_name,
          email: bundle?.pharmacy.email || email || "",
          contact: bundle?.pharmacy.phone || "",
        },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            await verifyCheckoutPayment({
              pharmacyId: targetPharmacyId,
              transactionId: order.transactionId,
              providerOrderId: resp.razorpay_order_id,
              providerPaymentId: resp.razorpay_payment_id,
              providerSignature: resp.razorpay_signature,
            });
            toast.success("Payment confirmed by server & gateway. Subscription activated!");
            await loadBilling();
          } catch (verifyErr) {
            toast.error(
              verifyErr instanceof Error ? verifyErr.message : "Payment verification failed."
            );
            await loadBilling();
          }
        },
      });
      instance.open();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Checkout initiation failed.");
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleScheduleDowngrade = async (plan: SubscriptionPlan) => {
    if (!targetPharmacyId || !canManage) return;
    setBusyPlanId(plan.id);
    try {
      await changePharmacyPlan(targetPharmacyId, plan.id);
      toast.success(`Updated plan change request to ${plan.name}.`);
      await loadBilling();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update plan.");
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleCancelSubscription = async () => {
    if (!targetPharmacyId || !canManage) return;
    setCanceling(true);
    try {
      await cancelPharmacySubscription({ pharmacyId: targetPharmacyId, immediate: false });
      toast.success("Subscription cancellation scheduled for end of current billing period.");
      setCancelOpen(false);
      await loadBilling();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to cancel subscription.");
    } finally {
      setCanceling(false);
    }
  };

  const handleMarkNotificationsRead = async () => {
    if (!targetPharmacyId) return;
    try {
      await markBillingNotificationsRead(targetPharmacyId);
      await loadBilling();
    } catch {
      // ignore non-blocking read acknowledgement failure
    }
  };

  const unreadCount = useMemo(
    () => (bundle?.notifications ?? []).filter((n) => !n.is_read).length,
    [bundle?.notifications]
  );

  const eligiblePlans = useMemo(() => {
    if (!bundle) return [];
    return bundle.plans.filter((p) =>
      isPlanCompatibleWithPharmacyType(p, bundle.pharmacy.pharmacy_type)
    );
  }, [bundle]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  if (!targetPharmacyId) {
    return (
      <EmptyState
        title="No Pharmacy Selected"
        description="Assign or select a pharmacy membership to inspect subscription billing."
      />
    );
  }

  if (error || !bundle) {
    return <ErrorState message={error || "Unable to load Pharmacy Billing."} />;
  }

  const sub = bundle.currentSubscription;
  const plan = bundle.currentPlan;
  const pendingFailures = bundle.transactions.filter((t) => t.status === "failed").length;
  const pendingOrders = bundle.transactions.filter(
    (t) => t.status === "created" || t.status === "pending"
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription & Billing"
        description={`Manage plan entitlements, payments, tax invoices, and renewal schedules for ${bundle.pharmacy.pharmacy_name} (${bundle.pharmacy.pharmacy_type} pharmacy).`}
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadBilling()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
        }
      />

      {!bundle.gatewayStatus.configured && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Payment Gateway Credentials Pending Server Setup</p>
            <p className="mt-1 text-amber-800">
              Online checkout requires server credentials:{" "}
              <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">
                {bundle.gatewayStatus.missing.join(", ")}
              </code>
              . Card details are never collected or stored inside PRIOSIS PHARMA; hosted provider
              checkout activates only once credentials are configured.
            </p>
          </div>
        </div>
      )}

      {bundle.access.restrictionReason && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">
              Subscription Access Notice ({bundle.access.effectiveState.replace(/_/g, " ")})
            </p>
            <p className="mt-1 text-amber-800">{bundle.access.restrictionReason}</p>
            <p className="mt-1 text-xs text-amber-700">
              Your pharmacy website data, compliance files, and billing history are never deleted
              when a trial or billing period expires.
            </p>
          </div>
        </div>
      )}

      {/* Top Status & Usage Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Current Plan"
          value={plan?.name ?? "None Selected"}
          subtitle={
            sub
              ? `${sub.billing_cycle} · ${bundle.access.effectiveState.replace(/_/g, " ")}`
              : "Select a compatible plan below"
          }
          icon={Sparkles}
          accent="teal"
        />
        <StatCard
          title="Next Billing / Expiry"
          value={
            sub?.trial_ends_at && sub.status === "trialing"
              ? sub.trial_ends_at.slice(0, 10)
              : sub?.renewal_date
                ? sub.renewal_date.slice(0, 10)
                : "—"
          }
          subtitle={sub?.cancel_at_period_end ? "Cancels at period end" : "Auto-renewal / Manual"}
          icon={CreditCard}
          accent="navy"
        />
        <StatCard
          title="Custom Domains Usage"
          value={`${bundle.usage.domainsUsed} / ${bundle.access.maxCustomDomains}`}
          subtitle={`${bundle.usage.staffUsed} / ${bundle.access.maxStaffMembers} team members`}
          icon={CheckCircle2}
          accent="teal"
        />
        <StatCard
          title="Billing & Invoices"
          value={`${bundle.invoices.length} Invoice(s)`}
          subtitle={`${pendingOrders} pending · ${pendingFailures} failed`}
          icon={FileText}
          accent={pendingFailures > 0 ? "amber" : "slate"}
        />
      </div>

      {/* Billing Notifications */}
      {bundle.notifications.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-teal-600" />
                <CardTitle className="text-base">
                  Billing Notifications ({unreadCount} unread)
                </CardTitle>
              </div>
              {unreadCount > 0 && canManage && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleMarkNotificationsRead()}
                >
                  Mark all read
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {bundle.notifications.slice(0, 5).map((note) => (
              <div
                key={note.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 p-2.5 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-navy-900">{note.title}</span>
                    {!note.is_read && <Badge variant="warning">New</Badge>}
                  </div>
                  <p className="mt-0.5 text-slate-600">{note.message}</p>
                </div>
                <span className="text-[11px] text-slate-400">
                  {formatDateTime(note.created_at)}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Current Subscription Cancellation / Plan Features */}
      {sub && plan && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg">Active Plan Entitlements</CardTitle>
                <CardDescription>
                  Plan support tier: <strong className="capitalize">{plan.support_level}</strong> ·
                  Storage limit: <strong>{plan.max_storage_mb} MB</strong>
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={bundle.access.effectiveState} />
                {canManage && !sub.cancel_at_period_end && sub.status !== "canceled" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setCancelOpen(true)}
                  >
                    <XCircle className="mr-1.5 h-4 w-4" />
                    Cancel Subscription
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2 text-xs">
            <Badge variant={bundle.access.featureFlags.customDomains ? "success" : "secondary"}>
              Custom Domains: {bundle.access.featureFlags.customDomains ? "Included" : "Restricted"}
            </Badge>
            <Badge
              variant={bundle.access.featureFlags.googleSearchConsole ? "success" : "secondary"}
            >
              Google Search Console:{" "}
              {bundle.access.featureFlags.googleSearchConsole ? "Included" : "Upgrade Required"}
            </Badge>
            <Badge
              variant={bundle.access.featureFlags.googleBusinessProfile ? "success" : "secondary"}
            >
              Google Business Profile:{" "}
              {bundle.access.featureFlags.googleBusinessProfile ? "Included" : "Upgrade Required"}
            </Badge>
            <Badge variant={bundle.access.featureFlags.hospitalPricing ? "success" : "secondary"}>
              Hospital PTR/PTC:{" "}
              {bundle.access.featureFlags.hospitalPricing ? "Included" : "Not in Plan"}
            </Badge>
          </CardContent>
        </Card>
      )}

      {/* Primary Authoritative Flow: WhatsApp Membership Enquiry & Manual UPI/QR */}
      <WhatsAppUpgradeSection
        pharmacy={bundle.pharmacy}
        billingSettings={bundle.billingSettings}
        enquiries={bundle.membershipEnquiries ?? []}
        canManage={canManage}
        onEnquiryCreated={loadBilling}
      />

      {/* Available Plans Selector (Optional Online Gateway if Enabled) */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">
                Available Plans ({bundle.pharmacy.pharmacy_type} pharmacy)
              </CardTitle>
              <CardDescription>
                {bundle.razorpayActive
                  ? "Optional online Razorpay checkout enabled by platform settings."
                  : "Online payment gateway checkout is inactive under the manual UPI/QR workflow. Use Continue to WhatsApp above to renew or upgrade."}
              </CardDescription>
            </div>
            <div className="inline-flex rounded-md border border-slate-200 p-1 text-xs">
              <button
                type="button"
                onClick={() => setBillingCycle("monthly")}
                className={`rounded px-3 py-1 font-medium ${billingCycle === "monthly" ? "bg-navy-900 text-white" : "text-slate-600"}`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle("annual")}
                className={`rounded px-3 py-1 font-medium ${billingCycle === "annual" ? "bg-navy-900 text-white" : "text-slate-600"}`}
              >
                Annual
              </button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          {eligiblePlans.map((candidate) => {
            const isCurrent = plan?.id === candidate.id;
            const displayPrice =
              billingCycle === "annual"
                ? Number(candidate.annual_price_inr)
                : Number(candidate.monthly_price_inr);
            const canDowngrade =
              Boolean(sub && plan && !isCurrent) &&
              Number(candidate.monthly_price_inr) < Number(plan?.monthly_price_inr ?? 0);

            return (
              <div
                key={candidate.id}
                className={`flex flex-col justify-between rounded-xl border p-5 ${isCurrent ? "border-teal-600 bg-teal-50/30" : "border-slate-200 bg-white"}`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold text-navy-900">{candidate.name}</h3>
                    {isCurrent && <Badge variant="success">Current Plan</Badge>}
                  </div>
                  <p className="text-2xl font-bold text-navy-900">
                    {formatInr(displayPrice)}
                    <span className="text-xs font-normal text-slate-500">
                      {" "}
                      / {billingCycle === "annual" ? "year" : "month"}
                    </span>
                  </p>
                  {candidate.description && (
                    <p className="text-xs text-slate-600">{candidate.description}</p>
                  )}
                  <ul className="space-y-1 text-xs text-slate-700">
                    <li>Up to {candidate.max_custom_domains} custom domain(s)</li>
                    <li>Up to {candidate.max_staff_members} team member(s)</li>
                    <li>{candidate.max_storage_mb} MB document/asset storage</li>
                    {(candidate.features ?? []).map((f, idx) => (
                      <li key={idx}>• {f}</li>
                    ))}
                  </ul>
                </div>

                {canManage && (
                  <div className="mt-5 space-y-2">
                    {!sub && candidate.trial_days > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full"
                        disabled={busyPlanId === candidate.id}
                        onClick={() => void handleStartTrial(candidate)}
                      >
                        Start {candidate.trial_days}-Day Free Trial
                      </Button>
                    )}

                    {canDowngrade ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full"
                        disabled={busyPlanId === candidate.id}
                        onClick={() => void handleScheduleDowngrade(candidate)}
                      >
                        {sub?.pending_plan_id === candidate.id
                          ? "Downgrade Scheduled"
                          : "Switch / Downgrade"}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        className="w-full"
                        disabled={
                          busyPlanId === candidate.id ||
                          !bundle.gatewayStatus.configured ||
                          displayPrice <= 0
                        }
                        onClick={() => void handlePayForPlan(candidate)}
                      >
                        {busyPlanId === candidate.id
                          ? "Initializing Checkout..."
                          : isCurrent
                            ? "Renew / Pay Early"
                            : "Upgrade & Pay via Razorpay"}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Invoices & Payment Transactions */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Verified Billing Invoices</CardTitle>
            <CardDescription>
              Invoices generated automatically from verified payment transactions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {bundle.invoices.length === 0 ? (
              <EmptyState
                title="No Invoices Issued Yet"
                description="Invoices appear automatically once a subscription payment is verified."
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Invoice #</TableHead>
                    <TableHead>Plan &amp; Total</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">View</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bundle.invoices.map((inv) => (
                    <TableRow key={inv.id}>
                      <TableCell className="font-mono text-xs font-semibold">
                        {inv.invoice_number}
                      </TableCell>
                      <TableCell className="text-xs">
                        <p className="font-medium text-navy-900">{inv.plan_name}</p>
                        <p className="text-slate-500">
                          {formatInr(inv.total_amount)} · {inv.invoice_date.slice(0, 10)}
                        </p>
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
                          View / Download
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Payment Transactions</CardTitle>
            <CardDescription>
              Tracks checkout orders, confirmed captures, failures, and provider refunds.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {bundle.transactions.length === 0 ? (
              <EmptyState
                title="No Transactions Yet"
                description="Checkout orders and verified payments appear here."
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date &amp; Order Ref</TableHead>
                    <TableHead>Total</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bundle.transactions.map((tx) => (
                    <TableRow key={tx.id}>
                      <TableCell className="text-xs">
                        <p className="font-mono">{tx.provider_payment_id || tx.provider_order_id}</p>
                        <p className="text-slate-500">{formatDateTime(tx.created_at)}</p>
                        {tx.failure_reason && (
                          <p className="text-red-700">{tx.failure_reason}</p>
                        )}
                      </TableCell>
                      <TableCell className="text-xs font-medium">
                        {formatInr(tx.total_amount)}
                        {Number(tx.refunded_amount) > 0 && (
                          <p className="text-[11px] text-amber-700">
                            Refunded: {formatInr(tx.refunded_amount)}
                          </p>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={
                            tx.status === "captured"
                              ? "active"
                              : tx.status === "created"
                                ? "pending"
                                : tx.status
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <InvoiceModal
        invoice={selectedInvoice}
        open={Boolean(selectedInvoice)}
        onOpenChange={(open) => !open && setSelectedInvoice(null)}
      />

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel Subscription at Period End?"
        description="Your current paid subscription will stay active until its period ends and will not auto-renew. All pharmacy website content, domains, and compliance records remain safely stored."
        confirmLabel={canceling ? "Canceling..." : "Confirm Cancellation"}
        destructive
        onConfirm={() => void handleCancelSubscription()}
      />
    </div>
  );
}
