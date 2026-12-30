import { beforeEach, describe, expect, it, vi } from "vitest";
import { clientAuthRateLimiter } from "@/lib/rateLimit";
import { signUpWithEmailPassword, signInWithGoogle } from "./authService";

const { signUpMock, signInWithOAuthMock } = vi.hoisted(() => ({
  signUpMock: vi.fn(),
  signInWithOAuthMock: vi.fn(),
}));

vi.mock("@/services/supabaseClient", () => ({
  requireSupabaseClient: () => ({
    auth: { signUp: signUpMock, signInWithOAuth: signInWithOAuthMock },
  }),
  getSupabaseClient: vi.fn(),
}));

vi.mock("@/services/auditService", () => ({
  logAuditEvent: vi.fn(),
}));

describe("Customer registration service", () => {
  const email = "customer@example.com";
  const password = "SecurePass123";

  const register = () =>
    signUpWithEmailPassword(
      "Priosis Customer",
      email,
      password,
      password
    );

  beforeEach(() => {
    vi.resetAllMocks();
    clientAuthRateLimiter.reset(`register:${email}`);

    signUpMock.mockResolvedValue({
      data: {
        user: { id: "test-user-id", email },
        session: null,
      },
      error: null,
    });
  });

  it("registers a customer with safe metadata only", async () => {
    await register();

    expect(signUpMock).toHaveBeenCalledWith({
      email,
      password,
      options: {
        data: { full_name: "Priosis Customer" },
        emailRedirectTo: `${window.location.origin}/onboarding`,
      },
    });
  });

  it("reports when email confirmation is required", async () => {
    await expect(register()).resolves.toEqual({
      userId: "test-user-id",
      email,
      needsEmailConfirmation: true,
    });
  });

  it("handles an immediately available session", async () => {
    signUpMock.mockResolvedValue({
      data: {
        user: { id: "test-user-id", email },
        session: { access_token: "mock-token" },
      },
      error: null,
    });

    await expect(register()).resolves.toMatchObject({
      needsEmailConfirmation: false,
    });
  });

  it("rejects invalid registration before contacting Supabase", async () => {
    await expect(
      signUpWithEmailPassword("A", email, "weak", "weak")
    ).rejects.toThrow();

    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("rejects mismatched passwords", async () => {
    await expect(
      signUpWithEmailPassword(
        "Priosis Customer",
        email,
        password,
        "DifferentPass123"
      )
    ).rejects.toThrow("Passwords do not match");

    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("enforces registration rate limits", async () => {
    for (let i = 0; i < 5; i++) {
      await register();
    }

    await expect(register()).rejects.toThrow(
      "Too many registration attempts"
    );

    expect(signUpMock).toHaveBeenCalledTimes(5);
  });

  it("handles Supabase registration errors", async () => {
    signUpMock.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "Registration unavailable" },
    });

    await expect(register()).rejects.toThrow(
      "Registration unavailable"
    );
  });

  it("rejects responses without a user", async () => {
    signUpMock.mockResolvedValue({
      data: { user: null, session: null },
      error: null,
    });

    await expect(register()).rejects.toThrow(
      "Registration could not be completed"
    );
  });
});

describe("Google authentication service", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clientAuthRateLimiter.reset("login:google");

    signInWithOAuthMock.mockResolvedValue({
      data: {
        provider: "google",
        url: "https://example.com/mock-oauth",
      },
      error: null,
    });
  });

  it("starts Google OAuth with the expected provider and callback", async () => {
    await signInWithGoogle();

    expect(signInWithOAuthMock).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/login`,
        queryParams: {
          prompt: "select_account",
        },
      },
    });
  });

  it("completes OAuth initiation successfully", async () => {
    await expect(signInWithGoogle()).resolves.toBeUndefined();
    expect(signInWithOAuthMock).toHaveBeenCalledTimes(1);
  });

  it("enforces Google sign-in rate limits", async () => {
    for (let i = 0; i < 5; i++) {
      await signInWithGoogle();
    }

    await expect(signInWithGoogle()).rejects.toThrow(
      "Too many Google sign-in attempts"
    );

    expect(signInWithOAuthMock).toHaveBeenCalledTimes(5);
  });

  it("handles Supabase OAuth errors", async () => {
    signInWithOAuthMock.mockResolvedValue({
      data: null,
      error: { message: "Google provider unavailable" },
    });

    await expect(signInWithGoogle()).rejects.toThrow(
      "Google provider unavailable"
    );
  });

  it("provides a fallback error message", async () => {
    signInWithOAuthMock.mockResolvedValue({
      data: null,
      error: { message: "" },
    });

    await expect(signInWithGoogle()).rejects.toThrow(
      "Google sign-in could not be started"
    );
  });
});
