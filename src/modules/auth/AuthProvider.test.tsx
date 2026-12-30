import { useContext } from "react";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  unsubscribe: vi.fn(),
  loadContext: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  isSupabaseConfigured: true,
}));

vi.mock("@/services/supabaseClient", () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: mocks.onAuthStateChange,
    },
  }),
}));

vi.mock("@/modules/auth/authService", () => ({
  fetchAuthenticatedUserContext: mocks.loadContext,
}));

import { AuthProvider } from "./AuthContext";
import { AuthContext, type AuthContextValue } from "./auth-context";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

const SESSION_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SESSION_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function session(
  userId: string,
  sessionId = userId === ACCOUNT_A ? SESSION_A : SESSION_B
) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      session_id: sessionId,
    }),
    "utf8"
  ).toString("base64url");

  const accessToken =
    `eyJhbGciOiJIUzI1NiJ9.${payload}.fixture`;
  return {
    user: {
      id: userId,
      email: `${userId}@example.com`,
    },
    access_token: accessToken,
  };
}

function sessionResult(userId: string | null) {
  return {
    data: {
      session: userId ? session(userId) : null,
    },
    error: null,
  };
}

function userContext(userId: string) {
  return {
    profile: {
      id: userId,
      email: `${userId}@example.com`,
      full_name: userId,
      role: "pharmacy_staff",
      organization_id: null,
      is_active: true,
    },
    memberships: [],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

type AuthEventCallback = (
  event: string,
  value: ReturnType<typeof session> | null
) => void;

let authEvent: AuthEventCallback;
let latestAuth: AuthContextValue;

const STORAGE_KEY = "priosis_active_pharmacy_id";

function pharmacyContext(
  userId: string,
  pharmacyIds = ["pharmacy-a", "pharmacy-b"]
) {
  return {
    ...userContext(userId),
    memberships: pharmacyIds.map((pharmacyId) => ({
      id: `${userId}-${pharmacyId}`,
      user_id: userId,
      pharmacy_id: pharmacyId,
      role: "pharmacy_admin",
      is_active: true,
      is_primary_owner: true,
    })),
  };
}

function seedSelection(
  accountId: string,
  pharmacyId: string
) {
  window.sessionStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      accountId,
      pharmacyId,
    })
  );
}

function expectActivePharmacy(pharmacyId: string) {
  expect(
    screen.getByTestId("active-pharmacy")
  ).toHaveTextContent(pharmacyId);
}

function Probe() {
  const auth = useContext(AuthContext);

  if (!auth) {
    throw new Error("Missing AuthProvider");
  }

  latestAuth = auth;

  return (
    <div>
      <span data-testid="loading">
        {String(auth.isLoading)}
      </span>

      <span data-testid="authenticated">
        {String(auth.isAuthenticated)}
      </span>

      <span data-testid="user">
        {auth.userId ?? "none"}
      </span>

      <span data-testid="profile">
        {auth.profile?.id ?? "none"}
      </span>

      <span data-testid="memberships">
        {auth.memberships.length}
      </span>

      <span data-testid="active-pharmacy">
        {auth.activePharmacyId ?? "none"}
      </span>

      <span data-testid="error">
        {auth.error ?? "none"}
      </span>
    </div>
  );
}

function mountProvider() {
  return render(
    <AuthProvider>
      <Probe />
    </AuthProvider>
  );
}

function emit(event: string, userId: string | null) {
  act(() => {
    authEvent(
      event,
      userId ? session(userId) : null
    );
  });
}

async function expectAccount(userId: string) {
  await waitFor(() => {
    expect(screen.getByTestId("loading"))
      .toHaveTextContent("false");

    expect(screen.getByTestId("authenticated"))
      .toHaveTextContent("true");

    expect(screen.getByTestId("user"))
      .toHaveTextContent(userId);

    expect(screen.getByTestId("profile"))
      .toHaveTextContent(userId);
  });
}

function expectClearedAccount() {
  expect(screen.getByTestId("authenticated"))
    .toHaveTextContent("false");

  expect(screen.getByTestId("user"))
    .toHaveTextContent("none");

  expect(screen.getByTestId("profile"))
    .toHaveTextContent("none");

  expect(screen.getByTestId("memberships"))
    .toHaveTextContent("0");

  expect(screen.getByTestId("active-pharmacy"))
    .toHaveTextContent("none");
}

