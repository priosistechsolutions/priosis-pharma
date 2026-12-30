const STORAGE_KEY = "priosis_active_pharmacy_id";

interface SavedPharmacySelection {
  version: 1;
  accountId: string;
  pharmacyId: string;
}

function isValidId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value === value.trim()
  );
}

export function clearActivePharmacySelection(): void {
  try {
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Browser storage is optional.
  }
}

export function readActivePharmacySelection(
  accountId: string,
  allowedPharmacyIds: readonly string[]
): string | null {
  if (!isValidId(accountId)) {
    return null;
  }

  try {
    if (typeof window === "undefined") {
      return null;
    }

    const raw = window.sessionStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return null;
    }

    const saved: unknown = JSON.parse(raw);

    if (
      typeof saved !== "object" ||
      saved === null ||
      Array.isArray(saved)
    ) {
      clearActivePharmacySelection();
      return null;
    }

    const selection = saved as Partial<SavedPharmacySelection>;

    if (
      selection.version !== 1 ||
      selection.accountId !== accountId ||
      !isValidId(selection.pharmacyId) ||
      !allowedPharmacyIds.includes(selection.pharmacyId)
    ) {
      clearActivePharmacySelection();
      return null;
    }

    return selection.pharmacyId;
  } catch {
    clearActivePharmacySelection();
    return null;
  }
}

export function saveActivePharmacySelection(
  accountId: string,
  pharmacyId: string,
  allowedPharmacyIds: readonly string[]
): boolean {
  if (
    !isValidId(accountId) ||
    !isValidId(pharmacyId) ||
    !allowedPharmacyIds.includes(pharmacyId)
  ) {
    return false;
  }

  try {
    if (typeof window === "undefined") {
      return false;
    }

    const selection: SavedPharmacySelection = {
      version: 1,
      accountId,
      pharmacyId,
    };

    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(selection)
    );

    return true;
  } catch {
    return false;
  }
}