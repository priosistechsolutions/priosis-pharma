import type {
  useOnboardingPaymentWorkspace,
} from "@/hooks/useOnboardingPaymentWorkspace";

type Workspace = ReturnType<
  typeof useOnboardingPaymentWorkspace
>;

type Props = {
  state: Workspace["state"];
  checkoutEnabled: boolean;
};

export function OnboardingPaymentStatus({
  state,
  checkoutEnabled,
}: Props) {
  let heading: string;
  let description: string;

  switch (state) {
    case "idle":
      heading = checkoutEnabled
        ? "Ready for checkout"
        : "Checkout unavailable";

      description = checkoutEnabled
        ? "Confirm the membership price before continuing."
        : "Payment cannot be initiated at this time.";
      break;

    case "creating_checkout":
      heading = "Preparing checkout";
      description =
        "Please wait. Do not initiate another checkout.";
      break;

    case "awaiting_payment":
      heading = "Payment pending";
      description =
        "A checkout request exists. Do not create another request.";
      break;

    case "verifying_payment":
      heading = "Verifying payment";
      description =
        "Payment verification is in progress.";
      break;

    case "payment_recorded":
      heading = "Payment recorded";
      description =
        "Payment verification is complete. Pharmacy activation requires separate confirmation.";
      break;

    case "reconciliation_required":
      heading = "Payment status requires review";
      description =
        "Check the existing payment status before attempting another checkout.";
      break;

    case "disposed":
    case "unavailable":
    default:
      heading = "Payment unavailable";
      description =
        "Payment cannot be initiated in the current session.";
      break;
  }

  const requiresReview =
    state === "reconciliation_required";

  return (
    <section
      aria-label="Membership payment status"
      className="w-full min-w-0 rounded-xl border border-slate-200 bg-white p-4"
    >
      <div
        role={requiresReview ? "alert" : "status"}
        aria-live={requiresReview ? "assertive" : "polite"}
      >
        <h3 className="text-sm font-semibold text-slate-900">
          {heading}
        </h3>

        <p className="mt-2 text-sm text-slate-600">
          {description}
        </p>
      </div>
    </section>
  );
}
