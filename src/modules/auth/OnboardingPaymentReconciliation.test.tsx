import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  createPaymentSessionGuard,
} from "@/lib/paymentSessionGuard";

import {
  OnboardingPaymentReconciliation,
} from "./OnboardingPaymentReconciliation";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: mocks.useAuth,
}));

const ACCOUNT_ID =
  "11111111-1111-4111-8111-111111111111";

const INTENT_ID =
  "22222222-2222-4222-8222-222222222222";

const OTHER_ID =
  "33333333-3333-4333-8333-333333333333";

const ATTEMPT_ID =
  "44444444-4444-4444-8444-444444444444";

const SESSION_ID =
  "55555555-5555-4555-8555-555555555555";

const NEXT_SESSION_ID =
  "66666666-6666-4666-8666-666666666666";

const context = {
  accountId: ACCOUNT_ID,
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
};

const response = {
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  outcome: "settled",
  paymentRecorded: true,
  checkoutAuthorized: false,
  activationAuthorized: false,
} as const;

function deferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>(yes => {
    resolve = yes;
  });

  return { promise, resolve };
}

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_ID, SESSION_ID);

  const transport = vi.fn()
    .mockResolvedValue(response);

  const auth = {
    isAuthenticated: true,
    userId: ACCOUNT_ID,
    profile: {
      id: ACCOUNT_ID,
      is_active: true,
    },
    paymentReady: true,
    capturePaymentSession: (id: string) =>
      guard.capture(id),
    canStartPayment: (id: string) =>
      guard.capture(id) !== null,
  };

  mocks.useAuth.mockImplementation(() => auth);

  return {
    guard,
    transport,
    auth,
  };
}

