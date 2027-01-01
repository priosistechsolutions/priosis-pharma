import {
  act,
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
  getQuote: vi.fn(),
  createEnquiry: vi.fn(),
}));

vi.mock("@/services/billingService", () => ({
  getOnboardingQuote: mocks.getQuote,
  createMembershipEnquiry: mocks.createEnquiry,
}));

import { AuthContext } from "./auth-context";
import { OnboardingPriceConfirmation } from "./OnboardingPriceConfirmation";
import { createPaymentSessionGuard } from "@/lib/paymentSessionGuard";

import type { ContextType } from "react";
import type { MembershipEnquiryResponse } from "@/lib/membershipEnquiryValidation";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_ID = "44444444-4444-4444-8444-444444444444";
const SESSION_ID = "55555555-5555-4555-8555-555555555555";
const NEW_SESSION_ID = "66666666-6666-4666-8666-666666666666";
const ENQUIRY_ID = "77777777-7777-4777-8777-777777777777";

const props = {
  accountId: ACCOUNT_ID,
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly" as const,
  expiresAt: "2099-01-01T10:30:00Z",
};

const quote = {
  intentId: INTENT_ID,
  pricing: {
    planId: PLAN_ID,
    planCode: "starter",
    planName: "Starter",
    billingCycle: "monthly",
    currency: "INR",
    taxEnabled: true,
    taxRatePercent: 18,
    subtotalAmount: 1499,
    discountAmount: 0,
    taxableAmount: 1499,
    taxAmount: 269.82,
    totalAmount: 1768.82,
    amountInPaise: 176882,
  },
};

const response: MembershipEnquiryResponse = {
  created: true,
  intentId: INTENT_ID,
  enquiryId: ENQUIRY_ID,
  status: "pending",
  amountInPaise: 176882,
  currency: "INR",
  expiresAt: props.expiresAt,
};

function deferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>(done => {
    resolve = done;
  });

  return { promise, resolve };
}

async function setup(options: {
  authenticated?: boolean;
  paymentReady?: boolean;
  accountId?: string;
  captureUnavailable?: boolean;
} = {}) {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_ID, SESSION_ID);

  const auth = {
    isAuthenticated: options.authenticated ?? true,
    userId: options.accountId ?? ACCOUNT_ID,
    paymentReady: options.paymentReady ?? true,
    capturePaymentSession: vi.fn(
      (id: string) =>
        options.captureUnavailable
          ? null
          : guard.capture(id)
    ),
  };

  const view = render(
    <AuthContext.Provider
      value={auth as unknown as ContextType<typeof AuthContext>}
    >
      <OnboardingPriceConfirmation {...props} />
    </AuthContext.Provider>
  );

  await screen.findByText("Server-verified pricing");

  fireEvent.click(screen.getByRole("checkbox"));

  return { ...view, guard, auth };
}

