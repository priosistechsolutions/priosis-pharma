const MAX_MONEY = 99999999.99;

function toScaledInteger(
  value: number,
  maximum: number
): bigint {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > maximum
  ) {
    throw new Error("Invalid financial value.");
  }

  const scaled = Math.round(value * 100);

  if (
    !Number.isSafeInteger(scaled) ||
    scaled / 100 !== value
  ) {
    throw new Error("Invalid financial precision.");
  }

  return BigInt(scaled);
}

export function calculateExactOnboardingTaxPaise(
  taxableAmount: number,
  taxEnabled: boolean,
  taxRatePercent: number
): number {
  const taxablePaise = toScaledInteger(
    taxableAmount,
    MAX_MONEY
  );

  const rateBasisPoints = toScaledInteger(
    taxRatePercent,
    50
  );

  if (!taxEnabled) return 0;

  const numerator = taxablePaise * rateBasisPoints;

  // Positive decimal rounding: half-up to one paise.
  const taxPaise = (numerator + 5000n) / 10000n;

  return Number(taxPaise);
}

export function calculateExactOnboardingBreakdown(
  params: {
    baseAmount: number;
    discountAmount?: number;
    taxEnabled: boolean;
    taxRatePercent: number;
  }
) {
  const subtotalPaise = toScaledInteger(
    params.baseAmount,
    MAX_MONEY
  );

  const discountPaise = toScaledInteger(
    params.discountAmount ?? 0,
    MAX_MONEY
  );

  if (discountPaise > subtotalPaise) {
    throw new Error("Invalid financial discount.");
  }

  const taxablePaise = subtotalPaise - discountPaise;

  const taxPaise = BigInt(
    calculateExactOnboardingTaxPaise(
      Number(taxablePaise) / 100,
      params.taxEnabled,
      params.taxRatePercent
    )
  );

  const totalPaise = taxablePaise + taxPaise;

  if (totalPaise > 9999999999n) {
    throw new Error("Financial amount exceeds supported limit.");
  }

  return {
    subtotalAmount: Number(subtotalPaise) / 100,
    discountAmount: Number(discountPaise) / 100,
    taxableAmount: Number(taxablePaise) / 100,
    taxAmount: Number(taxPaise) / 100,
    totalAmount: Number(totalPaise) / 100,
  };
}