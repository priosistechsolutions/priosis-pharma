import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expireUnpaidOnboardingDraft } from "./onboardingDraftExpiry.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";

const rpc = vi.fn();

const admin = { rpc } as unknown as SupabaseClient;

const unavailable = {
  ok: false,
  status: 503,
  message: "Onboarding reservation could not be verified.",
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("Onboarding draft expiry service", () => {
  it.each([true, false])(
    "returns verified expiry result %s",
    async expired => {
      rpc.mockResolvedValueOnce({
        data: expired,
        error: null,
      });

      expect(
        await expireUnpaidOnboardingDraft(admin, USER_ID, INTENT_ID)
      ).toEqual({
        ok: true,
        expired,
      });

      expect(rpc).toHaveBeenCalledTimes(1);

      expect(rpc).toHaveBeenCalledWith(
        "expire_unpaid_onboarding_draft",
        { p_user_id: USER_ID, p_intent_id: INTENT_ID }
      );
    }
  );

  it.each(["", "invalid", "123"])(
    "rejects invalid account %s",
    async userId => {
      expect(
        await expireUnpaidOnboardingDraft(admin, userId, INTENT_ID)
      ).toEqual(unavailable);

      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(["", "invalid", "123"])(
    "rejects invalid reservation ID %s",
    async intentId => {
      expect(
        await expireUnpaidOnboardingDraft(
          admin,
          USER_ID,
          intentId
        )
      ).toEqual(unavailable);

      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it("fails closed on database errors", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Internal database error" },
    });

    expect(
      await expireUnpaidOnboardingDraft(admin, USER_ID, INTENT_ID)
    ).toEqual(unavailable);
  });

  it.each([null, undefined, "true", 1, {}])(
    "rejects malformed database response %j",
    async data => {
      rpc.mockResolvedValueOnce({
        data,
        error: null,
      });

      expect(
        await expireUnpaidOnboardingDraft(admin, USER_ID, INTENT_ID)
      ).toEqual(unavailable);
    }
  );

  it("handles RPC exceptions safely", async () => {
    rpc.mockRejectedValueOnce(
      new Error("Internal connection details")
    );

    expect(
      await expireUnpaidOnboardingDraft(admin, USER_ID, INTENT_ID)
    ).toEqual(unavailable);
  });
});