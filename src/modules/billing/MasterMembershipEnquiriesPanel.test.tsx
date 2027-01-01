import {
  act,
  cleanup,
  fireEvent,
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
  list: vi.fn(),
}));

vi.mock("@/services/billingService", () => ({
  getMasterMembershipEnquiries: mocks.list,
}));

import {
  MasterMembershipEnquiriesPanel,
} from "./MasterMembershipEnquiriesPanel";

const ACCOUNT_ID =
  "11111111-1111-4111-8111-111111111111";

const OTHER_ACCOUNT =
  "22222222-2222-4222-8222-222222222222";

const SESSION_ID =
  "33333333-3333-4333-8333-333333333333";

const PLAN_ID =
  "44444444-4444-4444-8444-444444444444";

const authorization = {
  accountId: ACCOUNT_ID,
  sessionId: SESSION_ID,
  isCurrent: () => true,
};

const plans = [
  { id: PLAN_ID, name: "Starter" },
];

const row = {
  enquiryId: "55555555-5555-4555-8555-555555555555",
  intentId: "66666666-6666-4666-8666-666666666666",
  pharmacyName: "Demo Pharmacy",
  pharmacyType: "retail",
  requestedSlug: "demo-pharmacy",
  planId: PLAN_ID,
  currentPlanName: "Starter",
  billingCycle: "monthly",
  amountInPaise: 149900,
  currency: "INR",
  status: "pending",
  effectiveStatus: "pending",
  createdAt: "2027-01-01T00:00:00Z",
  updatedAt: "2027-01-01T00:00:00Z",
  expiresAt: "2027-01-02T00:00:00Z",
  reviewedAt: null,
};

const response = {
  enquiries: [row],
  counts: {
    total: 1,
    pending: 1,
    under_review: 0,
    approved: 0,
    rejected: 0,
    expired: 0,
    cancelled: 0,
  },
  pagination: {
    page: 1,
    pageSize: 25,
    total: 1,
  },
  asOf: "2027-01-01T01:00:00Z",
};

function panel() {
  return (
    <MasterMembershipEnquiriesPanel
      accountId={ACCOUNT_ID}
      authorization={authorization}
      plans={plans}
    />
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue(response);
});

afterEach(cleanup);

