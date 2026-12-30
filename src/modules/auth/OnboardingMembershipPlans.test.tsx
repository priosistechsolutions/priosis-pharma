import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { OnboardingMembershipPlans } from "./OnboardingMembershipPlans";
import type { OnboardingMembershipPlan } from "@/types/onboarding";

const { mockGetPlans } = vi.hoisted(() => ({
  mockGetPlans: vi.fn(),
}));

vi.mock("@/services/billingService", () => ({
  getOnboardingMembershipPlans: mockGetPlans,
}));

const starter: OnboardingMembershipPlan = {
  id: "11111111-1111-4111-8111-111111111111",
  code: "starter",
  name: "Starter",
  description: "Retail membership",
  monthly_price_inr: 1499,
  annual_price_inr: 14990,
  trial_days: 14,
  max_custom_domains: 1,
  max_staff_members: 3,
  max_websites: 1,
  max_storage_mb: 500,
  support_level: "standard",
  supported_pharmacy_types: ["retail"],
  feature_flags: {
    customDomains: true,
    googleSearchConsole: false,
    googleBusinessProfile: false,
    seoAuditEngine: false,
    hospitalPricing: false,
    prioritySupport: false,
  },
  features: ["Website builder"],
  sort_order: 1,
};

const professional: OnboardingMembershipPlan = {
  ...starter,
  id: "22222222-2222-4222-8222-222222222222",
  code: "professional",
  name: "Professional",
  monthly_price_inr: 3499,
  annual_price_inr: 34990,
  supported_pharmacy_types: ["retail", "hospital"],
  max_custom_domains: 2,
  max_staff_members: 10,
  max_storage_mb: 2048,
  sort_order: 2,
};

