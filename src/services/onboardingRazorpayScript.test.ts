// @vitest-environment jsdom

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  loadOnboardingRazorpayScript,
} from "./onboardingRazorpayScript";

const URL =
  "https://checkout.razorpay.com/v1/checkout.js";

const browser = window as unknown as {
  Razorpay?: unknown;
};

class MockRazorpay {
  open() {}
  close() {}
}

function scripts() {
  return Array.from(document.scripts).filter(
    script => script.src === URL
  );
}

describe("Onboarding Razorpay script loader", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    delete browser.Razorpay;

    scripts().forEach(script => script.remove());
  });

  afterEach(async () => {
    await vi.runAllTimersAsync();

    delete browser.Razorpay;

    scripts().forEach(script => script.remove());

    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("returns an available constructor", async () => {
    browser.Razorpay = MockRazorpay;

    expect(
      await loadOnboardingRazorpayScript()
    ).toBe(MockRazorpay);

    expect(scripts()).toHaveLength(0);
  });

  it("creates only the fixed official script", async () => {
    const pending = loadOnboardingRazorpayScript();

    expect(scripts()).toHaveLength(1);
    expect(scripts()[0].src).toBe(URL);
    expect(scripts()[0].async).toBe(true);

    browser.Razorpay = MockRazorpay;

    scripts()[0].dispatchEvent(new Event("load"));

    expect(await pending).toBe(MockRazorpay);
  });

  it("shares concurrent loading requests", async () => {
    const first = loadOnboardingRazorpayScript();
    const second = loadOnboardingRazorpayScript();

    expect(first).toBe(second);
    expect(scripts()).toHaveLength(1);

    browser.Razorpay = MockRazorpay;

    scripts()[0].dispatchEvent(new Event("load"));

    expect(await first).toBe(MockRazorpay);
    expect(await second).toBe(MockRazorpay);
  });

  it("rejects loading without a constructor", async () => {
    const pending = loadOnboardingRazorpayScript();

    scripts()[0].dispatchEvent(new Event("load"));

    expect(await pending).toBeNull();
    expect(scripts()).toHaveLength(0);
  });

  it("cleans up failed owned scripts", async () => {
    const pending = loadOnboardingRazorpayScript();

    scripts()[0].dispatchEvent(new Event("error"));

    expect(await pending).toBeNull();
    expect(scripts()).toHaveLength(0);
  });

  it("times out after fifteen seconds", async () => {
    const pending = loadOnboardingRazorpayScript();

    await vi.advanceTimersByTimeAsync(15000);

    expect(await pending).toBeNull();
    expect(scripts()).toHaveLength(0);
  });

  it("waits for an existing script to load", async () => {
    const existing = document.createElement("script");
    existing.src = URL;
    document.head.appendChild(existing);

    const pending = loadOnboardingRazorpayScript();

    expect(scripts()).toHaveLength(1);

    browser.Razorpay = MockRazorpay;

    existing.dispatchEvent(new Event("load"));

    expect(await pending).toBe(MockRazorpay);
  });

  it("preserves scripts owned by other modules", async () => {
    const existing = document.createElement("script");
    existing.src = URL;
    document.head.appendChild(existing);

    const pending = loadOnboardingRazorpayScript();

    existing.dispatchEvent(new Event("error"));

    expect(await pending).toBeNull();
    expect(existing.isConnected).toBe(true);
  });

  it("allows another load after failure", async () => {
    const first = loadOnboardingRazorpayScript();

    scripts()[0].dispatchEvent(new Event("error"));

    expect(await first).toBeNull();

    const second = loadOnboardingRazorpayScript();

    browser.Razorpay = MockRazorpay;

    scripts()[0].dispatchEvent(new Event("load"));

    expect(await second).toBe(MockRazorpay);
  });

  it("rejects a non-function global", async () => {
    browser.Razorpay = {};

    const pending = loadOnboardingRazorpayScript();

    scripts()[0].dispatchEvent(new Event("load"));

    expect(await pending).toBeNull();
  });
});