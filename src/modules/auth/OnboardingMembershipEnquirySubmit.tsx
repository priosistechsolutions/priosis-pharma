import { useEffect, useRef, useState } from "react";
import { OnboardingMembershipEnquiry } from "./OnboardingMembershipEnquiry";

import type {
  MembershipEnquiryResponse,
} from "@/lib/membershipEnquiryValidation";

type Props = {
  accepted: boolean;
  pharmacyName?: string;
  planName?: string;
  billingCycle?: "monthly" | "annual";
  expiresAt: string;
  disabled?: boolean;
  onSubmit: () => Promise<MembershipEnquiryResponse>;
};

type SubmissionState =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "error" }
  | {
      status: "success";
      enquiry: MembershipEnquiryResponse;
    };

export function OnboardingMembershipEnquirySubmit({
  accepted,
  pharmacyName,
  planName,
  billingCycle,
  expiresAt,
  disabled = false,
  onSubmit,
}: Props) {
  const [state, setState] = useState<SubmissionState>({
    status: "idle",
  });

  const lock = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  const deadline = Date.parse(expiresAt);

  const canSubmit =
    accepted &&
    !disabled &&
    state.status !== "submitting" &&
    state.status !== "success" &&
    Number.isFinite(deadline) &&
    Date.now() < deadline;

  async function submit() {
    if (
      !canSubmit ||
      lock.current ||
      Date.now() >= deadline
    ) {
      return;
    }

    lock.current = true;
    setState({ status: "submitting" });

    try {
      const enquiry = await onSubmit();

      if (!mounted.current) return;

      if (
        Date.now() >= deadline ||
        Date.parse(enquiry.expiresAt) <= Date.now()
      ) {
        setState({ status: "error" });
        return;
      }

      setState({
        status: "success",
        enquiry,
      });
    } catch {
      if (mounted.current) {
        setState({ status: "error" });
      }
    } finally {
      lock.current = false;
    }
  }

  if (state.status === "success") {
    const { enquiry } = state;

    const statusLabels = {
      pending: "Pending review",
      under_review: "Under review",
      approved: "Enquiry approved",
      rejected: "Rejected",
      expired: "Expired",
      cancelled: "Cancelled",
    };

    return (
      <section
        aria-label="Membership enquiry confirmation"
        className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4"
      >
        <h4 className="font-semibold text-emerald-900">
          {enquiry.created
            ? "Membership enquiry submitted"
            : "Existing membership enquiry recovered"}
        </h4>

        <dl className="space-y-2 text-sm">
          <dt className="text-slate-600">
            Enquiry reference ID
          </dt>
          <dd className="break-all font-mono text-xs">
            {enquiry.enquiryId}
          </dd>

          <dt className="text-slate-600">
            Enquiry status
          </dt>
          <dd className="font-medium">
            {statusLabels[enquiry.status]}
          </dd>
        </dl>

        <p role="status" className="text-sm text-emerald-800">
          Your enquiry is available for review.
          No payment has been initiated and no subscription
          has been activated.
        </p>

        {!disabled &&
          planName &&
          billingCycle &&
          Date.now() < Date.parse(enquiry.expiresAt) &&
          ["pending", "under_review", "approved"].includes(enquiry.status) && (
            <OnboardingMembershipEnquiry
              intentId={enquiry.enquiryId}
              enquiryConfirmed={true}
              pharmacyName={pharmacyName}
              planName={planName}
              billingCycle={billingCycle}
              amountInPaise={enquiry.amountInPaise}
            />
          )}
      </section>
    );
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        disabled={!canSubmit}
        aria-busy={state.status === "submitting"}
        className="w-full rounded-lg bg-teal-600 px-4 py-3 font-medium text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
        onClick={() => void submit()}
      >
        {state.status === "submitting"
          ? "Submitting Membership Enquiry..."
          : state.status === "error"
            ? "Retry Membership Enquiry"
            : "Submit Membership Enquiry"}
      </button>

      {!accepted && (
        <p className="text-xs text-slate-500">
          Confirm your membership price before submitting.
        </p>
      )}

      {state.status === "error" && (
        <p role="alert" className="text-sm text-red-700">
          Unable to confirm your enquiry.
          Refresh your onboarding status or retry.
          An existing enquiry may already have been saved.
        </p>
      )}

      <p className="text-xs text-slate-500">
        Submitting an enquiry does not initiate a payment.
      </p>
    </div>
  );
}