async function expectVerificationFailure() {
  await waitFor(() => {
    expectClearedAccount();

    expect(screen.getByTestId("loading"))
      .toHaveTextContent("false");

    expect(screen.getByTestId("error"))
      .toHaveTextContent(
        "Unable to verify your account. Please sign in again."
      );
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  window.sessionStorage.clear();

  mocks.getSession.mockResolvedValue(
    sessionResult(ACCOUNT_A)
  );

  mocks.loadContext.mockImplementation(
    async (userId: string) => userContext(userId)
  );

  mocks.onAuthStateChange.mockImplementation(
    (callback: AuthEventCallback) => {
      authEvent = callback;

      return {
        data: {
          subscription: {
            unsubscribe: mocks.unsubscribe,
          },
        },
      };
    }
  );

  vi.spyOn(console, "error")
    .mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("AuthProvider integrated storage security", () => {
  it("blocks pharmacy selection while authentication refresh is pending", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.setActivePharmacyId;
    const pending = deferred<ReturnType<typeof pharmacyContext>>();

    mocks.loadContext.mockReturnValueOnce(
      pending.promise
    );

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await waitFor(() => {
      expect(mocks.loadContext)
        .toHaveBeenCalledTimes(2);
    });

    act(() => {
      oldCallback("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-a");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();

    await act(async () => {
      pending.resolve(pharmacyContext(ACCOUNT_A));
      await pending.promise;
    });

    await expectAccount(ACCOUNT_A);

    act(() => {
      latestAuth.setActivePharmacyId("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-b");
  });

  it("invalidates previous callbacks after successful token refresh", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.setActivePharmacyId;

    await act(async () => {
      await latestAuth.refreshAuth();
    });

    await expectAccount(ACCOUNT_A);

    act(() => {
      oldCallback("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-a");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();

    act(() => {
      latestAuth.setActivePharmacyId("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-b");
  });

  it("clears saved selection after active membership revocation", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    seedSelection(ACCOUNT_A, "pharmacy-b");

    mountProvider();
    await expectAccount(ACCOUNT_A);

    expectActivePharmacy("pharmacy-b");

    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A, ["pharmacy-a"])
    );

    await act(async () => {
      await latestAuth.refreshAuth();
    });

    await expectAccount(ACCOUNT_A);

    expectActivePharmacy("pharmacy-a");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("clears saved selection when an account becomes inactive", async () => {
    const context = pharmacyContext(ACCOUNT_A);

    mocks.loadContext.mockResolvedValue(context);

    seedSelection(ACCOUNT_A, "pharmacy-b");

    mountProvider();
    await expectAccount(ACCOUNT_A);

    expectActivePharmacy("pharmacy-b");

    mocks.loadContext.mockResolvedValue({
      ...context,
      profile: {
        ...context.profile,
        is_active: false,
      },
    });

    await act(async () => {
      await latestAuth.refreshAuth();
    });

    expect(screen.getByTestId("authenticated"))
      .toHaveTextContent("false");

    expectActivePharmacy("none");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("blocks stale selection after same-account membership revocation", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.setActivePharmacyId;

    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A, ["pharmacy-a"])
    );

    await act(async () => {
      await latestAuth.refreshAuth();
    });

    await expectAccount(ACCOUNT_A);

    expect(screen.getByTestId("memberships"))
      .toHaveTextContent("1");

    act(() => {
      oldCallback("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-a");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("blocks stale selection after account deactivation", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.setActivePharmacyId;

    const context = pharmacyContext(ACCOUNT_A);

    mocks.loadContext.mockResolvedValue({
      ...context,
      profile: {
        ...context.profile,
        is_active: false,
      },
      memberships: [],
    });

    await act(async () => {
      await latestAuth.refreshAuth();
    });

    expect(screen.getByTestId("authenticated"))
      .toHaveTextContent("false");

    act(() => {
      oldCallback("pharmacy-b");
    });

    expectActivePharmacy("none");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("blocks callbacks from an earlier login of the same account", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.setActivePharmacyId;

    emit("SIGNED_OUT", null);

    expectClearedAccount();

    mocks.getSession.mockResolvedValue(
      sessionResult(ACCOUNT_A)
    );

    emit("SIGNED_IN", ACCOUNT_A);

    await expectAccount(ACCOUNT_A);

    act(() => {
      oldCallback("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-a");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("blocks selection callbacks after provider unmount", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    const view = mountProvider();

    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.setActivePharmacyId;

    view.unmount();

    act(() => {
      oldCallback("pharmacy-b");
    });

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("restores account-bound pharmacy selection on reload", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    seedSelection(ACCOUNT_A, "pharmacy-b");

    const view = mountProvider();

    await expectAccount(ACCOUNT_A);
    expectActivePharmacy("pharmacy-b");

    view.unmount();

    mountProvider();

    await expectAccount(ACCOUNT_A);
    expectActivePharmacy("pharmacy-b");
  });

  it("rejects another account preference with shared memberships", async () => {
    mocks.getSession.mockResolvedValue(
      sessionResult(ACCOUNT_B)
    );

    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_B)
    );

    seedSelection(ACCOUNT_A, "pharmacy-b");

    mountProvider();

    await expectAccount(ACCOUNT_B);

    expectActivePharmacy("pharmacy-a");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("saves manual pharmacy selection with account identity", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    act(() => {
      latestAuth.setActivePharmacyId("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-b");

    expect(
      JSON.parse(
        window.sessionStorage.getItem(STORAGE_KEY)!
      )
    ).toEqual({
      version: 1,
      accountId: ACCOUNT_A,
      pharmacyId: "pharmacy-b",
    });
  });

  it("rejects unauthorized manual pharmacy selection", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    act(() => {
      latestAuth.setActivePharmacyId(
        "unauthorized-pharmacy"
      );
    });

    expectActivePharmacy("pharmacy-a");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("rejects a saved pharmacy with removed membership", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A, ["pharmacy-a"])
    );

    seedSelection(ACCOUNT_A, "pharmacy-b");

    mountProvider();
    await expectAccount(ACCOUNT_A);

    expectActivePharmacy("pharmacy-a");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("blocks previous account selection callbacks", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.setActivePharmacyId;

    mocks.getSession.mockResolvedValue(
      sessionResult(ACCOUNT_B)
    );

    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_B)
    );

    emit("SIGNED_IN", ACCOUNT_B);

    await expectAccount(ACCOUNT_B);

    act(() => {
      oldCallback("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-a");

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("preserves a manually selected pharmacy during token refresh", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    act(() => {
      latestAuth.setActivePharmacyId("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-b");

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await waitFor(() => {
      expect(mocks.loadContext)
        .toHaveBeenCalledTimes(2);
    });

    await expectAccount(ACCOUNT_A);
    expectActivePharmacy("pharmacy-b");
  });

  it("clears saved preference when the account signs out", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    seedSelection(ACCOUNT_A, "pharmacy-b");

    mountProvider();
    await expectAccount(ACCOUNT_A);

    expectActivePharmacy("pharmacy-b");

    emit("SIGNED_OUT", null);

    expectClearedAccount();

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("clears saved preference after authentication failure", async () => {
    seedSelection(ACCOUNT_A, "pharmacy-b");

    mocks.loadContext.mockRejectedValueOnce(
      new Error("Profile verification failed")
    );

    mountProvider();

    await expectVerificationFailure();

    expect(
      window.sessionStorage.getItem(STORAGE_KEY)
    ).toBeNull();
  });

  it("continues authorized selection when storage writes fail", async () => {
    mocks.loadContext.mockResolvedValue(
      pharmacyContext(ACCOUNT_A)
    );

    mountProvider();
    await expectAccount(ACCOUNT_A);

    const setItem = vi.fn(() => {
      throw new Error("Storage unavailable");
    });

    vi.spyOn(window, "sessionStorage", "get")
      .mockReturnValue({
        setItem,
      } as unknown as Storage);

    act(() => {
      latestAuth.setActivePharmacyId("pharmacy-b");
    });

    expectActivePharmacy("pharmacy-b");

    expect(setItem).toHaveBeenCalledTimes(1);

    expect(screen.getByTestId("authenticated"))
      .toHaveTextContent("true");
  });
});

describe("AuthProvider lifecycle security", () => {
  it("clears previous pharmacy memberships during account switching", async () => {
    mocks.loadContext.mockResolvedValueOnce({
      ...userContext(ACCOUNT_A),
      memberships: [
        {
          id: "membership-a",
          user_id: ACCOUNT_A,
          pharmacy_id: "pharmacy-a",
          role: "pharmacy_admin",
          is_active: true,
          is_primary_owner: true,
        },
      ],
    });

    mountProvider();
    await expectAccount(ACCOUNT_A);

    expect(screen.getByTestId("memberships"))
      .toHaveTextContent("1");

    expect(screen.getByTestId("active-pharmacy"))
      .toHaveTextContent("pharmacy-a");

    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.getSession.mockResolvedValue(
      sessionResult(ACCOUNT_B)
    );

    mocks.loadContext.mockReturnValueOnce(
      pending.promise
    );

    emit("SIGNED_IN", ACCOUNT_B);

    expectClearedAccount();

    await waitFor(() => {
      expect(mocks.loadContext)
        .toHaveBeenCalledWith(ACCOUNT_B);
    });

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_B));
    });

    await expectAccount(ACCOUNT_B);

    expect(screen.getByTestId("memberships"))
      .toHaveTextContent("0");

    expect(screen.getByTestId("active-pharmacy"))
      .toHaveTextContent("none");
  });

  it("preserves active pharmacy during same-account refresh", async () => {
    const context = {
      ...userContext(ACCOUNT_A),
      memberships: [
        {
          id: "membership-a",
          user_id: ACCOUNT_A,
          pharmacy_id: "pharmacy-a",
          role: "pharmacy_admin",
          is_active: true,
        },
      ],
    };

    mocks.loadContext.mockResolvedValue(context);

    mountProvider();
    await expectAccount(ACCOUNT_A);

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await waitFor(() => {
      expect(mocks.loadContext)
        .toHaveBeenCalledTimes(2);
    });

    await expectAccount(ACCOUNT_A);

    expect(screen.getByTestId("active-pharmacy"))
      .toHaveTextContent("pharmacy-a");

    expect(screen.getByTestId("memberships"))
      .toHaveTextContent("1");
  });

  it("unsubscribes when the provider unmounts", async () => {
    const view = mountProvider();

    await expectAccount(ACCOUNT_A);

    view.unmount();

    expect(mocks.unsubscribe)
      .toHaveBeenCalledTimes(1);
  });

  it("ignores pending session lookup after unmount", async () => {
    const pending = deferred<ReturnType<typeof sessionResult>>();

    mocks.getSession.mockReturnValueOnce(
      pending.promise
    );

    const view = mountProvider();

    expect(mocks.getSession)
      .toHaveBeenCalledTimes(1);

    view.unmount();

    await act(async () => {
      pending.resolve(sessionResult(ACCOUNT_A));
    });

    expect(mocks.loadContext)
      .not.toHaveBeenCalled();

    expect(mocks.unsubscribe)
      .toHaveBeenCalledTimes(1);
  });

  it("skips deferred auth refresh after provider unmount", async () => {
    const view = mountProvider();

    await expectAccount(ACCOUNT_A);

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    view.unmount();

    await act(async () => {
      await new Promise((resolve) =>
        setTimeout(resolve, 20)
      );
    });

    expect(mocks.getSession)
      .toHaveBeenCalledTimes(1);

    expect(mocks.loadContext)
      .toHaveBeenCalledTimes(1);
  });

  it("ignores a superseded account-switch event", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    act(() => {
      authEvent("SIGNED_IN", session(ACCOUNT_B));
      authEvent("SIGNED_IN", session(ACCOUNT_A));
    });

    await expectAccount(ACCOUNT_A);

    expect(mocks.loadContext)
      .toHaveBeenCalledTimes(2);

    expect(mocks.loadContext)
      .not.toHaveBeenCalledWith(ACCOUNT_B);
  });

  it("authenticates a valid initial account", async () => {
    mountProvider();

    await expectAccount(ACCOUNT_A);

    expect(mocks.loadContext)
      .toHaveBeenCalledWith(ACCOUNT_A);
  });

  it("clears authentication when no session exists", async () => {
    mocks.getSession.mockResolvedValue(
      sessionResult(null)
    );

    mountProvider();

    await waitFor(() => {
      expect(screen.getByTestId("loading"))
        .toHaveTextContent("false");
    });

    expectClearedAccount();

    expect(mocks.loadContext)
      .not.toHaveBeenCalled();
  });

  it("immediately invalidates the previous account on switching", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.getSession.mockResolvedValue(
      sessionResult(ACCOUNT_B)
    );

    mocks.loadContext.mockReturnValueOnce(
      pending.promise
    );

    emit("SIGNED_IN", ACCOUNT_B);

    expectClearedAccount();

    expect(screen.getByTestId("loading"))
      .toHaveTextContent("true");

    await waitFor(() => {
      expect(mocks.loadContext)
        .toHaveBeenCalledWith(ACCOUNT_B);
    });

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_B));
    });

    await expectAccount(ACCOUNT_B);
  });

  it("preserves authentication during same-account token refresh", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(
      pending.promise
    );

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    expect(screen.getByTestId("authenticated"))
      .toHaveTextContent("true");

    expect(screen.getByTestId("loading"))
      .toHaveTextContent("false");

    await waitFor(() => {
      expect(mocks.loadContext)
        .toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    await expectAccount(ACCOUNT_A);
  });

  it("ignores a delayed response from the previous account", async () => {
    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(
      pending.promise
    );

    mountProvider();

    await waitFor(() => {
      expect(mocks.loadContext)
        .toHaveBeenCalledWith(ACCOUNT_A);
    });

    mocks.getSession.mockResolvedValue(
      sessionResult(ACCOUNT_B)
    );

    emit("SIGNED_IN", ACCOUNT_B);

    await expectAccount(ACCOUNT_B);

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    await expectAccount(ACCOUNT_B);
  });

  it("fails closed when session verification fails", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: new Error("INTERNAL_SESSION_ERROR"),
    });

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await expectVerificationFailure();

    expect(screen.queryByText("INTERNAL_SESSION_ERROR"))
      .not.toBeInTheDocument();
  });

  it("fails closed when profile loading fails", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    mocks.loadContext.mockRejectedValueOnce(
      new Error("INTERNAL_PROFILE_ERROR")
    );

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await expectVerificationFailure();

    expect(screen.queryByText("INTERNAL_PROFILE_ERROR"))
      .not.toBeInTheDocument();
  });

  it("rejects a missing authenticated profile", async () => {
    mocks.loadContext.mockResolvedValueOnce({
      profile: null,
      memberships: [],
    });

    mountProvider();

    await expectVerificationFailure();
  });

  it("rejects a mismatched authenticated profile", async () => {
    mocks.loadContext.mockResolvedValueOnce(
      userContext(ACCOUNT_B)
    );

    mountProvider();

    await expectVerificationFailure();
  });

  it("ignores a pending profile response after logout", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(
      pending.promise
    );

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await waitFor(() => {
      expect(mocks.loadContext)
        .toHaveBeenCalledTimes(2);
    });

    mocks.getSession.mockResolvedValue(
      sessionResult(null)
    );

    emit("SIGNED_OUT", null);

    expectClearedAccount();

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    expectClearedAccount();

    expect(screen.getByTestId("loading"))
      .toHaveTextContent("false");
  });
});


describe("Payment session integration", () => {
  function capture(accountId = ACCOUNT_A) {
    return latestAuth.capturePaymentSession?.(accountId) ?? null;
  }

  it("captures a verified active account", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const paymentSession = capture();

    expect(paymentSession?.accountId).toBe(ACCOUNT_A);
    expect(paymentSession?.isCurrent()).toBe(true);
  });

  it("rejects capture before profile verification", async () => {
    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    mountProvider();

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledWith(ACCOUNT_A);
    });

    expect(capture()).toBeNull();

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    await expectAccount(ACCOUNT_A);

    expect(capture()?.isCurrent()).toBe(true);
  });

  it("rejects capture for another account", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    expect(capture(ACCOUNT_B)).toBeNull();
  });

  it("preserves the captured session after successful token refresh", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const paymentSession = capture()!;
    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    await expectAccount(ACCOUNT_A);

    expect(paymentSession.isCurrent()).toBe(true);
    expect(capture()?.isCurrent()).toBe(true);
  });

  it("invalidates captured payment sessions immediately on logout", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const paymentSession = capture()!;

    mocks.getSession.mockResolvedValue(sessionResult(null));

    emit("SIGNED_OUT", null);

    expect(paymentSession.isCurrent()).toBe(false);
    expect(capture()).toBeNull();
  });

  it("does not restore an old payment session after same-account login", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldSession = capture()!;

    emit("SIGNED_OUT", null);

    expect(oldSession.isCurrent()).toBe(false);

    mocks.getSession.mockResolvedValue(sessionResult(ACCOUNT_A));

    emit("SIGNED_IN", ACCOUNT_A);

    await expectAccount(ACCOUNT_A);

    expect(oldSession.isCurrent()).toBe(false);
    expect(capture()?.isCurrent()).toBe(true);
  });

  it("invalidates the previous account session before account verification completes", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldSession = capture()!;
    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.getSession.mockResolvedValue(sessionResult(ACCOUNT_B));
    mocks.loadContext.mockReturnValueOnce(pending.promise);

    emit("SIGNED_IN", ACCOUNT_B);

    expect(oldSession.isCurrent()).toBe(false);
    expect(capture(ACCOUNT_A)).toBeNull();
    expect(capture(ACCOUNT_B)).toBeNull();

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledWith(ACCOUNT_B);
    });

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_B));
    });

    await expectAccount(ACCOUNT_B);

    expect(oldSession.isCurrent()).toBe(false);
    expect(capture(ACCOUNT_B)?.isCurrent()).toBe(true);
  });

  it("rejects an old session after switching accounts and returning", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldSession = capture()!;

    mocks.getSession.mockResolvedValue(sessionResult(ACCOUNT_B));
    emit("SIGNED_IN", ACCOUNT_B);

    await expectAccount(ACCOUNT_B);

    const secondSession = capture(ACCOUNT_B)!;

    mocks.getSession.mockResolvedValue(sessionResult(ACCOUNT_A));
    emit("SIGNED_IN", ACCOUNT_A);

    await expectAccount(ACCOUNT_A);

    expect(oldSession.isCurrent()).toBe(false);
    expect(secondSession.isCurrent()).toBe(false);
    expect(capture()?.isCurrent()).toBe(true);
  });

  it("invalidates payment sessions after session lookup failure", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const paymentSession = capture()!;

    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: new Error("Session verification failed"),
    });

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await expectVerificationFailure();

    expect(paymentSession.isCurrent()).toBe(false);
    expect(capture()).toBeNull();
  });

  it("invalidates payment sessions after profile verification failure", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const paymentSession = capture()!;

    mocks.loadContext.mockRejectedValueOnce(
      new Error("Profile verification failed")
    );

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await expectVerificationFailure();

    expect(paymentSession.isCurrent()).toBe(false);
    expect(capture()).toBeNull();
  });

  it("invalidates payment sessions when the profile becomes inactive", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const paymentSession = capture()!;
    const context = userContext(ACCOUNT_A);

    mocks.loadContext.mockResolvedValue({
      ...context,
      profile: {
        ...context.profile,
        is_active: false,
      },
    });

    emit("USER_UPDATED", ACCOUNT_A);

    await waitFor(() => {
      expect(paymentSession.isCurrent()).toBe(false);
    });

    expect(capture()).toBeNull();
  });

  it("invalidates captured sessions and capture access after unmount", async () => {
    const view = mountProvider();

    await expectAccount(ACCOUNT_A);

    const paymentSession = capture()!;
    const oldCapture = latestAuth.capturePaymentSession!;

    view.unmount();

    expect(paymentSession.isCurrent()).toBe(false);
    expect(oldCapture(ACCOUNT_A)).toBeNull();
  });

  it("does not restore payment authorization from a stale profile response after logout", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const paymentSession = capture()!;
    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    emit("TOKEN_REFRESHED", ACCOUNT_A);

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    mocks.getSession.mockResolvedValue(sessionResult(null));

    emit("SIGNED_OUT", null);

    expect(paymentSession.isCurrent()).toBe(false);

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    expectClearedAccount();
    expect(paymentSession.isCurrent()).toBe(false);
    expect(capture()).toBeNull();
  });
});