describe("Master membership enquiries dashboard", () => {
  it("loads using captured administrator authorization", async () => {
    render(panel());

    await screen.findByText("Demo Pharmacy");

    expect(mocks.list).toHaveBeenCalledWith(
      {
        page: 1,
        pageSize: 25,
        status: "all",
        search: undefined,
        planId: undefined,
      },
      ACCOUNT_ID,
      authorization
    );
  });

  it("renders loading state", () => {
    mocks.list.mockReturnValue(
      new Promise(() => {})
    );

    render(panel());

    expect(screen.getByRole("status").textContent)
      .toContain("Loading membership enquiries");
  });

  it("renders quoted amount and enquiry identity", async () => {
    render(panel());

    await screen.findByText("Demo Pharmacy");

    expect(screen.getByText(row.enquiryId))
      .toBeTruthy();

    expect(screen.getByText(/1,499\.00/))
      .toBeTruthy();

    expect(screen.getByText("1 matching enquiries"))
      .toBeTruthy();
  });

  it("renders empty results", async () => {
    mocks.list.mockResolvedValue({
      ...response,
      enquiries: [],
      counts: {
        ...response.counts,
        total: 0,
        pending: 0,
      },
      pagination: {
        ...response.pagination,
        total: 0,
      },
    });

    render(panel());

    expect(await screen.findByText(
      "No membership enquiries found."
    )).toBeTruthy();
  });

  it("shows safe errors and supports retry", async () => {
    mocks.list.mockRejectedValueOnce(
      new Error("Private database error")
    );

    render(panel());

    await screen.findByText(
      "Unable to load membership enquiries."
    );

    expect(screen.queryByText("Private database error"))
      .toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Try again" })
    );

    await screen.findByText("Demo Pharmacy");

    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it("submits search only on explicit search action", async () => {
    render(panel());

    await screen.findByText("Demo Pharmacy");

    fireEvent.change(
      screen.getByLabelText("Search enquiries"),
      { target: { value: " Demo " } }
    );

    expect(mocks.list).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Search" })
    );

    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          search: "Demo",
          page: 1,
        }),
        ACCOUNT_ID,
        authorization
      );
    });
  });

  it("supports status filtering", async () => {
    render(panel());

    await screen.findByText("Demo Pharmacy");

    fireEvent.change(
      screen.getByLabelText("Status"),
      { target: { value: "pending" } }
    );

    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: "pending",
          page: 1,
        }),
        ACCOUNT_ID,
        authorization
      );
    });
  });

  it("supports membership plan filtering", async () => {
    render(panel());

    await screen.findByText("Demo Pharmacy");

    fireEvent.change(
      screen.getByLabelText("Membership plan"),
      { target: { value: PLAN_ID } }
    );

    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          planId: PLAN_ID,
          page: 1,
        }),
        ACCOUNT_ID,
        authorization
      );
    });
  });

  it("clears applied filters", async () => {
    render(panel());

    await screen.findByText("Demo Pharmacy");

    fireEvent.change(
      screen.getByLabelText("Status"),
      { target: { value: "pending" } }
    );

    await screen.findByText("Demo Pharmacy");

    fireEvent.click(
      screen.getByRole("button", {
        name: "Clear filters",
      })
    );

    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: "all",
          page: 1,
          search: undefined,
          planId: undefined,
        }),
        ACCOUNT_ID,
        authorization
      );
    });
  });

  it("supports manual refresh", async () => {
    render(panel());

    await screen.findByText("Demo Pharmacy");

    fireEvent.click(
      screen.getByRole("button", { name: "Refresh" })
    );

    await screen.findByText("Demo Pharmacy");

    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it("supports next-page navigation", async () => {
    mocks.list.mockResolvedValue({
      ...response,
      counts: {
        ...response.counts,
        total: 30,
        pending: 30,
      },
      pagination: {
        ...response.pagination,
        total: 30,
      },
    });

    render(panel());

    await screen.findByText("Page 1 of 2");

    fireEvent.click(
      screen.getByRole("button", { name: "Next" })
    );

    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2 }),
        ACCOUNT_ID,
        authorization
      );
    });
  });

  it("supports changing page size", async () => {
    render(panel());

    await screen.findByText("Demo Pharmacy");

    fireEvent.change(
      screen.getByLabelText("Rows"),
      { target: { value: "50" } }
    );

    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 1,
          pageSize: 50,
        }),
        ACCOUNT_ID,
        authorization
      );
    });
  });

  it("rejects mismatched administrator account", () => {
    render(
      <MasterMembershipEnquiriesPanel
        accountId={OTHER_ACCOUNT}
        authorization={authorization}
        plans={plans}
      />
    );

    expect(screen.getByRole("alert").textContent)
      .toContain("Administrator session unavailable");

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("rejects invalidated authorization", () => {
    render(
      <MasterMembershipEnquiriesPanel
        accountId={ACCOUNT_ID}
        authorization={{
          ...authorization,
          isCurrent: () => false,
        }}
        plans={plans}
      />
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("removes loaded records when authorization is invalidated", async () => {
    let current = true;

    const auth = {
      ...authorization,
      isCurrent: () => current,
    };

    const view = render(
      <MasterMembershipEnquiriesPanel
        accountId={ACCOUNT_ID}
        authorization={auth}
        plans={plans}
      />
    );

    await screen.findByText("Demo Pharmacy");

    current = false;

    view.rerender(
      <MasterMembershipEnquiriesPanel
        accountId={ACCOUNT_ID}
        authorization={auth}
        plans={plans}
      />
    );

    expect(screen.queryByText("Demo Pharmacy"))
      .toBeNull();

    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("discards a late response after session replacement", async () => {
    let resolveOld!: (value: typeof response) => void;

    mocks.list.mockReturnValueOnce(
      new Promise<typeof response>(resolve => {
        resolveOld = resolve;
      })
    );

    const view = render(panel());

    mocks.list.mockReturnValue(
      new Promise(() => {})
    );

    view.rerender(
      <MasterMembershipEnquiriesPanel
        accountId={ACCOUNT_ID}
        authorization={{
          ...authorization,
          sessionId: OTHER_ACCOUNT,
        }}
        plans={plans}
      />
    );

    await act(async () => {
      resolveOld(response);
    });

    expect(screen.queryByText("Demo Pharmacy"))
      .toBeNull();

    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("discards stale responses after filter changes", async () => {
    let resolveOld!: (value: typeof response) => void;

    mocks.list.mockReturnValueOnce(
      new Promise<typeof response>(resolve => {
        resolveOld = resolve;
      })
    );

    render(panel());

    mocks.list.mockReturnValue(
      new Promise(() => {})
    );

    fireEvent.change(
      screen.getByLabelText("Status"),
      { target: { value: "approved" } }
    );

    await act(async () => {
      resolveOld(response);
    });

    expect(screen.queryByText("Demo Pharmacy"))
      .toBeNull();
  });

  it("does not expose payment or activation actions", async () => {
    render(panel());

    await screen.findByText("Demo Pharmacy");

    expect(screen.queryByRole("button", {
      name: /approve|activate|collect payment/i,
    })).toBeNull();
  });
});