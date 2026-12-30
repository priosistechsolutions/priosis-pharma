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

import type {
  OnboardingPaymentRecoveryResponse,
} from "@/lib/onboardingPaymentRecovery";

const mocks = vi.hoisted(() => ({
  recover: vi.fn(),
}));

vi.mock("@/services/billingService", () => ({
  getOnboardingPaymentRecovery: mocks.recover,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isAuthenticated: false,
    userId: null,
    profile: null,
    paymentReady: false,
  }),
}));

import {
  OnboardingPaymentRecovery,
} from "./OnboardingPaymentRecovery";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const response: OnboardingPaymentRecoveryResponse = {
  intentId: INTENT_ID,
  attempt: {
    id: ATTEMPT_ID,
    status: "pending",
  },
  source: "database",
  checkoutAuthorized: false,
  activationAuthorized: false,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;

  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });

  return { promise, resolve, reject };
}

function view(
  accountId = ACCOUNT_ID,
  intentId = INTENT_ID
) {
  return (
    <OnboardingPaymentRecovery
      accountId={accountId}
      intentId={intentId}
    />
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.recover.mockResolvedValue(response);
});

afterEach(() => {
  cleanup();
});

describe("Payment recovery UI lifecycle", () => {
  it("loads the authenticated account and intent", async () => {
    render(view());

    expect(
      await screen.findByText("Stored status: pending")
    ).toBeTruthy();

    expect(mocks.recover).toHaveBeenCalledWith(
      INTENT_ID,
      ACCOUNT_ID
    );

    expect(mocks.recover).toHaveBeenCalledTimes(1);
  });

  it("disables refresh while loading", async () => {
    const pending =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover.mockReturnValueOnce(pending.promise);

    render(view());

    const button = screen.getByRole("button", {
      name: "Checking Payment Status...",
    }) as HTMLButtonElement;

    expect(button.disabled).toBe(true);

    fireEvent.click(button);

    expect(mocks.recover).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(response);
    });

    expect(
      screen.getByText("Stored status: pending")
    ).toBeTruthy();
  });

  it.each([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ] as const)("displays stored status %s", async status => {
    mocks.recover.mockResolvedValueOnce({
      ...response,
      attempt: {
        id: ATTEMPT_ID,
        status,
      },
    });

    render(view());

    expect(
      await screen.findByText(
        `Stored status: ${status.replace(/_/g, " ")}`
      )
    ).toBeTruthy();

    expect(
      screen.getByText(
        /does not initiate a payment or activate a pharmacy/i
      )
    ).toBeTruthy();

    expect(
      screen.queryByRole("button", {
        name: /pay now|activate pharmacy|retry payment/i,
      })
    ).toBeNull();
  });

  it("does not authorize checkout when no attempt exists", async () => {
    mocks.recover.mockResolvedValueOnce({
      ...response,
      attempt: null,
    });

    render(view());

    expect(
      await screen.findByText(
        /No existing payment attempt was found/i
      )
    ).toBeTruthy();

    expect(
      screen.getByText(
        /This does not authorize a new payment/i
      )
    ).toBeTruthy();
  });

  it.each([
    { intentId: OTHER_ID },
    { checkoutAuthorized: true },
    { activationAuthorized: true },
  ])("rejects unsafe recovery result %j", async patch => {
    mocks.recover.mockResolvedValueOnce({
      ...response,
      ...patch,
    });

    render(view());

    expect(
      await screen.findByRole("alert")
    ).toBeTruthy();

    expect(
      screen.queryByText("Stored status: pending")
    ).toBeNull();
  });

  it("allows manual recovery after a request failure", async () => {
    mocks.recover.mockRejectedValueOnce(
      new Error("Internal offline fixture")
    );

    render(view());

    expect(
      await screen.findByRole("alert")
    ).toBeTruthy();

    expect(
      screen.queryByText("Internal offline fixture")
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Refresh Payment Status",
      })
    );

    expect(
      await screen.findByText("Stored status: pending")
    ).toBeTruthy();

    expect(mocks.recover).toHaveBeenCalledTimes(2);
  });

  it("clears previous status while refreshing", async () => {
    const pending =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover
      .mockResolvedValueOnce(response)
      .mockReturnValueOnce(pending.promise);

    render(view());

    await screen.findByText("Stored status: pending");

    fireEvent.click(
      screen.getByRole("button", {
        name: "Refresh Payment Status",
      })
    );

    expect(
      screen.queryByText("Stored status: pending")
    ).toBeNull();

    const button = screen.getByRole("button", {
      name: "Checking Payment Status...",
    }) as HTMLButtonElement;

    expect(button.disabled).toBe(true);

    fireEvent.click(button);

    expect(mocks.recover).toHaveBeenCalledTimes(2);

    await act(async () => {
      pending.resolve({
        ...response,
        attempt: {
          id: ATTEMPT_ID,
          status: "captured",
        },
      });
    });

    expect(
      screen.getByText("Stored status: captured")
    ).toBeTruthy();
  });

  it("ignores a delayed response from the previous account", async () => {
    const previous =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce({
        ...response,
        attempt: null,
      });

    const rendered = render(view());

    rendered.rerender(view(OTHER_ID));

    await screen.findByText(
      /No existing payment attempt was found/i
    );

    await act(async () => {
      previous.resolve(response);
    });

    expect(
      screen.queryByText("Stored status: pending")
    ).toBeNull();

    expect(mocks.recover).toHaveBeenLastCalledWith(
      INTENT_ID,
      OTHER_ID
    );
  });

  it("ignores a delayed response from the previous intent", async () => {
    const previous =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce({
        ...response,
        intentId: OTHER_ID,
        attempt: null,
      });

    const rendered = render(view());

    rendered.rerender(view(ACCOUNT_ID, OTHER_ID));

    await screen.findByText(
      /No existing payment attempt was found/i
    );

    await act(async () => {
      previous.resolve(response);
    });

    expect(
      screen.queryByText("Stored status: pending")
    ).toBeNull();
  });

  it("ignores delayed errors from the previous account", async () => {
    const previous =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce(response);

    const rendered = render(view());

    rendered.rerender(view(OTHER_ID));

    await screen.findByText("Stored status: pending");

    await act(async () => {
      previous.reject(new Error("Previous account"));
    });

    expect(screen.queryByRole("alert")).toBeNull();

    expect(
      screen.getByText("Stored status: pending")
    ).toBeTruthy();
  });

  it("does not restore a component after unmount", async () => {
    const pending =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover.mockReturnValueOnce(pending.promise);

    const rendered = render(view());

    rendered.unmount();

    await act(async () => {
      pending.resolve(response);
    });

    expect(
      screen.queryByRole("region", {
        name: "Existing payment recovery",
      })
    ).toBeNull();

    expect(mocks.recover).toHaveBeenCalledTimes(1);
  });

  it("fetches fresh status after remount", async () => {
    const rendered = render(view());

    await screen.findByText("Stored status: pending");

    rendered.unmount();

    mocks.recover.mockResolvedValueOnce({
      ...response,
      attempt: {
        id: ATTEMPT_ID,
        status: "refunded",
      },
    });

    render(view());

    await waitFor(() => {
      expect(
        screen.getByText("Stored status: refunded")
      ).toBeTruthy();
    });

    expect(mocks.recover).toHaveBeenCalledTimes(2);
  });
});


