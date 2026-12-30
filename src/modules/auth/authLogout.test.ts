import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  getClient: vi.fn(),
  signOut: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/services/supabaseClient", () => ({
  getSupabaseClient: mocks.getClient,
  requireSupabaseClient: mocks.getClient,
}));

vi.mock("@/services/auditService", () => ({
  logAuditEvent: mocks.audit,
}));

import { signOutCurrentUser } from "./authService";

const STORAGE_KEY = "priosis_active_pharmacy_id";

function seedSelection(accountId = "account-a") {
  const value = JSON.stringify({
    version: 1,
    accountId,
    pharmacyId: "pharmacy-a",
  });

  window.sessionStorage.setItem(
    STORAGE_KEY,
    value
  );

  return value;
}

describe("Logout service security", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    window.sessionStorage.clear();

    mocks.getClient.mockReturnValue({
      auth: {
        signOut: mocks.signOut,
      },
    });

    mocks.signOut.mockResolvedValue({
      error: null,
    });

    mocks.audit.mockResolvedValue(undefined);

    vi.spyOn(console, "warn")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it("requests Supabase logout and records audit event", async () => {
    await signOutCurrentUser();

    expect(mocks.audit).toHaveBeenCalledWith({
      action: "auth.sign_out",
      resourceType: "session",
    });

    expect(mocks.signOut)
      .toHaveBeenCalledTimes(1);
  });

  it("continues logout when audit logging rejects", async () => {
    mocks.audit.mockRejectedValueOnce(
      new Error("Audit unavailable")
    );

    await expect(
      signOutCurrentUser()
    ).resolves.toBeUndefined();

    expect(mocks.signOut)
      .toHaveBeenCalledTimes(1);
  });

  it("preserves the original Supabase logout error", async () => {
    mocks.signOut.mockResolvedValueOnce({
      error: {
        message: "Logout request failed",
      },
    });

    await expect(
      signOutCurrentUser()
    ).rejects.toThrow("Logout request failed");
  });

  it("preserves preference when logout fails", async () => {
    const saved = seedSelection();

    mocks.signOut.mockResolvedValueOnce({
      error: {
        message: "Logout request failed",
      },
    });

    await expect(
      signOutCurrentUser()
    ).rejects.toThrow("Logout request failed");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBe(saved);
  });

  it("preserves preference when logout promise rejects", async () => {
    const saved = seedSelection();

    mocks.signOut.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    await expect(
      signOutCurrentUser()
    ).rejects.toThrow("Network unavailable");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBe(saved);
  });

  it("does not clear another account preference after delayed logout", async () => {
    seedSelection("account-a");

    let resolveLogout!: (
      result: { error: null }
    ) => void;

    const pending = new Promise<{ error: null }>(
      (resolve) => {
        resolveLogout = resolve;
      }
    );

    mocks.signOut.mockReturnValueOnce(pending);

    const logout = signOutCurrentUser();

    await Promise.resolve();

    expect(mocks.signOut)
      .toHaveBeenCalledTimes(1);

    const newSelection =
      seedSelection("account-b");

    resolveLogout({ error: null });

    await logout;

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBe(newSelection);
  });

  it("clears local preference when Supabase is unavailable", async () => {
    seedSelection();

    mocks.getClient.mockReturnValue(null);

    await signOutCurrentUser();

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();

    expect(mocks.signOut)
      .not.toHaveBeenCalled();
  });

  it("handles unavailable browser storage safely", async () => {
    const removeItem = vi.fn(() => {
      throw new Error("Storage unavailable");
    });

    mocks.getClient.mockReturnValue(null);

    vi.spyOn(window, "sessionStorage", "get")
      .mockReturnValue({
        removeItem,
      } as unknown as Storage);

    await expect(
      signOutCurrentUser()
    ).resolves.toBeUndefined();

    expect(removeItem)
      .toHaveBeenCalledTimes(1);
  });
});