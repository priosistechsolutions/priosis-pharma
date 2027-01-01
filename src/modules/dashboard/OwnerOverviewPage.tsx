import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Globe,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { getSupabaseClient } from "@/services/supabaseClient";
import { fetchRecentAuditLogs } from "@/services/auditService";
import { getOwnerBillingBundle, type OwnerBillingBundle } from "@/services/billingService";
import { fetchPublicPlatformSettings } from "@/modules/platform-settings/platformSiteService";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "@/modules/platform-settings/defaultConfig";
import type { PlatformContactSettings } from "@/modules/platform-settings/types";
import { formatInrExact } from "@/lib/membershipPricing";
import type { AuditLog, Domain, Pharmacy } from "@/types/database";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { PlatformSupportCard } from "@/components/common/PlatformSupportCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/utils/formatting";

export function OwnerOverviewPage() {
  const { activePharmacyId, memberships } = useAuth();
  const [pharmacy, setPharmacy] = useState<Pharmacy | null>(null);
  const [primaryDomain, setPrimaryDomain] = useState<Domain | null>(null);
  const [complianceCount, setComplianceCount] = useState<number>(0);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [billing, setBilling] = useState<OwnerBillingBundle | null>(null);
  const [contactSettings, setContactSettings] = useState<PlatformContactSettings>(
    DEFAULT_PLATFORM_SITE_CONFIG.contactSettings
  );
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const loadPharmacyOverview = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase || !targetPharmacyId) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const [pharmacyRes, domainRes, complianceRes, logs, billingBundle, publicSettings] =
        await Promise.all([
          supabase.from("pharmacies").select("*").eq("id", targetPharmacyId).maybeSingle(),
          supabase
            .from("domains")
            .select("*")
            .eq("pharmacy_id", targetPharmacyId)
            .is("archived_at", null)
            .order("is_primary", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from("compliance_records")
            .select("id", { count: "exact", head: true })
            .eq("pharmacy_id", targetPharmacyId)
            .is("archived_at", null),
          fetchRecentAuditLogs(8, targetPharmacyId),
          getOwnerBillingBundle(targetPharmacyId).catch(() => null),
          fetchPublicPlatformSettings().catch(() => null),
        ]);

      if (pharmacyRes.error) throw pharmacyRes.error;
      if (domainRes.error) throw domainRes.error;
      if (complianceRes.error) throw complianceRes.error;

      setPharmacy((pharmacyRes.data as Pharmacy | null) ?? null);
      setPrimaryDomain((domainRes.data as Domain | null) ?? null);
      setComplianceCount(complianceRes.count ?? 0);
      setAuditLogs(logs);
      setBilling(billingBundle);
      if (publicSettings) {
        setContactSettings(publicSettings.contactSettings);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pharmacy overview.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadPharmacyOverview();
  }, [loadPharmacyOverview]);

  if (isLoading) {
    return <DashboardLoadingSkeleton />;
  }

  if (!targetPharmacyId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Pharmacy Dashboard Overview"
          description="Manage your pharmacy website, domain status, membership, and compliance disclosures."
        />
        <EmptyState
          title="No pharmacy assigned to your account"
          description="Ask your PRIOSIS Master Administrator or Organization Admin to assign a pharmacy to your account."
        />
      </div>
    );
  }

  const sub = billing?.currentSubscription ?? null;
  const entitlements = billing?.entitlements ?? null;
  const access = billing?.access ?? null;
  const daysLeft = entitlements?.daysRemaining ?? null;
  const expiryIso = entitlements?.expiresAt ?? sub?.trial_ends_at ?? sub?.current_period_end ?? null;
  const showExpiryWarning =
    entitlements?.isExpiredOrRestricted ||
    (daysLeft !== null && daysLeft <= 3);

  const openEnquiries = (billing?.membershipEnquiries ?? []).filter((e) =>
    ["initiated", "pending", "under_review", "payment_verified"].includes(e.status)
  );
  const unreadNotifications = (billing?.notifications ?? []).filter((n) => !n.is_read);

  return (
    <div className="space-y-6">
      <PageHeader
        title={pharmacy?.pharmacy_name ?? "Pharmacy Overview"}
        description="Tenant-isolated workspace for your pharmacy website, custom domain, membership, and FSDA disclosures."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {pharmacy?.pharmacy_code && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="font-mono text-xs"
                onClick={() => {
                  void navigator.clipboard.writeText(pharmacy.pharmacy_code);
                  toast.success(`Account ID ${pharmacy.pharmacy_code} copied.`);
                }}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                {pharmacy.pharmacy_code}
              </Button>
            )}
            {pharmacy?.slug && (
              <Button asChild variant="outline" size="sm">
                <Link to={`/site/${pharmacy.slug}`}>
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  Public Site
                </Link>
              </Button>
            )}
            <Button asChild variant="teal" size="sm">
              <Link to="/portal/billing">
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                {entitlements?.tier === "premium" ? "Renew / Billing" : "Upgrade to Premium"}
              </Link>
            </Button>
          </div>
        }
      />

      {error ? <ErrorState message={error} onRetry={() => void loadPharmacyOverview()} /> : null}

      {/* Expiry Reminder / Trial Countdown Alert */}
      {showExpiryWarning && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">
                {entitlements?.isExpiredOrRestricted
                  ? "Membership Expired / Restricted — Data Safely Preserved"
                  : `Membership Expiring Soon (${daysLeft} day${daysLeft === 1 ? "" : "s"} remaining)`}
              </p>
              <p className="mt-0.5 text-xs opacity-90">
                {access?.restrictionReason ||
                  "Upgrade or renew your Premium Membership via WhatsApp enquiry to keep custom domains, advanced templates, and SEO integrations active."}
              </p>
            </div>
          </div>
          <Button asChild size="sm" className="shrink-0 bg-emerald-600 text-white hover:bg-emerald-700">
            <Link to="/portal/billing">Renew via WhatsApp →</Link>
          </Button>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Membership Status"
          value={
            entitlements
              ? entitlements.isTrial
                ? `Free Trial (${daysLeft ?? 0}d left)`
                : entitlements.isComplimentary
                  ? "Complimentary Premium"
                  : entitlements.effectiveState.replace("_", " ")
              : sub?.status ?? "Trial"
          }
          subtitle={expiryIso ? `Expires: ${expiryIso.slice(0, 10)}` : "Verify in Billing"}
          icon={Clock}
          accent={entitlements?.isExpiredOrRestricted ? "amber" : "teal"}
        />
        <StatCard
          title="Pharmacy Type & ID"
          value={pharmacy?.pharmacy_type === "hospital" ? "Hospital" : "Retail"}
          subtitle={pharmacy?.pharmacy_code}
          icon={Building2}
          accent="navy"
        />
        <StatCard
          title="Website & Primary Domain"
          value={pharmacy?.website_status ?? "draft"}
          subtitle={
            primaryDomain
              ? `${primaryDomain.hostname} (${primaryDomain.ssl_status})`
              : "Hosted on /site/" + (pharmacy?.slug ?? "")
          }
          icon={Globe}
          accent="teal"
        />
        <StatCard
          title="Compliance & Enquiries"
          value={`${complianceCount} Records`}
          subtitle={`${openEnquiries.length} open enquiry · ${billing?.transactions.length ?? 0} payments`}
          icon={ClipboardCheck}
          accent="navy"
        />
      </div>

      {/* Membership Feature Availability & Upgrade Actions */}
      {entitlements && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Feature Availability &amp; Entitlements</CardTitle>
                <CardDescription>
                  Server-verified access for your current tier ({entitlements.tier.replace("_", " ")}).
                </CardDescription>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link to="/portal/billing">
                  <CreditCard className="mr-1.5 h-3.5 w-3.5" />
                  Manage Plan &amp; Invoices
                </Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2 text-xs">
            <Badge variant={entitlements.entitlements.basicHostedPublishing ? "success" : "secondary"}>
              Hosted Website: {entitlements.entitlements.basicHostedPublishing ? "Enabled" : "Restricted"}
            </Badge>
            <Badge variant={entitlements.entitlements.premiumTemplates ? "success" : "outline"}>
              Premium Templates: {entitlements.entitlements.premiumTemplates ? "Unlocked" : "Premium Only"}
            </Badge>
            <Badge variant={entitlements.entitlements.customDomains ? "success" : "outline"}>
              Custom Domain &amp; SSL: {entitlements.entitlements.customDomains ? "Unlocked" : "Premium Only"}
            </Badge>
            <Badge variant={entitlements.entitlements.googleSearchConsole ? "success" : "outline"}>
              Google Search Console: {entitlements.entitlements.googleSearchConsole ? "Unlocked" : "Premium Only"}
            </Badge>
            <Badge variant={entitlements.entitlements.googleBusinessProfile ? "success" : "outline"}>
              Google Business Profile: {entitlements.entitlements.googleBusinessProfile ? "Unlocked" : "Premium Only"}
            </Badge>
            <Badge variant={entitlements.entitlements.staffManagement ? "success" : "outline"}>
              Staff Management: {entitlements.entitlements.staffManagement ? "Unlocked" : "Premium Only"}
            </Badge>
          </CardContent>
        </Card>
      )}

      {/* Enquiries, Recent Payments & Customer Support */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent Enquiries, Payments &amp; Notifications</CardTitle>
            <CardDescription>
              {unreadNotifications.length > 0
                ? `${unreadNotifications.length} unread account notification(s).`
                : "Latest billing & enquiry status for this pharmacy."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {(billing?.membershipEnquiries ?? []).slice(0, 3).map((enq) => (
              <div
                key={enq.id}
                className="flex items-center justify-between rounded-lg border p-3"
              >
                <div>
                  <p className="font-mono font-semibold">{enq.enquiry_code || enq.id.slice(0, 8)}</p>
                  <p className="capitalize text-muted-foreground">
                    {(enq.billing_duration || "monthly").replace("_", " ")} ·{" "}
                    {formatInrExact((enq.quoted_amount_paise || 0) / 100)}
                  </p>
                </div>
                <StatusBadge status={enq.status === "activated" ? "verified" : enq.status} />
              </div>
            ))}
            {(billing?.transactions ?? []).slice(0, 2).map((tx) => (
              <div
                key={tx.id}
                className="flex items-center justify-between rounded-lg border p-3"
              >
                <div>
                  <p className="font-medium">
                    Payment {tx.utr_reference || tx.provider_payment_id || tx.id.slice(0, 8)}
                  </p>
                  <p className="text-muted-foreground">{formatInrExact(tx.total_amount)}</p>
                </div>
                <StatusBadge status={tx.status === "captured" ? "active" : tx.status} />
              </div>
            ))}
            {(!billing?.membershipEnquiries?.length && !billing?.transactions?.length) && (
              <div className="rounded-lg border bg-muted/30 p-4 text-muted-foreground">
                No WhatsApp enquiries or payments recorded yet.{" "}
                <Link to="/portal/billing" className="font-medium text-teal-600 hover:underline">
                  View upgrade plans →
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        <PlatformSupportCard contactSettings={contactSettings} surface="dashboard" />
      </div>

      {/* Regulatory Disclaimer Banner */}
      <Card className="border-amber-200 bg-amber-50/40 dark:border-amber-900 dark:bg-amber-950/20">
        <CardContent className="flex items-start gap-3 p-4 text-sm text-amber-950 dark:text-amber-100">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
          <div>
            <p className="font-semibold">Platform Verification vs Official Licensing</p>
            <p className="mt-1 text-xs opacity-90">
              {pharmacy?.regulatory_disclaimer ??
                "Platform verification confirms domain and profile authenticity on PRIOSIS PHARMA only. Government drug licensing and FSDA regulatory approval remain solely with the respective licensing authority."}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-teal-600" />
            Recent Pharmacy Update History
          </CardTitle>
          <CardDescription>Audit events scoped strictly to this pharmacy.</CardDescription>
        </CardHeader>
        <CardContent>
          {auditLogs.length === 0 ? (
            <EmptyState
              title="No updates recorded yet"
              description="Edits to website configuration, compliance records, and documents will appear here."
            />
          ) : (
            <ul className="divide-y divide-border text-sm">
              {auditLogs.map((log) => (
                <li key={log.id} className="flex items-center justify-between py-3">
                  <div>
                    <span className="font-mono text-xs font-medium text-foreground">{log.action}</span>
                    <p className="text-xs text-muted-foreground">{log.resource_type}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    {log.actor_role ? <StatusBadge status={log.actor_role} /> : null}
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(log.created_at)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
