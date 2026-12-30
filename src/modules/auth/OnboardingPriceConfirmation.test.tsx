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
}));

vi.mock("@/services/billingService", () => ({
  getOnboardingQuote: mocks.getQuote,
}));

import { OnboardingPriceConfirmation } from "./OnboardingPriceConfirmation";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_ID = "44444444-4444-4444-8444-444444444444";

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

function deferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>(done => {
    resolve = done;
  });

  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getQuote.mockResolvedValue(quote);
});

afterEach(() => {
  cleanup();
});

describe("Onboarding reservation expiry protection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const expiryProps = {
    ...props,
    expiresAt: "2026-12-29T10:00:05Z",
  };

  it.each([
    "2020-01-01T10:30:00Z",
    "invalid-expiry",
  ])("blocks invalid or expired reservation: %s", expiresAt => {
    render(
      <OnboardingPriceConfirmation
        {...props}
        expiresAt={expiresAt}
      />
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This reservation has expired or is invalid."
    );

    expect(mocks.getQuote).not.toHaveBeenCalled();

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();
  });

  it("automatically removes verified pricing at expiry", async () => {
    render(
      <OnboardingPriceConfirmation {...expiryProps} />
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(
      screen.getByText("Server-verified pricing")
    ).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(
      screen.queryByText("Total payable")
    ).not.toBeInTheDocument();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This reservation has expired or is invalid."
    );

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();

    expect(mocks.getQuote).toHaveBeenCalledTimes(1);
  });

  it("ignores a quote response arriving after expiry", async () => {
    const pending = deferred<typeof quote>();

    mocks.getQuote.mockReturnValueOnce(pending.promise);

    render(
      <OnboardingPriceConfirmation {...expiryProps} />
    );

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    await act(async () => {
      pending.resolve(quote);
      await pending.promise;
    });

    expect(
      screen.queryByText("Server-verified pricing")
    ).not.toBeInTheDocument();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This reservation has expired or is invalid."
    );
  });

  it("removes retry controls after reservation expiry", async () => {
    mocks.getQuote.mockRejectedValueOnce(
      new Error("Temporary fixture failure")
    );

    render(
      <OnboardingPriceConfirmation {...expiryProps} />
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(
      screen.getByRole("button", {
        name: "Retry pricing",
      })
    ).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(
      screen.queryByRole("button", {
        name: "Retry pricing",
      })
    ).not.toBeInTheDocument();

    expect(mocks.getQuote).toHaveBeenCalledTimes(1);
  });

  it("rechecks expiry when the browser regains focus", async () => {
    render(
      <OnboardingPriceConfirmation {...expiryProps} />
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(
      screen.getByText("Server-verified pricing")
    ).toBeInTheDocument();

    act(() => {
      vi.setSystemTime(
        new Date("2026-12-29T10:01:00Z")
      );

      window.dispatchEvent(new Event("focus"));
    });

    expect(
      screen.queryByText("Total payable")
    ).not.toBeInTheDocument();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This reservation has expired or is invalid."
    );
  });
});