describe("Onboarding Membership Plans UI", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    mockGetPlans.mockImplementation(
      async (pharmacyType: "retail" | "hospital") => ({
        pharmacyType,
        plans:
          pharmacyType === "retail"
            ? [starter, professional]
            : [professional],
      })
    );
  });

  it("initializes parent selection as null", async () => {
    const onSelectionChange = vi.fn();

    render(
      <OnboardingMembershipPlans accountId="membership-test-account"
        pharmacyType="retail"
        onSelectionChange={onSelectionChange}
      />
    );

    await screen.findByText("Starter");

    expect(onSelectionChange).toHaveBeenLastCalledWith(null);
  });

  it("reports selected membership and monthly billing", async () => {
    const onSelectionChange = vi.fn();

    render(
      <OnboardingMembershipPlans accountId="membership-test-account"
        pharmacyType="retail"
        onSelectionChange={onSelectionChange}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Select Starter" })
    );

    expect(onSelectionChange).toHaveBeenLastCalledWith({
      planId: starter.id,
      billingCycle: "monthly",
    });
  });

  it("reports annual billing after changing the billing cycle", async () => {
    const onSelectionChange = vi.fn();

    render(
      <OnboardingMembershipPlans accountId="membership-test-account"
        pharmacyType="retail"
        onSelectionChange={onSelectionChange}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(screen.getByRole("button", { name: "Annual" }));

    expect(onSelectionChange).toHaveBeenLastCalledWith({
      planId: starter.id,
      billingCycle: "annual",
    });
  });

  it("reports a replacement plan with the current billing cycle", async () => {
    const onSelectionChange = vi.fn();

    render(
      <OnboardingMembershipPlans accountId="membership-test-account"
        pharmacyType="retail"
        onSelectionChange={onSelectionChange}
      />
    );

    await screen.findByText("Starter");

    fireEvent.click(screen.getByRole("button", { name: "Annual" }));

    expect(onSelectionChange).toHaveBeenLastCalledWith(null);

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Professional" })
    );

    expect(onSelectionChange).toHaveBeenLastCalledWith({
      planId: professional.id,
      billingCycle: "annual",
    });
  });

  it("clears parent selection when pharmacy type changes", async () => {
    const onSelectionChange = vi.fn();

    const { rerender } = render(
      <OnboardingMembershipPlans accountId="membership-test-account"
        pharmacyType="retail"
        onSelectionChange={onSelectionChange}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Select Starter" })
    );

    rerender(
      <OnboardingMembershipPlans accountId="membership-test-account"
        pharmacyType="hospital"
        onSelectionChange={onSelectionChange}
      />
    );

    await screen.findByText("Professional");

    expect(onSelectionChange).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText("Selected membership: Starter"))
      .not.toBeInTheDocument();
  });

  it("loads retail membership plans", async () => {
    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(await screen.findByText("Starter")).toBeInTheDocument();
    expect(screen.getByText("Professional")).toBeInTheDocument();
    expect(mockGetPlans).toHaveBeenCalledWith("retail", "membership-test-account");
  });

  it("loads hospital-compatible plans", async () => {
    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="hospital" />);

    expect(await screen.findByText("Professional")).toBeInTheDocument();
    expect(screen.queryByText("Starter")).not.toBeInTheDocument();
    expect(mockGetPlans).toHaveBeenCalledWith("hospital", "membership-test-account");
  });

  it("shows monthly pricing by default", async () => {
    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(await screen.findByText(/1,499/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Monthly" }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("switches to annual pricing and calculates savings", async () => {
    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    await screen.findByText("Starter");

    fireEvent.click(screen.getByRole("button", { name: "Annual" }));

    expect(screen.getByText(/14,990/)).toBeInTheDocument();
    expect(screen.getByText(/Save.*2,998.*per year/i))
      .toBeInTheDocument();
  });

  it("allows membership selection", async () => {
    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Select Starter" })
    );

    expect(screen.getByText("Selected membership: Starter"))
      .toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Selected" }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("replaces the previous selection when another plan is chosen", async () => {
    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Professional" })
    );

    expect(screen.getByText("Selected membership: Professional"))
      .toBeInTheDocument();
    expect(screen.queryByText("Selected membership: Starter"))
      .not.toBeInTheDocument();
  });

  it("shows loading state while plans are being fetched", () => {
    mockGetPlans.mockReturnValue(new Promise(() => {}));

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(screen.getByText("Loading membership plans..."))
      .toBeInTheDocument();
  });

  it("shows an error and supports retry", async () => {
    mockGetPlans.mockRejectedValueOnce(new Error("Network error"));

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Starter")).toBeInTheDocument();
    expect(mockGetPlans).toHaveBeenCalledTimes(2);
  });

  it("handles an empty membership list", async () => {
    mockGetPlans.mockResolvedValue({
      pharmacyType: "retail",
      plans: [],
    });

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(
      await screen.findByText(
        "No compatible membership plans are currently available."
      )
    ).toBeInTheDocument();
  });

  it("rejects invalid negative pricing", async () => {
    mockGetPlans.mockResolvedValue({
      pharmacyType: "retail",
      plans: [{ ...starter, monthly_price_inr: -100 }],
    });

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Starter")).not.toBeInTheDocument();
  });

  it("rejects incompatible pharmacy plans", async () => {
    mockGetPlans.mockResolvedValue({
      pharmacyType: "hospital",
      plans: [starter],
    });

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="hospital" />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Starter")).not.toBeInTheDocument();
  });

  it.each([
    ["invalid UUID", { id: "invalid-id" }],
    ["malformed description", { description: { text: "Invalid" } }],
    ["incomplete feature flags", { feature_flags: {} }],
    ["invalid storage limit", { max_storage_mb: 0 }],
  ])("rejects membership plans with %s", async (_label, overrides) => {
    mockGetPlans.mockResolvedValue({
      pharmacyType: "retail",
      plans: [{ ...starter, ...overrides }],
    });

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Starter")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Select Starter" }))
      .not.toBeInTheDocument();
  });

  it("rejects duplicate membership IDs", async () => {
    mockGetPlans.mockResolvedValue({
      pharmacyType: "retail",
      plans: [starter, { ...professional, id: starter.id }],
    });

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Starter")).not.toBeInTheDocument();
  });

  it("rejects duplicate membership codes", async () => {
    mockGetPlans.mockResolvedValue({
      pharmacyType: "retail",
      plans: [starter, { ...professional, code: starter.code }],
    });

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Professional")).not.toBeInTheDocument();
  });

  it("recovers after retrying an invalid response", async () => {
    mockGetPlans.mockResolvedValueOnce({
      pharmacyType: "retail",
      plans: [{ ...starter, feature_flags: {} }],
    });

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Starter")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mockGetPlans).toHaveBeenCalledTimes(2);
  });

  it("ignores stale retail responses after switching to hospital", async () => {
    let resolveRetail!: (value: unknown) => void;

    mockGetPlans.mockReturnValueOnce(
      new Promise<unknown>((resolve) => {
        resolveRetail = resolve;
      })
    );

    const { rerender } = render(
      <OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />
    );

    expect(mockGetPlans).toHaveBeenCalledWith("retail", "membership-test-account");

    rerender(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="hospital" />);

    expect(await screen.findByText("Professional")).toBeInTheDocument();
    expect(mockGetPlans).toHaveBeenCalledWith("hospital", "membership-test-account");

    await act(async () => {
      resolveRetail({
        pharmacyType: "retail",
        plans: [starter],
      });
    });

    expect(screen.queryByText("Starter")).not.toBeInTheDocument();
    expect(screen.getByText("Professional")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("rejects mismatched pharmacy type responses", async () => {
    mockGetPlans.mockResolvedValue({
      pharmacyType: "hospital",
      plans: [professional],
    });

    render(<OnboardingMembershipPlans accountId="membership-test-account" pharmacyType="retail" />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Professional")).not.toBeInTheDocument();
  });
});