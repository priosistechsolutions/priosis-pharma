import { z } from "zod";

import {
  getPaymentSessionIdentity,
} from "./paymentSessionIdentity";

export type BillingSessionAuthorization = Readonly<{
  accountId: string;
  sessionId: string;
  isCurrent: () => boolean;
}>;

const uuidSchema = z.string().uuid();

export function assertBillingSessionCurrent(
  authorization: BillingSessionAuthorization,
  expectedAccountId: string
): void {
  let valid = false;

  try {
    valid =
      uuidSchema.safeParse(expectedAccountId).success &&
      authorization.accountId === expectedAccountId &&
      uuidSchema.safeParse(
        authorization.sessionId
      ).success &&
      typeof authorization.isCurrent === "function" &&
      authorization.isCurrent() === true;
  } catch {
    valid = false;
  }

  if (!valid) {
    throw new Error(
      "The authenticated payment session has changed. Please sign in again."
    );
  }
}

export function assertBillingSessionToken(
  authorization: BillingSessionAuthorization,
  expectedAccountId: string,
  accessToken: unknown
): void {
  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );

  const sessionId = getPaymentSessionIdentity(
    accessToken,
    expectedAccountId
  );

  if (
    sessionId === null ||
    sessionId !== authorization.sessionId.toLowerCase()
  ) {
    throw new Error(
      "The authenticated payment session has changed. Please sign in again."
    );
  }

  assertBillingSessionCurrent(
    authorization,
    expectedAccountId
  );
}
