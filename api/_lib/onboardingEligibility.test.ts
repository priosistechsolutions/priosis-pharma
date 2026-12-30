import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";
import { checkOnboardingEligibility } from "./onboardingEligibility.js";

const actor: AuthenticatedActor = {
  userId: "customer-1",
  role: "pharmacy_staff",
  organizationId: null,
};

function createMockAdmin() {
  const getUserById = vi.fn().mockResolvedValue({
    data: {
      user: {
        id: actor.userId,
        email: "customer@example.com",
        email_confirmed_at: "2026-01-01T00:00:00Z",
      },
    },
    error: null,
  });

  const limit = vi.fn().mockResolvedValue({
    data: [],
    error: null,
  });

  const eq = vi.fn().mockReturnValue({ limit });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });

  const admin = {
    auth: { admin: { getUserById } },
    from,
  } as unknown as SupabaseClient;

  return { admin, getUserById, from, select, eq, limit };
}

describe("Onboarding Eligibility", () => {
  it("allows verified unaffiliated customers", async () => {
    const mock = createMockAdmin();

    expect(
      await checkOnboardingEligibility(mock.admin, actor)
    ).toEqual({ eligible: true });

    expect(mock.getUserById).toHaveBeenCalledWith(actor.userId);
    expect(mock.from).toHaveBeenCalledWith("pharmacy_members");
    expect(mock.eq).toHaveBeenCalledWith("user_id", actor.userId);
    expect(mock.limit).toHaveBeenCalledWith(1);
  });

  it.each([
    "super_admin",
    "organization_admin",
    "pharmacy_admin",
  ] as const)("blocks existing privileged role %s", async (role) => {
    const mock = createMockAdmin();

    expect(
      await checkOnboardingEligibility(mock.admin, {
        ...actor,
        role,
      })
    ).toMatchObject({ eligible: false, status: 403 });

    expect(mock.getUserById).not.toHaveBeenCalled();
  });

  it("blocks organization-associated accounts", async () => {
    const mock = createMockAdmin();

    expect(
      await checkOnboardingEligibility(mock.admin, {
        ...actor,
        organizationId: "org-1",
      })
    ).toMatchObject({ eligible: false, status: 403 });
  });

  it("blocks unverified email accounts", async () => {
    const mock = createMockAdmin();

    mock.getUserById.mockResolvedValue({
      data: {
        user: {
          email: "customer@example.com",
          email_confirmed_at: null,
        },
      },
      error: null,
    });

    expect(
      await checkOnboardingEligibility(mock.admin, actor)
    ).toMatchObject({ eligible: false, status: 403 });

    expect(mock.from).not.toHaveBeenCalled();
  });

  it("blocks accounts without an email address", async () => {
    const mock = createMockAdmin();

    mock.getUserById.mockResolvedValue({
      data: {
        user: {
          email: null,
          email_confirmed_at: "2026-01-01T00:00:00Z",
        },
      },
      error: null,
    });

    expect(
      await checkOnboardingEligibility(mock.admin, actor)
    ).toMatchObject({ eligible: false, status: 403 });
  });

  it.each([true, false])(
    "blocks existing membership with active status %s",
    async (isActive) => {
      const mock = createMockAdmin();

      mock.limit.mockResolvedValue({
        data: [{ id: "member-1", is_active: isActive }],
        error: null,
      });

      expect(
        await checkOnboardingEligibility(mock.admin, actor)
      ).toMatchObject({ eligible: false, status: 403 });

      expect(mock.eq).toHaveBeenCalledTimes(1);
    }
  );

  it("fails closed when auth verification fails", async () => {
    const mock = createMockAdmin();

    mock.getUserById.mockResolvedValue({
      data: { user: null },
      error: { message: "Internal auth error" },
    });

    expect(
      await checkOnboardingEligibility(mock.admin, actor)
    ).toMatchObject({ eligible: false, status: 503 });
  });

  it("fails closed when membership verification fails", async () => {
    const mock = createMockAdmin();

    mock.limit.mockResolvedValue({
      data: null,
      error: { message: "Internal database error" },
    });

    expect(
      await checkOnboardingEligibility(mock.admin, actor)
    ).toMatchObject({ eligible: false, status: 503 });
  });

  it("fails closed when membership data is invalid", async () => {
    const mock = createMockAdmin();

    mock.limit.mockResolvedValue({
      data: null,
      error: null,
    });

    expect(
      await checkOnboardingEligibility(mock.admin, actor)
    ).toMatchObject({ eligible: false, status: 503 });
  });

  it("handles unexpected exceptions without exposing internals", async () => {
    const mock = createMockAdmin();

    mock.getUserById.mockRejectedValue(
      new Error("Internal service failure")
    );

    expect(
      await checkOnboardingEligibility(mock.admin, actor)
    ).toEqual({
      eligible: false,
      status: 503,
      message: "Account eligibility could not be verified.",
    });
  });
});