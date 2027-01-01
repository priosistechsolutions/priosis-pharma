import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { UserPlus, MailCheck } from "lucide-react";
import { signUpWithEmailPassword, signInWithGoogle } from "@/modules/auth/authService";
import { recordLegalConsent } from "@/services/legalService";
import { useAuth } from "@/hooks/useAuth";
import { getPostLoginPath } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function RegisterPage() {
  const {
    isConfigured,
    isLoading,
    isAuthenticated,
    profile,
    memberships,
  } = useAuth();

  const navigate = useNavigate();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [acceptedTermsAndPrivacy, setAcceptedTermsAndPrivacy] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isLoading || !isAuthenticated || !profile) return;

    navigate(getPostLoginPath(profile, memberships), { replace: true });
  }, [
    isLoading,
    isAuthenticated,
    profile,
    memberships,
    navigate,
  ]);

  const handleGoogleSignIn = async () => {
    if (
      isSubmitting ||
      isGoogleSubmitting ||
      isLoading ||
      isAuthenticated ||
      !isConfigured
    ) {
      return;
    }

    setErrorMessage(null);
    setIsGoogleSubmitting(true);

    try {
      await signInWithGoogle();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Google sign-in could not be started."
      );
      setIsGoogleSubmitting(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (isSubmitting || isGoogleSubmitting || isLoading || isAuthenticated || !isConfigured) {
      return;
    }

    if (!acceptedTermsAndPrivacy) {
      setErrorMessage(
        "Please review and accept the Terms & Conditions and Privacy Policy before creating an account."
      );
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const result = await signUpWithEmailPassword(
        fullName,
        email,
        password,
        confirmPassword,
        {
          legalConsentAccepted: acceptedTermsAndPrivacy,
          marketingOptIn,
        }
      );

      setPassword("");
      setConfirmPassword("");

      if (!result.needsEmailConfirmation) {
        await recordLegalConsent({
          consentKind: "signup_terms_privacy",
          sourceFlow: "email_registration",
          marketingOptIn,
        }).catch(() => {
          // Recorded during onboarding if session is deferred pending email confirmation
        });
      }

      if (result.needsEmailConfirmation) {
        setVerificationPending(true);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Registration could not be completed."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (verificationPending) {
    return (
      <Card className="shadow-md">
        <CardHeader className="space-y-2 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-teal-50">
            <MailCheck className="h-6 w-6 text-teal-600" />
          </div>
          <CardTitle className="text-xl text-navy-900">
            Check your email
          </CardTitle>
          <CardDescription>
            If registration is available for this email,
            you will receive instructions to verify your account.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-center">
          <p className="mb-4 text-sm text-muted-foreground">
            Check your inbox and spam folder before continuing.
          </p>
          <Link
            to="/login"
            className="text-sm font-medium text-teal-600 hover:underline"
          >
            Return to sign in
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="shadow-md">
      <CardHeader className="space-y-2 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-navy-900 text-white">
          <UserPlus className="h-5 w-5 text-teal-400" />
        </div>
        <CardTitle className="text-xl text-navy-900">
          Create your PRIOSIS PHARMA account
        </CardTitle>
        <CardDescription>
          Register to begin setting up your pharmacy workspace.
        </CardDescription>
      </CardHeader>

      <CardContent>
        {!isConfigured && (
          <div role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Registration is currently unavailable.
          </div>
        )}

        {errorMessage && (
          <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {errorMessage}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="register-name">Full Name</Label>
            <Input
              id="register-name"
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              minLength={2}
              maxLength={120}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="register-email">Email Address</Label>
            <Input
              id="register-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="register-password">Password</Label>
            <Input
              id="register-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={10}
              required
            />
            <p className="text-xs text-muted-foreground">
              Use at least 10 characters, including uppercase,
              lowercase and a number.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="register-confirm-password">
              Confirm Password
            </Label>
            <Input
              id="register-confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3 text-xs">
            <label htmlFor="register-legal-consent" className="flex items-start gap-2.5 cursor-pointer">
              <input
                id="register-legal-consent"
                type="checkbox"
                checked={acceptedTermsAndPrivacy}
                onChange={(e) => setAcceptedTermsAndPrivacy(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-border accent-teal-600"
              />
              <span className="leading-relaxed text-muted-foreground">
                I have read and accept the{" "}
                <Link
                  to="/terms-and-conditions"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-teal-600 hover:underline"
                >
                  Terms &amp; Conditions
                </Link>{" "}
                and{" "}
                <Link
                  to="/privacy-policy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-teal-600 hover:underline"
                >
                  Privacy Policy
                </Link>
                . (Required)
              </span>
            </label>

            <label htmlFor="register-marketing-consent" className="flex items-start gap-2.5 cursor-pointer">
              <input
                id="register-marketing-consent"
                type="checkbox"
                checked={marketingOptIn}
                onChange={(e) => setMarketingOptIn(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-border accent-teal-600"
              />
              <span className="leading-relaxed text-muted-foreground">
                Send me optional PRIOSIS PHARMA product release notes and compliance update alerts. (Optional)
              </span>
            </label>
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={
              isSubmitting ||
              isGoogleSubmitting ||
              isLoading ||
              isAuthenticated ||
              !isConfigured
            }
          >
            {isSubmitting ? "Creating account..." : "Create Account"}
          </Button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-border" />
          <span className="text-xs text-muted-foreground">OR</span>
          <div className="h-px flex-1 bg-border" />
        </div>

        <Button
          type="button"
          variant="outline"
          className="w-full gap-3"
          onClick={() => void handleGoogleSignIn()}
          disabled={
            isSubmitting ||
            isGoogleSubmitting ||
            isLoading ||
            isAuthenticated ||
            !isConfigured
          }
          aria-busy={isGoogleSubmitting}
        >
          <span className="text-lg font-bold text-blue-600" aria-hidden="true">
            G
          </span>
          {isGoogleSubmitting
            ? "Connecting to Google..."
            : "Continue with Google"}
        </Button>

        <p className="mt-2.5 text-center text-[11px] text-muted-foreground">
          Google sign-in users confirm our{" "}
          <Link to="/terms-and-conditions" className="text-teal-600 hover:underline">
            Terms &amp; Conditions
          </Link>{" "}
          and{" "}
          <Link to="/privacy-policy" className="text-teal-600 hover:underline">
            Privacy Policy
          </Link>{" "}
          during workspace setup.
        </p>

        <div className="mt-6 border-t border-border pt-4 text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link
            to="/login"
            className="font-medium text-teal-600 hover:underline"
          >
            Sign in
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}