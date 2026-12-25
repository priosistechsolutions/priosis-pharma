import { requireSupabaseClient } from "@/services/supabaseClient";
import type {
  AccountStatus,
  DomainStatus,
  GbpAttributeSnapshotItem,
  GbpLocationSnapshot,
  GbpPostalAddress,
  GbpSpecialHourPeriod,
  GbpTimePeriod,
  GoogleBusinessConnection,
  GoogleBusinessReview,
  GoogleBusinessUpdateLog,
  PharmacyType,
  SslStatus,
  WebsiteStatus,
} from "@/types/database";

export interface GbpOAuthConfigState {
  configured: boolean;
  missing: string[];
}

export interface GbpStatusBundle {
  oauthConfig: GbpOAuthConfigState;
  pharmacy: {
    id: string;
    pharmacy_name: string;
    pharmacy_code: string;
    slug: string;
    city: string;
    state: string;
    postal_code: string;
    address_line1: string;
    phone: string;
    website_status: WebsiteStatus;
    account_status: AccountStatus;
  };
  connection: GoogleBusinessConnection | null;
  allowedHostnames: string[];
  primaryDomain: string | null;
  reviews: GoogleBusinessReview[];
  updateLogs: GoogleBusinessUpdateLog[];
}

export interface GbpAccountCandidate {
  name: string;
  accountName: string;
  type?: string;
  verificationState?: string;
  vettedState?: string;
}

export interface GbpLocationCandidate extends GbpLocationSnapshot {
  canonicalName: string;
  alreadyAssignedElsewhere: boolean;
  match: {
    websiteMatchesVerifiedDomain: boolean;
    websiteHost: string | null;
    hasWebsiteConflictWithOtherDomain: boolean;
    nameOrAddressMatch: boolean;
    eligibleWithoutWarning: boolean;
  };
}

export interface MasterGbpPharmacyRow {
  id: string;
  pharmacy_code: string;
  pharmacy_name: string;
  pharmacy_type: PharmacyType;
  slug: string;
  city: string;
  state: string;
  website_status: WebsiteStatus;
  account_status: AccountStatus;
  organization_id: string | null;
}

export interface MasterGbpPrimaryDomainRow {
  pharmacy_id: string;
  hostname: string;
  status: DomainStatus;
  ssl_status: SslStatus;
  is_primary: boolean;
  verified_at: string | null;
}

export interface MasterGbpOverviewBundle {
  oauthConfig: GbpOAuthConfigState;
  pharmacies: MasterGbpPharmacyRow[];
  connections: GoogleBusinessConnection[];
  primaryDomains: MasterGbpPrimaryDomainRow[];
}

async function getBearerToken(): Promise<string> {
  const supabase = requireSupabaseClient();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error || !session?.access_token) {
    throw new Error(
      "Active authenticated session is required for Google Business Profile actions."
    );
  }
  return session.access_token;
}

async function callGbpApi<T>(
  method: "GET" | "POST",
  queryOrBody: Record<string, unknown>
): Promise<T> {
  const token = await getBearerToken();

  let url = "/api/gbp";
  let body: string | undefined;

  if (method === "GET") {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(queryOrBody)) {
      if (v !== undefined && v !== null) {
        params.set(k, String(v));
      }
    }
    url = `/api/gbp?${params.toString()}`;
  } else {
    body = JSON.stringify(queryOrBody);
  }

  const response = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body,
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(
      payload.error || `Google Business Profile API failed with HTTP ${response.status}.`
    );
  }
  return payload;
}

export async function getMasterBusinessProfileOverview(): Promise<MasterGbpOverviewBundle> {
  return callGbpApi<MasterGbpOverviewBundle>("GET", { action: "overview" });
}

export async function getPharmacyBusinessProfileStatus(
  pharmacyId: string
): Promise<GbpStatusBundle> {
  return callGbpApi<GbpStatusBundle>("GET", { action: "status", pharmacyId });
}

export async function initiateGoogleBusinessProfileOAuth(
  pharmacyId: string,
  redirectAfter = "/portal/google-business-profile"
): Promise<{ authorizeUrl: string; expiresAt: string }> {
  return callGbpApi<{ authorizeUrl: string; expiresAt: string }>("POST", {
    action: "initiate_oauth",
    pharmacyId,
    redirectAfter,
  });
}

export async function disconnectGoogleBusinessProfile(
  pharmacyId: string
): Promise<{ disconnected: boolean; googleRevoked: boolean; revokeNote?: string }> {
  return callGbpApi("POST", {
    action: "disconnect",
    pharmacyId,
  });
}

export async function listGoogleBusinessAccounts(
  pharmacyId: string
): Promise<{ accounts: GbpAccountCandidate[] }> {
  return callGbpApi("POST", {
    action: "list_accounts",
    pharmacyId,
  });
}

export async function listGoogleBusinessLocations(
  pharmacyId: string,
  accountResourceName: string
): Promise<{ accountResourceName: string; locations: GbpLocationCandidate[] }> {
  return callGbpApi("POST", {
    action: "list_locations",
    pharmacyId,
    accountResourceName,
  });
}

export async function associateGoogleBusinessLocation(params: {
  pharmacyId: string;
  accountResourceName: string;
  locationResourceName: string;
  confirmLocationMatch?: boolean;
}): Promise<{ connection: GoogleBusinessConnection }> {
  return callGbpApi("POST", {
    action: "associate_location",
    ...params,
  });
}

export async function syncGoogleBusinessLocation(
  pharmacyId: string
): Promise<{ connection: GoogleBusinessConnection }> {
  return callGbpApi("POST", {
    action: "sync_location",
    pharmacyId,
  });
}

export async function updateGoogleBusinessProfile(params: {
  pharmacyId: string;
  confirmedByUser: true;
  title?: string;
  primaryPhone?: string;
  websiteUri?: string | null;
  storefrontAddress?: GbpPostalAddress;
  regularHours?: { periods: GbpTimePeriod[] };
  specialHours?: { specialHourPeriods: GbpSpecialHourPeriod[] };
  description?: string;
}): Promise<{
  updated: boolean;
  connection: GoogleBusinessConnection;
  googleResponse: GbpLocationSnapshot;
}> {
  return callGbpApi("POST", {
    action: "update_profile",
    ...params,
  });
}

export async function updateGoogleBusinessAttributes(params: {
  pharmacyId: string;
  confirmedByUser: true;
  attributes: GbpAttributeSnapshotItem[];
}): Promise<{ updated: boolean; connection: GoogleBusinessConnection }> {
  return callGbpApi("POST", {
    action: "update_attributes",
    ...params,
  });
}

export async function syncGoogleBusinessReviews(
  pharmacyId: string,
  force = true
): Promise<{
  available: boolean;
  reason?: string;
  averageRating?: number | null;
  totalReviewCount?: number | null;
  reviews: GoogleBusinessReview[];
  mapsUri?: string | null;
  newReviewUri?: string | null;
}> {
  return callGbpApi("POST", {
    action: "sync_reviews",
    pharmacyId,
    force,
  });
}

export async function replyGoogleBusinessReview(params: {
  pharmacyId: string;
  reviewResourceName: string;
  comment: string;
  confirmedByUser: true;
  allowEditExistingReply?: boolean;
}): Promise<{ replied: boolean }> {
  return callGbpApi("POST", {
    action: "reply_review",
    ...params,
  });
}