describe("Payment session identity integration", () => {
  function capture() {
    return latestAuth.capturePaymentSession?.(ACCOUNT_A) ?? null;
  }

  function replaceSession(
    nextSession: ReturnType<typeof session>,
    event = "SIGNED_IN"
  ) {
    mocks.getSession.mockResolvedValue({
      data: { session: nextSession },
      error: null,
    });

    act(() => {
      authEvent(event, nextSession);
    });
  }

  it("invalidates an old payment session immediately on same-account replacement", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldSession = capture()!;
    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    replaceSession(session(ACCOUNT_A, SESSION_B));

    expect(oldSession.isCurrent()).toBe(false);
    expect(capture()).toBeNull();

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    await waitFor(() => {
      expect(capture()?.isCurrent()).toBe(true);
    });

    expect(oldSession.isCurrent()).toBe(false);
  });

  it("does not revive an earlier payment session after A to B to A replacement", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const first = capture()!;

    replaceSession(session(ACCOUNT_A, SESSION_B));

    await waitFor(() => {
      expect(capture()?.isCurrent()).toBe(true);
    });

    const second = capture()!;

    expect(first.isCurrent()).toBe(false);

    replaceSession(session(ACCOUNT_A, SESSION_A));

    expect(second.isCurrent()).toBe(false);

    await waitFor(() => {
      expect(capture()?.isCurrent()).toBe(true);
    });

    expect(first.isCurrent()).toBe(false);
    expect(second.isCurrent()).toBe(false);
  });

  it("preserves payment authorization across token rotation with the same session identity", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const captured = capture()!;
    const rotated = session(ACCOUNT_A, SESSION_A);

    rotated.access_token =
      rotated.access_token.replace(/\.fixture$/, ".rotated");

    replaceSession(rotated, "TOKEN_REFRESHED");

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    expect(captured.isCurrent()).toBe(true);
    expect(capture()?.isCurrent()).toBe(true);
  });

  it("blocks payment authorization when session identity is missing", async () => {
    const invalidSession = session(ACCOUNT_A);

    const payload = Buffer.from(
      JSON.stringify({ sub: ACCOUNT_A }),
      "utf8"
    ).toString("base64url");

    invalidSession.access_token =
      `eyJhbGciOiJIUzI1NiJ9.${payload}.fixture`;

    mocks.getSession.mockResolvedValue({
      data: { session: invalidSession },
      error: null,
    });

    mountProvider();
    await expectAccount(ACCOUNT_A);

    expect(capture()).toBeNull();
  });

  it("blocks payment authorization for a mismatched JWT subject", async () => {
    const invalidSession = session(ACCOUNT_A);

    invalidSession.access_token =
      session(ACCOUNT_B).access_token;

    mocks.getSession.mockResolvedValue({
      data: { session: invalidSession },
      error: null,
    });

    mountProvider();
    await expectAccount(ACCOUNT_A);

    expect(capture()).toBeNull();
  });

  it("invalidates existing payment authorization on malformed token refresh", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const captured = capture()!;
    const invalidSession = session(ACCOUNT_A);

    invalidSession.access_token = "invalid-token";

    replaceSession(invalidSession, "TOKEN_REFRESHED");

    expect(captured.isCurrent()).toBe(false);
    expect(capture()).toBeNull();

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    await expectAccount(ACCOUNT_A);

    expect(capture()).toBeNull();
  });

  it("does not restore an invalidated payment session after valid identity returns", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const captured = capture()!;
    const invalidSession = session(ACCOUNT_A);

    invalidSession.access_token = "invalid-token";

    replaceSession(invalidSession, "TOKEN_REFRESHED");

    expect(captured.isCurrent()).toBe(false);

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    replaceSession(session(ACCOUNT_A), "TOKEN_REFRESHED");

    await waitFor(() => {
      expect(capture()?.isCurrent()).toBe(true);
    });

    expect(captured.isCurrent()).toBe(false);
  });
});