describe("Onboarding customer price consent", () => {
  const consentName = /I confirm my selected membership/i;

  it("requires explicit customer consent", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    const checkbox = await screen.findByRole("checkbox", {
      name: consentName,
    });

    expect(checkbox).not.toBeChecked();

    expect(
      screen.queryByText(/Membership price confirmed/)
    ).not.toBeInTheDocument();
  });

  it("accepts explicit consent without initiating payment", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    const checkbox = await screen.findByRole("checkbox", {
      name: consentName,
    });

    fireEvent.click(checkbox);

    expect(checkbox).toBeChecked();

    expect(
      screen.getByText(/Membership price confirmed/)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();

    expect(mocks.getQuote).toHaveBeenCalledTimes(1);
  });

  it("allows the customer to withdraw consent", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    const checkbox = await screen.findByRole("checkbox", {
      name: consentName,
    });

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();

    expect(
      screen.queryByText(/Membership price confirmed/)
    ).not.toBeInTheDocument();
  });

  it("clears consent when the customer account changes", async () => {
    const { rerender } = render(
      <OnboardingPriceConfirmation {...props} />
    );

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: consentName,
      })
    );

    rerender(
      <OnboardingPriceConfirmation
        {...props}
        accountId={OTHER_ID}
      />
    );

    expect(
      await screen.findByRole("checkbox", {
        name: consentName,
      })
    ).not.toBeChecked();

    expect(
      screen.queryByText(/Membership price confirmed/)
    ).not.toBeInTheDocument();
  });

  it("requires new consent when the billing cycle changes", async () => {
    const { rerender } = render(
      <OnboardingPriceConfirmation {...props} />
    );

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: consentName,
      })
    );

    mocks.getQuote.mockResolvedValueOnce({
      ...quote,
      pricing: {
        ...quote.pricing,
        billingCycle: "annual",
        subtotalAmount: 14990,
        taxableAmount: 14990,
        taxAmount: 2698.2,
        totalAmount: 17688.2,
        amountInPaise: 1768820,
      },
    });

    rerender(
      <OnboardingPriceConfirmation
        {...props}
        billingCycle="annual"
      />
    );

    expect(
      await screen.findByText(/Annual billing/)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("checkbox", {
        name: consentName,
      })
    ).not.toBeChecked();
  });

  it("removes accepted consent when the reservation expires", async () => {
    vi.useFakeTimers();

    try {
      vi.setSystemTime(
        new Date("2026-12-29T10:00:00Z")
      );

      render(
        <OnboardingPriceConfirmation
          {...props}
          expiresAt="2026-12-29T10:00:05Z"
        />
      );

      await act(async () => {
        await Promise.resolve();
      });

      const checkbox = screen.getByRole("checkbox", {
        name: consentName,
      });

      fireEvent.click(checkbox);
      expect(checkbox).toBeChecked();

      act(() => {
        vi.advanceTimersByTime(5000);
      });

      expect(
        screen.queryByRole("checkbox", {
          name: consentName,
        })
      ).not.toBeInTheDocument();

      expect(
        screen.queryByText(/Membership price confirmed/)
      ).not.toBeInTheDocument();

      expect(
        screen.getByRole("button", {
          name: "Continue to Payment",
        })
      ).toBeDisabled();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("does not offer consent when pricing verification fails", async () => {
    mocks.getQuote.mockRejectedValueOnce(
      new Error("Temporary fixture failure")
    );

    render(<OnboardingPriceConfirmation {...props} />);

    expect(
      await screen.findByRole("alert")
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("checkbox", {
        name: consentName,
      })
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();
  });
});

describe("Onboarding price confirmation", () => {
  it("shows loading while verifying pricing", () => {
    mocks.getQuote.mockReturnValueOnce(
      new Promise(() => {})
    );

    render(<OnboardingPriceConfirmation {...props} />);

    expect(
      screen.getByText("Verifying membership pricing...")
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();
  });

  it("displays authoritative membership pricing", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    expect(
      await screen.findByText("Confirm your membership")
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Starter membership/)
    ).toBeInTheDocument();

    expect(
      screen.getByText("Tax (18%)")
    ).toBeInTheDocument();

    expect(
      screen.getByText("Total payable")
    ).toBeInTheDocument();

    expect(
      screen.getByText(/1,768\.82/)
    ).toBeInTheDocument();

    expect(
      screen.getByText("Server-verified pricing")
    ).toBeInTheDocument();

    expect(mocks.getQuote).toHaveBeenCalledWith(
      INTENT_ID,
      ACCOUNT_ID
    );
  });

  it("keeps payment disabled", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    const button = await screen.findByRole("button", {
      name: "Continue to Payment",
    });

    expect(button).toBeDisabled();

    fireEvent.click(button);

    expect(mocks.getQuote).toHaveBeenCalledTimes(1);
  });

  it("shows annual membership pricing", async () => {
    mocks.getQuote.mockResolvedValueOnce({
      ...quote,
      pricing: {
        ...quote.pricing,
        billingCycle: "annual",
        subtotalAmount: 14990,
        taxableAmount: 14990,
        taxAmount: 2698.2,
        totalAmount: 17688.2,
        amountInPaise: 1768820,
      },
    });

    render(
      <OnboardingPriceConfirmation
        {...props}
        billingCycle="annual"
      />
    );

    expect(
      await screen.findByText(/Annual billing/)
    ).toBeInTheDocument();

    expect(
      screen.getByText(/17,688\.20/)
    ).toBeInTheDocument();
  });

  it("displays tax-disabled pricing correctly", async () => {
    mocks.getQuote.mockResolvedValueOnce({
      ...quote,
      pricing: {
        ...quote.pricing,
        taxEnabled: false,
        taxAmount: 0,
        totalAmount: 1499,
        amountInPaise: 149900,
      },
    });

    render(<OnboardingPriceConfirmation {...props} />);

    expect(
      await screen.findByText("Tax (not applicable)")
    ).toBeInTheDocument();
  });

  it("shows a safe error when pricing fails", async () => {
    mocks.getQuote.mockRejectedValueOnce(
      new Error("Internal fixture error")
    );

    render(<OnboardingPriceConfirmation {...props} />);

    expect(
      await screen.findByRole("alert")
    ).toHaveTextContent(
      "Unable to verify membership pricing."
    );

    expect(
      screen.queryByText("Internal fixture error")
    ).not.toBeInTheDocument();

    expect(
      screen.queryByText("Total payable")
    ).not.toBeInTheDocument();
  });

  it("supports explicit pricing retry", async () => {
    mocks.getQuote.mockRejectedValueOnce(
      new Error("Temporary failure")
    );

    render(<OnboardingPriceConfirmation {...props} />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Retry pricing",
      })
    );

    expect(
      await screen.findByText("Total payable")
    ).toBeInTheDocument();

    expect(mocks.getQuote).toHaveBeenCalledTimes(2);
  });

  it.each([
    { ...quote, intentId: OTHER_ID },
    {
      ...quote,
      pricing: {
        ...quote.pricing,
        planId: OTHER_ID,
      },
    },
    {
      ...quote,
      pricing: {
        ...quote.pricing,
        billingCycle: "annual",
      },
    },
  ])("rejects mismatched quote identity", async response => {
    mocks.getQuote.mockResolvedValueOnce(response);

    render(<OnboardingPriceConfirmation {...props} />);

    expect(
      await screen.findByRole("alert")
    ).toBeInTheDocument();

    expect(
      screen.queryByText("Total payable")
    ).not.toBeInTheDocument();
  });

  it("clears displayed pricing when account changes", async () => {
    const { rerender } = render(
      <OnboardingPriceConfirmation {...props} />
    );

    await screen.findByText("Total payable");

    mocks.getQuote.mockReturnValueOnce(
      new Promise(() => {})
    );

    rerender(
      <OnboardingPriceConfirmation
        {...props}
        accountId={OTHER_ID}
      />
    );

    expect(
      screen.queryByText("Total payable")
    ).not.toBeInTheDocument();

    expect(mocks.getQuote).toHaveBeenLastCalledWith(
      INTENT_ID,
      OTHER_ID
    );
  });

  it("ignores a delayed quote from the previous account", async () => {
    const previous = deferred<typeof quote>();

    mocks.getQuote.mockReturnValueOnce(previous.promise);

    const { rerender } = render(
      <OnboardingPriceConfirmation {...props} />
    );

    mocks.getQuote.mockResolvedValueOnce({
      ...quote,
      pricing: {
        ...quote.pricing,
        planName: "Current Account Plan",
      },
    });

    rerender(
      <OnboardingPriceConfirmation
        {...props}
        accountId={OTHER_ID}
      />
    );

    await screen.findByText(/Current Account Plan/);

    await act(async () => {
      previous.resolve(quote);
      await previous.promise;
    });

    expect(
      screen.getByText(/Current Account Plan/)
    ).toBeInTheDocument();

    expect(
      screen.queryByText(/Starter membership/)
    ).not.toBeInTheDocument();
  });
});


