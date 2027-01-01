export type ExpiryTrackingState =
  | "valid"
  | "expiring_soon"
  | "expired"
  | "renewal_pending"
  | "perpetual"
  | "missing_expiry";

export interface ExpiryEvaluation {
  state: ExpiryTrackingState;
  daysRemaining: number | null;
  label: string;
}

export function evaluateLicenseRetentionOrExpiry(
  input: {
    validity_mode?: "perpetual_5yr_retention" | "fixed_expiry" | null;
    valid_until?: string | null;
    retention_fee_due_date?: string | null;
    license_status?: string | null;
  },
  expiringWindowDays = 60,
  referenceDate = new Date()
): ExpiryEvaluation {
  if (input.validity_mode === "perpetual_5yr_retention") {
    if (input.license_status === "renewal_pending") {
      return {
        state: "renewal_pending",
        daysRemaining: input.retention_fee_due_date
          ? computeDaysRemaining(input.retention_fee_due_date, referenceDate)
          : null,
        label: "5-Year Retention Filing Pending",
      };
    }
    if (!input.retention_fee_due_date) {
      return {
        state: "perpetual",
        daysRemaining: null,
        label: "Perpetual (Rule 63 — Retention Due Date Not Entered)",
      };
    }
    const days = computeDaysRemaining(input.retention_fee_due_date, referenceDate);
    if (days === null) {
      return {
        state: "perpetual",
        daysRemaining: null,
        label: "Perpetual (Drugs Rules Rule 63)",
      };
    }
    if (days < 0) {
      return {
        state: "expired",
        daysRemaining: days,
        label: `Retention Fee Overdue (${Math.abs(days)}d) — Check 6m Grace Rule 63(3)`,
      };
    }
    if (days <= expiringWindowDays) {
      return {
        state: "expiring_soon",
        daysRemaining: days,
        label: `5-Year Retention Due in ${days}d`,
      };
    }
    return {
      state: "perpetual",
      daysRemaining: days,
      label: `Perpetual • Next 5-Yr Retention in ${days}d`,
    };
  }

  return evaluateExpiryStatus(input.valid_until, input.license_status, expiringWindowDays, referenceDate);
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
