import {
  useOnboardingPaymentReconciliation,
} from "@/hooks/useOnboardingPaymentReconciliation";

type Context = Parameters<
  typeof useOnboardingPaymentReconciliation
>[0];

type Transport = Parameters<
  typeof useOnboardingPaymentReconciliation
>[1];

type Props = Context & {
  transport?: Transport;
};

export function OnboardingPaymentReconciliation({
  accountId,
  intentId,
  attemptId,
  transport = null,
}: Props) {
  const workflow =
    useOnboardingPaymentReconciliation(
      {
        accountId,
        intentId,
        attemptId,
      },
      transport
    );

  const { state } = workflow;

  let message: string;

  switch (state.kind) {
    case "unavailable":
      message =
        "Payment reconciliation is currently unavailable.";
      break;

    case "idle":
      message =
        "Check whether an existing payment has been confirmed.";
      break;

    case "reconciling":
      message =
        "Checking existing payment confirmation.";
      break;

    case "error":
      message =
        "Payment confirmation could not be verified. Refresh your payment status before continuing.";
      break;

    case "ready":
      message =
        state.result.outcome === "capture_not_confirmed"
          ? "Payment capture has not been confirmed. This does not authorize another payment."
          : "Payment confirmation has been recorded. Pharmacy activation is a separate process.";
      break;
  }

  return (
    <section
      aria-label="Payment reconciliation"
      aria-busy={state.kind === "reconciling"}
      className="space-y-3 rounded-lg border border-slate-200 p-4"
    >
      <h3 className="text-sm font-semibold">
        Existing Payment Confirmation
      </h3>

      <p
        role={state.kind === "error" ? "alert" : "status"}
        aria-live={
          state.kind === "error"
            ? "assertive"
            : "polite"
        }
        className="text-sm text-slate-600"
      >
        {message}
      </p>

      <button
        type="button"
        disabled={!workflow.reconciliationEnabled}
        onClick={() => {
          void workflow.reconcile();
        }}
        className="rounded-md border px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
      >
        {state.kind === "reconciling"
          ? "Checking Payment..."
          : "Check Payment Confirmation"}
      </button>

      <p className="text-xs text-slate-500">
        This check does not initiate a new payment
        or activate a pharmacy.
      </p>
    </section>
  );
}
