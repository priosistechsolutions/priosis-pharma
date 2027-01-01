import { useContext } from "react";
import { AuthContext } from "@/modules/auth/auth-context";
import { assertBillingSessionCurrent } from "@/lib/billingSessionAuthorization";

import { OnboardingMembershipEnquirySubmit } from "./OnboardingMembershipEnquirySubmit";
import { OnboardingMembershipEnquiry } from "./OnboardingMembershipEnquiry";
import { useEffect, useRef, useState } from "react";
import { getOnboardingQuote, createMembershipEnquiry } from "@/services/billingService";
import {
  onboardingPriceConsentSchema,
  type OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

type Quote = Awaited<ReturnType<typeof getOnboardingQuote>>;

type Props = {
  intentId: string;
  accountId: string;
  planId: string;
  billingCycle: "monthly" | "annual";
  expiresAt: string;
  pharmacyName?: string;
  checkoutEnabled?: boolean;
  checkoutBusy?: boolean;
  onContinueToPayment?: (
    consent: OnboardingPriceConsent
  ) => void | Promise<boolean>;
};

type QuoteState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; quote: Quote };

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function OnboardingPriceConfirmation(props: Props) {
  const key = JSON.stringify([
    props.accountId,
    props.intentId,
    props.planId,
    props.billingCycle,
    props.expiresAt,
  ]);

  return <ReservationExpiryGuard key={key} {...props} />;
}

function ReservationExpiryGuard(props: Props) {
  const deadline = Date.parse(props.expiresAt);

  const [expired, setExpired] = useState(
    () => !Number.isFinite(deadline) || Date.now() >= deadline
  );

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    function checkExpiry() {
      if (timer !== undefined) clearTimeout(timer);

      const remaining = deadline - Date.now();

      if (!Number.isFinite(remaining) || remaining <= 0) {
        setExpired(true);
        return;
      }

      timer = setTimeout(
        checkExpiry,
        Math.min(remaining, 2147483647)
      );
    }

    checkExpiry();

    window.addEventListener("focus", checkExpiry);
    document.addEventListener("visibilitychange", checkExpiry);

    return () => {
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener("focus", checkExpiry);
      document.removeEventListener("visibilitychange", checkExpiry);
    };
  }, [deadline]);

  if (expired || !Number.isFinite(deadline) || Date.now() >= deadline) {
    return (
      <section className="rounded-xl border border-amber-200 p-5">
        <p role="alert" className="text-sm text-amber-800">
          This reservation has expired or is invalid.
          Refresh your onboarding status for server-side
          reconciliation before continuing.
        </p>

        <button
          type="button"
          disabled
          className="mt-4 w-full cursor-not-allowed rounded-lg bg-slate-200 px-4 py-3 text-slate-500"
        >
          Continue to Payment
        </button>
      </section>
    );
  }

  return <PriceConfirmationContent {...props} />;
}

