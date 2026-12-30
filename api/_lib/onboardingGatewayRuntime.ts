import {
  isValidOnboardingGatewayConfiguration,
  type createOnboardingRazorpayGateway,
} from "./onboardingRazorpayGateway.js";

type Transport = Parameters<
  typeof createOnboardingRazorpayGateway
>[1];

type RuntimeInput = {
  enabled: unknown;
  environment: unknown;
  keyId: unknown;
  keySecret: unknown;
};

export function resolveOnboardingGatewayRuntime(
  input: RuntimeInput,
  transport: Transport
) {
  if (
    input.enabled !== "true" ||
    input.environment !== "development" ||
    typeof transport !== "function" ||
    typeof input.keyId !== "string" ||
    typeof input.keySecret !== "string"
  ) {
    return undefined;
  }

  const credentials = Object.freeze({
    keyId: input.keyId,
    keySecret: input.keySecret,
  });

  if (
    !isValidOnboardingGatewayConfiguration(
      credentials
    )
  ) {
    return undefined;
  }

  return Object.freeze({
    credentials,
    transport,
  });
}