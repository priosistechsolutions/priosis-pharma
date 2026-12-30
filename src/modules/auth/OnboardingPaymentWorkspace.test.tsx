import {
  cleanup,
  fireEvent,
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

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  orchestrator: vi.fn(),
  start: vi.fn(),
}));

vi.mock(
  "@/hooks/useOnboardingPaymentWorkspace",
  () => ({
    useOnboardingPaymentWorkspace: mocks.workspace,
  })
);

vi.mock(
  "@/hooks/useOnboardingCheckoutOrchestrator",
  () => ({
    useOnboardingCheckoutOrchestrator:
      mocks.orchestrator,
  })
);

vi.mock("./OnboardingPriceConfirmation", () => ({
  OnboardingPriceConfirmation: (props: {
    checkoutEnabled?: boolean;
    checkoutBusy?: boolean;
    onContinueToPayment?: (
      consent: unknown
    ) => unknown;
  }) => (
    <button
      type="button"
      disabled={
        !props.checkoutEnabled ||
        props.checkoutBusy ||
        !props.onContinueToPayment
      }
      onClick={() => {
        void props.onContinueToPayment?.({});
      }}
    >
      Continue to Payment
    </button>
  ),
}));

vi.mock("./OnboardingPaymentRecovery", () => ({
  OnboardingPaymentRecovery: (props: {
    accountId: string;
    intentId: string;
    reconciliationTransport?: unknown;
  }) => (
    <section
      aria-label="Payment recovery"
      data-transport={
        props.reconciliationTransport ? "connected" : "disabled"
      }
    >
      {props.accountId}:{props.intentId}
    </section>
  ),
}));

import {
  OnboardingPaymentWorkspace,
} from "./OnboardingPaymentWorkspace";

const props = {
  accountId: "11111111-1111-4111-8111-111111111111",
  intentId: "22222222-2222-4222-8222-222222222222",
  planId: "33333333-3333-4333-8333-333333333333",
  billingCycle: "monthly" as const,
  expiresAt: "2099-01-01T10:30:00Z",
};

const workflow = {
  state: "unavailable",
  available: false,
  checkoutEnabled: false,
  lifecycleIdentity: null,
};

beforeEach(() => {
  vi.resetAllMocks();

  mocks.workspace.mockReturnValue(workflow);

  mocks.orchestrator.mockReturnValue({
    available: false,
    busy: false,
    checkoutEnabled: false,
    start: mocks.start,
  });
});

afterEach(cleanup);

