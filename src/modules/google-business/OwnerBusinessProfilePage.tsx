import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Link2Off,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  Store,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canManagePharmacy, hasPermission } from "@/lib/rbac";
import { GBP_DAYS_OF_WEEK, type GbpDayOfWeek } from "@/lib/gbpValidation";
import {
  associateGoogleBusinessLocation,
  disconnectGoogleBusinessProfile,
  type GbpAccountCandidate,
  type GbpLocationCandidate,
  type GbpStatusBundle,
  getPharmacyBusinessProfileStatus,
  initiateGoogleBusinessProfileOAuth,
  listGoogleBusinessAccounts,
  listGoogleBusinessLocations,
  replyGoogleBusinessReview,
  syncGoogleBusinessLocation,
  syncGoogleBusinessReviews,
  updateGoogleBusinessAttributes,
  updateGoogleBusinessProfile,
} from "@/services/gbpService";
import type {
  GbpAttributeSnapshotItem,
  GbpSpecialHourPeriod,
  GbpTimePeriod,
  GoogleBusinessReview,
} from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { ConfirmDialog, StatusBadge } from "@/components/common/StatusBadge";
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
import { Textarea } from "@/components/ui/textarea";

interface DayHoursFormRow {
  day: GbpDayOfWeek;
  open: boolean;
  openTime: string; // HH:MM
  closeTime: string; // HH:MM
}

interface SpecialHourFormRow {
  date: string; // YYYY-MM-DD
  closed: boolean;
  openTime: string;
  closeTime: string;
}

function pad2(n: number | undefined): string {
  return String(n ?? 0).padStart(2, "0");
}

function parseTimeString(hhmm: string): { hours: number; minutes: number } {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number.parseInt(hStr ?? "9", 10);
  const m = Number.parseInt(mStr ?? "0", 10);
  return {
    hours: Number.isFinite(h) ? Math.min(24, Math.max(0, h)) : 9,
    minutes: Number.isFinite(m) ? Math.min(59, Math.max(0, m)) : 0,
  };
}

function buildRegularHoursRows(periods: GbpTimePeriod[] | undefined): DayHoursFormRow[] {
  const byDay = new Map<GbpDayOfWeek, GbpTimePeriod>();
  for (const period of periods ?? []) {
    if (GBP_DAYS_OF_WEEK.includes(period.openDay as GbpDayOfWeek)) {
      byDay.set(period.openDay as GbpDayOfWeek, period);
    }
  }
  return GBP_DAYS_OF_WEEK.map((day) => {
    const p = byDay.get(day);
    return {
      day,
      open: Boolean(p),
      openTime: p ? `${pad2(p.openTime?.hours)}:${pad2(p.openTime?.minutes)}` : "09:00",
      closeTime: p ? `${pad2(p.closeTime?.hours)}:${pad2(p.closeTime?.minutes)}` : "21:00",
    };
  });
}

function buildSpecialHourRows(periods: GbpSpecialHourPeriod[] | undefined): SpecialHourFormRow[] {
  return (periods ?? []).map((p) => ({
    date: `${p.startDate.year}-${pad2(p.startDate.month)}-${pad2(p.startDate.day)}`,
    closed: Boolean(p.closed),
    openTime: p.openTime ? `${pad2(p.openTime.hours)}:${pad2(p.openTime.minutes)}` : "09:00",
    closeTime: p.closeTime ? `${pad2(p.closeTime.hours)}:${pad2(p.closeTime.minutes)}` : "18:00",
  }));
}