function checkButton() {
  return screen.getByRole("button", {
    name: "Check Payment Confirmation",
  }) as HTMLButtonElement;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("Payment reconciliation component security", () => {
  it("is disabled by default", () => {
    setup();

    render(
      <OnboardingPaymentReconciliation
        {...context}
      />
    );

    expect(checkButton().disabled).toBe(true);

    expect(screen.getByRole("status").textContent)
      .toContain("currently unavailable");
  });

  it("does not reconcile automatically on mount", () => {
    const env = setup();

    render(
      <OnboardingPaymentReconciliation
        {...context}
        transport={env.transport}
      />
    );

    expect(checkButton().disabled).toBe(false);

    expect(env.transport).not.toHaveBeenCalled();
  });

  it.each([
    "unauthenticated",
    "wrong_account",
    "inactive_profile",
    "not_ready",
  ] as const)(
    "blocks reconciliation when %s",
    mode => {
      const env = setup();

      switch (mode) {
        case "unauthenticated":
          env.auth.isAuthenticated = false;
          break;

        case "wrong_account":
          env.auth.userId = OTHER_ID;
          break;

        case "inactive_profile":
          env.auth.profile.is_active = false;
          break;

        case "not_ready":
          env.auth.paymentReady = false;
          break;
      }

      render(
        <OnboardingPaymentReconciliation
          {...context}
          transport={env.transport}
        />
      );

      expect(checkButton().disabled).toBe(true);

      fireEvent.click(checkButton());

      expect(env.transport).not.toHaveBeenCalled();
    }
  );

  it("submits only the existing payment identity", async () => {
    const env = setup();

    render(
      <OnboardingPaymentReconciliation
        {...context}
        transport={env.transport}
      />
    );

    fireEvent.click(checkButton());

    await waitFor(() => {
      expect(screen.getByRole("status").textContent)
        .toContain("Payment confirmation has been recorded");
    });

    expect(env.transport)
      .toHaveBeenCalledExactlyOnceWith(
        {
          intentId: INTENT_ID,
          attemptId: ATTEMPT_ID,
        },
        ACCOUNT_ID,
        expect.objectContaining({
          accountId: ACCOUNT_ID,
          sessionId: SESSION_ID,
          isCurrent: expect.any(Function),
        })
      );
  });

  it("disables duplicate clicks while processing", async () => {
    const env = setup();
    const pending = deferred<typeof response>();

    env.transport.mockReturnValueOnce(
      pending.promise
    );

    render(
      <OnboardingPaymentReconciliation
        {...context}
        transport={env.transport}
      />
    );

    fireEvent.click(checkButton());

    const busyButton = screen.getByRole(
      "button",
      { name: "Checking Payment..." }
    ) as HTMLButtonElement;

    expect(busyButton.disabled).toBe(true);

    expect(
      screen.getByRole("region", {
        name: "Payment reconciliation",
      }).getAttribute("aria-busy")
    ).toBe("true");

    fireEvent.click(busyButton);

    expect(env.transport).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(response);
    });

    expect(checkButton().disabled).toBe(false);
  });

  it.each([
    ["settled", true],
    ["existing", true],
    ["capture_not_confirmed", false],
  ])(
    "renders safe result for %s",
    async (outcome, paymentRecorded) => {
      const env = setup();

      env.transport.mockResolvedValueOnce({
        ...response,
        outcome,
        paymentRecorded,
      });

      render(
        <OnboardingPaymentReconciliation
          {...context}
          transport={env.transport}
        />
      );

      fireEvent.click(checkButton());

      await waitFor(() => {
        const message =
          screen.getByRole("status").textContent;

        if (outcome === "capture_not_confirmed") {
          expect(message).toContain(
            "does not authorize another payment"
          );
        } else {
          expect(message).toContain(
            "Pharmacy activation is a separate process"
          );
        }
      });

      expect(
        screen.getAllByRole("button")
      ).toHaveLength(1);

      expect(env.transport).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    { intentId: OTHER_ID },
    { attemptId: OTHER_ID },
    { activationAuthorized: true },
    { checkoutAuthorized: true },
    { paymentRecorded: false },
    { outcome: "activated" },
  ])(
    "rejects unsafe result %#",
    async patch => {
      const env = setup();

      env.transport.mockResolvedValueOnce({
        ...response,
        ...patch,
      });

      render(
        <OnboardingPaymentReconciliation
          {...context}
          transport={env.transport}
        />
      );

      fireEvent.click(checkButton());

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent)
          .toContain("could not be verified");
      });

      expect(env.transport).toHaveBeenCalledTimes(1);
    }
  );

  it("does not expose internal errors or retry automatically", async () => {
    const env = setup();

    env.transport.mockRejectedValueOnce(
      new Error("INTERNAL_OFFLINE_FIXTURE")
    );

    render(
      <OnboardingPaymentReconciliation
        {...context}
        transport={env.transport}
      />
    );

    fireEvent.click(checkButton());

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent)
        .toContain("could not be verified");
    });

    expect(
      screen.queryByText("INTERNAL_OFFLINE_FIXTURE")
    ).toBeNull();

    expect(env.transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    "logout",
    "account_switch",
    "session_replacement",
    "attempt_change",
    "unmount",
  ] as const)(
    "ignores stale results after %s",
    async event => {
      const env = setup();
      const pending = deferred<typeof response>();

      env.transport.mockReturnValueOnce(
        pending.promise
      );

      const { rerender, unmount } = render(
        <OnboardingPaymentReconciliation
          {...context}
          transport={env.transport}
        />
      );

      fireEvent.click(checkButton());

      let nextContext = context;

      switch (event) {
        case "logout":
          env.guard.invalidate();
          env.auth.isAuthenticated = false;
          break;

        case "account_switch":
          env.guard.authorize(
            OTHER_ID,
            NEXT_SESSION_ID
          );
          env.auth.userId = OTHER_ID;
          break;

        case "session_replacement":
          env.guard.authorize(
            ACCOUNT_ID,
            NEXT_SESSION_ID
          );
          break;

        case "attempt_change":
          nextContext = {
            ...context,
            attemptId: OTHER_ID,
          };
          break;

        case "unmount":
          unmount();
          break;
      }

      if (event !== "unmount") {
        rerender(
          <OnboardingPaymentReconciliation
            {...nextContext}
            transport={env.transport}
          />
        );
      }

      await act(async () => {
        pending.resolve(response);
      });

      expect(
        screen.queryByText(
          /Payment confirmation has been recorded/
        )
      ).toBeNull();

      expect(env.transport).toHaveBeenCalledTimes(1);
    }
  );

  it("removes the previous result when payment identity changes", async () => {
    const env = setup();

    const { rerender } = render(
      <OnboardingPaymentReconciliation
        {...context}
        transport={env.transport}
      />
    );

    fireEvent.click(checkButton());

    await waitFor(() => {
      expect(screen.getByRole("status").textContent)
        .toContain("Payment confirmation has been recorded");
    });

    rerender(
      <OnboardingPaymentReconciliation
        {...context}
        attemptId={OTHER_ID}
        transport={env.transport}
      />
    );

    expect(screen.getByRole("status").textContent)
      .toContain("Check whether an existing payment");

    expect(env.transport).toHaveBeenCalledTimes(1);
  });
});
