import {
  OnboardingPaymentRecovery,
} from "./OnboardingPaymentRecovery";

import { OnboardingPaymentWorkspace } from "./OnboardingPaymentWorkspace";
import {
  resolveOnboardingPaymentRuntime,
} from "@/services/onboardingPaymentRuntime";
import { Link, Navigate } from "react-router-dom";
import { Building2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { canEnterOnboarding, getDefaultDashboardPath } from "@/lib/rbac";
import { DashboardLoadingSkeleton } from "@/components/common/States";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  createOnboardingIntent,
  expireOnboardingDraft,
  getOnboardingStatus,
} from "@/services/billingService";
import type {
  OnboardingIntentResponse,
  CustomerMembershipTracking as TrackingData,
} from "@/lib/onboardingIntentResponse";
import { CustomerMembershipTracking } from "./CustomerMembershipTracking";
import { PharmacyOnboardingForm } from "./PharmacyOnboardingForm";
import { OnboardingMembershipPlans } from "./OnboardingMembershipPlans";
import type { PharmacyOnboardingDetails } from "@/lib/validation";
import type { OnboardingMembershipSelection } from "@/types/onboarding";

const ONBOARDING_STATUS_LABELS: Record<
  OnboardingIntentResponse["intent"]["status"],
  string
> = {
  draft: "Request reserved",
  pending_payment: "Payment pending",
  payment_verified: "Payment verified",
  provisioning: "Workspace setup in progress",
  payment_failed: "Payment requires attention",
  provisioning_failed: "Workspace setup requires attention",
};