describe("Generation-bound payment callbacks", () => {
  function replaceSession(
    nextSession: ReturnType<typeof session>,
    event = "SIGNED_IN"
  ) {
    mocks.getSession.mockResolvedValue({
      data: { session: nextSession },
      error: null,
    });

    act(() => {
      authEvent(event, nextSession);
    });
  }

  function capture() {
    return latestAuth.capturePaymentSession?.(ACCOUNT_A) ?? null;
  }

  it("does not allow an old callback to capture a replacement session", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.capturePaymentSession!;
    const oldAuthorization = oldCallback(ACCOUNT_A)!;

    replaceSession(session(ACCOUNT_A, SESSION_B));

    expect(oldCallback(ACCOUNT_A)).toBeNull();
    expect(oldAuthorization.isCurrent()).toBe(false);

    await waitFor(() => {
      expect(capture()?.isCurrent()).toBe(true);
    });

    expect(oldCallback(ACCOUNT_A)).toBeNull();
    expect(latestAuth.capturePaymentSession).not.toBe(oldCallback);
    expect(capture()).not.toBe(oldAuthorization);
  });

  it("preserves callback and authorization identity during normal token rotation", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.capturePaymentSession!;
    const oldAuthorization = capture()!;

    const rotated = session(ACCOUNT_A, SESSION_A);

    rotated.access_token =
      rotated.access_token.replace(/\.fixture$/, ".rotated");

    replaceSession(rotated, "TOKEN_REFRESHED");

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    expect(latestAuth.capturePaymentSession).toBe(oldCallback);
    expect(capture()).toBe(oldAuthorization);
    expect(oldAuthorization.isCurrent()).toBe(true);
  });

  it("does not revive callbacks after same-account logout and login", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.capturePaymentSession!;
    const oldAuthorization = capture()!;

    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    act(() => {
      authEvent("SIGNED_OUT", null);
    });

    expect(oldCallback(ACCOUNT_A)).toBeNull();
    expect(oldAuthorization.isCurrent()).toBe(false);

    replaceSession(session(ACCOUNT_A, SESSION_A));

    await waitFor(() => {
      expect(capture()?.isCurrent()).toBe(true);
    });

    expect(oldCallback(ACCOUNT_A)).toBeNull();
    expect(capture()).not.toBe(oldAuthorization);
  });

  it("does not revive callbacks after session A to B to A replacement", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const firstCallback = latestAuth.capturePaymentSession!;

    replaceSession(session(ACCOUNT_A, SESSION_B));

    await waitFor(() => {
      expect(capture()?.isCurrent()).toBe(true);
    });

    const secondCallback = latestAuth.capturePaymentSession!;

    replaceSession(session(ACCOUNT_A, SESSION_A));

    await waitFor(() => {
      expect(capture()?.isCurrent()).toBe(true);
    });

    expect(firstCallback(ACCOUNT_A)).toBeNull();
    expect(secondCallback(ACCOUNT_A)).toBeNull();
    expect(capture()?.isCurrent()).toBe(true);
  });

  it("does not allow an unverified callback to acquire future authorization", async () => {
    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    mountProvider();

    const initialCallback = latestAuth.capturePaymentSession!;

    expect(initialCallback(ACCOUNT_A)).toBeNull();

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    await expectAccount(ACCOUNT_A);

    expect(initialCallback(ACCOUNT_A)).toBeNull();
    expect(capture()?.isCurrent()).toBe(true);
  });

  it("rejects another account through a current callback", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const callback = latestAuth.capturePaymentSession!;

    expect(callback(ACCOUNT_B)).toBeNull();
    expect(callback(ACCOUNT_A)?.isCurrent()).toBe(true);
  });

  it("does not revive callbacks after invalid session identity is restored", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.capturePaymentSession!;

    const invalid = session(ACCOUNT_A);

    invalid.access_token = "invalid-token";

    replaceSession(invalid, "TOKEN_REFRESHED");

    expect(oldCallback(ACCOUNT_A)).toBeNull();

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    replaceSession(session(ACCOUNT_A), "TOKEN_REFRESHED");

    await waitFor(() => {
      expect(capture()?.isCurrent()).toBe(true);
    });

    expect(oldCallback(ACCOUNT_A)).toBeNull();
  });
});


