import {
  OnboardingPaymentReconciliation,
} from "./OnboardingPaymentReconciliation";

import {
  onboardingPaymentRecoveryResponseSchema,
} from "@/lib/onboardingPaymentRecovery";

import { useEffect, useRef, useState } from "react";

import {
  getOnboardingPaymentRecovery,
} from "@/services/billingService";

import type {
  OnboardingPaymentRecoveryResponse,
} from "@/lib/onboardingPaymentRecovery";

type ReconciliationTransport = Parameters<
  typeof OnboardingPaymentReconciliation
>[0]["transport"];

type Props = {
  accountId: string;
  intentId: string;
  reconciliationTransport?: ReconciliationTransport;
};

type RecoveryState =
  | { kind: "loading" }
  | { kind: "error" }
  | {
      kind: "ready";
      result: OnboardingPaymentRecoveryResponse;
    };

const descriptions = {
  created:
    "A payment attempt has been reserved. Its gateway status requires review.",
  pending:
    "An existing payment attempt is pending. Do not initiate another payment.",
  failed:
    "The stored attempt is marked failed. Reconciliation is required before retrying.",
  captured:
    "A capture is recorded in the database. Gateway reconciliation and activation confirmation are separate.",
  refunded:
    "The stored payment status is refunded.",
  partially_refunded:
    "The stored payment status is partially refunded.",
} as const;

export function OnboardingPaymentRecovery(props: Props) {
  return (
    <RecoveryContent
      key={JSON.stringify([
        props.accountId,
        props.intentId,
      ])}
      {...props}
    />
  );
}

function RecoveryContent({
  accountId,
  intentId,
  reconciliationTransport = null,
}: Props) {
  const [state, setState] = useState<RecoveryState>({
    kind: "loading",
  });

  const [revision, setRevision] = useState(0);
  const refreshLock = useRef(true);

  useEffect(() => {
    let active = true;

    refreshLock.current = true;

    async function load() {
      try {
        const result =
          await getOnboardingPaymentRecovery(
            intentId,
            accountId
          );

        if (!active) return;

        const parsed =
          onboardingPaymentRecoveryResponseSchema.safeParse(
            result
          );

        if (
          !parsed.success ||
          parsed.data.intentId.toLowerCase() !==
            intentId.toLowerCase()
        ) {
          setState({ kind: "error" });
          return;
        }

        setState({
          kind: "ready",
          result: parsed.data,
        });
      } catch {
        if (active) {
          setState({ kind: "error" });
        }
      } finally {
        if (active) {
          refreshLock.current = false;
        }
      }
    }

    void load();

    return () => {
      active = false;
    };
  }, [accountId, intentId, revision]);

  function refresh() {
    if (refreshLock.current) return;

    refreshLock.current = true;

    setState({ kind: "loading" });
    setRevision(value => value + 1);
  }

  return (
    <section
      aria-label="Existing payment recovery"
      aria-busy={state.kind === "loading"}
      className="w-full min-w-0 rounded-xl border border-slate-200 bg-white p-4"
    >
      <h3 className="text-sm font-semibold text-slate-900">
        Existing Payment Recovery
      </h3>

      <div
        className="mt-2 space-y-2 text-sm text-slate-600"
        aria-live="polite"
      >
        {state.kind === "loading" && (
          <p role="status">
            Checking existing payment records...
          </p>
        )}

        {state.kind === "error" && (
          <p role="alert">
            Unable to check existing payment records.
            Refresh the status before continuing.
          </p>
        )}

        {state.kind === "ready" && (
          <>
            <p>
              Source: Stored database status
            </p>

            {state.result.attempt === null ? (
              <p>
                No existing payment attempt was found.
                This does not authorize a new payment.
              </p>
            ) : (
              <>
                <p className="font-medium text-slate-900">
                  Stored status:{" "}
                  {state.result.attempt.status.replace(
                    /_/g,
                    " "
                  )}
                </p>

                <p>
                  {descriptions[
                    state.result.attempt.status
                  ]}
                </p>
              </>
            )}
          </>
        )}

        <p>
          This status check does not initiate a payment
          or activate a pharmacy.
        </p>
      </div>

      <button
        type="button"
        disabled={state.kind === "loading"}
        onClick={refresh}
        className="mt-4 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
      >
        {state.kind === "loading"
          ? "Checking Payment Status..."
          : "Refresh Payment Status"}
      </button>

      {state.kind === "ready" &&
        state.result.attempt !== null &&
        (
          state.result.attempt.status === "pending" ||
          state.result.attempt.status === "failed" ||
          state.result.attempt.status === "captured"
        ) && (
          <div className="mt-4">
            <OnboardingPaymentReconciliation
              key={state.result.attempt.id}
              accountId={accountId}
              intentId={intentId}
              attemptId={state.result.attempt.id}
              transport={reconciliationTransport}
            />
          </div>
        )}
    </section>
  );
}
