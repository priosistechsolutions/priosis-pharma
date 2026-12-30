// @vitest-environment jsdom

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  clearActivePharmacySelection,
  readActivePharmacySelection,
  saveActivePharmacySelection,
} from "./activePharmacyStorage";

const KEY = "priosis_active_pharmacy_id";
const ACCOUNT_A = "account-a";
const ACCOUNT_B = "account-b";
const PHARMACY_A = "pharmacy-a";
const PHARMACY_B = "pharmacy-b";

const allowed = [PHARMACY_A, PHARMACY_B];

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("Account-bound pharmacy storage", () => {
  it("saves a versioned account-bound selection", () => {
    expect(
      saveActivePharmacySelection(
        ACCOUNT_A,
        PHARMACY_A,
        allowed
      )
    ).toBe(true);

    expect(
      JSON.parse(window.sessionStorage.getItem(KEY)!)
    ).toEqual({
      version: 1,
      accountId: ACCOUNT_A,
      pharmacyId: PHARMACY_A,
    });
  });

  it("restores a valid same-account selection", () => {
    saveActivePharmacySelection(
      ACCOUNT_A,
      PHARMACY_B,
      allowed
    );

    expect(
      readActivePharmacySelection(ACCOUNT_A, allowed)
    ).toBe(PHARMACY_B);
  });

  it("rejects another account even with shared pharmacy access", () => {
    saveActivePharmacySelection(
      ACCOUNT_A,
      PHARMACY_A,
      allowed
    );

    expect(
      readActivePharmacySelection(ACCOUNT_B, allowed)
    ).toBeNull();

    expect(
      window.sessionStorage.getItem(KEY)
    ).toBeNull();
  });

  it("rejects a removed pharmacy membership", () => {
    saveActivePharmacySelection(
      ACCOUNT_A,
      PHARMACY_A,
      allowed
    );

    expect(
      readActivePharmacySelection(
        ACCOUNT_A,
        [PHARMACY_B]
      )
    ).toBeNull();

    expect(
      window.sessionStorage.getItem(KEY)
    ).toBeNull();
  });

  it("rejects selection when no memberships remain", () => {
    saveActivePharmacySelection(
      ACCOUNT_A,
      PHARMACY_A,
      allowed
    );

    expect(
      readActivePharmacySelection(ACCOUNT_A, [])
    ).toBeNull();
  });

  it("blocks saving an unauthorized pharmacy", () => {
    expect(
      saveActivePharmacySelection(
        ACCOUNT_A,
        "unauthorized-pharmacy",
        allowed
      )
    ).toBe(false);

    expect(
      window.sessionStorage.getItem(KEY)
    ).toBeNull();
  });

  it.each(["", " ", " account-a "])(
    "rejects invalid account ID: %j",
    (accountId) => {
      expect(
        saveActivePharmacySelection(
          accountId,
          PHARMACY_A,
          allowed
        )
      ).toBe(false);

      expect(
        readActivePharmacySelection(accountId, allowed)
      ).toBeNull();
    }
  );

  it("rejects an invalid pharmacy ID", () => {
    expect(
      saveActivePharmacySelection(
        ACCOUNT_A,
        " ",
        [" "]
      )
    ).toBe(false);
  });

  it.each([
    "pharmacy-a",
    "{invalid-json",
    "null",
    "[]",
    JSON.stringify({
      version: 2,
      accountId: ACCOUNT_A,
      pharmacyId: PHARMACY_A,
    }),
    JSON.stringify({
      version: 1,
      pharmacyId: PHARMACY_A,
    }),
  ])("rejects invalid stored data: %s", (raw) => {
    window.sessionStorage.setItem(KEY, raw);

    expect(
      readActivePharmacySelection(ACCOUNT_A, allowed)
    ).toBeNull();

    expect(
      window.sessionStorage.getItem(KEY)
    ).toBeNull();
  });

  it("clears the selection without deleting unrelated storage", () => {
    saveActivePharmacySelection(
      ACCOUNT_A,
      PHARMACY_A,
      allowed
    );

    window.sessionStorage.setItem(
      "unrelated-preference",
      "preserve"
    );

    clearActivePharmacySelection();

    expect(
      window.sessionStorage.getItem(KEY)
    ).toBeNull();

    expect(
      window.sessionStorage.getItem("unrelated-preference")
    ).toBe("preserve");
  });

  it("handles storage read failure safely", () => {
    const getItem = vi.fn(() => {
      throw new Error("Storage unavailable");
    });

    const removeItem = vi.fn();

    vi.spyOn(window, "sessionStorage", "get")
      .mockReturnValue({
        getItem,
        removeItem,
      } as unknown as Storage);

    expect(
      readActivePharmacySelection(ACCOUNT_A, allowed)
    ).toBeNull();

    expect(getItem).toHaveBeenCalledWith(KEY);
    expect(removeItem).toHaveBeenCalledWith(KEY);
  });

  it("handles storage write failure safely", () => {
    const setItem = vi.fn(() => {
      throw new Error("Storage unavailable");
    });

    vi.spyOn(window, "sessionStorage", "get")
      .mockReturnValue({
        setItem,
      } as unknown as Storage);

    expect(
      saveActivePharmacySelection(
        ACCOUNT_A,
        PHARMACY_A,
        allowed
      )
    ).toBe(false);

    expect(setItem).toHaveBeenCalledTimes(1);
  });

  it("handles storage cleanup failure safely", () => {
    const removeItem = vi.fn(() => {
      throw new Error("Storage unavailable");
    });

    vi.spyOn(window, "sessionStorage", "get")
      .mockReturnValue({
        removeItem,
      } as unknown as Storage);

    expect(
      () => clearActivePharmacySelection()
    ).not.toThrow();

    expect(removeItem).toHaveBeenCalledWith(KEY);
  });
});