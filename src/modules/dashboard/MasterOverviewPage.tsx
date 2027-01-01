import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  DollarSign,
  FileWarning,
  Gift,
  Globe,
  Hospital,
  MessageCircle,
  PlusCircle,
  PowerOff,
  Search,
  ShieldAlert,
  Sparkles,
  Store,
  TrendingUp,
} from "lucide-react";
import { getSupabaseClient } from "@/services/supabaseClient";
import { fetchRecentAuditLogs } from "@/services/auditService";
import { getMasterBillingOverview, type MasterBillingOverviewBundle } from "@/services/billingService";
import { formatInrExact } from "@/lib/membershipPricing";
import type { AuditLog, Subscription } from "@/types/database";
import { PageHeader, StatCard } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/utils/formatting";
import { isSupabaseConfigured } from "@/lib/env";

interface MasterOverviewCounts {
  totalPharmacies: number;
  retailPharmacies: number;
  hospitalPharmacies: number;
  activeWebsites: number;
  inactiveWebsites: number;
  pendingDomains: number;
  verifiedDomains: number;
  pendingComplianceUpdates: number;
}

const ZERO_COUNTS: MasterOverviewCounts = {
  totalPharmacies: 0,
  retailPharmacies: 0,
  hospitalPharmacies: 0,
  activeWebsites: 0,
  inactiveWebsites: 0,
  pendingDomains: 0,
  verifiedDomains: 0,
  pendingComplianceUpdates: 0,
};

type DirectoryFilterChip =
  | "all"
  | "free_trial"
  | "monthly"
  | "six_months"
  | "yearly"
  | "complimentary"
  | "active"
  | "expired"
  | "suspended"
  | "upcoming_expiry";

const FILTER_CHIPS: Array<{ key: DirectoryFilterChip; label: string }> = [
  { key: "all", label: "All Accounts" },
  { key: "free_trial", label: "Free Trial" },
  { key: "monthly", label: "Monthly" },
  { key: "six_months", label: "Six Months" },
  { key: "yearly", label: "Yearly" },
  { key: "complimentary", label: "Complimentary" },
  { key: "active", label: "Active" },
  { key: "expired", label: "Expired" },
  { key: "suspended", label: "Suspended" },
  { key: "upcoming_expiry", label: "Upcoming Expiry (7d)" },
];

const DIRECTORY_PAGE_SIZE = 10;

