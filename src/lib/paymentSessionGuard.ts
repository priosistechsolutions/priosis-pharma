import type {
  BillingSessionAuthorization,
} from "./billingSessionAuthorization";

type PaymentSessionAuthorization =
  BillingSessionAuthorization;

export function createPaymentSessionGuard() {
  let currentAccountId: string | null = null;
  let currentSessionId: string | null = null;
  let currentAuthorization: PaymentSessionAuthorization | null = null;
  let generation = 0;

  function invalidate(): void {
    generation += 1;
    currentAccountId = null;
    currentSessionId = null;
    currentAuthorization = null;
  }

  function authorize(
    accountId: string,
    sessionId: string | null
  ): void {
    if (
      typeof accountId !== "string" ||
      accountId.trim().length === 0 ||
      typeof sessionId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)
    ) {
      invalidate();
      return;
    }

    if (
      currentAccountId === accountId &&
      currentSessionId === sessionId &&
      currentAuthorization !== null
    ) {
      return;
    }

    generation += 1;
    currentAccountId = accountId;
    currentSessionId = sessionId;

    const capturedGeneration = generation;

    currentAuthorization = Object.freeze({
      accountId,
      sessionId,
      isCurrent: (): boolean =>
        currentAccountId === accountId &&
        currentSessionId === sessionId &&
        generation === capturedGeneration,
    });
  }

  function matchesSession(
    accountId: string,
    sessionId: string
  ): boolean {
    return (
      currentAccountId === accountId &&
      currentSessionId !== null &&
      currentSessionId === sessionId
    );
  }

  function capture(
    accountId: string
  ): PaymentSessionAuthorization | null {
    if (
      currentAccountId !== accountId ||
      !currentAuthorization ||
      !currentAuthorization.isCurrent()
    ) {
      return null;
    }

    return currentAuthorization;
  }

  function getAuthorization():
    PaymentSessionAuthorization | null {
    return currentAuthorization;
  }

  return {
    authorize,
    invalidate,
    matchesSession,
    capture,
    getAuthorization,
  };
}
