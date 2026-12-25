import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyGbpApiAccessState,
  listGbpAccounts,
  listGbpLocations,
  listGbpReviews,
  parseGbpStarRating,
  patchGbpLocation,
  replyToGbpReview,
} from "./googleBusinessProfile";
import { GoogleApiError } from "./googleOAuth";
import {
  evaluateLocationPharmacyMatch,
  gbpLocationUpdateSchema,
  normalizeGbpAccountName,
  normalizeGbpLocationName,
} from "../../src/lib/gbpValidation";

describe("Phase 7 GBP Resource Validation, Match Verification & Profile Schema", () => {
  it("normalizes account and location resource identifiers safely", () => {
    expect(normalizeGbpAccountName("accounts/10928374")).toBe("accounts/10928374");
    expect(normalizeGbpAccountName("locations/123")).toBeNull();
    expect(normalizeGbpLocationName("accounts/1092/locations/98765")).toBe("locations/98765");
    expect(normalizeGbpLocationName("locations/98765")).toBe("locations/98765");
    expect(normalizeGbpLocationName("invalid-path/foo")).toBeNull();
  });

  it("enforces user confirmation, URL safety, and description length on profile edits", () => {
    const valid = gbpLocationUpdateSchema.safeParse({
      pharmacyId: "11111111-1111-4111-8111-111111111111",
      confirmedByUser: true,
      title: "City Pharmacy",
      websiteUri: "https://citypharmacy.in",
      description: "Licensed neighbourhood retail pharmacy.",
    });
    expect(valid.success).toBe(true);

    // Must reject without explicit user confirmation
    expect(
      gbpLocationUpdateSchema.safeParse({
        pharmacyId: "11111111-1111-4111-8111-111111111111",
        confirmedByUser: false,
        title: "City Pharmacy",
      }).success
    ).toBe(false);

    // Must reject platform or http website URIs
    expect(
      gbpLocationUpdateSchema.safeParse({
        pharmacyId: "11111111-1111-4111-8111-111111111111",
        confirmedByUser: true,
        websiteUri: "https://priosis.online/site/city",
      }).success
    ).toBe(false);
  });

  it("evaluates location-to-pharmacy business and domain matching accurately", () => {
    const matched = evaluateLocationPharmacyMatch({
      locationTitle: "City Pharmacy & Medicals",
      locationWebsiteUri: "https://www.citypharmacy.in/",
      locationCity: "Pune",
      locationPostalCode: "411001",
      pharmacyName: "City Pharmacy",
      pharmacyCity: "Pune",
      pharmacyPostalCode: "411001",
      allowedHostnames: ["citypharmacy.in"],
    });
    expect(matched.websiteMatchesVerifiedDomain).toBe(true);
    expect(matched.eligibleWithoutWarning).toBe(true);

    const mismatchedWebsite = evaluateLocationPharmacyMatch({
      locationTitle: "Different Store",
      locationWebsiteUri: "https://otherstore.in/",
      locationCity: "Mumbai",
      locationPostalCode: "400001",
      pharmacyName: "City Pharmacy",
      pharmacyCity: "Pune",
      pharmacyPostalCode: "411001",
      allowedHostnames: ["citypharmacy.in"],
    });
    expect(mismatchedWebsite.hasWebsiteConflictWithOtherDomain).toBe(true);
    expect(mismatchedWebsite.eligibleWithoutWarning).toBe(false);
  });
});

describe("Phase 7 Federated Google Business Profile API Client (Mocked Google APIs)", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("paginates accounts and lists locations with explicit readMask", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accounts: [{ name: "accounts/111", accountName: "City Group", type: "ORGANIZATION" }],
            nextPageToken: "page2",
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accounts: [{ name: "accounts/222", accountName: "City Branch", type: "LOCATION_GROUP" }],
          }),
          { status: 200 }
        )
      );

    const accounts = await listGbpAccounts("ya29.token");
    expect(accounts).toHaveLength(2);

    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          locations: [
            {
              name: "locations/loc-1",
              title: "City Pharmacy",
              websiteUri: "https://citypharmacy.in",
            },
          ],
        }),
        { status: 200 }
      )
    );

    const locations = await listGbpLocations("ya29.token", "accounts/111");
    expect(locations).toHaveLength(1);
    expect(locations[0]?.title).toBe("City Pharmacy");
    const callUrl = new URL((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string);
    expect(callUrl.searchParams.get("readMask")).toContain("websiteUri");
    expect(callUrl.searchParams.get("readMask")).toContain("regularHours");
  });

  it("patches only explicit updateMask fields and rejects empty updateMask", async () => {
    await expect(patchGbpLocation("ya29.token", "locations/loc-1", [], {})).rejects.toBeInstanceOf(
      GoogleApiError
    );

    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          name: "locations/loc-1",
          title: "City Pharmacy",
          websiteUri: "https://citypharmacy.in",
        }),
        { status: 200 }
      )
    );

    const patched = await patchGbpLocation(
      "ya29.token",
      "locations/loc-1",
      ["websiteUri"],
      { websiteUri: "https://citypharmacy.in" }
    );
    expect(patched.websiteUri).toBe("https://citypharmacy.in");
    const callUrl = new URL((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string);
    expect(callUrl.searchParams.get("updateMask")).toBe("websiteUri");
  });

  it("classifies 0-QPM quota, disabled API, and unavailable Reviews API cleanly without fabricating data", async () => {
    const zeroQpmErr = new GoogleApiError("Quota exceeded", 429, "rate_limit", {
      error: { message: "Quota limit 0 QPM for project", details: [{ reason: "quotaExceeded" }] },
    });
    expect(classifyGbpApiAccessState(zeroQpmErr)).toBe("quota_zero");

    const disabledErr = new GoogleApiError("Disabled", 403, "insufficient_permissions", {
      error: { details: [{ reason: "SERVICE_DISABLED" }] },
    });
    expect(classifyGbpApiAccessState(disabledErr)).toBe("api_disabled");

    // Reviews API returning 403 PERMISSION_DENIED must surface unavailable state cleanly
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: 403, message: "Reviews API access requires allowlist approval." },
        }),
        { status: 403 }
      )
    );
    const unavailableRes = await listGbpReviews("ya29.token", "locations/loc-1");
    expect(unavailableRes.available).toBe(false);
    expect(unavailableRes.reviews).toEqual([]);
    expect(unavailableRes.reason).toContain("unavailable");

    // Authorized Reviews API response + reply
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          reviews: [
            {
              name: "locations/loc-1/reviews/rev-1",
              reviewId: "rev-1",
              reviewer: { displayName: "Asha" },
              starRating: "FIVE",
              comment: "Helpful pharmacist guidance.",
              createTime: "2026-06-05T09:00:00Z",
            },
          ],
          averageRating: 5,
          totalReviewCount: 1,
        }),
        { status: 200 }
      )
    );
    const reviewsRes = await listGbpReviews("ya29.token", "locations/loc-1");
    expect(reviewsRes.available).toBe(true);
    expect(parseGbpStarRating(reviewsRes.reviews[0]?.starRating)).toBe(5);

    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          comment: "Thank you for visiting City Pharmacy.",
          updateTime: "2026-06-06T10:00:00Z",
        }),
        { status: 200 }
      )
    );
    const replyRes = await replyToGbpReview(
      "ya29.token",
      "locations/loc-1/reviews/rev-1",
      "Thank you for visiting City Pharmacy."
    );
    expect(replyRes.comment).toContain("Thank you");
  });
});
