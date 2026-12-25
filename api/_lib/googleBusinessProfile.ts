import {
  classifyGoogleApiError,
  GoogleApiError,
  parseJsonSafe,
} from "./googleOAuth.js";
import type {
  GbpApiAccessState,
  GbpAttributeSnapshotItem,
  GbpLocationSnapshot,
} from "../../src/types/database.js";

export const GBP_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/business.manage",
  "https://www.googleapis.com/auth/userinfo.email",
] as const;

export const GBP_ACCOUNT_MGMT_API_BASE = "https://mybusinessaccountmanagement.googleapis.com/v1";
export const GBP_BUSINESS_INFO_API_BASE = "https://mybusinessbusinessinformation.googleapis.com/v1";
export const GBP_VERIFICATIONS_API_BASE = "https://mybusinessverifications.googleapis.com/v1";
export const GBP_REVIEWS_API_BASE = "https://businessprofilereviews.googleapis.com/v1alpha";

export const GBP_DEFAULT_LOCATION_READ_MASK = [
  "name",
  "storeCode",
  "title",
  "phoneNumbers",
  "categories",
  "storefrontAddress",
  "websiteUri",
  "regularHours",
  "specialHours",
  "profile",
  "openInfo",
  "metadata",
].join(",");

export interface GbpAccountEntry {
  name: string;
  accountName: string;
  type?: string;
  verificationState?: string;
  vettedState?: string;
}

export interface GbpVoiceOfMerchantState {
  hasVoiceOfMerchant?: boolean;
  hasBusinessAuthority?: boolean;
  complyWithGuidelines?: Record<string, unknown>;
  verify?: Record<string, unknown>;
}

export interface GbpReviewApiItem {
  name: string;
  reviewId?: string;
  reviewer?: {
    displayName?: string;
    isAnonymous?: boolean;
  };
  starRating?: "STAR_RATING_UNSPECIFIED" | "ONE" | "TWO" | "THREE" | "FOUR" | "FIVE" | string;
  comment?: string;
  createTime?: string;
  updateTime?: string;
  reviewReply?: {
    comment?: string;
    updateTime?: string;
  };
}

export function parseGbpStarRating(starRating: string | undefined): number | null {
  switch (starRating) {
    case "ONE":
      return 1;
    case "TWO":
      return 2;
    case "THREE":
      return 3;
    case "FOUR":
      return 4;
    case "FIVE":
      return 5;
    default:
      return null;
  }
}

/**
 * Inspects a Google API error payload/status to distinguish normal API availability
 * from Google Business Profile API 0-QPM quota, unapproved access, or disabled service.
 */
export function classifyGbpApiAccessState(err: GoogleApiError): GbpApiAccessState {
  const raw = JSON.stringify(err.details ?? {}).toLowerCase();
  const msg = err.message.toLowerCase();

  if (raw.includes("service_disabled") || msg.includes("has not been used in project")) {
    return "api_disabled";
  }
  if (
    err.status === 429 &&
    (raw.includes("quota_limit_value\": \"0\"") ||
      raw.includes("0 qpm") ||
      raw.includes("quotaexceeded"))
  ) {
    return "quota_zero";
  }
  if (err.status === 403 || err.code === "insufficient_permissions") {
    return "access_pending_or_denied";
  }
  return "unknown";
}

export async function listGbpAccounts(accessToken: string): Promise<GbpAccountEntry[]> {
  const results: GbpAccountEntry[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 5; page += 1) {
    const url = new URL(`${GBP_ACCOUNT_MGMT_API_BASE}/accounts`);
    url.searchParams.set("pageSize", "20");
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const payload = await parseJsonSafe(response);
    if (!response.ok) {
      throw classifyGoogleApiError(response.status, payload);
    }

    const typed = payload as {
      accounts?: GbpAccountEntry[];
      nextPageToken?: string;
    };
    if (Array.isArray(typed.accounts)) {
      results.push(...typed.accounts.filter((a) => Boolean(a.name)));
    }

    if (!typed.nextPageToken) break;
    pageToken = typed.nextPageToken;
  }

  return results;
}

export async function listGbpLocations(
  accessToken: string,
  accountResourceName: string
): Promise<GbpLocationSnapshot[]> {
  const results: GbpLocationSnapshot[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 5; page += 1) {
    const url = new URL(`${GBP_BUSINESS_INFO_API_BASE}/${accountResourceName}/locations`);
    url.searchParams.set("readMask", GBP_DEFAULT_LOCATION_READ_MASK);
    url.searchParams.set("pageSize", "100");
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const payload = await parseJsonSafe(response);
    if (!response.ok) {
      throw classifyGoogleApiError(response.status, payload);
    }

    const typed = payload as {
      locations?: GbpLocationSnapshot[];
      nextPageToken?: string;
    };
    if (Array.isArray(typed.locations)) {
      results.push(...typed.locations.filter((loc) => Boolean(loc.name)));
    }

    if (!typed.nextPageToken) break;
    pageToken = typed.nextPageToken;
  }

  return results;
}