export function MasterOverviewPage() {
  const [counts, setCounts] = useState<MasterOverviewCounts>(ZERO_COUNTS);
  const [billing, setBilling] = useState<MasterBillingOverviewBundle | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Dashboard 2.0 Directory Search / Filters / Sort / Pagination
  const [search, setSearch] = useState("");
  const [filterChip, setFilterChip] = useState<DirectoryFilterChip>("all");
  const [sortBy, setSortBy] = useState<"name_asc" | "created_desc" | "expiry_asc">("created_desc");
  const [page, setPage] = useState(1);

  const loadOverview = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const [pharmaciesRes, domainsRes, complianceRes, logs, billingData] = await Promise.all([
        supabase
          .from("pharmacies")
          .select("id, pharmacy_type, website_status, archived_at")
          .is("archived_at", null),
        supabase
          .from("domains")
          .select("id, status, archived_at")
          .is("archived_at", null),
        supabase
          .from("compliance_records")
          .select("id, verification_status, publication_status, archived_at")
          .is("archived_at", null),
        fetchRecentAuditLogs(10),
        getMasterBillingOverview().catch(() => null),
      ]);

      if (pharmaciesRes.error) throw pharmaciesRes.error;
      if (domainsRes.error) throw domainsRes.error;
      if (complianceRes.error) throw complianceRes.error;

      const pharmacies = pharmaciesRes.data ?? [];
      const domains = domainsRes.data ?? [];
      const compliance = complianceRes.data ?? [];

      setCounts({
        totalPharmacies: pharmacies.length,
        retailPharmacies: pharmacies.filter((p) => p.pharmacy_type === "retail").length,
        hospitalPharmacies: pharmacies.filter((p) => p.pharmacy_type === "hospital").length,
        activeWebsites: pharmacies.filter((p) => p.website_status === "active").length,
        inactiveWebsites: pharmacies.filter((p) => p.website_status !== "active").length,
        pendingDomains: domains.filter((d) =>
          ["pending_dns", "verifying"].includes(d.status)
        ).length,
        verifiedDomains: domains.filter((d) =>
          ["verified", "active"].includes(d.status)
        ).length,
        pendingComplianceUpdates: compliance.filter(
          (c) => c.verification_status === "pending" || c.publication_status === "pending_review"
        ).length,
      });
      setBilling(billingData);
      setAuditLogs(logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Master Admin metrics.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const directoryRows = useMemo(() => {
    if (!billing) return [];
    const subByPharmacy = new Map<string, Subscription>(
      billing.subscriptions.map((s) => [s.pharmacy_id, s])
    );
    const nowMs = Date.now();
    const weekMs = nowMs + 7 * 86_400_000;
    const term = search.trim().toLowerCase();

    const mapped = billing.pharmacies.map((p) => {
      const sub = subByPharmacy.get(p.id) ?? null;
      const expiryIso =
        sub?.status === "trialing"
          ? (sub.trial_ends_at ?? sub.current_period_end)
          : (sub?.current_period_end ?? sub?.renewal_date ?? null);
      const expiryMs = expiryIso ? Date.parse(expiryIso) : 0;
      const isExpired =
        sub?.status === "expired" ||
        (Boolean(expiryMs) && expiryMs < nowMs && ["trialing", "active"].includes(sub?.status ?? ""));
      const isSuspended = p.account_status === "suspended" || sub?.status === "paused";
      const isComplimentary = Boolean(
        sub?.is_complimentary || sub?.activation_source === "complimentary"
      );
      const isUpcomingExpiry =
        Boolean(expiryMs) &&
        expiryMs >= nowMs &&
        expiryMs <= weekMs &&
        ["trialing", "active"].includes(sub?.status ?? "");

      return {
        pharmacy: p,
        sub,
        expiryIso,
        expiryMs,
        isExpired,
        isSuspended,
        isComplimentary,
        isUpcomingExpiry,
      };
    });

    const filtered = mapped.filter((row) => {
      const { pharmacy, sub, isExpired, isSuspended, isComplimentary, isUpcomingExpiry } = row;

      switch (filterChip) {
        case "free_trial":
          if (sub?.status !== "trialing" || isExpired) return false;
          break;
        case "monthly":
          if (sub?.status !== "active" || isComplimentary || sub.billing_cycle !== "monthly" || isExpired)
            return false;
          break;
        case "six_months":
          if (sub?.status !== "active" || isComplimentary || sub.billing_cycle !== "half_yearly" || isExpired)
            return false;
          break;
        case "yearly":
          if (
            sub?.status !== "active" ||
            isComplimentary ||
            (sub.billing_cycle !== "yearly" && sub.billing_cycle !== "annual") ||
            isExpired
          )
            return false;
          break;
        case "complimentary":
          if (!isComplimentary) return false;
          break;
        case "active":
          if (isSuspended || isExpired || !["active", "trialing"].includes(sub?.status ?? ""))
            return false;
          break;
        case "expired":
          if (!isExpired) return false;
          break;
        case "suspended":
          if (!isSuspended) return false;
          break;
        case "upcoming_expiry":
          if (!isUpcomingExpiry) return false;
          break;
      }

      if (!term) return true;
      return (
        pharmacy.pharmacy_code.toLowerCase().includes(term) ||
        pharmacy.pharmacy_name.toLowerCase().includes(term) ||
        (pharmacy.owner_name ?? "").toLowerCase().includes(term) ||
        pharmacy.email.toLowerCase().includes(term) ||
        (pharmacy.phone ?? "").toLowerCase().includes(term) ||
        (pharmacy.city ?? "").toLowerCase().includes(term) ||
        (pharmacy.slug ?? "").toLowerCase().includes(term)
      );
    });

    filtered.sort((a, b) => {
      if (sortBy === "name_asc") {
        return a.pharmacy.pharmacy_name.localeCompare(b.pharmacy.pharmacy_name);
      }
      if (sortBy === "expiry_asc") {
        return (a.expiryMs || Number.MAX_SAFE_INTEGER) - (b.expiryMs || Number.MAX_SAFE_INTEGER);
      }
      return Date.parse(b.pharmacy.created_at ?? "0") - Date.parse(a.pharmacy.created_at ?? "0");
    });

    return filtered;
  }, [billing, filterChip, search, sortBy]);

  const totalDirectoryPages = Math.max(1, Math.ceil(directoryRows.length / DIRECTORY_PAGE_SIZE));
  const pagedDirectoryRows = directoryRows.slice(
    (page - 1) * DIRECTORY_PAGE_SIZE,
    page * DIRECTORY_PAGE_SIZE
  );

  if (isLoading) {
    return <DashboardLoadingSkeleton />;
  }

  const m = billing?.metrics;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Master Admin Overview"
        description="Real-time governance across all PRIOSIS PHARMA pharmacy accounts, memberships, manual revenue, domains, and compliance queues."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/subscriptions">Verify Manual Payments</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/settings">Contact &amp; Enquiry Settings</Link>
            </Button>
            <Button asChild variant="teal" size="sm">
              <Link to="/admin/pharmacies/new">
                <PlusCircle className="h-4 w-4" />
                Add Pharmacy
              </Link>
            </Button>
          </div>
        }
      />

      {!isSupabaseConfigured ? (
        <EmptyState
          title="Connect Supabase to Load Live Platform Data"
          description="Provide VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your environment to view live platform telemetry."
        />
      ) : null}

      {error ? <ErrorState message={error} onRetry={() => void loadOverview()} /> : null}

      {/* Membership & Revenue 2.0 KPI Grid */}
      {m && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            title="Total Pharmacies"
            value={m.totalPharmacies ?? counts.totalPharmacies}
            subtitle={`${counts.retailPharmacies} Retail · ${counts.hospitalPharmacies} Hospital`}
            icon={Building2}
            accent="navy"
          />
          <StatCard
            title="Active Free Trials"
            value={m.activeFreeTrials ?? m.trialSubscriptions}
            subtitle={`${m.upcomingExpirations ?? 0} expiring within 7 days`}
            icon={Sparkles}
            accent="teal"
          />
          <StatCard
            title="Paid Memberships (1M / 6M / 12M)"
            value={`${m.monthlyMembers ?? 0} / ${m.sixMonthMembers ?? 0} / ${m.yearlyMembers ?? 0}`}
            subtitle={`Complimentary: ${m.complimentaryAccounts ?? 0} (excl. revenue)`}
            icon={CreditCard}
            accent="navy"
          />
          <StatCard
            title="Actual Received Revenue"
            value={formatInrExact(m.netCollected)}
            subtitle={`${m.verifiedPaymentsCount ?? 0} verified payments · ${m.trialToPaidConversionPercent ?? 0}% conv.`}
            icon={DollarSign}
            accent="teal"
          />
          <StatCard
            title="Pending WhatsApp Enquiries"
            value={m.pendingEnquiries ?? 0}
            subtitle="Requires payment review / follow-up"
            icon={MessageCircle}
            accent="amber"
          />
          <StatCard
            title="Expired Memberships"
            value={m.expiredSubscriptions}
            subtitle="Preserved data, awaiting renewal"
            icon={Clock}
            accent="amber"
          />
          <StatCard
            title="Suspended Accounts"
            value={m.suspendedAccounts ?? 0}
            subtitle="Paused by administrator governance"
            icon={ShieldAlert}
            accent="slate"
          />
          <StatCard
            title="Complimentary Accounts"
            value={m.complimentaryAccounts ?? 0}
            subtitle="Mandatory audit reason logged"
            icon={Gift}
            accent="teal"
          />
        </div>
      )}

      {/* Core Infrastructure Health Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Retail Pharmacies" value={counts.retailPharmacies} icon={Store} accent="teal" />
        <StatCard title="Hospital Pharmacies" value={counts.hospitalPharmacies} icon={Hospital} accent="navy" />
        <StatCard
          title="Websites (Active / Inactive)"
          value={`${counts.activeWebsites} / ${counts.inactiveWebsites}`}
          icon={CheckCircle2}
          accent="teal"
        />
        <StatCard
          title="Domains (Verified / Pending) · Compliance"
          value={`${counts.verifiedDomains} / ${counts.pendingDomains}`}
          subtitle={`${counts.pendingComplianceUpdates} compliance pending`}
          icon={Globe}
          accent="navy"
        />
      </div>

      {/* Super Admin Dashboard 2.0 Pharmacy Search & Filter Console */}
      {billing && (
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <TrendingUp className="h-4 w-4 text-teal-600" />
                  Pharmacy Membership &amp; Account Directory
                </CardTitle>
                <CardDescription>
                  Search across Account ID (PRX-...), pharmacy name, owner name, email, mobile number, city, or website slug.
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    className="w-72 pl-9"
                    placeholder="Search PRX ID, name, owner, email, phone, city..."
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
                <Select
                  value={sortBy}
                  onValueChange={(v) => setSortBy(v as typeof sortBy)}
                >
                  <SelectTrigger className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="created_desc">Newest First</SelectItem>
                    <SelectItem value="expiry_asc">Soonest Expiry</SelectItem>
                    <SelectItem value="name_asc">Name (A → Z)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-2">
              {FILTER_CHIPS.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => {
                    setFilterChip(chip.key);
                    setPage(1);
                  }}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    filterChip === chip.key
                      ? "border-teal-600 bg-teal-600 text-white"
                      : "border-border bg-card text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </CardHeader>

          <CardContent>
            {pagedDirectoryRows.length === 0 ? (
              <EmptyState
                title="No Matching Pharmacy Accounts"
                description="Try clearing your search query or selecting a different membership filter."
              />
            ) : (
              <div className="space-y-4">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Account ID &amp; Pharmacy</TableHead>
                      <TableHead>Owner &amp; Contact</TableHead>
                      <TableHead>Location &amp; Slug</TableHead>
                      <TableHead>Membership</TableHead>
                      <TableHead>Expiry</TableHead>
                      <TableHead className="text-right">Manage</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagedDirectoryRows.map(
                      ({ pharmacy, sub, expiryIso, isExpired, isComplimentary }) => (
                        <TableRow key={pharmacy.id}>
                          <TableCell className="text-xs">
                            <p className="font-mono font-bold text-teal-700 dark:text-teal-400">
                              {pharmacy.pharmacy_code}
                            </p>
                            <p className="font-semibold text-foreground">{pharmacy.pharmacy_name}</p>
                            <Badge variant="outline" className="mt-0.5 capitalize text-[10px]">
                              {pharmacy.pharmacy_type}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs">
                            <p className="font-medium">{pharmacy.owner_name || "—"}</p>
                            <p className="text-muted-foreground">{pharmacy.email}</p>
                            {pharmacy.phone && (
                              <p className="text-muted-foreground">{pharmacy.phone}</p>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            <p>{pharmacy.city || "—"}</p>
                            {pharmacy.slug && (
                              <p className="font-mono text-muted-foreground">/site/{pharmacy.slug}</p>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            <StatusBadge
                              status={isExpired ? "expired" : sub?.status ?? "none"}
                            />
                            {isComplimentary && (
                              <Badge variant="secondary" className="ml-1 text-[10px]">
                                Complimentary
                              </Badge>
                            )}
                            {sub?.billing_cycle && (
                              <p className="mt-1 capitalize text-[11px] text-muted-foreground">
                                {sub.billing_cycle.replace("_", " ")}
                              </p>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {expiryIso ? expiryIso.slice(0, 10) : "—"}
                          </TableCell>
                          <TableCell className="text-right space-x-2">
                            <Button asChild size="sm" variant="outline">
                              <Link to={`/admin/pharmacies/${pharmacy.id}`}>Details</Link>
                            </Button>
                            <Button asChild size="sm" variant="ghost">
                              <Link to="/admin/subscriptions">Membership</Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                      )
                    )}
                  </TableBody>
                </Table>

                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Showing {(page - 1) * DIRECTORY_PAGE_SIZE + 1}–
                    {Math.min(page * DIRECTORY_PAGE_SIZE, directoryRows.length)} of{" "}
                    {directoryRows.length} accounts
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span>
                      Page {page} / {totalDirectoryPages}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page >= totalDirectoryPages}
                      onClick={() => setPage((p) => Math.min(totalDirectoryPages, p + 1))}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Keep legacy icon imports used if no billing card rendered */}
      {!billing && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard title="Total Pharmacies" value={counts.totalPharmacies} icon={Building2} accent="navy" />
          <StatCard title="Inactive Websites" value={counts.inactiveWebsites} icon={PowerOff} accent="slate" />
          <StatCard title="Pending Domains" value={counts.pendingDomains} icon={Clock} accent="amber" />
          <StatCard title="Pending Compliance Updates" value={counts.pendingComplianceUpdates} icon={FileWarning} accent="amber" />
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent Platform Audit Activity</CardTitle>
          <CardDescription>
            Immutable server-recorded events across tenant provisioning, manual payment verifications, and compliance actions.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {auditLogs.length === 0 ? (
            <EmptyState
              title="No audit activity recorded yet"
              description="Administrative actions, logins, and tenant mutations will appear here automatically."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Action</TableHead>
                  <TableHead>Resource</TableHead>
                  <TableHead>Actor Role</TableHead>
                  <TableHead>Timestamp</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {auditLogs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-mono text-xs">{log.action}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {log.resource_type}
                      {log.resource_id ? ` • ${log.resource_id.slice(0, 8)}` : ""}
                    </TableCell>
                    <TableCell>
                      {log.actor_role ? <StatusBadge status={log.actor_role} /> : "system"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(log.created_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
