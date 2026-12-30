import { describe, expect, it, vi } from "vitest";

import {
  resolveOnboardingGatewayRuntime,
} from "./onboardingGatewayRuntime";

const valid = {
  enabled: "true",
  environment: "development",
  keyId: "rzp_test_OfflineFixture123",
  keySecret: "offline-placeholder-only",
};

describe("Onboarding gateway runtime", () => {
  it("accepts explicit development test configuration", () => {
    const transport = vi.fn();

    const result = resolveOnboardingGatewayRuntime(
      valid,
      transport
    );

    expect(result).toBeDefined();
    expect(result?.transport).toBe(transport);
    expect(result?.credentials.keyId).toBe(valid.keyId);
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    null,
    false,
    true,
    "false",
    "TRUE",
    "1",
    "",
  ])("rejects invalid enablement %#", enabled => {
    const transport = vi.fn();

    expect(resolveOnboardingGatewayRuntime(
      { ...valid, enabled },
      transport
    )).toBeUndefined();

    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    "production",
    "preview",
    "test",
    "",
    undefined,
    null,
  ])("rejects non-development environment %#", environment => {
    expect(resolveOnboardingGatewayRuntime(
      { ...valid, environment },
      vi.fn()
    )).toBeUndefined();
  });

  it.each([
    "rzp_live_OfflineFixture123",
    "invalid",
    "rzp_test_",
    "",
    undefined,
    null,
  ])("rejects invalid gateway key %#", keyId => {
    expect(resolveOnboardingGatewayRuntime(
      { ...valid, keyId },
      vi.fn()
    )).toBeUndefined();
  });

  it.each([
    "",
    " ",
    " invalid",
    "invalid ",
    undefined,
    null,
    "a".repeat(1025),
  ])("rejects invalid secret %#", keySecret => {
    expect(resolveOnboardingGatewayRuntime(
      { ...valid, keySecret },
      vi.fn()
    )).toBeUndefined();
  });

  it("freezes the runtime and credentials", () => {
    const result = resolveOnboardingGatewayRuntime(
      valid,
      vi.fn()
    );

    expect(result).toBeDefined();
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result?.credentials)).toBe(true);
  });
});