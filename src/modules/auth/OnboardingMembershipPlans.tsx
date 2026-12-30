import { useEffect, useState } from "react";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getOnboardingMembershipPlans } from "@/services/billingService";
import { onboardingPlansResponseSchema } from "@/lib/onboardingValidation";
import type { PharmacyType } from "@/types/database";
import type {
  OnboardingBillingCycle,
  OnboardingMembershipPlan,
  OnboardingMembershipSelection,
} from "@/types/onboarding";

interface Props {
  accountId: string;
  pharmacyType: PharmacyType;
  disabled?: boolean;
  onSelectionChange?: (selection: OnboardingMembershipSelection | null) => void;
}

function formatInr(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

export function OnboardingMembershipPlans({
  accountId,
  pharmacyType,
  onSelectionChange,
  disabled = false,
}: Props) {
  const [plans, setPlans] =
    useState<OnboardingMembershipPlan[]>([]);
  const [billingCycle, setBillingCycle] =
    useState<OnboardingBillingCycle>("monthly");
  const [selectedPlanId, setSelectedPlanId] =
    useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;

    setIsLoading(true);
    setError(null);
    setPlans([]);
    setSelectedPlanId(null);
    onSelectionChange?.(null);

    async function loadPlans() {
      try {
        const result =
          await getOnboardingMembershipPlans(pharmacyType, accountId);

        const parsed =
          onboardingPlansResponseSchema.safeParse(result);

        if (
          !parsed.success ||
          parsed.data.pharmacyType !== pharmacyType
        ) {
          throw new Error("Invalid membership response.");
        }

        if (!cancelled) {
          setPlans(parsed.data.plans);
        }
      } catch {
        if (!cancelled) {
          setError(
            "Membership plans could not be loaded. Please try again."
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void loadPlans();

    return () => {
      cancelled = true;
    };
  }, [accountId, pharmacyType, retry, onSelectionChange]);

  if (isLoading) {
    return (
      <div role="status" className="rounded-lg border p-6 text-center">
        <RefreshCw className="mx-auto mb-3 h-6 w-6 animate-spin text-teal-600" />
        <p>Loading membership plans...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="space-y-3 rounded-lg border p-5">
        <p className="text-sm text-red-600">{error}</p>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() => setRetry((value) => value + 1)}
        >
          Retry
        </Button>
      </div>
    );
  }

  if (plans.length === 0) {
    return (
      <div role="status" className="space-y-3 rounded-lg border p-5">
        <p>No compatible membership plans are currently available.</p>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() => setRetry((value) => value + 1)}
        >
          Refresh Plans
        </Button>
      </div>
    );
  }

  const selectedPlan = plans.find(
    (plan) => plan.id === selectedPlanId
  );

  return (
    <div className="space-y-5">
      <div
        role="group"
        aria-label="Billing cycle"
        className="flex justify-center gap-2"
      >
        {(["monthly", "annual"] as const).map((cycle) => (
          <Button
            key={cycle}
            type="button"
            variant={billingCycle === cycle ? "default" : "outline"}
            aria-pressed={billingCycle === cycle}
            disabled={disabled}
            onClick={() => {
              setBillingCycle(cycle);
              if (selectedPlan) {
                onSelectionChange?.({
                  planId: selectedPlan.id,
                  billingCycle: cycle,
                });
              }
            }}
          >
            {cycle === "monthly" ? "Monthly" : "Annual"}
          </Button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.map((plan) => {
          const selected = selectedPlanId === plan.id;
          const price =
            billingCycle === "monthly"
              ? plan.monthly_price_inr
              : plan.annual_price_inr;

          const annualSavings =
            plan.monthly_price_inr * 12 - plan.annual_price_inr;

          return (
            <div
              key={plan.id}
              className={`flex flex-col gap-4 rounded-xl border p-5 ${
                selected
                  ? "border-teal-600 bg-teal-50"
                  : "border-border"
              }`}
            >
              <div>
                <h3 className="text-lg font-semibold text-navy-900">
                  {plan.name}
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {plan.description}
                </p>
              </div>

              <div>
                <p className="text-2xl font-bold text-navy-900">
                  {formatInr(price)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {billingCycle === "monthly" ? "per month" : "per year"}
                </p>

                {billingCycle === "annual" && annualSavings > 0 && (
                  <p className="mt-2 text-sm font-medium text-teal-700">
                    Save {formatInr(annualSavings)} per year
                  </p>
                )}
              </div>

              <ul className="space-y-2 border-t pt-4 text-sm">
                <li>Websites: {plan.max_websites}</li>
                <li>Custom domains: {plan.max_custom_domains}</li>
                <li>Staff members: {plan.max_staff_members}</li>
                <li>Storage: {plan.max_storage_mb} MB</li>
                <li className="capitalize">
                  Support: {plan.support_level}
                </li>

                {plan.features.map((feature, index) => (
                  <li
                    key={`${feature}-${index}`}
                    className="flex items-start gap-2"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>

              <Button
                type="button"
                className="mt-auto w-full"
                variant={selected ? "default" : "outline"}
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => {
                  setSelectedPlanId(plan.id);
                  onSelectionChange?.({
                    planId: plan.id,
                    billingCycle,
                  });
                }}
              >
                {selected ? "Selected" : `Select ${plan.name}`}
              </Button>
            </div>
          );
        })}
      </div>

      {selectedPlan && (
        <div role="status" className="rounded-lg border p-4">
          <p className="font-medium">
            Selected membership: {selectedPlan.name}
          </p>
          <p className="mt-1 text-sm capitalize">
            Billing cycle: {billingCycle}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Final pricing, taxes and eligibility will be verified
            by the server before checkout.
          </p>
        </div>
      )}
    </div>
  );
}