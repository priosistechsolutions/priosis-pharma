export type ExpiryTrackingState =
  | "valid"
  | "expiring_soon"
  | "expired"
  | "renewal_pending"
  | "missing_expiry";

export interface ExpiryEvaluation {
  state: ExpiryTrackingState;
  daysRemaining: number | null;
  label: string;
}

export function evaluateExpiryStatus(
  validUntil: string | null | undefined,
  currentStatus?: string | null,
  expiringWindowDays = 30,
  referenceDate = new Date()
): ExpiryEvaluation {
  if (currentStatus === "renewal_pending") {
    const days = validUntil ? computeDaysRemaining(validUntil, referenceDate) : null;
    return {
      state: "renewal_pending",
      daysRemaining: days,
      label: days !== null ? `Renewal Pending (${days}d)` : "Renewal Pending",
    };
  }

  if (!validUntil) {
    return {
      state: "missing_expiry",
      daysRemaining: null,
      label: "Missing Expiry Date",
    };
  }

  const daysRemaining = computeDaysRemaining(validUntil, referenceDate);
  if (daysRemaining === null) {
    return {
      state: "missing_expiry",
      daysRemaining: null,
      label: "Invalid Expiry Date",
    };
  }

  if (daysRemaining < 0) {
    return {
      state: "expired",
      daysRemaining,
      label: `Expired (${Math.abs(daysRemaining)}d ago)`,
    };
  }

  if (daysRemaining <= expiringWindowDays) {
    return {
      state: "expiring_soon",
      daysRemaining,
      label: `Expiring in ${daysRemaining}d`,
    };
  }

  return {
    state: "valid",
    daysRemaining,
    label: `Valid (${daysRemaining}d left)`,
  };
}

function computeDaysRemaining(dateStr: string, referenceDate: Date): number | null {
  const parsed = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;

  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );
  const targetUtc = parsed.getTime();
  return Math.floor((targetUtc - refUtc) / (1000 * 60 * 60 * 24));
}
