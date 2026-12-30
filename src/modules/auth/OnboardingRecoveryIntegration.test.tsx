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

import {
  createPaymentSessionGuard,
} from "@/lib/paymentSessionGuard";

import {
  OnboardingPaymentRecovery,
} from "./OnboardingPaymentRecovery";

const mocks = vi.hoisted(() => ({
  recover: vi.fn(),
  useAuth: vi.fn(),
}));

vi.mock("@/services/billingService", () => ({
  getOnboardingPaymentRecovery: mocks.recover,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: mocks.useAuth,
}));

const ACCOUNT_ID =
  "11111111-1111-4111-8111-111111111111";

const INTENT_ID =
  "22222222-2222-4222-8222-222222222222";

const ATTEMPT_ID =
  "33333333-3333-4333-8333-333333333333";

const SESSION_ID =
  "44444444-4444-4444-8444-444444444444";

const NEXT_SESSION =
  "55555555-5555-4555-8555-555555555555";

const BUTTON_NAME = "Check Payment Confirmation";

const recovery = {
  intentId: INTENT_ID,
  attempt: {
    id: ATTEMPT_ID,
    status: "pending",
  },
  source: "database",
  checkoutAuthorized: false,
  activationAuthorized: false,
};

const settlement = {
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  outcome: "settled",
  paymentRecorded: true,
  checkoutAuthorized: false,
  activationAuthorized: false,
};

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_ID, SESSION_ID);

  const auth = {
    isAuthenticated: true,
    userId: ACCOUNT_ID,
    profile: {
      id: ACCOUNT_ID,
      is_active: true,
    },
    paymentReady: true,
    capturePaymentSession: vi.fn(
      (id: string) => guard.capture(id)
    ),
    canStartPayment: vi.fn(
      (id: string) => guard.capture(id) !== null
    ),
  };

  mocks.useAuth.mockReturnValue(auth);

  const transport = vi.fn()
    .mockResolvedValue(settlement);

  const view = render(
    <OnboardingPaymentRecovery
      accountId={ACCOUNT_ID}
      intentId={INTENT_ID}
      reconciliationTransport={transport}
    />
  );

  return { guard, auth, transport, view };
}

async function reconciliationButton() {
  const button = await screen.findByRole("button", {
    name: BUTTON_NAME,
  });

  await waitFor(() => {
    expect(button).toBeEnabled();
  });

  return button;
}

async function waitForRecovery() {
  await waitFor(() => {
    expect(mocks.recover).toHaveBeenCalled();

    expect(screen.getByRole("region", {
      name: "Existing payment recovery",
    })).toHaveAttribute("aria-busy", "false");
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.recover.mockResolvedValue(recovery);
});

afterEach(cleanup);

describe("Combined recovery reconciliation integration", () => {
  it("does not automatically execute reconciliation", async () => {
    const s = setup();

    await reconciliationButton();

    expect(s.transport).not.toHaveBeenCalled();
  });

  it("executes reconciliation with captured authorization", async () => {
    const s = setup();
    const button = await reconciliationButton();

    await act(async () => {
      fireEvent.click(button);
    });

    expect(s.transport).toHaveBeenCalledWith(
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

    expect(s.transport).toHaveBeenCalledTimes(1);
  });

  it("blocks reconciliation after logout", async () => {
    const s = setup();
    const button = await reconciliationButton();

    s.guard.invalidate();

    await act(async () => {
      fireEvent.click(button);
    });

    expect(s.transport).not.toHaveBeenCalled();
  });

  it("blocks reconciliation after session replacement", async () => {
    const s = setup();
    const button = await reconciliationButton();

    s.guard.authorize(ACCOUNT_ID, NEXT_SESSION);

    await act(async () => {
      fireEvent.click(button);
    });

    expect(s.transport).not.toHaveBeenCalled();
  });

  it("does not reconcile when no attempt exists", async () => {
    mocks.recover.mockResolvedValue({
      ...recovery,
      attempt: null,
    });

    const s = setup();

    await waitForRecovery();

    expect(screen.queryByRole("button", {
      name: BUTTON_NAME,
    })).not.toBeInTheDocument();

    expect(s.transport).not.toHaveBeenCalled();
  });

  it("does not reconcile a mismatched recovery intent", async () => {
    mocks.recover.mockResolvedValue({
      ...recovery,
      intentId: ACCOUNT_ID,
    });

    const s = setup();

    await waitForRecovery();

    expect(screen.queryByRole("button", {
      name: BUTTON_NAME,
    })).not.toBeInTheDocument();

    expect(s.transport).not.toHaveBeenCalled();
  });
});