export function OwnerBusinessProfilePage() {
  const { activePharmacyId, memberships, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeMembership =
    memberships.find((m) => m.pharmacy_id === activePharmacyId) ?? memberships[0];
  const targetPharmacyId = activeMembership?.pharmacy_id ?? null;
  const targetOrgId = activeMembership?.pharmacy?.organization_id ?? null;

  const canManage =
    Boolean(targetPharmacyId) &&
    hasPermission(profile?.role, "gbp:manage") &&
    canManagePharmacy(profile, memberships, targetPharmacyId!, targetOrgId);

  const [bundle, setBundle] = useState<GbpStatusBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [connecting, setConnecting] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [accounts, setAccounts] = useState<GbpAccountCandidate[] | null>(null);
  const [selectedAccount, setSelectedAccount] = useState("");
  const [loadingAccounts, setLoadingAccounts] = useState(false);

  const [locations, setLocations] = useState<GbpLocationCandidate[] | null>(null);
  const [loadingLocations, setLoadingLocations] = useState(false);
  const [confirmMatchOverrides, setConfirmMatchOverrides] = useState<Record<string, boolean>>({});
  const [associatingLoc, setAssociatingLoc] = useState<string | null>(null);
  const [syncingLoc, setSyncingLoc] = useState(false);

  // Editable Profile Form State (populated exclusively from Google snapshot)
  const [editTitle, setEditTitle] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editWebsite, setEditWebsite] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editAddressLine1, setEditAddressLine1] = useState("");
  const [editCity, setEditCity] = useState("");
  const [editState, setEditState] = useState("");
  const [editPostalCode, setEditPostalCode] = useState("");
  const [editRegionCode, setEditRegionCode] = useState("IN");
  const [hoursRows, setHoursRows] = useState<DayHoursFormRow[]>(() =>
    buildRegularHoursRows(undefined)
  );
  const [specialRows, setSpecialRows] = useState<SpecialHourFormRow[]>([]);
  const [includeHoursInUpdate, setIncludeHoursInUpdate] = useState(false);
  const [includeSpecialInUpdate, setIncludeSpecialInUpdate] = useState(false);

  const [confirmUpdateOpen, setConfirmUpdateOpen] = useState(false);
  const [submittingUpdate, setSubmittingUpdate] = useState(false);

  const [attributeEdits, setAttributeEdits] = useState<GbpAttributeSnapshotItem[]>([]);
  const [savingAttributes, setSavingAttributes] = useState(false);

  const [syncingReviews, setSyncingReviews] = useState(false);
  const [replyTarget, setReplyTarget] = useState<GoogleBusinessReview | null>(null);
  const [replyComment, setReplyComment] = useState("");
  const [allowEditReply, setAllowEditReply] = useState(false);
  const [submittingReply, setSubmittingReply] = useState(false);

  const hydrateEditorFromConnection = useCallback((data: GbpStatusBundle) => {
    const snap = data.connection?.location_snapshot ?? {};
    setEditTitle(snap.title ?? "");
    setEditPhone(snap.phoneNumbers?.primaryPhone ?? "");
    setEditWebsite(snap.websiteUri ?? "");
    setEditDescription(snap.profile?.description ?? "");
    setEditAddressLine1(snap.storefrontAddress?.addressLines?.[0] ?? "");
    setEditCity(snap.storefrontAddress?.locality ?? "");
    setEditState(snap.storefrontAddress?.administrativeArea ?? "");
    setEditPostalCode(snap.storefrontAddress?.postalCode ?? "");
    setEditRegionCode(snap.storefrontAddress?.regionCode ?? "IN");
    setHoursRows(buildRegularHoursRows(snap.regularHours?.periods));
    setSpecialRows(buildSpecialHourRows(snap.specialHours?.specialHourPeriods));
    setIncludeHoursInUpdate(false);
    setIncludeSpecialInUpdate(false);
    setAttributeEdits(data.connection?.attributes_snapshot ?? []);
    if (data.connection?.account_resource_name) {
      setSelectedAccount(data.connection.account_resource_name);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getPharmacyBusinessProfileStatus(targetPharmacyId);
      setBundle(data);
      hydrateEditorFromConnection(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load Google Business Profile workspace."
      );
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId, hydrateEditorFromConnection]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    const gbpStatus = searchParams.get("gbp_status");
    const reason = searchParams.get("reason");
    if (!gbpStatus) return;

    if (gbpStatus === "connected") {
      toast.success(
        "Google Business Profile account authorized. Fetch accessible accounts & locations below."
      );
    } else if (gbpStatus === "error") {
      toast.error(
        reason
          ? `Google OAuth authorization failed (${reason.replace(/_/g, " ")}).`
          : "Google OAuth authorization was cancelled or failed."
      );
    }

    const next = new URLSearchParams(searchParams);
    next.delete("gbp_status");
    next.delete("reason");
    next.delete("pharmacyId");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleConnect = async () => {
    if (!targetPharmacyId || !canManage) return;
    setConnecting(true);
    try {
      const { authorizeUrl } = await initiateGoogleBusinessProfileOAuth(
        targetPharmacyId,
        "/portal/google-business-profile"
      );
      window.location.assign(authorizeUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to start Google OAuth.");
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!targetPharmacyId || !canManage) return;
    setDisconnecting(true);
    try {
      const res = await disconnectGoogleBusinessProfile(targetPharmacyId);
      setDisconnectOpen(false);
      setAccounts(null);
      setLocations(null);
      toast.success(
        res.googleRevoked
          ? "Disconnected Google Business Profile and revoked OAuth token."
          : "Disconnected local Google Business Profile connection and purged encrypted tokens."
      );
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to disconnect.");
    } finally {
      setDisconnecting(false);
    }
  };

  const handleFetchAccounts = async () => {
    if (!targetPharmacyId) return;
    setLoadingAccounts(true);
    try {
      const res = await listGoogleBusinessAccounts(targetPharmacyId);
      setAccounts(res.accounts);
      if (res.accounts.length > 0 && !selectedAccount) {
        setSelectedAccount(res.accounts[0]!.name);
      }
      if (res.accounts.length === 0) {
        toast.info("No Google Business Profile accounts were returned for this Google account.");
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to fetch Google Business accounts."
      );
      await loadStatus();
    } finally {
      setLoadingAccounts(false);
    }
  };

  const handleFetchLocations = async (accountName = selectedAccount) => {
    if (!targetPharmacyId || !accountName) return;
    setLoadingLocations(true);
    try {
      const res = await listGoogleBusinessLocations(targetPharmacyId, accountName);
      setLocations(res.locations);
      if (res.locations.length === 0) {
        toast.info("No locations were found inside this Google Business Profile account.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to fetch locations.");
      await loadStatus();
    } finally {
      setLoadingLocations(false);
    }
  };

  const handleAssociateLocation = async (loc: GbpLocationCandidate) => {
    if (!targetPharmacyId || !selectedAccount || !canManage) return;
    setAssociatingLoc(loc.canonicalName);
    try {
      await associateGoogleBusinessLocation({
        pharmacyId: targetPharmacyId,
        accountResourceName: selectedAccount,
        locationResourceName: loc.canonicalName,
        confirmLocationMatch: Boolean(confirmMatchOverrides[loc.canonicalName]),
      });
      toast.success(`Associated Google location ${loc.title || loc.canonicalName}.`);
      setLocations(null);
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to associate location.");
    } finally {
      setAssociatingLoc(null);
    }
  };

  const handleSyncLocation = async () => {
    if (!targetPharmacyId) return;
    setSyncingLoc(true);
    try {
      await syncGoogleBusinessLocation(targetPharmacyId);
      toast.success("Synchronized live location details from Google.");
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to sync location.");
      await loadStatus();
    } finally {
      setSyncingLoc(false);
    }
  };

  const pendingChangesSummary = useMemo(() => {
    const snap = bundle?.connection?.location_snapshot ?? {};
    const fields: Array<{ field: string; mask: string; before: string; after: string }> = [];

    if (editTitle.trim() && editTitle.trim() !== (snap.title ?? "")) {
      fields.push({
        field: "Business Name",
        mask: "title",
        before: snap.title || "—",
        after: editTitle.trim(),
      });
    }
    if (editPhone.trim() && editPhone.trim() !== (snap.phoneNumbers?.primaryPhone ?? "")) {
      fields.push({
        field: "Primary Phone",
        mask: "phoneNumbers",
        before: snap.phoneNumbers?.primaryPhone || "—",
        after: editPhone.trim(),
      });
    }
    if (editWebsite.trim() !== (snap.websiteUri ?? "")) {
      fields.push({
        field: "Website URL",
        mask: "websiteUri",
        before: snap.websiteUri || "—",
        after: editWebsite.trim() || "(clear)",
      });
    }
    if (editDescription.trim() !== (snap.profile?.description ?? "")) {
      fields.push({
        field: "Business Description",
        mask: "profile.description",
        before: snap.profile?.description ? "(existing description)" : "—",
        after: editDescription.trim().slice(0, 80) + (editDescription.trim().length > 80 ? "..." : ""),
      });
    }

    const origAddr = snap.storefrontAddress;
    const addrChanged =
      editAddressLine1.trim() !== (origAddr?.addressLines?.[0] ?? "") ||
      editCity.trim() !== (origAddr?.locality ?? "") ||
      editState.trim() !== (origAddr?.administrativeArea ?? "") ||
      editPostalCode.trim() !== (origAddr?.postalCode ?? "") ||
      editRegionCode.trim() !== (origAddr?.regionCode ?? "IN");

    if (addrChanged && editAddressLine1.trim()) {
      fields.push({
        field: "Business Address",
        mask: "storefrontAddress",
        before: origAddr
          ? `${origAddr.addressLines?.[0] ?? ""}, ${origAddr.locality ?? ""} ${origAddr.postalCode ?? ""}`
          : "—",
        after: `${editAddressLine1.trim()}, ${editCity.trim()}, ${editState.trim()} ${editPostalCode.trim()}`,
      });
    }

    if (includeHoursInUpdate) {
      fields.push({
        field: "Regular Business Hours",
        mask: "regularHours",
        before: `${snap.regularHours?.periods?.length ?? 0} period(s)`,
        after: `${hoursRows.filter((r) => r.open).length} open day(s)`,
      });
    }

    if (includeSpecialInUpdate) {
      fields.push({
        field: "Special Hours",
        mask: "specialHours",
        before: `${snap.specialHours?.specialHourPeriods?.length ?? 0} override(s)`,
        after: `${specialRows.filter((s) => Boolean(s.date)).length} override(s)`,
      });
    }

    return fields;
  }, [
    bundle,
    editTitle,
    editPhone,
    editWebsite,
    editDescription,
    editAddressLine1,
    editCity,
    editState,
    editPostalCode,
    editRegionCode,
    includeHoursInUpdate,
    hoursRows,
    includeSpecialInUpdate,
    specialRows,
  ]);

  const handleConfirmProfileSubmit = async () => {
    if (!targetPharmacyId || !canManage || pendingChangesSummary.length === 0) return;
    setSubmittingUpdate(true);
    try {
      const masks = new Set(pendingChangesSummary.map((c) => c.mask));

      const regularPeriods: GbpTimePeriod[] = hoursRows
        .filter((r) => r.open)
        .map((r) => ({
          openDay: r.day,
          openTime: parseTimeString(r.openTime),
          closeDay: r.day,
          closeTime: parseTimeString(r.closeTime),
        }));

      const specialHourPeriods: GbpSpecialHourPeriod[] = specialRows
        .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date))
        .map((r) => {
          const [y, m, d] = r.date.split("-").map((v) => Number.parseInt(v, 10));
          const startDate = { year: y!, month: m!, day: d! };
          return r.closed
            ? { startDate, endDate: startDate, closed: true }
            : {
                startDate,
                endDate: startDate,
                closed: false,
                openTime: parseTimeString(r.openTime),
                closeTime: parseTimeString(r.closeTime),
              };
        });

      await updateGoogleBusinessProfile({
        pharmacyId: targetPharmacyId,
        confirmedByUser: true,
        ...(masks.has("title") ? { title: editTitle.trim() } : {}),
        ...(masks.has("phoneNumbers") ? { primaryPhone: editPhone.trim() } : {}),
        ...(masks.has("websiteUri")
          ? { websiteUri: editWebsite.trim() ? editWebsite.trim() : null }
          : {}),
        ...(masks.has("profile.description") ? { description: editDescription.trim() } : {}),
        ...(masks.has("storefrontAddress")
          ? {
              storefrontAddress: {
                regionCode: editRegionCode.trim().toUpperCase(),
                administrativeArea: editState.trim(),
                locality: editCity.trim(),
                postalCode: editPostalCode.trim(),
                addressLines: [editAddressLine1.trim()],
              },
            }
          : {}),
        ...(masks.has("regularHours") ? { regularHours: { periods: regularPeriods } } : {}),
        ...(masks.has("specialHours") ? { specialHours: { specialHourPeriods } } : {}),
      });

      toast.success("Google Business Profile updated and confirmed by Google API.");
      setConfirmUpdateOpen(false);
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update Google Business Profile.");
    } finally {
      setSubmittingUpdate(false);
    }
  };

  const handleSaveAttributes = async () => {
    if (!targetPharmacyId || !canManage || attributeEdits.length === 0) return;
    setSavingAttributes(true);
    try {
      await updateGoogleBusinessAttributes({
        pharmacyId: targetPharmacyId,
        confirmedByUser: true,
        attributes: attributeEdits,
      });
      toast.success("Location attributes updated cleanly via Google Business Information API.");
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update attributes.");
    } finally {
      setSavingAttributes(false);
    }
  };

  const handleSyncReviews = async () => {
    if (!targetPharmacyId) return;
    setSyncingReviews(true);
    try {
      const res = await syncGoogleBusinessReviews(targetPharmacyId, true);
      if (res.available) {
        toast.success(`Retrieved ${res.reviews.length} review(s) from Google.`);
      } else {
        toast.info(res.reason || "Google Business Profile Reviews API is currently unavailable.");
      }
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to inspect Google reviews.");
    } finally {
      setSyncingReviews(false);
    }
  };

  const handleReplySubmit = async () => {
    if (!targetPharmacyId || !replyTarget || !canManage) return;
    setSubmittingReply(true);
    try {
      await replyGoogleBusinessReview({
        pharmacyId: targetPharmacyId,
        reviewResourceName: replyTarget.review_resource_name,
        comment: replyComment.trim(),
        confirmedByUser: true,
        allowEditExistingReply: allowEditReply,
      });
      toast.success("Reply confirmed by Google Business Profile Reviews API.");
      setReplyTarget(null);
      setReplyComment("");
      setAllowEditReply(false);
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to publish review reply.");
    } finally {
      setSubmittingReply(false);
    }
  };

  const connection = bundle?.connection ?? null;
  const isConnected = connection?.status === "connected";
  const hasLocation = Boolean(isConnected && connection?.location_resource_name);

  if (isLoading) {
    return <DashboardLoadingSkeleton />;
  }

  if (!targetPharmacyId) {
    return (
      <EmptyState
        title="No Pharmacy Selected"
        description="Assign or select an active pharmacy membership to manage Google Business Profile."
      />
    );
  }

  if (error || !bundle) {
    return <ErrorState message={error || "Unable to load Google Business Profile workspace."} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Google Business Profile"
        description={`Authorize your pharmacy's Google Business account, link an eligible verified location, manage permitted listing details, and monitor reviews for ${bundle.pharmacy.pharmacy_name}.`}
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadStatus()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh Status
          </Button>
        }
      />

      {!bundle.oauthConfig.configured && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Google OAuth Credentials Not Configured on Server</p>
            <p className="mt-1 text-amber-800">
              Connecting a Google Business Profile requires server environment variables:{" "}
              <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">
                {bundle.oauthConfig.missing.join(", ")}
              </code>
              , plus Google Cloud &quot;Application for Basic API Access&quot; approval (active
              listing 60+ days old).
            </p>
          </div>
        </div>
      )}

      {connection &&
        connection.api_access_state !== "unknown" &&
        connection.api_access_state !== "available" && (
          <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">
                Google Business Profile API Access Unavailable / Pending Approval
              </p>
              <p className="mt-1 text-amber-800">
                Google API reported access state{" "}
                <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">
                  {connection.api_access_state}
                </code>
                . Unapproved Google Cloud projects default to <code>0 QPM</code> quota until
                Google approves Basic API Access and Workspace admins enable the Business Profile
                service.
              </p>
            </div>
          </div>
        )}

      {connection?.last_error && (
        <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
          <div>
            <p className="font-semibold">Google Business Profile API Error</p>
            <p className="mt-1">{connection.last_error}</p>
          </div>
        </div>
      )}

      {/* 1. Connection & Associated Location Cards */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg">1. Google Account Connection</CardTitle>
                <CardDescription>
                  Encrypted server-only OAuth scope: <code>business.manage</code>.
                </CardDescription>
              </div>
              <StatusBadge status={connection?.status ?? "disconnected"} />
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Authorized Google Account
                </p>
                <p className="mt-1 font-medium text-navy-900">
                  {connection?.google_account_email || "Not connected"}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Last Synchronization
                </p>
                <p className="mt-1 text-slate-700">
                  {connection?.last_synced_at
                    ? formatDateTime(connection.last_synced_at)
                    : "Never synchronized"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {canManage && (
                <Button
                  type="button"
                  onClick={() => void handleConnect()}
                  disabled={connecting || !bundle.oauthConfig.configured}
                >
                  <MapPin className="mr-2 h-4 w-4" />
                  {connecting
                    ? "Redirecting to Google..."
                    : isConnected
                      ? "Reconnect Google Account"
                      : "Connect Google Account"}
                </Button>
              )}
              {canManage &&
                (isConnected ||
                  connection?.status === "error" ||
                  connection?.status === "expired" ||
                  connection?.status === "revoked") && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDisconnectOpen(true)}
                    disabled={disconnecting}
                  >
                    <Link2Off className="mr-2 h-4 w-4" />
                    Disconnect
                  </Button>
                )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg">2. Associated GBP Location</CardTitle>
                <CardDescription>
                  Locations are managed manually and never auto-created or claimed.
                </CardDescription>
              </div>
              {connection?.verification_state ? (
                <StatusBadge status={connection.verification_state} />
              ) : (
                <Badge variant="secondary">Location Unlinked</Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-navy-900">
                  {connection?.location_title || "No Google Business Location Associated"}
                </p>
                {connection?.primary_category && (
                  <Badge variant="outline">{connection.primary_category}</Badge>
                )}
              </div>
              {connection?.location_resource_name && (
                <p className="font-mono text-xs text-slate-500">
                  {connection.location_resource_name}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                {connection?.has_voice_of_merchant !== null &&
                  connection?.has_voice_of_merchant !== undefined && (
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="h-3.5 w-3.5 text-teal-600" />
                      Voice of Merchant:{" "}
                      {connection.has_voice_of_merchant ? "Verified" : "Pending / Restricted"}
                    </span>
                  )}
                {connection?.configured_website_url && (
                  <span>Website: {connection.configured_website_url}</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {isConnected && canManage && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleFetchAccounts()}
                  disabled={loadingAccounts}
                >
                  <Store className="mr-2 h-4 w-4" />
                  {loadingAccounts ? "Fetching Accounts..." : "Fetch GBP Accounts"}
                </Button>
              )}
              {hasLocation && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleSyncLocation()}
                  disabled={syncingLoc}
                >
                  <RefreshCw className="mr-2 h-4 w-4" />
                  {syncingLoc ? "Syncing..." : "Refresh Location Data"}
                </Button>
              )}
              {connection?.maps_uri && (
                <Button asChild type="button" variant="ghost" size="sm">
                  <a href={connection.maps_uri} target="_blank" rel="noreferrer">
                    Open on Google Maps
                    <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                  </a>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Account & Location Browser */}
      {accounts && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Select Authorized Business Account & Location</CardTitle>
            <CardDescription>
              Only locations accessible to the connected Google account are listed. Cross-tenant
              location reuse is blocked.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {accounts.length === 0 ? (
              <EmptyState
                title="No GBP Accounts Found"
                description="Verify that this Google account is an owner or manager of a Google Business Profile account."
              />
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="gbp-account-select">Google Business Account</Label>
                  <Select value={selectedAccount} onValueChange={setSelectedAccount}>
                    <SelectTrigger id="gbp-account-select">
                      <SelectValue placeholder="Choose account" />
                    </SelectTrigger>
                    <SelectContent>
                      {accounts.map((acc) => (
                        <SelectItem key={acc.name} value={acc.name}>
                          {acc.accountName} ({acc.name})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  type="button"
                  onClick={() => void handleFetchLocations()}
                  disabled={!selectedAccount || loadingLocations}
                >
                  {loadingLocations ? "Loading Locations..." : "Fetch Accessible Locations"}
                </Button>
              </div>
            )}

            {locations && (
              <div className="space-y-3 pt-2">
                {locations.length === 0 ? (
                  <EmptyState
                    title="No Locations in Selected Account"
                    description="Create or invite this Google account to manage your pharmacy location in Google Business Profile first."
                  />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Location Title</TableHead>
                        <TableHead>Address & Website</TableHead>
                        <TableHead>Pharmacy Match</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {locations.map((loc) => {
                        const needsOverride =
                          !loc.match.eligibleWithoutWarning && !loc.alreadyAssignedElsewhere;
                        const overrideChecked = Boolean(confirmMatchOverrides[loc.canonicalName]);

                        return (
                          <TableRow key={loc.canonicalName}>
                            <TableCell>
                              <p className="font-semibold text-navy-900">
                                {loc.title || "Untitled Location"}
                              </p>
                              <p className="font-mono text-xs text-slate-500">
                                {loc.canonicalName}
                              </p>
                            </TableCell>
                            <TableCell className="text-xs text-slate-600">
                              <p>
                                {loc.storefrontAddress?.addressLines?.[0] || "—"}{" "}
                                {loc.storefrontAddress?.locality || ""}{" "}
                                {loc.storefrontAddress?.postalCode || ""}
                              </p>
                              <p className="font-mono text-navy-900">
                                {loc.websiteUri || "No website configured"}
                              </p>
                            </TableCell>
                            <TableCell className="text-xs">
                              {loc.alreadyAssignedElsewhere ? (
                                <Badge variant="destructive">Assigned to Another Pharmacy</Badge>
                              ) : loc.match.eligibleWithoutWarning ? (
                                <span className="inline-flex items-center gap-1 font-medium text-teal-700">
                                  <CheckCircle2 className="h-3.5 w-3.5" /> Matches Pharmacy
                                </span>
                              ) : (
                                <div className="space-y-1.5">
                                  <Badge variant="warning">Verify Match Before Linking</Badge>
                                  <div className="flex items-center gap-2">
                                    <Switch
                                      id={`confirm-match-${loc.canonicalName}`}
                                      checked={overrideChecked}
                                      onCheckedChange={(v) =>
                                        setConfirmMatchOverrides((prev) => ({
                                          ...prev,
                                          [loc.canonicalName]: v === true,
                                        }))
                                      }
                                    />
                                    <Label
                                      htmlFor={`confirm-match-${loc.canonicalName}`}
                                      className="text-xs font-normal text-slate-600"
                                    >
                                      Confirm this location belongs to{" "}
                                      {bundle.pharmacy.pharmacy_name}
                                    </Label>
                                  </div>
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                disabled={
                                  loc.alreadyAssignedElsewhere ||
                                  (needsOverride && !overrideChecked) ||
                                  associatingLoc === loc.canonicalName
                                }
                                onClick={() => void handleAssociateLocation(loc)}
                              >
                                {associatingLoc === loc.canonicalName
                                  ? "Linking..."
                                  : "Associate Location"}
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 3. Business Profile Management */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">3. Business Profile Information Management</CardTitle>
          <CardDescription>
            Review and confirm changes before sending supported PATCH masks to Google Business
            Information API. PRIOSIS never overwrites Google listings automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {!hasLocation ? (
            <EmptyState
              title="Link a Google Business Location First"
              description="Connect your Google account and associate an eligible pharmacy location to inspect and manage its Business Profile fields."
            />
          ) : (
            <Tabs defaultValue="details" className="w-full">
              <TabsList className="flex flex-wrap">
                <TabsTrigger value="details">Core Profile & Website</TabsTrigger>
                <TabsTrigger value="hours">Regular & Special Hours</TabsTrigger>
                <TabsTrigger value="attributes">
                  Business Attributes ({attributeEdits.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="details" className="space-y-4 pt-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="gbp-edit-title">Business Name</Label>
                    <Input
                      id="gbp-edit-title"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gbp-edit-phone">Primary Contact Phone</Label>
                    <Input
                      id="gbp-edit-phone"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      placeholder="+91 20 2555 0100"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="gbp-edit-website">Public Website URL (HTTPS)</Label>
                    {bundle.primaryDomain && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditWebsite(`https://${bundle.primaryDomain}`)}
                      >
                        Populate verified primary domain (https://{bundle.primaryDomain})
                      </Button>
                    )}
                  </div>
                  <Input
                    id="gbp-edit-website"
                    value={editWebsite}
                    onChange={(e) => setEditWebsite(e.target.value)}
                    placeholder="https://citypharmacy.in"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="gbp-edit-addr1">Street Address</Label>
                    <Input
                      id="gbp-edit-addr1"
                      value={editAddressLine1}
                      onChange={(e) => setEditAddressLine1(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gbp-edit-city">City / Locality</Label>
                    <Input
                      id="gbp-edit-city"
                      value={editCity}
                      onChange={(e) => setEditCity(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gbp-edit-state">State / Region</Label>
                    <Input
                      id="gbp-edit-state"
                      value={editState}
                      onChange={(e) => setEditState(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gbp-edit-postal">Postal / PIN Code</Label>
                    <Input
                      id="gbp-edit-postal"
                      value={editPostalCode}
                      onChange={(e) => setEditPostalCode(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gbp-edit-country">Country Code (ISO-2)</Label>
                    <Input
                      id="gbp-edit-country"
                      maxLength={2}
                      value={editRegionCode}
                      onChange={(e) => setEditRegionCode(e.target.value.toUpperCase())}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="gbp-edit-description">
                    Business Description ({editDescription.length}/750)
                  </Label>
                  <Textarea
                    id="gbp-edit-description"
                    rows={3}
                    maxLength={750}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    placeholder="Concise factual description of pharmacy services..."
                  />
                </div>
              </TabsContent>

              <TabsContent value="hours" className="space-y-5 pt-4">
                <div className="space-y-3 rounded-lg border border-slate-200 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="h-4 w-4 text-teal-600" />
                      <h4 className="font-semibold text-navy-900">Weekly Regular Hours</h4>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch
                        id="gbp-include-regular-hours"
                        checked={includeHoursInUpdate}
                        onCheckedChange={setIncludeHoursInUpdate}
                      />
                      <Label htmlFor="gbp-include-regular-hours" className="text-xs">
                        Include regular hours in next update
                      </Label>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {hoursRows.map((row, idx) => (
                      <div
                        key={row.day}
                        className="flex flex-wrap items-center gap-3 border-b border-slate-100 pb-2 last:border-b-0"
                      >
                        <span className="w-28 text-xs font-medium text-navy-900">{row.day}</span>
                        <Switch
                          checked={row.open}
                          onCheckedChange={(checked) => {
                            setHoursRows((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, open: checked } : item))
                            );
                            setIncludeHoursInUpdate(true);
                          }}
                        />
                        <span className="w-14 text-xs text-slate-500">
                          {row.open ? "Open" : "Closed"}
                        </span>
                        {row.open && (
                          <>
                            <Input
                              type="time"
                              className="w-32"
                              value={row.openTime}
                              onChange={(e) => {
                                const val = e.target.value;
                                setHoursRows((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, openTime: val } : item
                                  )
                                );
                                setIncludeHoursInUpdate(true);
                              }}
                            />
                            <span className="text-xs text-slate-400">to</span>
                            <Input
                              type="time"
                              className="w-32"
                              value={row.closeTime}
                              onChange={(e) => {
                                const val = e.target.value;
                                setHoursRows((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, closeTime: val } : item
                                  )
                                );
                                setIncludeHoursInUpdate(true);
                              }}
                            />
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-3 rounded-lg border border-slate-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-semibold text-navy-900">Special / Holiday Hours</h4>
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-2">
                        <Switch
                          id="gbp-include-special-hours"
                          checked={includeSpecialInUpdate}
                          onCheckedChange={setIncludeSpecialInUpdate}
                        />
                        <Label htmlFor="gbp-include-special-hours" className="text-xs">
                          Include special hours in update
                        </Label>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSpecialRows((prev) => [
                            ...prev,
                            {
                              date: new Date().toISOString().slice(0, 10),
                              closed: true,
                              openTime: "09:00",
                              closeTime: "18:00",
                            },
                          ]);
                          setIncludeSpecialInUpdate(true);
                        }}
                      >
                        <Plus className="mr-1 h-3.5 w-3.5" /> Add Date Override
                      </Button>
                    </div>
                  </div>
                  {specialRows.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No holiday or special hour overrides configured.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {specialRows.map((row, idx) => (
                        <div key={`${row.date}-${idx}`} className="flex flex-wrap items-center gap-2">
                          <Input
                            type="date"
                            className="w-40"
                            value={row.date}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSpecialRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, date: val } : r))
                              );
                              setIncludeSpecialInUpdate(true);
                            }}
                          />
                          <div className="flex items-center gap-1.5 px-2">
                            <Switch
                              checked={row.closed}
                              onCheckedChange={(v) => {
                                setSpecialRows((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, closed: v === true } : r))
                                );
                                setIncludeSpecialInUpdate(true);
                              }}
                            />
                            <span className="text-xs">Closed all day</span>
                          </div>
                          {!row.closed && (
                            <>
                              <Input
                                type="time"
                                className="w-32"
                                value={row.openTime}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setSpecialRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, openTime: val } : r))
                                  );
                                  setIncludeSpecialInUpdate(true);
                                }}
                              />
                              <Input
                                type="time"
                                className="w-32"
                                value={row.closeTime}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setSpecialRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, closeTime: val } : r))
                                  );
                                  setIncludeSpecialInUpdate(true);
                                }}
                              />
                            </>
                          )}
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            onClick={() => {
                              setSpecialRows((prev) => prev.filter((_, i) => i !== idx));
                              setIncludeSpecialInUpdate(true);
                            }}
                          >
                            <Trash2 className="h-4 w-4 text-slate-500" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="attributes" className="space-y-4 pt-4">
                {attributeEdits.length === 0 ? (
                  <EmptyState
                    title="No Location Attributes Synced Yet"
                    description="Click 'Refresh Location Data' above to retrieve attributes supported by Google Business Information API for this location's category."
                  />
                ) : (
                  <div className="space-y-3">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Attribute Resource Name</TableHead>
                          <TableHead>Type</TableHead>
                          <TableHead>Current Value</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {attributeEdits.map((attr, idx) => (
                          <TableRow key={attr.name}>
                            <TableCell className="font-mono text-xs">{attr.name}</TableCell>
                            <TableCell className="text-xs">{attr.valueType || "BOOL"}</TableCell>
                            <TableCell>
                              {attr.valueType === "BOOL" || typeof attr.values?.[0] === "boolean" ? (
                                <Switch
                                  checked={Boolean(attr.values?.[0])}
                                  onCheckedChange={(checked) =>
                                    setAttributeEdits((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, values: [checked] } : item
                                      )
                                    )
                                  }
                                />
                              ) : (
                                <span className="text-xs text-slate-600">
                                  {(attr.values ?? []).join(", ") || "—"}
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {canManage && (
                      <Button
                        type="button"
                        onClick={() => void handleSaveAttributes()}
                        disabled={savingAttributes}
                      >
                        {savingAttributes ? "Saving Attributes..." : "Save Attribute Changes"}
                      </Button>
                    )}
                  </div>
                )}
              </TabsContent>

              {canManage && (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                  <p className="text-xs text-slate-500">
                    {pendingChangesSummary.length} field group(s) modified pending confirmation.
                  </p>
                  <Button
                    type="button"
                    disabled={pendingChangesSummary.length === 0}
                    onClick={() => setConfirmUpdateOpen(true)}
                  >
                    Review &amp; Confirm Profile Update
                  </Button>
                </div>
              )}
            </Tabs>
          )}
        </CardContent>
      </Card>

      {/* 4. Reviews Management */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">4. Reviews Management</CardTitle>
              <CardDescription>
                Uses Business Profile Reviews API only when approved and permitted on the Google
                Cloud project; otherwise surfaces external management links.
              </CardDescription>
            </div>
            {hasLocation && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleSyncReviews()}
                disabled={syncingReviews}
              >
                <RefreshCw className="mr-2 h-4 w-4" />
                {syncingReviews ? "Checking Reviews API..." : "Sync Reviews from Google"}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {!hasLocation ? (
            <EmptyState
              title="Link a Location to Inspect Reviews"
              description="Associate a Google Business Profile location first."
            />
          ) : connection?.reviews_api_available === false ? (
            <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="font-semibold">
                Google Business Profile Reviews API Unavailable for Current Credentials
              </p>
              <p className="text-amber-800">
                {connection.reviews_api_note ||
                  "The dedicated Reviews API returned insufficient permissions or unavailable status. Review replies and listings must be managed directly in Google Business Profile."}
              </p>
              {(connection.maps_uri || connection.new_review_uri) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {connection.maps_uri && (
                    <Button asChild size="sm" variant="outline">
                      <a href={connection.maps_uri} target="_blank" rel="noreferrer">
                        Open Listing on Google Maps
                        <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                      </a>
                    </Button>
                  )}
                  {connection.new_review_uri && (
                    <Button asChild size="sm" variant="outline">
                      <a href={connection.new_review_uri} target="_blank" rel="noreferrer">
                        Customer Review Link
                        <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                      </a>
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : bundle.reviews.length === 0 ? (
            <EmptyState
              title="No Reviews Synced Yet"
              description="Click 'Sync Reviews from Google' to check Reviews API access and retrieve any customer reviews."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reviewer & Rating</TableHead>
                  <TableHead>Review Comment</TableHead>
                  <TableHead>Published</TableHead>
                  <TableHead>Owner Reply</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bundle.reviews.map((rev) => (
                  <TableRow key={rev.id}>
                    <TableCell>
                      <p className="font-medium text-navy-900">
                        {rev.reviewer_display_name || "Google User"}
                      </p>
                      <span className="inline-flex items-center gap-1 text-xs text-amber-600">
                        <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                        {rev.numeric_rating ?? rev.star_rating ?? "—"}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-sm text-xs text-slate-700">
                      {rev.comment || <span className="italic text-slate-400">No text comment</span>}
                    </TableCell>
                    <TableCell className="text-xs text-slate-500">
                      {rev.google_create_time ? formatDateTime(rev.google_create_time) : "—"}
                    </TableCell>
                    <TableCell className="max-w-xs text-xs">
                      <div className="space-y-1">
                        <StatusBadge status={rev.reply_status} />
                        {rev.reply_comment && (
                          <p className="text-slate-600">{rev.reply_comment}</p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      {canManage && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setReplyTarget(rev);
                            setReplyComment(rev.reply_comment ?? "");
                            setAllowEditReply(rev.reply_status === "replied");
                          }}
                        >
                          <MessageSquare className="mr-1.5 h-3.5 w-3.5" />
                          {rev.reply_status === "replied" ? "Edit Reply" : "Reply"}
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

      {/* 5. API Update Logs */}
      {bundle.updateLogs.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent Google Business Profile API Submissions</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Timestamp</TableHead>
                  <TableHead>Operation</TableHead>
                  <TableHead>Fields Updated (Mask)</TableHead>
                  <TableHead>Outcome</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bundle.updateLogs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="text-xs text-slate-600">
                      {formatDateTime(log.created_at)}
                    </TableCell>
                    <TableCell className="text-xs font-medium">{log.operation_type}</TableCell>
                    <TableCell className="font-mono text-xs text-slate-600">
                      {log.update_mask.join(", ") || "—"}
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <StatusBadge status={log.status === "confirmed" ? "verified" : log.status} />
                        {log.error_message && (
                          <p className="text-xs text-red-700">{log.error_message}</p>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Profile Update Confirmation Modal */}
      <Dialog open={confirmUpdateOpen} onOpenChange={setConfirmUpdateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Confirm Google Business Profile Update</DialogTitle>
            <DialogDescription>
              Review every field below before submitting. Only these specified fields will be sent
              via <code>updateMask</code> to Google.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-72 space-y-2 overflow-y-auto py-2 text-xs">
            {pendingChangesSummary.map((change) => (
              <div key={change.mask} className="rounded border border-slate-200 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-navy-900">{change.field}</span>
                  <code className="text-[11px] text-slate-500">{change.mask}</code>
                </div>
                <p className="mt-1 text-slate-500">Previous: {change.before}</p>
                <p className="font-medium text-teal-700">New: {change.after}</p>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmUpdateOpen(false)}
              disabled={submittingUpdate}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleConfirmProfileSubmit()}
              disabled={submittingUpdate}
            >
              {submittingUpdate ? "Submitting to Google..." : "Confirm & Submit to Google"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Review Reply Confirmation Dialog */}
      <Dialog open={Boolean(replyTarget)} onOpenChange={(open) => !open && setReplyTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {allowEditReply ? "Update Google Review Reply" : "Reply to Google Review"}
            </DialogTitle>
            <DialogDescription>
              Confirm your public owner reply for{" "}
              {replyTarget?.reviewer_display_name || "this customer"} before sending it to Google.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {replyTarget?.comment && (
              <blockquote className="rounded border-l-2 border-teal-600 bg-slate-50 p-2.5 text-xs text-slate-700">
                {replyTarget.comment}
              </blockquote>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="gbp-reply-textarea">Owner Reply</Label>
              <Textarea
                id="gbp-reply-textarea"
                rows={4}
                maxLength={4096}
                value={replyComment}
                onChange={(e) => setReplyComment(e.target.value)}
                placeholder="Write a polite, accurate owner response..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setReplyTarget(null)}
              disabled={submittingReply}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!replyComment.trim() || submittingReply}
              onClick={() => void handleReplySubmit()}
            >
              {submittingReply ? "Publishing Reply..." : "Confirm & Publish Reply"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
        title="Disconnect Google Business Profile?"
        description="This attempts to revoke the stored Google OAuth token, deletes encrypted tokens from the server vault, clears cached reviews, and disconnects the location association for this pharmacy."
        confirmLabel={disconnecting ? "Disconnecting..." : "Disconnect"}
        destructive
        onConfirm={() => void handleDisconnect()}
      />
    </div>
  );
}