export async function getGbpLocation(
  accessToken: string,
  locationResourceName: string
): Promise<GbpLocationSnapshot> {
  const url = new URL(`${GBP_BUSINESS_INFO_API_BASE}/${locationResourceName}`);
  url.searchParams.set("readMask", GBP_DEFAULT_LOCATION_READ_MASK);

  const response = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }
  return payload as GbpLocationSnapshot;
}

export async function getGbpVoiceOfMerchantState(
  accessToken: string,
  locationResourceName: string
): Promise<GbpVoiceOfMerchantState | null> {
  try {
    const response = await fetch(
      `${GBP_VERIFICATIONS_API_BASE}/${locationResourceName}/VoiceOfMerchantState`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!response.ok) {
      return null;
    }
    return (await parseJsonSafe(response)) as GbpVoiceOfMerchantState;
  } catch {
    return null;
  }
}

export async function getGbpLocationAttributes(
  accessToken: string,
  locationResourceName: string
): Promise<GbpAttributeSnapshotItem[]> {
  try {
    const response = await fetch(
      `${GBP_BUSINESS_INFO_API_BASE}/${locationResourceName}/attributes`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!response.ok) {
      return [];
    }
    const payload = (await parseJsonSafe(response)) as {
      attributes?: GbpAttributeSnapshotItem[];
    };
    return Array.isArray(payload.attributes) ? payload.attributes : [];
  } catch {
    return [];
  }
}

export async function patchGbpLocation(
  accessToken: string,
  locationResourceName: string,
  updateMask: string[],
  patchBody: Record<string, unknown>
): Promise<GbpLocationSnapshot> {
  if (updateMask.length === 0) {
    throw new GoogleApiError(
      "At least one permitted field must be specified in updateMask.",
      400,
      "bad_request"
    );
  }

  const url = new URL(`${GBP_BUSINESS_INFO_API_BASE}/${locationResourceName}`);
  url.searchParams.set("updateMask", updateMask.join(","));

  const response = await fetch(url.toString(), {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(patchBody),
  });

  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }
  return payload as GbpLocationSnapshot;
}

export async function patchGbpLocationAttributes(
  accessToken: string,
  locationResourceName: string,
  attributeMask: string[],
  attributes: GbpAttributeSnapshotItem[]
): Promise<{ attributes?: GbpAttributeSnapshotItem[] }> {
  if (attributeMask.length === 0 || attributes.length === 0) {
    throw new GoogleApiError(
      "At least one attribute is required to update location attributes.",
      400,
      "bad_request"
    );
  }

  const url = new URL(`${GBP_BUSINESS_INFO_API_BASE}/${locationResourceName}/attributes`);
  url.searchParams.set("attributeMask", attributeMask.join(","));

  const response = await fetch(url.toString(), {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: `${locationResourceName}/attributes`,
      attributes,
    }),
  });

  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }
  return payload as { attributes?: GbpAttributeSnapshotItem[] };
}

export interface GbpReviewsFetchResult {
  available: boolean;
  reason?: string;
  reviews: GbpReviewApiItem[];
  averageRating: number | null;
  totalReviewCount: number | null;
}

/**
 * Retrieves reviews via the Google Business Profile Reviews API (`businessprofilereviews.googleapis.com/v1alpha`).
 * Explicitly surfaces unavailable/unauthorized status instead of throwing or fabricating data when the API
 * is not enabled or approved on the Google Cloud project.
 */
export async function listGbpReviews(
  accessToken: string,
  locationResourceName: string
): Promise<GbpReviewsFetchResult> {
  const url = new URL(`${GBP_REVIEWS_API_BASE}/${locationResourceName}/reviews`);
  url.searchParams.set("pageSize", "50");

  const response = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const payload = await parseJsonSafe(response);

  if (!response.ok) {
    const err = classifyGoogleApiError(response.status, payload);
    if (err.code === "invalid_grant") {
      throw err;
    }
    return {
      available: false,
      reason:
        err.status === 403 || err.status === 404
          ? `Google Business Profile Reviews API (v1alpha) is unavailable or not enabled/approved for this Google Cloud project (${err.message}).`
          : err.message,
      reviews: [],
      averageRating: null,
      totalReviewCount: null,
    };
  }

  const typed = payload as {
    reviews?: GbpReviewApiItem[];
    averageRating?: number;
    totalReviewCount?: number;
  };

  return {
    available: true,
    reviews: Array.isArray(typed.reviews) ? typed.reviews : [],
    averageRating: typeof typed.averageRating === "number" ? typed.averageRating : null,
    totalReviewCount: typeof typed.totalReviewCount === "number" ? typed.totalReviewCount : null,
  };
}

export async function replyToGbpReview(
  accessToken: string,
  reviewResourceName: string,
  comment: string
): Promise<{ comment?: string; updateTime?: string }> {
  const cleanName = reviewResourceName.replace(/^accounts\/[a-zA-Z0-9_-]+\//, "");
  const response = await fetch(`${GBP_REVIEWS_API_BASE}/${cleanName}/reply`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ comment }),
  });

  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }
  return payload as { comment?: string; updateTime?: string };
}