describe("Payment authorization revalidation", () => {
  function capture() {
    return latestAuth.capturePaymentSession?.(ACCOUNT_A) ?? null;
  }

  function refreshSession() {
    act(() => {
      authEvent("TOKEN_REFRESHED", session(ACCOUNT_A));
    });
  }

  it("blocks new authorization immediately during token revalidation", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const callback = latestAuth.capturePaymentSession!;
    const authorization = capture()!;

    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    refreshSession();

    expect(callback(ACCOUNT_A)).toBeNull();
    expect(capture()).toBeNull();

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    expect(capture()).toBeNull();

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    await waitFor(() => {
      expect(capture()).toBe(authorization);
    });

    expect(callback(ACCOUNT_A)).toBe(authorization);
    expect(authorization.isCurrent()).toBe(true);
  });

  it("blocks authorization during explicit authentication refresh", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const authorization = capture()!;
    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    let refresh!: Promise<void>;

    act(() => {
      refresh = latestAuth.refreshAuth();
    });

    expect(capture()).toBeNull();

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    expect(capture()).toBeNull();

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
      await refresh;
    });

    await waitFor(() => {
      expect(capture()).toBe(authorization);
    });
  });

  it("invalidates authorization when profile revalidation fails", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const callback = latestAuth.capturePaymentSession!;
    const authorization = capture()!;

    mocks.loadContext.mockRejectedValueOnce(
      new Error("Offline profile verification failure")
    );

    refreshSession();

    expect(callback(ACCOUNT_A)).toBeNull();

    await expectVerificationFailure();

    expect(authorization.isCurrent()).toBe(false);
    expect(callback(ACCOUNT_A)).toBeNull();
    expect(capture()).toBeNull();
  });

  it("invalidates authorization when revalidation finds an inactive profile", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const authorization = capture()!;
    const callback = latestAuth.capturePaymentSession!;

    const inactive = userContext(ACCOUNT_A);

    inactive.profile.is_active = false;

    mocks.loadContext.mockResolvedValueOnce(inactive);

    refreshSession();

    expect(callback(ACCOUNT_A)).toBeNull();

    await waitFor(() => {
      expect(latestAuth.isAuthenticated).toBe(false);
      expect(latestAuth.isLoading).toBe(false);
    });

    expect(authorization.isCurrent()).toBe(false);
    expect(capture()).toBeNull();
  });

  it("does not restore authorization from a pending response after logout", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const authorization = capture()!;
    const callback = latestAuth.capturePaymentSession!;

    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    refreshSession();

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    expect(capture()).toBeNull();

    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    act(() => {
      authEvent("SIGNED_OUT", null);
    });

    expect(authorization.isCurrent()).toBe(false);

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    expect(callback(ACCOUNT_A)).toBeNull();
    expect(capture()).toBeNull();
    expect(latestAuth.isAuthenticated).toBe(false);
  });
});


