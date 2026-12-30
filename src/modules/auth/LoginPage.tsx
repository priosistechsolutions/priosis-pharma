import React, { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { signInWithEmailPassword, signInWithGoogle } from "@/modules/auth/authService";
import { useAuth } from "@/hooks/useAuth";
import { getPostLoginPath } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function LoginPage() {
  const {
    isConfigured,
    isLoading,
    isAuthenticated,
    profile,
    memberships,
  } = useAuth();

  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const fragment = new URLSearchParams(location.hash.slice(1));

    const callbackError =
      query.get("error") ||
      query.get("error_code") ||
      fragment.get("error") ||
      fragment.get("error_code");

    if (!callbackError) return;

    setIsGoogleSubmitting(false);

    setErrorMessage(
      callbackError === "access_denied"
        ? "Sign-in was cancelled or denied. Please try again."
        : "Authentication could not be completed. Please try again."
    );

    for (const key of ["error", "error_code", "error_description"]) {
      query.delete(key);
      fragment.delete(key);
    }

    const search = query.toString();
    const hash = fragment.toString();

    navigate(
      {
        pathname: location.pathname,
        search: search ? `?${search}` : "",
        hash: hash ? `#${hash}` : "",
      },
      {
        replace: true,
        state: location.state,
      }
    );
  }, [
    location.pathname,
    location.search,
    location.hash,
    location.state,
    navigate,
  ]);

  // Redirect only after AuthContext has loaded the authenticated profile.
  useEffect(() => {
    if (isLoading || !isAuthenticated || !profile) return;

    const defaultPath = getPostLoginPath(profile, memberships);
    const requestedPath = (location.state as { from?: string } | null)?.from;

    const safeRequestedPath =
      typeof requestedPath === "string" &&
      /^\/portal(?:\/|$)/.test(requestedPath) &&
      !requestedPath.includes("\\") &&
      !requestedPath.split("/").some(
        (segment) => segment === "." || segment === ".."
      )
        ? requestedPath
        : null;

    const redirectTo =
      defaultPath === "/portal"
        ? safeRequestedPath || defaultPath
        : defaultPath;

    navigate(redirectTo, { replace: true });
  }, [
    isLoading,
    isAuthenticated,
    profile,
    memberships,
    location.state,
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
    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      await signInWithEmailPassword(email, password);
      toast.success("Signed in successfully.");
      // AuthContext will load the profile and trigger the correct redirect.
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Authentication failed.";
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Card className="shadow-md">
      <CardHeader className="space-y-2 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-navy-900 text-white">
          <LockKeyhole className="h-5 w-5 text-teal-400" />
        </div>
        <CardTitle className="text-xl text-navy-900">
          Sign in to PRIOSIS PHARMA
        </CardTitle>
        <CardDescription>
          Role-verified access for Master Administrators, Organization Admins, and Pharmacy Teams.
        </CardDescription>
      </CardHeader>

      <CardContent>
        {!isConfigured ? (
          <div className="mb-5 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Supabase credentials are not configured yet in{" "}
            <code className="font-mono">.env.local</code>.
            Add <code className="font-mono">VITE_SUPABASE_URL</code> and{" "}
            <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> to enable live sign-in.
          </div>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {errorMessage}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="login-email">Work Email</Label>
            <Input
              id="login-email"
              type="email"
              autoComplete="email"
              placeholder="admin@pharmacy.in"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="login-password">Password</Label>
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-teal-600 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={isSubmitting || isGoogleSubmitting || isLoading || isAuthenticated || !isConfigured}
          >
            {isSubmitting ? "Verifying session..." : "Sign In"}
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

        <div className="mt-5 text-center text-sm text-muted-foreground">
          New to PRIOSIS PHARMA?{" "}
          <Link
            to="/register"
            className="font-medium text-teal-600 hover:underline"
          >
            Create Account
          </Link>
        </div>

        <div className="mt-6 flex items-center justify-center gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
          <ShieldCheck className="h-4 w-4 text-teal-600" />
          <span>
            Authorization is strictly enforced via Supabase PostgreSQL RLS.
          </span>
        </div>
      </CardContent>
    </Card>
  );
}