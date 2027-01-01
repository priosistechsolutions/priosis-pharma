import { useState } from "react";
import { buildMembershipEnquiryMessage } from "@/lib/membershipEnquiry";

type Props = {
  intentId: string;
  pharmacyName?: string;
  planName: string;
  billingCycle: "monthly" | "annual";
  amountInPaise: number;
};

export function OnboardingMembershipEnquiry({
  intentId,
  pharmacyName,
  planName,
  billingCycle,
  amountInPaise,
}: Props) {
  const [feedback, setFeedback] = useState("");
  const [showPreview, setShowPreview] = useState(false);

  const message = buildMembershipEnquiryMessage({
    requestId: intentId,
    pharmacyName,
    planName,
    billingCycle,
    amountInPaise,
  });

  return (
    <section
      aria-label="Membership enquiry"
      className="space-y-4 rounded-xl border p-5"
    >
      <h3 className="font-semibold text-slate-900">
        Membership Support
      </h3>

      <p className="text-sm text-slate-600">
        Prepare your membership enquiry for review.
        This does not initiate a payment.
      </p>

      <button
        type="button"
        aria-expanded={showPreview}
        className="w-full rounded-lg border px-4 py-2 text-sm font-medium"
        onClick={() => setShowPreview(value => !value)}
      >
        {showPreview ? "Hide enquiry message" : "View enquiry message"}
      </button>

      {showPreview && (
        <pre className="whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-xs">
          {message}
        </pre>
      )}

      <button
        type="button"
        className="w-full rounded-lg border px-4 py-3 text-sm font-medium"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(message);
            setFeedback("Membership enquiry copied.");
          } catch {
            setFeedback("Unable to copy. Select the message manually.");
          }
        }}
      >
        Copy membership enquiry
      </button>

      <button
        type="button"
        disabled
        className="w-full cursor-not-allowed rounded-lg bg-slate-200 px-4 py-3 text-slate-500"
      >
        Continue on WhatsApp
      </button>

      <p className="text-xs text-slate-500">
        Business support contact configuration pending.
      </p>

      <p role="status" className="text-sm">
        {feedback}
      </p>

      <div className="rounded-lg border p-4">
        <h4 className="font-medium">
          Razorpay Online Payment
        </h4>
        <p className="text-sm text-slate-500">
          Coming soon
        </p>
      </div>
    </section>
  );
}