describe("Onboarding price refresh protection", () => {
  const consentName = /I confirm my selected membership/i;

  async function acceptPrice() {
    const checkbox = await screen.findByRole("checkbox", {
      name: consentName,
    });

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
  }

  function refreshPrice() {
    fireEvent.click(
      screen.getByRole("button", {
        name: "Refresh Price",
      })
    );
  }

  it("immediately removes old pricing and consent during refresh", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    await acceptPrice();

    const pending = deferred<typeof quote>();
    mocks.getQuote.mockReturnValueOnce(pending.promise);

    refreshPrice();

    expect(
      screen.getByText("Verifying membership pricing...")
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("checkbox")
    ).not.toBeInTheDocument();

    expect(
      screen.queryByText("Total payable")
    ).not.toBeInTheDocument();

    expect(
      screen.queryByText(/Membership price confirmed/)
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();

    expect(mocks.getQuote).toHaveBeenCalledTimes(2);

    await act(async () => {
      pending.resolve(quote);
      await pending.promise;
    });
  });

  it("requires fresh consent even when the price is unchanged", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    await acceptPrice();

    refreshPrice();

    expect(
      await screen.findByRole("checkbox", {
        name: consentName,
      })
    ).not.toBeChecked();

    expect(mocks.getQuote).toHaveBeenCalledTimes(2);

    expect(
      screen.queryByText(/Membership price confirmed/)
    ).not.toBeInTheDocument();
  });

  it("displays updated server pricing and requires new consent", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    await acceptPrice();

    mocks.getQuote.mockResolvedValueOnce({
      ...quote,
      pricing: {
        ...quote.pricing,
        subtotalAmount: 1999,
        taxableAmount: 1999,
        taxAmount: 359.82,
        totalAmount: 2358.82,
        amountInPaise: 235882,
      },
    });

    refreshPrice();

    expect(
      await screen.findByText(/2,358\.82/)
    ).toBeInTheDocument();

    expect(
      screen.queryByText(/1,768\.82/)
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("checkbox", {
        name: consentName,
      })
    ).not.toBeChecked();
  });

  it("removes consent when refreshed pricing fails", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    await acceptPrice();

    mocks.getQuote.mockRejectedValueOnce(
      new Error("Offline refresh failure")
    );

    refreshPrice();

    expect(
      await screen.findByRole("alert")
    ).toHaveTextContent(
      "Unable to verify membership pricing."
    );

    expect(
      screen.queryByRole("checkbox")
    ).not.toBeInTheDocument();

    expect(
      screen.queryByText("Total payable")
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();

    expect(mocks.getQuote).toHaveBeenCalledTimes(2);
  });

  it("does not restore old consent after a successful retry", async () => {
    render(<OnboardingPriceConfirmation {...props} />);

    await acceptPrice();

    mocks.getQuote.mockRejectedValueOnce(
      new Error("Temporary refresh failure")
    );

    refreshPrice();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Retry pricing",
      })
    );

    expect(
      await screen.findByRole("checkbox", {
        name: consentName,
      })
    ).not.toBeChecked();

    expect(mocks.getQuote).toHaveBeenCalledTimes(3);
  });

  it("ignores a pending refresh response after switching accounts", async () => {
    const { rerender } = render(
      <OnboardingPriceConfirmation {...props} />
    );

    await acceptPrice();

    const pending = deferred<typeof quote>();
    mocks.getQuote.mockReturnValueOnce(pending.promise);

    refreshPrice();

    mocks.getQuote.mockResolvedValueOnce({
      ...quote,
      pricing: {
        ...quote.pricing,
        planName: "Current Account Plan",
      },
    });

    rerender(
      <OnboardingPriceConfirmation
        {...props}
        accountId={OTHER_ID}
      />
    );

    await screen.findByText(/Current Account Plan/);

    await act(async () => {
      pending.resolve(quote);
      await pending.promise;
    });

    expect(
      screen.getByText(/Current Account Plan/)
    ).toBeInTheDocument();

    expect(
      screen.queryByText(/Starter membership/)
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("checkbox", {
        name: consentName,
      })
    ).not.toBeChecked();

    expect(mocks.getQuote).toHaveBeenCalledTimes(3);
  });
});


