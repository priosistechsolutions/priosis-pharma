import { describe, expect, it } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OnboardingMembershipEnquiry } from "./OnboardingMembershipEnquiry";

const props = {
  intentId: "DEMO-001",
  planName: "Starter",
  billingCycle: "monthly" as const,
  amountInPaise: 149900,
};

describe("Onboarding membership enquiry", () => {
  it("renders membership support", () => {
    render(<OnboardingMembershipEnquiry {...props} />);
    expect(screen.getByText("Membership Support"))
      .toBeInTheDocument();
  });

  it("keeps message preview collapsed initially", () => {
    render(<OnboardingMembershipEnquiry {...props} />);
    expect(screen.queryByText(/Request ID: DEMO-001/))
      .not.toBeInTheDocument();
  });

  it("displays request ID and selected plan", () => {
    render(<OnboardingMembershipEnquiry {...props} />);
    fireEvent.click(screen.getByRole("button", {
      name: "View enquiry message",
    }));
    expect(screen.getByText(/Request ID: DEMO-001/))
      .toHaveTextContent("Selected plan: Starter");
  });

  it("displays quoted amount correctly", () => {
    render(<OnboardingMembershipEnquiry {...props} />);
    fireEvent.click(screen.getByRole("button", {
      name: "View enquiry message",
    }));
    expect(screen.getByText(/Quoted amount:/))
      .toHaveTextContent("1,499.00");
  });

  it("supports annual billing", () => {
    render(
      <OnboardingMembershipEnquiry
        {...props}
        billingCycle="annual"
      />
    );
    fireEvent.click(screen.getByRole("button", {
      name: "View enquiry message",
    }));
    expect(screen.getByText(/Billing cycle: annual/))
      .toBeInTheDocument();
  });

  it("allows closing the message preview", () => {
    render(<OnboardingMembershipEnquiry {...props} />);
    fireEvent.click(screen.getByRole("button", {
      name: "View enquiry message",
    }));
    fireEvent.click(screen.getByRole("button", {
      name: "Hide enquiry message",
    }));
    expect(screen.queryByText(/Request ID: DEMO-001/))
      .not.toBeInTheDocument();
  });

  it("keeps unconfigured WhatsApp contact disabled", () => {
    render(<OnboardingMembershipEnquiry {...props} />);
    expect(screen.getByRole("button", {
      name: "Continue on WhatsApp",
    })).toBeDisabled();
  });

  it("shows Razorpay as coming soon", () => {
    render(<OnboardingMembershipEnquiry {...props} />);
    expect(screen.getByText("Razorpay Online Payment"))
      .toBeInTheDocument();
    expect(screen.getByText("Coming soon"))
      .toBeInTheDocument();
  });
});