function submitButton() {
  return screen.getByRole("button", {
    name: "Submit Membership Enquiry",
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getQuote.mockResolvedValue(quote);
  mocks.createEnquiry.mockResolvedValue(response);
});

afterEach(() => {
  cleanup();
});

describe("Membership enquiry session integration", () => {
  it("submits using the captured authenticated session", async () => {
    const { guard } = await setup();

    fireEvent.click(submitButton());

    expect(
      await screen.findByText(ENQUIRY_ID)
    ).toBeInTheDocument();

    expect(mocks.createEnquiry).toHaveBeenCalledWith(
      INTENT_ID,
      176882,
      ACCOUNT_ID,
      guard.capture(ACCOUNT_ID)
    );

    expect(mocks.createEnquiry).toHaveBeenCalledTimes(1);
  });

  it.each([
    { authenticated: false },
    { paymentReady: false },
    { accountId: OTHER_ID },
  ])("blocks an unavailable session %j", async options => {
    await setup(options);

    expect(submitButton()).toBeDisabled();

    fireEvent.click(submitButton());

    expect(mocks.createEnquiry).not.toHaveBeenCalled();
  });

  it("blocks submission when session capture fails", async () => {
    await setup({
      captureUnavailable: true,
    });

    expect(submitButton()).toBeDisabled();

    fireEvent.click(submitButton());

    expect(mocks.createEnquiry).not.toHaveBeenCalled();
  });

  it("locks pricing controls while submitting", async () => {
    const pending = deferred<MembershipEnquiryResponse>();

    mocks.createEnquiry.mockReturnValueOnce(
      pending.promise
    );

    await setup();

    const button = submitButton();

    fireEvent.click(button);
    fireEvent.click(button);

    expect(
      screen.getByRole("button", {
        name: "Refresh Price",
      })
    ).toBeDisabled();

    expect(screen.getByRole("checkbox")).toBeDisabled();

    expect(mocks.createEnquiry).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Refresh Price",
      })
    );

    expect(mocks.getQuote).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(response);
    });

    expect(
      screen.getByText(ENQUIRY_ID)
    ).toBeInTheDocument();
  });

  it.each([
    "sign-out",
    "same-account replacement",
    "different account",
  ])("rejects a stale response after %s", async change => {
    const pending = deferred<MembershipEnquiryResponse>();

    mocks.createEnquiry.mockReturnValueOnce(
      pending.promise
    );

    const { guard } = await setup();

    fireEvent.click(submitButton());

    expect(mocks.createEnquiry).toHaveBeenCalledTimes(1);

    if (change === "sign-out") {
      guard.invalidate();
    } else if (change === "same-account replacement") {
      guard.authorize(ACCOUNT_ID, NEW_SESSION_ID);
    } else {
      guard.authorize(OTHER_ID, NEW_SESSION_ID);
    }

    await act(async () => {
      pending.resolve(response);
    });

    expect(
      screen.queryByText(ENQUIRY_ID)
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("alert")
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("region", {
        name: "Membership enquiry confirmation",
      })
    ).not.toBeInTheDocument();

    expect(
      mocks.createEnquiry
    ).toHaveBeenCalledTimes(1);

    if (change === "same-account replacement") {
      expect(submitButton()).not.toBeDisabled();
    } else {
      expect(submitButton()).toBeDisabled();

      fireEvent.click(submitButton());

      expect(
        mocks.createEnquiry
      ).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    "sign-out",
    "same-account replacement",
    "different account",
    "temporary authentication refresh",
  ])("clears a completed confirmation after %s", async change => {
    const { guard, auth, rerender } = await setup();

    fireEvent.click(submitButton());

    expect(
      await screen.findByText(ENQUIRY_ID)
    ).toBeInTheDocument();

    if (change === "sign-out") {
      guard.invalidate();
    } else if (change === "same-account replacement") {
      guard.authorize(ACCOUNT_ID, NEW_SESSION_ID);
    } else if (change === "different account") {
      guard.authorize(OTHER_ID, NEW_SESSION_ID);
    }

    const nextAuth = {
      ...auth,
      isAuthenticated: change !== "sign-out",
      paymentReady:
        change !== "sign-out" &&
        change !== "temporary authentication refresh",
      userId:
        change === "different account"
          ? OTHER_ID
          : ACCOUNT_ID,
    };

    rerender(
      <AuthContext.Provider
        value={nextAuth as unknown as ContextType<typeof AuthContext>}
      >
        <OnboardingPriceConfirmation {...props} />
      </AuthContext.Provider>
    );

    expect(
      screen.queryByText(ENQUIRY_ID)
    ).not.toBeInTheDocument();

    expect(mocks.createEnquiry).toHaveBeenCalledTimes(1);

    if (change !== "same-account replacement") {
      expect(submitButton()).toBeDisabled();

      fireEvent.click(submitButton());

      expect(mocks.createEnquiry).toHaveBeenCalledTimes(1);
    }
  });

  it("restores pricing controls after submission failure", async () => {
    mocks.createEnquiry.mockRejectedValueOnce(
      new Error("Temporary test failure")
    );

    await setup();

    fireEvent.click(submitButton());

    await screen.findByRole("alert");

    expect(
      screen.getByRole("button", {
        name: "Refresh Price",
      })
    ).not.toBeDisabled();

    expect(screen.getByRole("checkbox")).not.toBeDisabled();

    expect(mocks.createEnquiry).toHaveBeenCalledTimes(1);
  });
});