describe("Payment initiation readiness", () => {
  function ready(accountId = ACCOUNT_A) {
    return latestAuth.canStartPayment?.(accountId) ?? false;
  }

  function replaceSession(
    nextSession: ReturnType<typeof session>,
    event = "SIGNED_IN"
  ) {
    mocks.getSession.mockResolvedValue({
      data: { session: nextSession },
      error: null,
    });

    act(() => {
      authEvent(event, nextSession);
    });
  }

  it("allows payment initiation for a verified current account", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    expect(ready()).toBe(true);
    expect(latestAuth.paymentReady).toBe(true);
  });

  it("rejects payment initiation for another account", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    expect(ready(ACCOUNT_B)).toBe(false);
    expect(ready()).toBe(true);
    expect(latestAuth.paymentReady).toBe(true);
  });

  it("blocks payment initiation before initial profile verification", async () => {
    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    mountProvider();

    const initialCallback = latestAuth.canStartPayment!;

    expect(ready()).toBe(false);
    expect(latestAuth.paymentReady).toBe(false);

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    await expectAccount(ACCOUNT_A);

    expect(ready()).toBe(true);
    expect(latestAuth.paymentReady).toBe(true);
    expect(initialCallback(ACCOUNT_A)).toBe(false);
  });

  it("blocks new payment initiation during token revalidation", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const callback = latestAuth.canStartPayment!;
    const authorization =
      latestAuth.capturePaymentSession!(ACCOUNT_A)!;

    const pending = deferred<ReturnType<typeof userContext>>();

    mocks.loadContext.mockReturnValueOnce(pending.promise);

    replaceSession(session(ACCOUNT_A), "TOKEN_REFRESHED");

    expect(callback(ACCOUNT_A)).toBe(false);
    expect(ready()).toBe(false);
    expect(latestAuth.paymentReady).toBe(false);

    await waitFor(() => {
      expect(mocks.loadContext).toHaveBeenCalledTimes(2);
    });

    expect(ready()).toBe(false);
    expect(latestAuth.paymentReady).toBe(false);
    expect(authorization.isCurrent()).toBe(true);

    await act(async () => {
      pending.resolve(userContext(ACCOUNT_A));
    });

    await waitFor(() => {
      expect(ready()).toBe(true);
      expect(latestAuth.paymentReady).toBe(true);
    });

    expect(callback(ACCOUNT_A)).toBe(true);
    expect(authorization.isCurrent()).toBe(true);
  });

  it("rejects stale readiness callbacks after session replacement", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const oldCallback = latestAuth.canStartPayment!;

    replaceSession(session(ACCOUNT_A, SESSION_B));

    expect(latestAuth.paymentReady).toBe(false);
    expect(oldCallback(ACCOUNT_A)).toBe(false);

    await waitFor(() => {
      expect(ready()).toBe(true);
      expect(latestAuth.paymentReady).toBe(true);
    });

    expect(oldCallback(ACCOUNT_A)).toBe(false);
    expect(latestAuth.canStartPayment).not.toBe(oldCallback);
  });

  it("blocks payment initiation immediately after logout", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const callback = latestAuth.canStartPayment!;

    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    act(() => {
      authEvent("SIGNED_OUT", null);
    });

    expect(callback(ACCOUNT_A)).toBe(false);
    expect(ready()).toBe(false);
    expect(latestAuth.paymentReady).toBe(false);
  });

  it("blocks payment initiation after failed profile verification", async () => {
    mountProvider();
    await expectAccount(ACCOUNT_A);

    const callback = latestAuth.canStartPayment!;

    mocks.loadContext.mockRejectedValueOnce(
      new Error("Offline profile verification failure")
    );

    replaceSession(session(ACCOUNT_A), "TOKEN_REFRESHED");

    expect(callback(ACCOUNT_A)).toBe(false);

    await expectVerificationFailure();

    expect(ready()).toBe(false);
    expect(latestAuth.paymentReady).toBe(false);
    expect(callback(ACCOUNT_A)).toBe(false);
  });

  it("blocks payment initiation for an inactive profile", async () => {
    const inactive = userContext(ACCOUNT_A);

    inactive.profile.is_active = false;

    mocks.loadContext.mockResolvedValueOnce(inactive);

    mountProvider();

    await waitFor(() => {
      expect(latestAuth.isLoading).toBe(false);
    });

    expect(ready()).toBe(false);
    expect(latestAuth.paymentReady).toBe(false);
    expect(latestAuth.isAuthenticated).toBe(false);
  });

  it("rejects retained readiness callbacks after provider unmount", async () => {
    const view = mountProvider();

    await expectAccount(ACCOUNT_A);

    const callback = latestAuth.canStartPayment!;

    expect(callback(ACCOUNT_A)).toBe(true);

    view.unmount();

    expect(callback(ACCOUNT_A)).toBe(false);
  });
});
