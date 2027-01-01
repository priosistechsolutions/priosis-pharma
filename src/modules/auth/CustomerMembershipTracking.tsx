import type {
  CustomerMembershipTracking as TrackingData,
} from "@/lib/onboardingIntentResponse";

type Props = {
  enquiry: TrackingData;
  refreshing?: boolean;
  onRefresh: () => void;
};

const labels: Record<TrackingData["status"], string> = {
  pending: "Pending review",
  under_review: "Under review",
  approved: "Enquiry approved",
  rejected: "Enquiry rejected",
  expired: "Enquiry expired",
  cancelled: "Enquiry cancelled",
};

const descriptions: Record<TrackingData["status"], string> = {
  pending: "Your enquiry is waiting for review.",
  under_review: "Your enquiry is being reviewed.",
  approved: "Your membership enquiry has been approved.",
  rejected: "Your membership enquiry was not approved.",
  expired: "Your membership enquiry has expired.",
  cancelled: "Your membership enquiry was cancelled.",
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

export function CustomerMembershipTracking({
  enquiry,
  refreshing = false,
  onRefresh,
}: Props) {
  const amount = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
  }).format(enquiry.amountInPaise / 100);

  return (
    <section
      aria-label="Membership tracking"
      className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-900">
            Track Your Membership
          </h3>
          <p className="text-sm text-slate-500">
            Latest verified enquiry status
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={onRefresh}
          className="rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {refreshing ? "Refreshing..." : "Refresh Status"}
        </button>
      </div>

      <div className="rounded-lg bg-slate-50 p-4" aria-live="polite">
        <p className="text-sm text-slate-500">
          Current status
        </p>
        <p className="text-lg font-semibold text-slate-900">
          {labels[enquiry.status]}
        </p>
        <p className="mt-2 text-sm text-slate-600">
          {descriptions[enquiry.status]}
        </p>
      </div>

      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div className="sm:col-span-2">
          <dt className="text-slate-500">Enquiry reference</dt>
          <dd className="break-all font-mono text-xs">
            {enquiry.enquiryId}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Quoted amount</dt>
          <dd className="font-semibold">{amount}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Submitted</dt>
          <dd>{formatDate(enquiry.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Valid until</dt>
          <dd>{formatDate(enquiry.expiresAt)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Last reviewed</dt>
          <dd>
            {enquiry.reviewedAt
              ? formatDate(enquiry.reviewedAt)
              : "Awaiting review"}
          </dd>
        </div>
      </dl>

      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        Enquiry approval does not confirm payment or activate
        a subscription. Online payment is currently unavailable.
      </div>
    </section>
  );
}