function formatIntentExpiry(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

interface OnboardingWorkspaceProps {
  accountId: string;
  accountEmail: string;
  ownerName: string;
}

function OnboardingWorkspace({
  accountId,
  accountEmail,
  ownerName,
}: OnboardingWorkspaceProps) {
  const [details, setDetails] =
    useState<PharmacyOnboardingDetails | undefined>(undefined);

  const [step, setStep] = useState<"details" | "plans">("details");

  const [membershipSelection, setMembershipSelection] =
    useState<OnboardingMembershipSelection | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] =
    useState<string | null>(null);

  const [intentResponse, setIntentResponse] =
    useState<OnboardingIntentResponse | null>(null);

  const mountedRef = useRef(false);
  const submissionLock = useRef(false);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);
  const intentSaved = useRef(false);

  const submissionSnapshot = useRef<
    Parameters<typeof createOnboardingIntent>[0] | null
  >(null);

  const handleMembershipSelection = useCallback(
    (selection: OnboardingMembershipSelection | null) => {
      if (
        submissionLock.current ||
        intentSaved.current ||
        submissionSnapshot.current
      ) {
        return;
      }

      setSubmissionError(null);
      setMembershipSelection(selection);
    },
    []
  );

  const selectionLocked =
    isSubmitting ||
    intentResponse !== null ||
    submissionError !== null;

  async function handleCreateIntent() {
    if (
      !mountedRef.current ||
      submissionLock.current ||
      intentSaved.current ||
      intentResponse ||
      !details ||
      !membershipSelection
    ) {
      return;
    }

    submissionLock.current = true;
    setIsSubmitting(true);
    setSubmissionError(null);

    try {
      if (!submissionSnapshot.current) {
        submissionSnapshot.current = {
          pharmacyDetails: { ...details },
          planId: membershipSelection.planId,
          billingCycle: membershipSelection.billingCycle,
        };
      }

      const result = await createOnboardingIntent(
        submissionSnapshot.current,
        accountId
      );

      if (!mountedRef.current) {
        return;
      }

      intentSaved.current = true;
      setIntentResponse(result);
    } catch {
      if (!mountedRef.current) {
        return;
      }

      setSubmissionError(
        "Your request status could not be confirmed. Retry the same request to recover its status. If the problem continues, contact support."
      );
    } finally {
      submissionLock.current = false;

      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  }

  return (
    <Card className="shadow-md">
      <CardHeader className="space-y-3 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-navy-900 text-white">
          <Building2 className="h-6 w-6 text-teal-400" />
        </div>

        <CardTitle className="text-xl text-navy-900">
          Welcome to PRIOSIS PHARMA
        </CardTitle>

        <CardDescription>
          Set up your pharmacy workspace.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        <div className="rounded-lg border border-border p-4">
          <p className="text-sm font-medium text-navy-900">
            Account
          </p>
          <p className="mt-1 break-all text-sm text-muted-foreground">
            {accountEmail}
          </p>
        </div>

        <nav aria-label="Onboarding progress">
          <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {["Account", "Pharmacy Details", "Membership", "Payment"].map(
              (label, index) => {
                const current = step === "details" ? 1 : 2;
                const active = index === current;
                const complete = index < current;

                return (
                  <li
                    key={label}
                    aria-current={active ? "step" : undefined}
                    className={`rounded-lg border p-3 text-center text-xs font-medium ${
                      active
                        ? "border-teal-600 bg-teal-50 text-teal-700"
                        : complete
                          ? "border-teal-200 text-teal-700"
                          : "border-border text-muted-foreground"
                    }`}
                  >
                    {complete ? "Completed" : `Step ${index + 1}`}
                    <span className="mt-1 block">{label}</span>
                  </li>
                );
              }
            )}
          </ol>
        </nav>

        {step === "details" ? (
          <PharmacyOnboardingForm
            accountEmail={accountEmail}
            ownerName={ownerName}
            initialDetails={details}
            onContinue={(validatedDetails) => {
              setMembershipSelection(null);
              setDetails(validatedDetails);
              setStep("plans");
            }}
          />
        ) : (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-navy-900">
                Select your membership plan
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Choose a compatible plan for your pharmacy.
              </p>
            </div>

            <div className="space-y-2 rounded-lg border border-border p-4">
              <p className="font-semibold">{details?.pharmacy_name}</p>
              <p className="text-sm capitalize text-muted-foreground">
                {details?.pharmacy_type} Pharmacy
              </p>
              <p className="text-sm text-muted-foreground">
                Preferred slug: {details?.slug}
              </p>
              <p className="text-xs text-muted-foreground">
                Details validated locally. Availability is not yet verified.
              </p>
            </div>

            {details && (
              <OnboardingMembershipPlans
                key={details.pharmacy_type}
                accountId={accountId}
                pharmacyType={details.pharmacy_type}
                disabled={selectionLocked}
                onSelectionChange={handleMembershipSelection}
              />
            )}

            {submissionError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
              >
                {submissionError}
              </div>
            )}

            {intentResponse && (
              <div
                role="status"
                className="space-y-2 rounded-lg border border-teal-200 bg-teal-50 p-4"
              >
                <p className="font-semibold text-teal-800">
                  {intentResponse.created
                    ? "Onboarding request created."
                    : "Existing onboarding request recovered."}
                </p>

                <p className="break-all text-xs text-muted-foreground">
                  Request ID: {intentResponse.intent.id}
                </p>

                <div className="space-y-2 border-t border-teal-200 pt-3">
                  <p className="text-sm font-medium text-navy-900">
                    Status: {ONBOARDING_STATUS_LABELS[intentResponse.intent.status]}
                  </p>

                  <p className="text-sm text-muted-foreground">
                    Reservation expiry:{" "}
                    {formatIntentExpiry(intentResponse.intent.expiresAt)}
                    {" "}IST
                  </p>



                  {intentResponse.intent.status !== "draft" && (
                    <p className="text-sm text-muted-foreground">
                      Your existing request requires server-side
                      status verification before continuing.
                    </p>
                  )}

                  <p className="text-sm text-muted-foreground">
                    Payment is not enabled in this onboarding screen.
                    Request creation alone does not activate a pharmacy.
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
              <Button
                type="button"
                variant="outline"
                disabled={selectionLocked}
                onClick={() => {
                  setMembershipSelection(null);
                  setSubmissionError(null);
                  setStep("details");
                }}
              >
                Edit Pharmacy Details
              </Button>

              <Button
                type="button"
                disabled={
                  !details ||
                  !membershipSelection ||
                  isSubmitting ||
                  intentResponse !== null
                }
                aria-busy={isSubmitting}
                onClick={handleCreateIntent}
              >
                {isSubmitting
                  ? "Creating Request..."
                  : intentResponse
                    ? "Request Saved"
                    : submissionError
                      ? "Retry Onboarding Request"
                      : "Create Onboarding Request"}
              </Button>
            </div>

            <div className="w-full min-w-0 space-y-4">
              {intentResponse &&
                intentResponse.intent.status !== "draft" && (
                  <OnboardingPaymentRecovery
                    accountId={accountId}
                    intentId={intentResponse.intent.id}
                    reconciliationTransport={
                      resolveOnboardingPaymentRuntime(
                        import.meta.env.VITE_ONBOARDING_PAYMENT_TEST_ENABLED,
                        import.meta.env.DEV
                      ).reconciliationTransport
                    }
                  />
                )}

              {intentResponse?.intent.status === "draft" ? (
                <OnboardingPaymentWorkspace
              {...resolveOnboardingPaymentRuntime(
                import.meta.env.VITE_ONBOARDING_PAYMENT_TEST_ENABLED,
                import.meta.env.DEV
              )}
                  accountId={accountId}
                  intentId={intentResponse.intent.id}
              pharmacyName={intentResponse.intent.pharmacyName}
                  planId={intentResponse.intent.planId}
                  billingCycle={intentResponse.intent.billingCycle}
                  expiresAt={intentResponse.intent.expiresAt}
                />
              ) : (
                <Button
                  type="button"
                  disabled
                  title={
                    membershipSelection
                      ? "Payment integration is not yet enabled."
                      : "Select a membership plan first."
                  }
                >
                  Continue to Payment
                </Button>
              )}
            </div>
          </div>
        )}

        <div className="border-t border-border pt-4 text-center">
          <Link
            to="/"
            className="text-sm font-medium text-teal-600 hover:underline"
          >
            Return to homepage
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

type OnboardingRecoveryState =
  | { kind: "loading" }
  | { kind: "empty" }
  | {
      kind: "recovered";
      intent: OnboardingIntentResponse["intent"];
      membershipEnquiry?: TrackingData | null;
    }
  | { kind: "error" };

function OnboardingRecoveryGate(
  props: OnboardingWorkspaceProps
) {
  const { accountId } = props;

  const [recovery, setRecovery] =
    useState<OnboardingRecoveryState>({
      kind: "loading",
    });

  const [retry, setRetry] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshLock = useRef(false);
  const hasRecoveredRequest = useRef(false);
  const pendingExpiryIntent = useRef<{
    accountId: string;
    intentId: string;
    verified: boolean;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;

    // Preserve the existing workspace during background refresh.

    async function recover() {
      try {
        let result = await getOnboardingStatus(accountId);

        if (cancelled) {
          return;
        }

        if (
          pendingExpiryIntent.current &&
          pendingExpiryIntent.current.accountId !== accountId
        ) {
          pendingExpiryIntent.current = null;
        }

        if (result.intent !== null) {
          hasRecoveredRequest.current = true;

          if (
            pendingExpiryIntent.current &&
            pendingExpiryIntent.current.intentId !== result.intent.id
          ) {
            pendingExpiryIntent.current = null;
          }

          if (
            result.intent.status === "draft" &&
            Date.parse(result.intent.expiresAt) <= Date.now()
          ) {
            pendingExpiryIntent.current ??= {
              accountId,
              intentId: result.intent.id,
              verified: false,
            };
          } else {
            pendingExpiryIntent.current = null;
          }
        }

        const pending = pendingExpiryIntent.current;

        if (pending) {
          if (!pending.verified) {
            const expiry = await expireOnboardingDraft(
              accountId,
              pending.intentId
            );

            if (cancelled) {
              return;
            }

            pending.verified = expiry.expired;

            if (!expiry.expired) {
              pendingExpiryIntent.current = null;
            }
          }

          result = await getOnboardingStatus(accountId);

          if (cancelled) {
            return;
          }

          if (result.intent === null && pending.verified) {
            hasRecoveredRequest.current = false;
          }

          pendingExpiryIntent.current = null;
        }

        if (result.intent === null) {
          setRecovery({
            kind: hasRecoveredRequest.current ? "error" : "empty",
          });
        } else {
          hasRecoveredRequest.current = true;
          setRecovery({
            kind: "recovered",
            intent: result.intent,
            membershipEnquiry: result.membershipEnquiry ?? null,
          });
        }
      } catch {
        if (!cancelled) {
          setRecovery({ kind: "error" });
        }
      } finally {
        if (!cancelled) {
          refreshLock.current = false;
          setIsRefreshing(false);
        }
      }
    }

    void recover();

    return () => {
      cancelled = true;
    };
  }, [accountId, retry]);

  if (recovery.kind === "empty") {
    return <OnboardingWorkspace {...props} />;
  }

  if (recovery.kind === "loading") {
    return (
      <div role="status" aria-busy="true">
        <p className="mb-4 text-center text-sm text-muted-foreground">
          Checking existing onboarding status...
        </p>
        <DashboardLoadingSkeleton />
      </div>
    );
  }

  if (recovery.kind === "error") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            Unable to verify onboarding status
          </CardTitle>
          <CardDescription>
            Your existing request must be checked before
            starting a new onboarding request.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <p role="alert" className="text-sm text-muted-foreground">
            Please retry. If the problem continues,
            contact support.
          </p>

          <Button
            type="button"
            onClick={() => {
              setRecovery({ kind: "loading" });
              setRetry((value) => value + 1);
            }}
          >
            Retry Status Check
          </Button>

          <div>
            <Link to="/" className="text-sm hover:underline">
              Return to homepage
            </Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  const { intent, membershipEnquiry } = recovery;

  const refreshMembershipStatus = () => {
    if (refreshLock.current) return;
    refreshLock.current = true;
    setIsRefreshing(true);
    setRetry((value) => value + 1);
  };



  return (
    <Card>
      <CardHeader>
        <CardTitle>Existing Onboarding Request</CardTitle>
        <CardDescription>
          Your saved onboarding request has been recovered.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        <div
          role="status"
          className="rounded-lg border border-border p-4"
        >
          <p className="text-sm text-muted-foreground">
            Current status
          </p>

          <p className="mt-1 font-semibold">
            {ONBOARDING_STATUS_LABELS[intent.status]}
          </p>
        </div>

        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">
              Request ID
            </dt>
            <dd className="break-all font-medium">
              {intent.id}
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">
              Pharmacy type
            </dt>
            <dd className="font-medium capitalize">
              {intent.pharmacyType}
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">
              Reserved slug
            </dt>
            <dd className="break-all font-medium">
              {intent.requestedSlug}
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">
              Billing cycle
            </dt>
            <dd className="font-medium capitalize">
              {intent.billingCycle}
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">
              Membership plan ID
            </dt>
            <dd className="break-all font-medium">
              {intent.planId}
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">
              Reservation expiry (IST)
            </dt>
            <dd className="font-medium">
              {formatIntentExpiry(intent.expiresAt)}
            </dd>
          </div>
        </dl>



        {intent.status !== "draft" && (
          <p className="text-sm text-muted-foreground">
            Your existing request requires server-side
            status verification before continuing.
          </p>
        )}

        <p className="text-sm text-muted-foreground">
          Payment is not enabled in this onboarding screen.
          Request creation alone does not activate a pharmacy.
        </p>

        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={isRefreshing}
            onClick={() => {
              if (refreshLock.current) {
                return;
              }

              refreshLock.current = true;
              setIsRefreshing(true);
              setRetry((value) => value + 1);
            }}
          >
            {isRefreshing ? "Refreshing Status..." : "Refresh Status"}
          </Button>
        </div>

        {isRefreshing && (
          <p role="status" aria-live="polite">
            Checking existing onboarding status...
          </p>
        )}

        <div
          className="w-full min-w-0"
          aria-busy={isRefreshing}
        >
          {membershipEnquiry ? (
            <CustomerMembershipTracking
              enquiry={membershipEnquiry}
              refreshing={isRefreshing}
              onRefresh={refreshMembershipStatus}
            />
          ) : intent.status === "draft" ? (
            <OnboardingPaymentWorkspace
              {...resolveOnboardingPaymentRuntime(
                import.meta.env.VITE_ONBOARDING_PAYMENT_TEST_ENABLED,
                import.meta.env.DEV
              )}
              accountId={accountId}
              intentId={intent.id}
              pharmacyName={intent.pharmacyName}
              planId={intent.planId}
              billingCycle={intent.billingCycle}
              expiresAt={intent.expiresAt}
            />
          ) : (
            <div className="w-full min-w-0 space-y-4">
              <OnboardingPaymentRecovery
                accountId={accountId}
                intentId={intent.id}
                reconciliationTransport={
                  resolveOnboardingPaymentRuntime(
                    import.meta.env.VITE_ONBOARDING_PAYMENT_TEST_ENABLED,
                    import.meta.env.DEV
                  ).reconciliationTransport
                }
              />

              <Button type="button" disabled>
                Continue to Payment
              </Button>
            </div>
          )}
        </div>

        <div className="border-t border-border pt-4">
          <Link to="/" className="text-sm hover:underline">
            Return to homepage
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

export function OnboardingPage() {
  const {
    isLoading,
    isAuthenticated,
    userId,
    profile,
    memberships,
  } = useAuth();

  if (isLoading) {
    return <DashboardLoadingSkeleton />;
  }

  if (!isAuthenticated || !profile) {
    return <Navigate to="/login" replace />;
  }

  if (!userId || userId !== profile.id) {
    return <Navigate to="/unauthorized" replace />;
  }

  if (!profile.is_active) {
    return <Navigate to="/unauthorized" replace />;
  }

  const canStartOnboarding = canEnterOnboarding(profile, memberships);

  if (!canStartOnboarding) {
    return (
      <Navigate
        to={getDefaultDashboardPath(profile, memberships)}
        replace
      />
    );
  }

  return (
    <OnboardingRecoveryGate
      key={profile.id}
      accountId={profile.id}
      accountEmail={profile.email ?? ""}
      ownerName={profile.full_name ?? ""}
    />
  );
}
