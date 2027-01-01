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
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  OnboardingMembershipEnquirySubmit,
} from "./OnboardingMembershipEnquirySubmit";

import type {
  MembershipEnquiryResponse,
} from "@/lib/membershipEnquiryValidation";

const response: MembershipEnquiryResponse = {
  created: true,
  intentId: "22222222-2222-4222-8222-222222222222",
  enquiryId: "55555555-5555-4555-8555-555555555555",
  status: "pending",
  amountInPaise: 149900,
  currency: "INR",
  expiresAt: "2099-01-01T12:00:00Z",
};

function setup(
  overrides: Partial<
    React.ComponentProps<
      typeof OnboardingMembershipEnquirySubmit
    >
  > = {}
) {
  const onSubmit = vi.fn().mockResolvedValue(response);

  const props = {
    accepted: true,
    expiresAt: response.expiresAt,
    onSubmit,
    ...overrides,
  };

  const view = render(
    <OnboardingMembershipEnquirySubmit {...props} />
  );

  return { ...view, props, onSubmit };
}

function submitButton() {
  return screen.getByRole("button", {
    name: "Submit Membership Enquiry",
  }) as HTMLButtonElement;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Membership enquiry submission UI", () => {
  it("requires explicit price consent", () => {
    const { onSubmit } = setup({
      accepted: false,
    });

    expect(submitButton().disabled).toBe(true);

    fireEvent.click(submitButton());

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("enables submission after consent", () => {
    const { props, rerender } = setup({
      accepted: false,
    });

    rerender(
      <OnboardingMembershipEnquirySubmit
        {...props}
        accepted={true}
      />
    );

    expect(submitButton().disabled).toBe(false);
  });

  it("blocks submission after consent withdrawal", () => {
    const { props, rerender, onSubmit } = setup();

    rerender(
      <OnboardingMembershipEnquirySubmit
        {...props}
        accepted={false}
      />
    );

    fireEvent.click(submitButton());

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("respects the disabled property", () => {
    const { onSubmit } = setup({
      disabled: true,
    });

    expect(submitButton().disabled).toBe(true);

    fireEvent.click(submitButton());

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    "invalid",
    "2020-01-01T00:00:00Z",
  ])("blocks invalid or expired reservation %s", expiresAt => {
    const { onSubmit } = setup({ expiresAt });

    expect(submitButton().disabled).toBe(true);

    fireEvent.click(submitButton());

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows a confirmed enquiry reference", async () => {
    const { onSubmit } = setup();

    fireEvent.click(submitButton());

    expect(
      await screen.findByText(
        "Membership enquiry submitted"
      )
    ).toBeTruthy();

    expect(
      screen.getByText(response.enquiryId)
    ).toBeTruthy();

    expect(
      screen.getByText("Pending review")
    ).toBeTruthy();

    expect(onSubmit).toHaveBeenCalledTimes(1);

    expect(
      screen.queryByRole("button", {
        name: "Submit Membership Enquiry",
      })
    ).toBeNull();
  });

  it.each([
    ["pending", "Pending review"],
    ["under_review", "Under review"],
    ["approved", "Enquiry approved"],
  ] as const)(
    "displays existing enquiry status %s",
    async (status, label) => {
      setup({
        onSubmit: vi.fn().mockResolvedValue({
          ...response,
          created: false,
          status,
        }),
      });

      fireEvent.click(submitButton());

      expect(
        await screen.findByText(
          "Existing membership enquiry recovered"
        )
      ).toBeTruthy();

      expect(screen.getByText(label)).toBeTruthy();

      expect(
        screen.getByRole("status").textContent
      ).toContain(
        "no subscription"
      );
    }
  );

  it("prevents duplicate clicks while submitting", async () => {
    let resolve!: (
      value: MembershipEnquiryResponse
    ) => void;

    const pending = new Promise<
      MembershipEnquiryResponse
    >(done => {
      resolve = done;
    });

    const onSubmit = vi.fn().mockReturnValue(pending);

    setup({ onSubmit });

    const button = submitButton();

    fireEvent.click(button);
    fireEvent.click(button);

    expect(onSubmit).toHaveBeenCalledTimes(1);

    const loading = screen.getByRole("button", {
      name: "Submitting Membership Enquiry...",
    }) as HTMLButtonElement;

    expect(loading.disabled).toBe(true);
    expect(loading.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      resolve(response);
    });

    expect(
      screen.getByText(response.enquiryId)
    ).toBeTruthy();
  });

  it("shows a safe error and permits explicit retry", async () => {
    const onSubmit = vi.fn()
      .mockRejectedValueOnce(
        new Error("Private backend exception")
      )
      .mockResolvedValueOnce(response);

    setup({ onSubmit });

    fireEvent.click(submitButton());

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "Unable to confirm your enquiry."
    );

    expect(alert.textContent).not.toContain(
      "Private backend exception"
    );

    expect(onSubmit).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Retry Membership Enquiry",
      })
    );

    await waitFor(() => {
      expect(
        screen.getByText(response.enquiryId)
      ).toBeTruthy();
    });

    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("rejects an expired enquiry response", async () => {
    setup({
      onSubmit: vi.fn().mockResolvedValue({
        ...response,
        expiresAt: "2020-01-01T00:00:00Z",
      }),
    });

    fireEvent.click(submitButton());

    expect(
      await screen.findByRole("alert")
    ).toBeTruthy();

    expect(
      screen.queryByText(response.enquiryId)
    ).toBeNull();
  });

  it("ignores a response after component unmount", async () => {
    let resolve!: (
      value: MembershipEnquiryResponse
    ) => void;

    const pending = new Promise<
      MembershipEnquiryResponse
    >(done => {
      resolve = done;
    });

    const { unmount } = setup({
      onSubmit: vi.fn().mockReturnValue(pending),
    });

    fireEvent.click(submitButton());

    unmount();

    await act(async () => {
      resolve(response);
    });

    expect(
      screen.queryByText(response.enquiryId)
    ).toBeNull();
  });
});