describe("Onboarding payment workspace component", () => {
  it("keeps payment transport disabled by default", () => {
    render(
      <OnboardingPaymentWorkspace {...props} />
    );

    expect(mocks.workspace)
      .toHaveBeenCalledWith(props, null);
  });

  it("keeps the Razorpay loader disabled by default", () => {
    render(
      <OnboardingPaymentWorkspace {...props} />
    );

    expect(mocks.orchestrator)
      .toHaveBeenCalledWith(workflow, null);
  });

  it("does not initiate checkout when unavailable", () => {
    render(
      <OnboardingPaymentWorkspace {...props} />
    );

    const button = screen.getByRole("button", {
      name: "Continue to Payment",
    });

    expect(button).toBeDisabled();

    fireEvent.click(button);

    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("preserves account-bound payment recovery", () => {
    render(
      <OnboardingPaymentWorkspace {...props} />
    );

    expect(
      screen.getByRole("region", {
        name: "Payment recovery",
      })
    ).toHaveTextContent(
      `${props.accountId}:${props.intentId}`
    );
  });

  it("displays the unavailable payment status", () => {
    render(
      <OnboardingPaymentWorkspace {...props} />
    );

    expect(
      screen.getByRole("heading", {
        name: "Payment unavailable",
      })
    ).toBeInTheDocument();

    expect(mocks.start).not.toHaveBeenCalled();
  });
});

describe("Injected workspace transports", () => {
  function createTransports() {
    return {
      paymentTransport: {
        createCheckout: vi.fn(),
        verifyPayment: vi.fn(),
        recover: vi.fn(),
        now: vi.fn(),
      },
      checkoutLoader: vi.fn().mockResolvedValue(null),
      reconciliationTransport: vi.fn(),
    };
  }

  it("forwards the injected payment transport", () => {
    const transports = createTransports();

    render(
      <OnboardingPaymentWorkspace
        {...props}
        {...transports}
      />
    );

    expect(mocks.workspace).toHaveBeenCalledWith(
      props,
      transports.paymentTransport
    );
  });

  it("forwards the injected checkout loader", () => {
    const transports = createTransports();

    render(
      <OnboardingPaymentWorkspace
        {...props}
        {...transports}
      />
    );

    expect(mocks.orchestrator).toHaveBeenCalledWith(
      workflow,
      transports.checkoutLoader
    );
  });

  it("does not automatically initiate payment", () => {
    const transports = createTransports();

    render(
      <OnboardingPaymentWorkspace
        {...props}
        {...transports}
      />
    );

    expect(mocks.start).not.toHaveBeenCalled();
    expect(transports.checkoutLoader).not.toHaveBeenCalled();
    expect(transports.paymentTransport.createCheckout)
      .not.toHaveBeenCalled();
    expect(transports.reconciliationTransport)
      .not.toHaveBeenCalled();
  });

  it("keeps checkout disabled when orchestration is unavailable", () => {
    render(
      <OnboardingPaymentWorkspace
        {...props}
        {...createTransports()}
      />
    );

    expect(screen.getByRole("button", {
      name: "Continue to Payment",
    })).toBeDisabled();
  });

  it("forwards explicit checkout interaction", () => {
    mocks.orchestrator.mockReturnValue({
      available: true,
      busy: false,
      checkoutEnabled: true,
      start: mocks.start,
    });

    render(
      <OnboardingPaymentWorkspace
        {...props}
        {...createTransports()}
      />
    );

    const button = screen.getByRole("button", {
      name: "Continue to Payment",
    });

    expect(button).toBeEnabled();
    expect(mocks.start).not.toHaveBeenCalled();

    fireEvent.click(button);

    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it("blocks checkout while orchestration is busy", () => {
    mocks.orchestrator.mockReturnValue({
      available: true,
      busy: true,
      checkoutEnabled: true,
      start: mocks.start,
    });

    render(
      <OnboardingPaymentWorkspace
        {...props}
        {...createTransports()}
      />
    );

    const button = screen.getByRole("button", {
      name: "Continue to Payment",
    });

    expect(button).toBeDisabled();

    fireEvent.click(button);

    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("preserves disabled defaults after transport removal", () => {
    const transports = createTransports();

    const view = render(
      <OnboardingPaymentWorkspace
        {...props}
        {...transports}
      />
    );

    view.rerender(
      <OnboardingPaymentWorkspace {...props} />
    );

    expect(mocks.workspace).toHaveBeenLastCalledWith(
      props,
      null
    );

    expect(mocks.orchestrator).toHaveBeenLastCalledWith(
      workflow,
      null
    );

    expect(screen.getByRole("button", {
      name: "Continue to Payment",
    })).toBeDisabled();
  });
});


describe("Reconciliation transport forwarding", () => {
  it("keeps reconciliation disabled by default", () => {
    render(<OnboardingPaymentWorkspace {...props} />);

    expect(screen.getByRole("region", {
      name: "Payment recovery",
    })).toHaveAttribute("data-transport", "disabled");
  });

  it("forwards the reconciliation transport", () => {
    const transport = vi.fn();

    render(
      <OnboardingPaymentWorkspace
        {...props}
        reconciliationTransport={transport}
      />
    );

    expect(screen.getByRole("region", {
      name: "Payment recovery",
    })).toHaveAttribute("data-transport", "connected");

    expect(transport).not.toHaveBeenCalled();
  });

  it("disables reconciliation after transport removal", () => {
    const transport = vi.fn();

    const view = render(
      <OnboardingPaymentWorkspace
        {...props}
        reconciliationTransport={transport}
      />
    );

    view.rerender(
      <OnboardingPaymentWorkspace {...props} />
    );

    expect(screen.getByRole("region", {
      name: "Payment recovery",
    })).toHaveAttribute("data-transport", "disabled");

    expect(transport).not.toHaveBeenCalled();
  });

  it("keeps checkout disabled with reconciliation alone", () => {
    const transport = vi.fn();

    render(
      <OnboardingPaymentWorkspace
        {...props}
        reconciliationTransport={transport}
      />
    );

    expect(screen.getByRole("button", {
      name: "Continue to Payment",
    })).toBeDisabled();

    expect(mocks.start).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });
});
