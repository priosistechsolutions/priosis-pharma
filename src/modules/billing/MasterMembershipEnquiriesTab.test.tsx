import {
  cleanup,
  render,
  screen,
} from "@testing-library/react";

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  AuthContext,
  type AuthContextValue,
} from "@/modules/auth/auth-context";

import type { Profile } from "@/types/database";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
}));

vi.mock("@/services/billingService", () => ({
  getMasterMembershipEnquiries: mocks.list,
  getMasterBillingOverview: vi.fn(),
  assignOrAdjustSubscription: vi.fn(),
  issueTransactionRefund: vi.fn(),
  updatePlatformBillingSettings: vi.fn(),
  upsertSubscriptionPlan: vi.fn(),
}));

import {
  MasterMembershipEnquiriesTab,
} from "./MasterBillingDashboardPage";

const ACCOUNT_ID =
  "11111111-1111-4111-8111-111111111111";

const OTHER_ACCOUNT =
  "22222222-2222-4222-8222-222222222222";

const SESSION_ID =
  "33333333-3333-4333-8333-333333333333";

const authorization = {
  accountId: ACCOUNT_ID,
  sessionId: SESSION_ID,
  isCurrent: () => true,
};

const profile: Profile = {
  id: ACCOUNT_ID,
  email: "admin@example.test",
  full_name: "Test Administrator",
  phone: null,
  avatar_url: null,
  role: "super_admin",
  organization_id: null,
  is_active: true,
  last_sign_in_at: null,
  created_at: "2027-01-01T00:00:00Z",
  updated_at: "2027-01-01T00:00:00Z",
};

const response = {
  enquiries: [],
  counts: {
    total: 0,
    pending: 0,
    under_review: 0,
    approved: 0,
    rejected: 0,
    expired: 0,
    cancelled: 0,
  },
  pagination: {
    page: 1,
    pageSize: 25,
    total: 0,
  },
  asOf: "2027-01-01T00:00:00Z",
};

function makeAuth(
  overrides: Partial<AuthContextValue> = {}
): AuthContextValue {
  return {
    isLoading: false,
    isConfigured: true,
    isAuthenticated: true,
    userId: ACCOUNT_ID,
    email: profile.email,
    profile,
    memberships: [],
    activePharmacyId: null,
    error: null,
    paymentReady: true,
    capturePaymentSession: vi.fn(() => authorization),
    refreshAuth: vi.fn(),
    setActivePharmacyId: vi.fn(),
    ...overrides,
  };
}

function tab(auth: AuthContextValue | null) {
  return (
    <AuthContext.Provider value={auth}>
      <MasterMembershipEnquiriesTab plans={[]} />
    </AuthContext.Provider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue(response);
});

afterEach(cleanup);

describe("Master membership tab authorization", () => {
  it("loads for an active verified super administrator", async () => {
    const auth = makeAuth();

    render(tab(auth));

    await screen.findByText(
      "No membership enquiries found."
    );

    expect(auth.capturePaymentSession)
      .toHaveBeenCalledWith(ACCOUNT_ID);

    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 1,
        pageSize: 25,
      }),
      ACCOUNT_ID,
      authorization
    );
  });

  it("blocks missing authentication context", () => {
    render(tab(null));

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it.each([
    { isAuthenticated: false },
    { isLoading: true },
    { paymentReady: false },
    { paymentReady: undefined },
    { userId: null },
    { profile: null },
    { capturePaymentSession: undefined },
  ])("blocks unavailable authentication %j", overrides => {
    render(tab(makeAuth(overrides)));

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it.each([
    "pharmacy_admin",
    "pharmacy_staff",
    "organization_admin",
  ] as const)("blocks role %s", role => {
    const auth = makeAuth({
      profile: { ...profile, role },
    });

    render(tab(auth));

    expect(auth.capturePaymentSession)
      .not.toHaveBeenCalled();

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("blocks an inactive administrator", () => {
    render(tab(makeAuth({
      profile: { ...profile, is_active: false },
    })));

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("blocks a mismatched profile identity", () => {
    render(tab(makeAuth({
      profile: { ...profile, id: OTHER_ACCOUNT },
    })));

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("blocks missing session authorization", () => {
    render(tab(makeAuth({
      capturePaymentSession: () => null,
    })));

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("blocks invalidated session authorization", () => {
    render(tab(makeAuth({
      capturePaymentSession: () => ({
        ...authorization,
        isCurrent: () => false,
      }),
    })));

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("blocks authorization for another account", () => {
    render(tab(makeAuth({
      capturePaymentSession: () => ({
        ...authorization,
        accountId: OTHER_ACCOUNT,
      }),
    })));

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("removes the dashboard after sign-out", async () => {
    const view = render(tab(makeAuth()));

    await screen.findByText(
      "No membership enquiries found."
    );

    view.rerender(tab(makeAuth({
      isAuthenticated: false,
    })));

    expect(screen.queryByText(
      "No membership enquiries found."
    )).toBeNull();

    expect(mocks.list).toHaveBeenCalledTimes(1);
  });

  it("removes the dashboard after role revocation", async () => {
    const view = render(tab(makeAuth()));

    await screen.findByText(
      "No membership enquiries found."
    );

    view.rerender(tab(makeAuth({
      profile: {
        ...profile,
        role: "pharmacy_staff",
      },
    })));

    expect(screen.queryByText(
      "No membership enquiries found."
    )).toBeNull();

    expect(mocks.list).toHaveBeenCalledTimes(1);
  });

  it("removes the dashboard during session refresh", async () => {
    const view = render(tab(makeAuth()));

    await screen.findByText(
      "No membership enquiries found."
    );

    view.rerender(tab(makeAuth({
      paymentReady: false,
    })));

    expect(screen.queryByText(
      "No membership enquiries found."
    )).toBeNull();

    expect(mocks.list).toHaveBeenCalledTimes(1);
  });
});