function PriceConfirmationContent({
  intentId,
  accountId,
  planId,
  billingCycle,
  expiresAt,
  pharmacyName,
  checkoutEnabled = false,
  checkoutBusy = false,
  onContinueToPayment,
}: Props) {
  const [checkoutError, setCheckoutError] =
    useState(false);

  const checkoutLock = useRef(false);

  const enquiryLock = useRef(false);

  const auth = useContext(AuthContext);

  const enquirySessionIdentity =
    auth?.isAuthenticated === true &&
    auth.userId === accountId &&
    auth.paymentReady === true
      ? auth.capturePaymentSession?.(accountId)?.sessionId ?? null
      : null;

  const enquirySessionReady =
    auth?.isAuthenticated === true &&
    auth.userId === accountId &&
    auth.paymentReady === true &&
    typeof auth.capturePaymentSession === "function" &&
    enquirySessionIdentity !== null;

  const [enquiryBusy, setEnquiryBusy] =
    useState(false);

  const [localCheckoutBusy, setLocalCheckoutBusy] =
    useState(false);

  const paymentBusy =
    checkoutBusy || localCheckoutBusy || enquiryBusy;
  const [state, setState] = useState<QuoteState>({
    status: "loading",
  });

  const [retry, setRetry] = useState(0);
  const [consent, setConsent] =
    useState<OnboardingPriceConsent | null>(null);

  useEffect(() => {
    let active = true;

    setConsent(null);

    setState({ status: "loading" });

    async function loadQuote() {
      const deadline = Date.parse(expiresAt);

      if (!Number.isFinite(deadline) || Date.now() >= deadline) {
        setState({ status: "error" });
        return;
      }

      try {
        const quote = await getOnboardingQuote(
          intentId,
          accountId
        );

        if (!active) return;

        if (Date.now() >= deadline) {
          setState({ status: "error" });
          return;
        }

        if (
          quote.intentId.toLowerCase() !== intentId.toLowerCase() ||
          quote.pricing.planId.toLowerCase() !== planId.toLowerCase() ||
          quote.pricing.billingCycle !== billingCycle
        ) {
          setState({ status: "error" });
          return;
        }

        setState({
          status: "ready",
          quote,
        });
      } catch {
        if (active) {
          setState({ status: "error" });
        }
      }
    }

    void loadQuote();

    return () => {
      active = false;
    };
  }, [intentId, accountId, planId, billingCycle, expiresAt, retry]);

  if (state.status === "loading") {
    return (
      <section
        aria-busy="true"
        className="rounded-xl border p-5"
      >
        <h2 className="font-semibold">
          Membership price confirmation
        </h2>
        <p role="status" className="mt-2 text-sm text-slate-600">
          Verifying membership pricing...
        </p>
        <button
          type="button"
          disabled
          className="mt-4 w-full cursor-not-allowed rounded-lg bg-slate-200 px-4 py-3 text-slate-500"
        >
          Continue to Payment
        </button>
      </section>
    );
  }

  if (state.status === "error") {
    return (
      <section className="rounded-xl border border-red-200 p-5">
        <h2 className="font-semibold">
          Membership price confirmation
        </h2>

        <p role="alert" className="mt-2 text-sm text-red-700">
          Unable to verify membership pricing.
          Please refresh the quote before continuing.
        </p>

        <button
          type="button"
          className="mt-4 rounded-lg border px-4 py-2 text-sm font-medium"
          onClick={() => {
            setState({ status: "loading" });
            setRetry(value => value + 1);
          }}
        >
          Retry pricing
        </button>
        <button
          type="button"
          disabled
          className="mt-4 w-full cursor-not-allowed rounded-lg bg-slate-200 px-4 py-3 text-slate-500"
        >
          Continue to Payment
        </button>
      </section>
    );
  }

  const { pricing } = state.quote;

  const accepted = consent !== null &&
    consent.intentId === state.quote.intentId &&
    consent.planId === pricing.planId &&
    consent.billingCycle === pricing.billingCycle &&
    consent.currency === pricing.currency &&
    consent.acceptedAmountInPaise === pricing.amountInPaise;

  const canContinue =
    accepted &&
    checkoutEnabled === true &&
    paymentBusy === false &&
    typeof onContinueToPayment === "function" &&
    Number.isFinite(Date.parse(expiresAt)) &&
    Date.now() < Date.parse(expiresAt);

  const rows = [
    ["Membership price", pricing.subtotalAmount],
    ["Discount", pricing.discountAmount],
    ["Taxable amount", pricing.taxableAmount],
    [
      pricing.taxEnabled
        ? `Tax (${pricing.taxRatePercent}%)`
        : "Tax (not applicable)",
      pricing.taxAmount,
    ],
  ] as const;

  return (
    <section
      aria-label="Membership price confirmation"
      className="space-y-4 rounded-xl border bg-white p-5"
    >
      <div>
        <h2 className="text-lg font-semibold text-slate-900">
          Confirm your membership
        </h2>

        <p className="mt-1 text-sm text-slate-600">
          {pricing.planName} membership
          {" - "}
          {pricing.billingCycle === "monthly"
            ? "Monthly billing"
            : "Annual billing"}
        </p>
      </div>

      <dl className="space-y-3 text-sm">
        {rows.map(([label, amount]) => (
          <div
            key={label}
            className="flex items-center justify-between gap-4"
          >
            <dt className="text-slate-600">{label}</dt>
            <dd className="font-medium text-slate-900">
              {money.format(amount)}
            </dd>
          </div>
        ))}

        <div className="flex items-center justify-between gap-4 border-t pt-4">
          <dt className="font-semibold text-slate-900">
            Total payable
          </dt>
          <dd className="text-xl font-bold text-slate-900">
            {money.format(pricing.totalAmount)}
          </dd>
        </div>
      </dl>

      <p className="text-sm font-medium text-emerald-700">
        Server-verified pricing
      </p>

      <button
        type="button"
        disabled={paymentBusy}
        className="w-full rounded-lg border px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
        onClick={() => {
          if (checkoutLock.current || enquiryLock.current || paymentBusy) return;

          setCheckoutError(false);
          setConsent(null);
          setState({ status: "loading" });
          setRetry(value => value + 1);
        }}
      >
        Refresh Price
      </button>

      <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-4 text-sm">
        <input
          type="checkbox"
          className="mt-1 h-4 w-4 shrink-0 accent-teal-600"
          checked={accepted}
          disabled={paymentBusy}
          onChange={(event) => {
            if (checkoutLock.current || enquiryLock.current || paymentBusy) return;

            setCheckoutError(false);
            if (
              !event.target.checked ||
              !Number.isFinite(Date.parse(expiresAt)) ||
              Date.now() >= Date.parse(expiresAt)
            ) {
              setConsent(null);
              return;
            }

            const result = onboardingPriceConsentSchema.safeParse({
              intentId: state.quote.intentId,
              planId: pricing.planId,
              billingCycle: pricing.billingCycle,
              currency: pricing.currency,
              acceptedAmountInPaise: pricing.amountInPaise,
            });

            setConsent(result.success ? result.data : null);
          }}
        />

        <span>
          I confirm my selected membership and the
          total payable amount shown above.
        </span>
      </label>

      {accepted && (
        <p role="status" className="text-sm font-medium text-teal-700">
          Membership price confirmed.
          {!onContinueToPayment &&
            "No payment has been initiated."}
        </p>
      )}

      <button
        type="button"
        disabled={!canContinue}
        className={
          canContinue
            ? "w-full rounded-lg bg-teal-600 px-4 py-3 font-medium text-white hover:bg-teal-700"
            : "w-full cursor-not-allowed rounded-lg bg-slate-200 px-4 py-3 font-medium text-slate-500"
        }
        onClick={() => {
          const deadline = Date.parse(expiresAt);

          if (
            !canContinue ||
            !consent ||
            !onContinueToPayment ||
            !Number.isFinite(deadline) ||
            Date.now() >= deadline
          ) {
            return;
          }

          if (checkoutLock.current) return;

          checkoutLock.current = true;
          setLocalCheckoutBusy(true);
          setCheckoutError(false);

          void (async () => {
            try {
              const result =
                await onContinueToPayment(consent);

              if (result === false) {
                setCheckoutError(true);
              }
            } catch {
              setCheckoutError(true);
            } finally {
              checkoutLock.current = false;
              setLocalCheckoutBusy(false);
            }
          })();
        }}
      >
        {paymentBusy
          ? "Preparing Payment..."
          : "Continue to Payment"}
      </button>

      {!checkoutEnabled &&
        !paymentBusy &&
        !onContinueToPayment && (
          <OnboardingMembershipEnquiry
            key={JSON.stringify([
              accountId,
              intentId,
              pricing.planId,
              pricing.billingCycle,
              pricing.amountInPaise,
              pharmacyName,
            ])}
            intentId={state.quote.intentId}
            pharmacyName={pharmacyName}
            planName={pricing.planName}
            billingCycle={pricing.billingCycle}
            amountInPaise={pricing.amountInPaise}
          />
        )}
      {!checkoutEnabled &&
        !checkoutBusy &&
        !localCheckoutBusy &&
        !onContinueToPayment && (
          <OnboardingMembershipEnquirySubmit
            key={JSON.stringify([
              accountId,
              enquirySessionIdentity,
              intentId,
              pricing.planId,
              pricing.billingCycle,
              pricing.amountInPaise,
              expiresAt,
            ])}
            accepted={accepted}
            disabled={!enquirySessionReady}
            expiresAt={expiresAt}
            onSubmit={async () => {
              if (
                !accepted ||
                !consent ||
                !enquirySessionReady ||
                enquiryLock.current ||
                checkoutLock.current ||
                !Number.isFinite(Date.parse(expiresAt)) ||
                Date.now() >= Date.parse(expiresAt)
              ) {
                throw new Error(
                  "Membership enquiry is not authorized."
                );
              }

              const authorization =
                auth?.capturePaymentSession?.(accountId);

              if (!authorization) {
                throw new Error(
                  "Membership enquiry session unavailable."
                );
              }

              assertBillingSessionCurrent(
                authorization,
                accountId
              );

              enquiryLock.current = true;
              setEnquiryBusy(true);

              try {
                const enquiry = await createMembershipEnquiry(
                  consent.intentId,
                  consent.acceptedAmountInPaise,
                  accountId,
                  authorization
                );

                assertBillingSessionCurrent(
                  authorization,
                  accountId
                );

                return enquiry;
              } finally {
                enquiryLock.current = false;
                setEnquiryBusy(false);
              }
            }}
          />
        )}

      {checkoutError && (
        <p role="alert" className="text-sm text-red-700">
          Unable to continue checkout.
          Check your payment status before trying again.
        </p>
      )}

      {!checkoutEnabled && !paymentBusy && (
        <p className="text-xs text-slate-500">
          {onContinueToPayment
            ? "Checkout is currently unavailable. Check your payment status."
            : "Payment is currently unavailable. No payment has been initiated."}
        </p>
      )}
    </section>
  );
}
