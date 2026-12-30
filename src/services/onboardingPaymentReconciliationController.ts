import { z } from "zod";

import {
  assertBillingSessionCurrent,
  type BillingSessionAuthorization,
} from "@/lib/billingSessionAuthorization";

import {
  onboardingPaymentReconciliationInputSchema,
  onboardingPaymentReconciliationResponseSchema,
  type OnboardingPaymentReconciliationInput,
  type OnboardingPaymentReconciliationResponse,
} from "@/lib/onboardingPaymentReconciliation";

type SessionAuthorization =
  BillingSessionAuthorization;

type Dependencies = {
  reconcile: (
    input: OnboardingPaymentReconciliationInput,
    accountId: string,
    authorization: BillingSessionAuthorization
  ) => Promise<OnboardingPaymentReconciliationResponse>;

  capturePaymentSession: (
    accountId: string
  ) => SessionAuthorization | null;

  canStartPayment: (
    accountId: string
  ) => boolean;
};

type Context = {
  accountId: string;
  intentId: string;
  attemptId: string;
};

const contextSchema = z.object({
  accountId: z.string().uuid(),
  intentId: z.string().uuid(),
  attemptId: z.string().uuid(),
}).strict();

export function createOnboardingPaymentReconciliationController(
  context: Context,
  dependencies: Dependencies
) {
  const parsed = contextSchema.safeParse(context);

  const {
    reconcile,
    capturePaymentSession,
    canStartPayment,
  } = dependencies;

  let disposed = false;
  let inFlight = false;

  let authorization: SessionAuthorization | null = null;

  if (parsed.success) {
    try {
      const captured =
        capturePaymentSession(parsed.data.accountId);

      if (
        captured &&
        captured.accountId === parsed.data.accountId &&
        captured.isCurrent() === true &&
        canStartPayment(parsed.data.accountId) === true
      ) {
        authorization = captured;
      }
    } catch {
      authorization = null;
    }
  }

  function isCurrent(): boolean {
    if (
      disposed ||
      !parsed.success ||
      !authorization
    ) {
      return false;
    }

    try {
      assertBillingSessionCurrent(
        authorization,
        parsed.data.accountId
      );

      return true;
    } catch {
      return false;
    }
  }

  async function run() {
    if (disposed) {
      return {
        ok: false,
        reason: "disposed",
      } as const;
    }

    if (!parsed.success) {
      return {
        ok: false,
        reason: "invalid_request",
      } as const;
    }

    if (inFlight) {
      return {
        ok: false,
        reason: "request_in_progress",
      } as const;
    }

    if (!isCurrent()) {
      return {
        ok: false,
        reason: "session_changed",
      } as const;
    }

    const { accountId, intentId, attemptId } =
      parsed.data;

    const request =
      onboardingPaymentReconciliationInputSchema
        .safeParse({
          intentId,
          attemptId,
        });

    if (!request.success) {
      return {
        ok: false,
        reason: "invalid_request",
      } as const;
    }

    inFlight = true;

    try {
      if (canStartPayment(accountId) !== true) {
        return {
          ok: false,
          reason: "session_not_ready",
        } as const;
      }

      if (!isCurrent()) {
        return {
          ok: false,
          reason: "session_changed",
        } as const;
      }

      const capturedAuthorization = authorization;

      if (!capturedAuthorization) {
        return {
          ok: false,
          reason: "session_changed",
        } as const;
      }

      assertBillingSessionCurrent(
        capturedAuthorization,
        accountId
      );

      const result = await reconcile(
        request.data,
        accountId,
        capturedAuthorization
      );

      if (!isCurrent()) {
        return {
          ok: false,
          reason: "session_changed",
        } as const;
      }

      const response =
        onboardingPaymentReconciliationResponseSchema
          .safeParse(result);

      if (
        !response.success ||
        response.data.intentId.toLowerCase() !==
          intentId.toLowerCase() ||
        response.data.attemptId.toLowerCase() !==
          attemptId.toLowerCase()
      ) {
        return {
          ok: false,
          reason: "reconciliation_required",
        } as const;
      }

      return {
        ok: true,
        result: response.data,
      } as const;
    } catch {
      if (!isCurrent()) {
        return {
          ok: false,
          reason: "session_changed",
        } as const;
      }

      return {
        ok: false,
        reason: "reconciliation_required",
      } as const;
    } finally {
      inFlight = false;
    }
  }

  function dispose(): void {
    disposed = true;
    authorization = null;
  }

  return {
    run,
    dispose,
    isCurrent,
    isInFlight: () => inFlight,
  };
}