describe("Checkout UI callback security", () => {
  const consentName =
    /I confirm my selected membership/i;

  function paymentButton() {
    return screen.getByRole("button", {
      name: "Continue to Payment",
    });
  }

  async function acceptPrice() {
    const checkbox = await screen.findByRole(
      "checkbox",
      { name: consentName }
    );

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    return checkbox;
  }

  it("requires consent before enabling checkout", async () => {
    const start = vi.fn().mockResolvedValue(true);

    render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled
        onContinueToPayment={start}
      />
    );

    await screen.findByText("Total payable");

    expect(paymentButton()).toBeDisabled();

    fireEvent.click(paymentButton());

    expect(start).not.toHaveBeenCalled();

    await acceptPrice();

    expect(paymentButton()).toBeEnabled();
  });

  it("passes only the accepted server pricing to checkout", async () => {
    const start = vi.fn().mockResolvedValue(true);

    render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled
        onContinueToPayment={start}
      />
    );

    await acceptPrice();

    await act(async () => {
      fireEvent.click(paymentButton());
    });

    expect(start).toHaveBeenCalledTimes(1);

    expect(start).toHaveBeenCalledWith({
      intentId: INTENT_ID,
      planId: PLAN_ID,
      billingCycle: "monthly",
      currency: "INR",
      acceptedAmountInPaise: 176882,
    });
  });

  it("blocks checkout when permission is disabled", async () => {
    const start = vi.fn().mockResolvedValue(true);

    render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled={false}
        onContinueToPayment={start}
      />
    );

    await acceptPrice();

    expect(paymentButton()).toBeDisabled();

    fireEvent.click(paymentButton());

    expect(start).not.toHaveBeenCalled();
  });

  it("blocks checkout without a callback", async () => {
    render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled
      />
    );

    await acceptPrice();

    expect(paymentButton()).toBeDisabled();
  });

  it("blocks duplicate submissions while checkout is pending", async () => {
    const pending = deferred<boolean>();

    const start = vi.fn()
      .mockReturnValue(pending.promise);

    render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled
        onContinueToPayment={start}
      />
    );

    await acceptPrice();

    const button = paymentButton();

    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });

    expect(start).toHaveBeenCalledTimes(1);

    expect(
      screen.getByRole("button", {
        name: "Preparing Payment...",
      })
    ).toBeDisabled();

    await act(async () => {
      pending.resolve(true);
      await pending.promise;
    });
  });

  it("locks pricing refresh and consent during checkout", async () => {
    const pending = deferred<boolean>();

    const start = vi.fn()
      .mockReturnValue(pending.promise);

    render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled
        onContinueToPayment={start}
      />
    );

    const checkbox = await acceptPrice();

    fireEvent.click(paymentButton());

    const refresh = screen.getByRole("button", {
      name: "Refresh Price",
    });

    expect(refresh).toBeDisabled();
    expect(checkbox).toBeDisabled();

    fireEvent.click(refresh);

    expect(mocks.getQuote)
      .toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(true);
      await pending.promise;
    });
  });

  it("shows a safe error when checkout returns false", async () => {
    const start = vi.fn().mockResolvedValue(false);

    render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled
        onContinueToPayment={start}
      />
    );

    await acceptPrice();

    fireEvent.click(paymentButton());

    expect(
      await screen.findByRole("alert")
    ).toHaveTextContent(
      "Unable to continue checkout."
    );
  });

  it("handles rejected checkout without exposing internal errors", async () => {
    const start = vi.fn().mockRejectedValue(
      new Error("Internal checkout fixture")
    );

    render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled
        onContinueToPayment={start}
      />
    );

    await acceptPrice();

    fireEvent.click(paymentButton());

    expect(
      await screen.findByRole("alert")
    ).toHaveTextContent(
      "Unable to continue checkout."
    );

    expect(
      screen.queryByText("Internal checkout fixture")
    ).not.toBeInTheDocument();
  });

  it("blocks checkout after consent withdrawal", async () => {
    const start = vi.fn().mockResolvedValue(true);

    render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled
        onContinueToPayment={start}
      />
    );

    const checkbox = await acceptPrice();

    fireEvent.click(checkbox);

    expect(paymentButton()).toBeDisabled();

    fireEvent.click(paymentButton());

    expect(start).not.toHaveBeenCalled();
  });

  it("requires fresh consent after account replacement", async () => {
    const start = vi.fn().mockResolvedValue(true);

    const { rerender } = render(
      <OnboardingPriceConfirmation
        {...props}
        checkoutEnabled
        onContinueToPayment={start}
      />
    );

    await acceptPrice();

    rerender(
      <OnboardingPriceConfirmation
        {...props}
        accountId={OTHER_ID}
        checkoutEnabled
        onContinueToPayment={start}
      />
    );

    expect(
      await screen.findByRole("checkbox", {
        name: consentName,
      })
    ).not.toBeChecked();

    expect(paymentButton()).toBeDisabled();

    expect(start).not.toHaveBeenCalled();
  });
});
