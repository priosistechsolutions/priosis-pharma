import {
  describe,
  expect,
  it,
  vi,
  afterEach,
} from "vitest";

import {
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";

import {
  OnboardingMembershipEnquiry,
} from "./OnboardingMembershipEnquiry";

const props = {
  intentId: "DEMO-001",
  planName: "Starter",
  billingCycle: "monthly" as const,
  amountInPaise: 176882,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Membership enquiry clipboard", () => {
  it("copies the correct membership details", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);

    vi.stubGlobal("navigator", {
      clipboard: { writeText },
    });

    render(<OnboardingMembershipEnquiry {...props} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Copy membership enquiry",
    }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const message = writeText.mock.calls[0][0];

    expect(message).toContain("Request ID: DEMO-001");
    expect(message).toContain("Selected plan: Starter");
    expect(message).toContain("Billing cycle: monthly");
    expect(message).toContain("1,768.82");

    expect(await screen.findByText(
      "Membership enquiry copied."
    )).toBeInTheDocument();
  });

  it("handles clipboard rejection safely", async () => {
    const writeText = vi.fn().mockRejectedValue(
      new Error("Clipboard unavailable")
    );

    vi.stubGlobal("navigator", {
      clipboard: { writeText },
    });

    render(<OnboardingMembershipEnquiry {...props} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Copy membership enquiry",
    }));

    expect(await screen.findByText(
      "Unable to copy. Select the message manually."
    )).toBeInTheDocument();
  });
});
