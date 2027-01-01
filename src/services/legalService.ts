import { getSupabaseClient, requireSupabaseClient } from "@/services/supabaseClient";
import type {
  LegalPolicyType,
  LegalPolicyVersionRecord,
  LegalReviewStatus,
  PlatformLegalProfile,
} from "@/lib/legalDocuments";
import { DEFAULT_LEGAL_PROFILE } from "@/lib/legalDocuments";

export interface PublicLegalBundle {
  legalProfile: PlatformLegalProfile;
  publishedPolicies: LegalPolicyVersionRecord[];
  source: "supabase_published" | "static_fallback";
}

export interface PrivacyRequestRecord {
  id: string;
  request_code: string;
  user_id: string;
  pharmacy_id: string | null;
  requester_email: string;
  requester_name: string | null;
  request_type:
    | "access_export"
    | "correction"
    | "account_deletion"
    | "consent_withdrawal"
    | "grievance";
  status: "submitted" | "in_review" | "fulfilled" | "rejected" | "withdrawn";
  details: string;
  correction_payload: Record<string, unknown>;
  admin_response: string | null;
  retention_hold_reason: string | null;
  processed_by: string | null;
  processed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LegalConsentRecord {
  id: string;
  policy_type: string;
  policy_version: string;
  policy_version_id: string | null;
  consent_kind: string;
  consent_granted: boolean;
  source_flow: string;
  accepted_at: string;
  metadata?: Record<string, unknown>;
}

export interface MyPrivacyStateResponse {
  consents: LegalConsentRecord[];
  requests: PrivacyRequestRecord[];
  hasCurrentTermsAndPrivacyConsent: boolean;
  requiresReacceptance: boolean;
  activeTermsVersion: string;
  activePrivacyVersion: string;
}

export interface AdminLegalOverviewResponse {
  legalProfile: PlatformLegalProfile;
  policies: Array<{
    id: string;
    policy_type: LegalPolicyType;
    title: string | null;
    slug: string | null;
    version: string;
    content_sha256: string;
    document_content: string;
    status: "draft" | "published" | "retired";
    legal_review_status: LegalReviewStatus;
    effective_date: string | null;
    published_at: string | null;
    created_at: string;
    updated_at: string;
    require_reacceptance: boolean;
    has_unresolved_placeholders: boolean;
    change_summary: string | null;
  }>;
  privacyRequests: PrivacyRequestRecord[];
  recentConsents: Array<{
    id: string;
    user_id: string;
    pharmacy_id: string | null;
    policy_type: string;
    policy_version: string;
    consent_kind: string;
    consent_granted: boolean;
    source_flow: string;
    accepted_at: string;
  }>;
}

async function getAccessToken(): Promise<string> {
  const supabase = requireSupabaseClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error("Please sign in to continue.");
  }
  return token;
}

async function callLegalApi<T>(
  method: "GET" | "POST",
  action: string,
  payload?: Record<string, unknown>
): Promise<T> {
  const token = await getAccessToken();
  const url =
    method === "GET" ? `/api/legal?action=${encodeURIComponent(action)}` : "/api/legal";

  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
    },
    ...(method === "POST" ? { body: JSON.stringify({ action, ...payload }) } : {}),
  });

  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error || "Legal service request failed.");
  }
  return data;
}

export async function fetchPublicLegalBundle(): Promise<PublicLegalBundle> {
  try {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase.rpc("get_public_legal_bundle");
      if (!error && data && typeof data === "object") {
        const record = data as {
          legalProfile?: PlatformLegalProfile;
          publishedPolicies?: LegalPolicyVersionRecord[];
        };
        return {
          legalProfile: record.legalProfile ?? DEFAULT_LEGAL_PROFILE,
          publishedPolicies: Array.isArray(record.publishedPolicies)
            ? record.publishedPolicies
            : [],
          source: "supabase_published",
        };
      }
    }

    const res = await fetch("/api/legal?action=public_bundle");
    if (res.ok) {
      return (await res.json()) as PublicLegalBundle;
    }
  } catch {
    // Graceful static fallback
  }

  return {
    legalProfile: DEFAULT_LEGAL_PROFILE,
    publishedPolicies: [],
    source: "static_fallback",
  };
}

export function fetchMyPrivacyState(): Promise<MyPrivacyStateResponse> {
  return callLegalApi("GET", "my_privacy_state");
}

export function exportMyPrivacyData(): Promise<Record<string, unknown>> {
  return callLegalApi("GET", "export_my_data");
}

export function recordLegalConsent(params: {
  consentKind:
    | "signup_terms_privacy"
    | "oauth_onboarding_terms_privacy"
    | "policy_reacceptance"
    | "membership_enquiry_acknowledgement"
    | "marketing_opt_in"
    | "marketing_opt_out"
    | "cookie_preferences";
  sourceFlow: string;
  pharmacyId?: string | null;
  marketingOptIn?: boolean;
  metadata?: Record<string, unknown>;
}): Promise<{ recorded: boolean; count: number }> {
  return callLegalApi("POST", "record_acceptance", params);
}

export function submitPrivacyRequest(params: {
  requestType:
    | "access_export"
    | "correction"
    | "account_deletion"
    | "consent_withdrawal"
    | "grievance";
  pharmacyId?: string | null;
  details: string;
  correctionPayload?: Record<string, unknown>;
}): Promise<{ request: PrivacyRequestRecord }> {
  return callLegalApi("POST", "submit_privacy_request", params);
}

export function fetchAdminLegalOverview(): Promise<AdminLegalOverviewResponse> {
  return callLegalApi("GET", "admin_overview");
}

export function saveAdminLegalProfile(
  legalProfile: PlatformLegalProfile
): Promise<{ legalProfile: PlatformLegalProfile }> {
  return callLegalApi("POST", "save_legal_profile", { legalProfile });
}

export function saveAdminPolicyDraft(params: {
  draftId?: string;
  policyType: LegalPolicyType;
  version: string;
  title: string;
  documentContent: string;
  effectiveDate?: string | null;
  legalReviewStatus: LegalReviewStatus;
  requireReacceptance: boolean;
  changeSummary?: string | null;
}): Promise<{ policy: AdminLegalOverviewResponse["policies"][number]; unresolvedPlaceholders: string[] }> {
  return callLegalApi("POST", "save_policy_draft", params);
}

export function restoreAdminPolicyVersion(params: {
  sourcePolicyId: string;
  newVersion?: string;
}): Promise<{ policy: AdminLegalOverviewResponse["policies"][number] }> {
  return callLegalApi("POST", "restore_policy_version", params);
}

export function publishAdminPolicyVersion(params: {
  policyId: string;
  resolveEntityPlaceholders?: boolean;
}): Promise<{ outcome: string; publishedAt: string }> {
  return callLegalApi("POST", "publish_policy_version", params);
}

export function updateAdminPrivacyRequest(params: {
  requestId: string;
  status: "in_review" | "fulfilled" | "rejected";
  adminResponse: string;
  retentionHoldReason?: string | null;
}): Promise<{ request: PrivacyRequestRecord }> {
  return callLegalApi("POST", "update_privacy_request", params);
}
