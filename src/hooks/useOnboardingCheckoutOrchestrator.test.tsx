// @vitest-environment jsdom

import {
  StrictMode,
  type ReactNode,
} from "react";

import {
  act,
  cleanup,
  renderHook,
} from "@testing-library/react";

import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  useOnboardingCheckoutOrchestrator,
} from "./useOnboardingCheckoutOrchestrator";

import type {
  OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

type Workspace = Parameters<
  typeof useOnboardingCheckoutOrchestrator
>[0];

type Loader = NonNullable<
  Parameters<typeof useOnboardingCheckoutOrchestrator>[1]
>;

const consent: OnboardingPriceConsent = {
  intentId: "11111111-1111-4111-8111-111111111111",
  planId: "33333333-3333-4333-8333-333333333333",
  billingCycle: "monthly",
  currency: "INR",
  acceptedAmountInPaise: 100000,
};

const order = {
  outcome: "order_created",
  intentId: consent.intentId,
  attemptId: "22222222-2222-4222-8222-222222222222",
  checkout: {
    provider: "razorpay",
    gatewayMode: "test",
    providerOrderId: "order_Offline123",
    keyId: "rzp_test_Offline123",
    amountInPaise: 100000,
    currency: "INR",
  },
};

function wrapper({ children }: {
  children: ReactNode;
}) {
  return <StrictMode>{children}</StrictMode>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

function setup() {
  const open = vi.fn();
  const close = vi.fn();

  class MockRazorpay {
    constructor(
      _options: Record<string, unknown>
    ) {}

    open = open;
    close = close;
  }

  const workspace = {
    lifecycleIdentity: Symbol(),
    available: true,
    state: "idle" as const,
    checkoutEnabled: true,

    isCurrent: vi.fn()
      .mockReturnValue(true),

    startCheckout: vi.fn()
      .mockResolvedValue({
        ok: true,
        order,
      }),

    verifyPayment: vi.fn()
      .mockResolvedValue({
        ok: true,
      }),

    requireReconciliation: vi.fn()
      .mockReturnValue(true),
  } satisfies Workspace;

  const loadScript = vi.fn()
    .mockResolvedValue(MockRazorpay);

  const hook = renderHook(
    (props: {
      workspace: Workspace;
      loader: Loader | null;
    }) =>
      useOnboardingCheckoutOrchestrator(
        props.workspace,
        props.loader
      ),
    {
      initialProps: {
        workspace: workspace as Workspace,
        loader: loadScript as Loader | null,
      },
      wrapper,
    }
  );

  return {
    ...hook,
    workspace,
    loadScript,
    MockRazorpay,
    open,
    close,
  };
}

afterEach(cleanup);

describe("React checkout orchestrator security", () => {
  it("initializes safely under StrictMode", () => {
    const s = setup();

    expect(s.result.current.available)
      .toBe(true);

    expect(s.result.current.checkoutEnabled)
      .toBe(true);

    expect(s.loadScript)
      .not.toHaveBeenCalled();
  });

  it("remains unavailable without a script loader", () => {
    const s = setup();

    s.rerender({
      workspace: s.workspace,
      loader: null,
    });

    expect(s.result.current.available)
      .toBe(false);

    expect(s.result.current.checkoutEnabled)
      .toBe(false);
  });

  it("remains unavailable without workflow identity", () => {
    const s = setup();

    s.rerender({
      workspace: {
        ...s.workspace,
        lifecycleIdentity: null,
      },
      loader: s.loadScript,
    });

    expect(s.result.current.available)
      .toBe(false);
  });

  it("opens a validated mocked checkout", async () => {
    const s = setup();

    await act(async () => {
      expect(
        await s.result.current.start(consent)
      ).toBe(true);
    });

    expect(s.open)
      .toHaveBeenCalledTimes(1);

    expect(s.workspace.startCheckout)
      .toHaveBeenCalledWith(consent);
  });

  it("blocks checkout when readiness is false", async () => {
    const s = setup();

    s.rerender({
      workspace: {
        ...s.workspace,
        checkoutEnabled: false,
      },
      loader: s.loadScript,
    });

    await act(async () => {
      expect(
        await s.result.current.start(consent)
      ).toBe(false);
    });

    expect(s.loadScript)
      .not.toHaveBeenCalled();
  });

  it("rejects invalidated authentication", async () => {
    const s = setup();

    s.workspace.isCurrent
      .mockReturnValue(false);

    await act(async () => {
      expect(
        await s.result.current.start(consent)
      ).toBe(false);
    });

    expect(s.loadScript)
      .not.toHaveBeenCalled();
  });

  it("blocks concurrent checkout requests", async () => {
    const s = setup();

    const pending =
      deferred<typeof s.MockRazorpay>();

    s.loadScript.mockReturnValueOnce(
      pending.promise
    );

    let request!: Promise<boolean>;

    act(() => {
      request =
        s.result.current.start(consent);
    });

    expect(s.result.current.busy)
      .toBe(true);

    await act(async () => {
      expect(
        await s.result.current.start(consent)
      ).toBe(false);

      pending.resolve(s.MockRazorpay);

      expect(await request).toBe(true);
    });

    expect(s.open)
      .toHaveBeenCalledTimes(1);

    expect(s.result.current.busy)
      .toBe(false);
  });

  it("preserves the orchestrator during equivalent rerenders", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.start(consent);
    });

    s.rerender({
      workspace: { ...s.workspace },
      loader: s.loadScript,
    });

    expect(s.close)
      .not.toHaveBeenCalled();

    await act(async () => {
      expect(
        await s.result.current.start(consent)
      ).toBe(false);
    });

    expect(s.open)
      .toHaveBeenCalledTimes(1);
  });

  it("closes checkout when workflow identity changes", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.start(consent);
    });

    s.rerender({
      workspace: {
        ...s.workspace,
        lifecycleIdentity: Symbol(),
      },
      loader: s.loadScript,
    });

    expect(s.close)
      .toHaveBeenCalledTimes(1);
  });

  it("closes checkout when the loader is replaced", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.start(consent);
    });

    s.rerender({
      workspace: s.workspace,
      loader: vi.fn()
        .mockResolvedValue(s.MockRazorpay),
    });

    expect(s.close)
      .toHaveBeenCalledTimes(1);
  });

  it("rejects retained callbacks after workflow replacement", async () => {
    const s = setup();

    const oldStart = s.result.current.start;

    s.rerender({
      workspace: {
        ...s.workspace,
        lifecycleIdentity: Symbol(),
      },
      loader: s.loadScript,
    });

    await act(async () => {
      expect(await oldStart(consent))
        .toBe(false);
    });

    expect(s.loadScript)
      .not.toHaveBeenCalled();
  });

  it("ignores pending script results after unmount", async () => {
    const s = setup();

    const pending =
      deferred<typeof s.MockRazorpay>();

    s.loadScript.mockReturnValueOnce(
      pending.promise
    );

    let request!: Promise<boolean>;

    act(() => {
      request =
        s.result.current.start(consent);
    });

    s.unmount();

    pending.resolve(s.MockRazorpay);

    expect(await request)
      .toBe(false);

    expect(s.workspace.startCheckout)
      .not.toHaveBeenCalled();

    expect(s.open)
      .not.toHaveBeenCalled();
  });
});