describe("Recovery and reconciliation integration security", () => {
  function reconciliationRegion() {
    return screen.queryByRole("region", {
      name: "Payment reconciliation",
    });
  }

  it.each([
    "pending",
    "failed",
    "captured",
  ] as const)(
    "shows disabled reconciliation for %s",
    async status => {
      mocks.recover.mockResolvedValueOnce({
        ...response,
        attempt: {
          id: ATTEMPT_ID,
          status,
        },
      });

      render(view());

      await screen.findByText(
        `Stored status: ${status}`
      );

      expect(reconciliationRegion()).toBeTruthy();

      const button = screen.getByRole("button", {
        name: "Check Payment Confirmation",
      }) as HTMLButtonElement;

      expect(button.disabled).toBe(true);

      fireEvent.click(button);

      expect(mocks.recover).toHaveBeenCalledTimes(1);

      expect(
        screen.getByText(
          "Payment reconciliation is currently unavailable."
        )
      ).toBeTruthy();
    }
  );

  it.each([
    "created",
    "refunded",
    "partially_refunded",
  ] as const)(
    "hides reconciliation for %s",
    async status => {
      mocks.recover.mockResolvedValueOnce({
        ...response,
        attempt: {
          id: ATTEMPT_ID,
          status,
        },
      });

      render(view());

      await screen.findByText(
        `Stored status: ${status.replace(/_/g, " ")}`
      );

      expect(reconciliationRegion()).toBeNull();
    }
  );

  it("hides reconciliation when no attempt exists", async () => {
    mocks.recover.mockResolvedValueOnce({
      ...response,
      attempt: null,
    });

    render(view());

    await screen.findByText(
      /No existing payment attempt was found/i
    );

    expect(reconciliationRegion()).toBeNull();
  });

  it("hides reconciliation while loading", async () => {
    const pending =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover.mockReturnValueOnce(
      pending.promise
    );

    render(view());

    expect(reconciliationRegion()).toBeNull();

    await act(async () => {
      pending.resolve(response);
    });

    expect(reconciliationRegion()).toBeTruthy();
  });

  it.each([
    {
      attempt: {
        id: "invalid-attempt-id",
        status: "pending",
      },
    },
    {
      attempt: {
        id: ATTEMPT_ID,
        status: "unknown",
      },
    },
    {
      attempt: {
        id: ATTEMPT_ID,
        status: "pending",
        unexpectedField: true,
      },
    },
    { intentId: OTHER_ID },
    { checkoutAuthorized: true },
    { activationAuthorized: true },
    { source: "unverified" },
    { unexpectedField: true },
    { attempt: undefined },
  ])(
    "rejects malformed recovery response %#",
    async patch => {
      mocks.recover.mockResolvedValueOnce({
        ...response,
        ...patch,
      });

      render(view());

      await screen.findByRole("alert");

      expect(reconciliationRegion()).toBeNull();

      expect(
        screen.queryByRole("button", {
          name: "Check Payment Confirmation",
        })
      ).toBeNull();

      expect(mocks.recover).toHaveBeenCalledTimes(1);
    }
  );

  it("removes reconciliation during status refresh", async () => {
    const pending =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover
      .mockResolvedValueOnce(response)
      .mockReturnValueOnce(pending.promise);

    render(view());

    await screen.findByText("Stored status: pending");

    expect(reconciliationRegion()).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Refresh Payment Status",
      })
    );

    expect(reconciliationRegion()).toBeNull();

    await act(async () => {
      pending.resolve({
        ...response,
        attempt: {
          id: ATTEMPT_ID,
          status: "refunded",
        },
      });
    });

    expect(
      screen.getByText("Stored status: refunded")
    ).toBeTruthy();

    expect(reconciliationRegion()).toBeNull();

    expect(mocks.recover).toHaveBeenCalledTimes(2);
  });

  it("removes reconciliation after refresh failure", async () => {
    mocks.recover
      .mockResolvedValueOnce(response)
      .mockRejectedValueOnce(
        new Error("OFFLINE_INTERNAL_FIXTURE")
      );

    render(view());

    await screen.findByText("Stored status: pending");

    expect(reconciliationRegion()).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Refresh Payment Status",
      })
    );

    await screen.findByRole("alert");

    expect(reconciliationRegion()).toBeNull();

    expect(
      screen.queryByText("OFFLINE_INTERNAL_FIXTURE")
    ).toBeNull();

    expect(mocks.recover).toHaveBeenCalledTimes(2);
  });

  it("ignores previous account reconciliation eligibility", async () => {
    const previous =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce({
        ...response,
        attempt: null,
      });

    const rendered = render(view());

    rendered.rerender(view(OTHER_ID));

    await screen.findByText(
      /No existing payment attempt was found/i
    );

    await act(async () => {
      previous.resolve(response);
    });

    expect(reconciliationRegion()).toBeNull();
  });

  it("ignores previous intent reconciliation eligibility", async () => {
    const previous =
      deferred<OnboardingPaymentRecoveryResponse>();

    mocks.recover
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce({
        ...response,
        intentId: OTHER_ID,
        attempt: null,
      });

    const rendered = render(view());

    rendered.rerender(view(ACCOUNT_ID, OTHER_ID));

    await screen.findByText(
      /No existing payment attempt was found/i
    );

    await act(async () => {
      previous.resolve(response);
    });

    expect(reconciliationRegion()).toBeNull();
  });

  it("does not expose checkout or activation actions", async () => {
    render(view());

    await screen.findByText("Stored status: pending");

    expect(
      screen.getAllByRole("button")
    ).toHaveLength(2);

    expect(
      screen.queryByRole("button", {
        name: /pay now|activate pharmacy|retry payment/i,
      })
    ).toBeNull();

    expect(mocks.recover).toHaveBeenCalledTimes(1);
  });
});
