import { useEffect, useRef, useState } from "react";
import type { MembershipReviewStatus } from "@/lib/membershipEnquiryReviewValidation";

import {
  getMasterMembershipEnquiries,
  reviewMembershipEnquiry,
  type MasterMembershipEnquiryFilters,
} from "@/services/billingService";

import type {
  BillingSessionAuthorization,
} from "@/lib/billingSessionAuthorization";

import type {
  MasterMembershipEnquiryResponse,
} from "@/lib/masterMembershipEnquiryValidation";

type Props = {
  accountId: string;
  authorization: BillingSessionAuthorization;
  plans: ReadonlyArray<{
    id: string;
    name: string;
  }>;
};

const statuses = [
  ["all", "All statuses"],
  ["pending", "Pending"],
  ["under_review", "Under review"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["expired", "Expired"],
  ["cancelled", "Cancelled"],
] as const;

type Status = typeof statuses[number][0];

const metrics = [
  ["total", "Total enquiries"],
  ["pending", "Pending review"],
  ["under_review", "Under review"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["expired", "Expired"],
  ["cancelled", "Cancelled"],
] as const;

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});

function formatDate(value: string): string {
  return new Date(value).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

const controlClass =
  "rounded-md border bg-background px-3 py-2 text-sm";

const buttonClass =
  "rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50";

export function MasterMembershipEnquiriesPanel(
  props: Props
) {
  if (
    props.authorization.accountId !== props.accountId ||
    !props.authorization.isCurrent()
  ) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Administrator session unavailable.
      </p>
    );
  }

  return (
    <MembershipEnquiriesContent
      key={`${props.accountId}:${props.authorization.sessionId}`}
      {...props}
    />
  );
}

function MembershipEnquiriesContent({
  accountId,
  authorization,
  plans,
}: Props) {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [planId, setPlanId] = useState("");
  const [page, setPage] = useState(1);

  const [pageSize, setPageSize] =
    useState<10 | 25 | 50 | 100>(25);

  const [refresh, setRefresh] = useState(0);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState("");
  const reviewLock = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const requestKey = JSON.stringify([
    accountId,
    authorization.sessionId,
    search,
    status,
    planId,
    page,
    pageSize,
    refresh,
  ]);

  const [result, setResult] = useState<{
    key: string;
    authorization: BillingSessionAuthorization;
    data: MasterMembershipEnquiryResponse;
  } | null>(null);

  const [failure, setFailure] = useState<{
    key: string;
    authorization: BillingSessionAuthorization;
  } | null>(null);

  const current =
    authorization.accountId === accountId &&
    authorization.isCurrent();

  const data =
    current &&
    result?.key === requestKey &&
    result.authorization === authorization
      ? result.data
      : null;

  const error =
    current &&
    failure?.key === requestKey &&
    failure.authorization === authorization;

  const loading = current && !data && !error;

  async function submitReview(
    enquiryId: string,
    nextStatus: MembershipReviewStatus
  ) {
    if (
      reviewLock.current ||
      !authorization.isCurrent() ||
      authorization.accountId !== accountId ||
      reviewId !== enquiryId
    ) {
      return;
    }

    const row = data?.enquiries.find(
      item => item.enquiryId === enquiryId
    );

    if (
      !row ||
      !["pending", "under_review"].includes(row.effectiveStatus) ||
      Date.now() >= Date.parse(row.expiresAt)
    ) {
      setReviewFeedback("Enquiry unavailable. Refresh its status.");
      return;
    }

    if (
      nextStatus !== "under_review" &&
      !window.confirm(
        `${nextStatus === "approved" ? "Approve" : "Reject"} this enquiry? No payment or subscription will be activated.`
      )
    ) {
      return;
    }

    reviewLock.current = true;
    setReviewBusy(true);
    setReviewFeedback("");

    try {
      await reviewMembershipEnquiry(
        enquiryId,
        nextStatus,
        reviewNotes,
        accountId,
        authorization
      );

      if (mounted.current && authorization.isCurrent()) {
        setReviewFeedback("Membership enquiry updated.");
        setReviewId(null);
        setReviewNotes("");
        setRefresh(value => value + 1);
      }
    } catch {
      if (mounted.current && authorization.isCurrent()) {
        setReviewFeedback(
          "Unable to confirm the review. Refresh before retrying."
        );
        setRefresh(value => value + 1);
      }
    } finally {
      reviewLock.current = false;
      if (mounted.current) setReviewBusy(false);
    }
  }

  useEffect(() => {
    let active = true;

    setResult(null);
    setFailure(null);

    if (!authorization.isCurrent()) {
      return;
    }

    const filters: MasterMembershipEnquiryFilters = {
      page,
      pageSize,
      status,
      search: search || undefined,
      planId: planId || undefined,
    };

    void getMasterMembershipEnquiries(
      filters,
      accountId,
      authorization
    ).then(
      response => {
        if (active && authorization.isCurrent()) {
          setResult({
            key: requestKey,
            authorization,
            data: response,
          });
        }
      },
      () => {
        if (active && authorization.isCurrent()) {
          setFailure({
            key: requestKey,
            authorization,
          });
        }
      }
    );

    return () => {
      active = false;
    };
  }, [
    accountId,
    authorization,
    requestKey,
    page,
    pageSize,
    status,
    search,
    planId,
  ]);

  if (!current) {
    return (
      <p role="alert">
        Administrator session unavailable.
      </p>
    );
  }

  const total = data?.pagination.total ?? 0;

  const lastPage = Math.min(
    1000,
    Math.max(1, Math.ceil(total / pageSize))
  );

  return (
    <section
      className="space-y-5"
      aria-label="Membership enquiries"
      aria-busy={loading}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">
            Membership Enquiries
          </h2>
          <p className="text-sm text-muted-foreground">
            Review customer membership requests.
          </p>
        </div>

        <button
          type="button"
          className={buttonClass}
          disabled={loading}
          onClick={() => setRefresh(value => value + 1)}
        >
          Refresh
        </button>
      </div>

      <div className="rounded-lg border bg-muted/30 p-3 text-sm">
        Enquiries are not confirmed payments.
        Approval records an administrative decision only.
        No payment or subscription is activated.
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {metrics.map(([key, label]) => (
          <div
            key={key}
            className="rounded-lg border bg-card p-4"
          >
            <p className="text-xs text-muted-foreground">
              {label}
            </p>
            <p className="mt-2 text-2xl font-semibold">
              {data ? data.counts[key] : "—"}
            </p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={event => {
            event.preventDefault();
            setPage(1);
            setSearch(searchInput.trim());
          }}
        >
          <label className="grid gap-1 text-sm">
            Search enquiries
            <input
              className={controlClass}
              value={searchInput}
              maxLength={100}
              placeholder="Pharmacy or request ID"
              onChange={event =>
                setSearchInput(event.target.value)
              }
            />
          </label>

          <button
            type="submit"
            className={buttonClass}
          >
            Search
          </button>
        </form>

        <label className="grid gap-1 text-sm">
          Status
          <select
            className={controlClass}
            value={status}
            onChange={event => {
              setPage(1);
              setStatus(event.target.value as Status);
            }}
          >
            {statuses.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-1 text-sm">
          Membership plan
          <select
            className={controlClass}
            value={planId}
            onChange={event => {
              setPage(1);
              setPlanId(event.target.value);
            }}
          >
            <option value="">All plans</option>
            {plans.map(plan => (
              <option key={plan.id} value={plan.id}>
                {plan.name}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className={buttonClass}
          onClick={() => {
            setSearchInput("");
            setSearch("");
            setStatus("all");
            setPlanId("");
            setPage(1);
          }}
        >
          Clear filters
        </button>
      </div>

      {reviewFeedback && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {reviewFeedback}
        </p>
      )}

      {loading && (
        <p role="status" className="py-8 text-center text-sm">
          Loading membership enquiries...
        </p>
      )}

      {error && (
        <div role="alert" className="rounded-lg border p-5">
          <p>Unable to load membership enquiries.</p>
          <button
            type="button"
            className={`${buttonClass} mt-3`}
            onClick={() => setRefresh(value => value + 1)}
          >
            Try again
          </button>
        </div>
      )}

      {data && (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-muted/40">
                <tr>
                  {[
                    "Pharmacy",
                    "Membership",
                    "Quoted amount",
                    "Status",
                    "Created",
                    "Expires",
                    "Enquiry ID",
                    "Review details",
                    "Actions",
                  ].map(label => (
                    <th
                      key={label}
                      scope="col"
                      className="whitespace-nowrap p-3 font-medium"
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {data.enquiries.map(row => (
                  <tr
                    key={row.enquiryId}
                    className="border-b last:border-b-0"
                  >
                    <td className="p-3">
                      <p className="font-medium">
                        {row.pharmacyName}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {row.pharmacyType} · {row.requestedSlug}
                      </p>
                    </td>

                    <td className="p-3">
                      <p>{row.currentPlanName}</p>
                      <p className="text-xs capitalize text-muted-foreground">
                        {row.billingCycle}
                      </p>
                    </td>

                    <td className="whitespace-nowrap p-3 font-medium">
                      {money.format(row.amountInPaise / 100)}
                    </td>

                    <td className="p-3">
                      <span className="inline-flex whitespace-nowrap rounded-full border px-2 py-1 text-xs">
                        {statuses.find(
                          ([value]) => value === row.effectiveStatus
                        )?.[1] ?? row.effectiveStatus}
                      </span>
                    </td>

                    <td className="whitespace-nowrap p-3">
                      {formatDate(row.createdAt)}
                    </td>

                    <td className="whitespace-nowrap p-3">
                      {formatDate(row.expiresAt)}
                    </td>

                    <td className="p-3">
                      <code className="break-all text-xs">
                        {row.enquiryId}
                      </code>
                    </td>

                    <td className="min-w-48 p-3">
                      {row.reviewedAt ? (
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">
                            {formatDate(row.reviewedAt)} IST
                          </p>
                          <p className="whitespace-pre-wrap break-words text-sm">
                            {row.reviewNotes || "No review notes"}
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          Not reviewed
                        </span>
                      )}
                    </td>

                    <td className="p-3">
                      {["pending", "under_review"].includes(
                        row.effectiveStatus
                      ) ? (
                        reviewId === row.enquiryId ? (
                          <div className="min-w-64 space-y-2">
                            <label className="grid gap-1 text-xs">
                              Review notes
                              <textarea
                                className={controlClass}
                                maxLength={1000}
                                rows={3}
                                value={reviewNotes}
                                disabled={reviewBusy}
                                onChange={event =>
                                  setReviewNotes(event.target.value)
                                }
                              />
                            </label>

                            <button
                              type="button"
                              className={`${buttonClass} w-full`}
                              disabled={reviewBusy}
                              onClick={() => void submitReview(
                                row.enquiryId, "under_review"
                              )}
                            >
                              Mark Under Review
                            </button>

                            <button
                              type="button"
                              className="w-full rounded-md bg-emerald-600 px-3 py-2 text-white disabled:opacity-50"
                              disabled={reviewBusy}
                              onClick={() => void submitReview(
                                row.enquiryId, "approved"
                              )}
                            >
                              Approve Enquiry
                            </button>

                            <button
                              type="button"
                              className="w-full rounded-md bg-red-600 px-3 py-2 text-white disabled:opacity-50"
                              disabled={reviewBusy}
                              onClick={() => void submitReview(
                                row.enquiryId, "rejected"
                              )}
                            >
                              Reject Enquiry
                            </button>

                            <button
                              type="button"
                              className={`${buttonClass} w-full`}
                              disabled={reviewBusy}
                              onClick={() => {
                                setReviewId(null);
                                setReviewNotes("");
                              }}
                            >
                              Close
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className={buttonClass}
                            disabled={reviewBusy}
                            onClick={() => {
                              setReviewId(row.enquiryId);
                              setReviewNotes(row.reviewNotes ?? "");
                              setReviewFeedback("");
                            }}
                          >
                            Review Enquiry
                          </button>
                        )
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          No actions available
                        </span>
                      )}
                    </td>
                  </tr>
                ))}

                {data.enquiries.length === 0 && (
                  <tr>
                    <td
                      colSpan={9}
                      className="p-10 text-center text-muted-foreground"
                    >
                      No membership enquiries found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {total} matching enquiries
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <label className="text-sm">
                Rows{" "}
                <select
                  className={controlClass}
                  value={pageSize}
                  onChange={event => {
                    setPage(1);
                    setPageSize(
                      Number(event.target.value) as
                        10 | 25 | 50 | 100
                    );
                  }}
                >
                  {[10, 25, 50, 100].map(size => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className={buttonClass}
                disabled={page <= 1}
                onClick={() => setPage(value => value - 1)}
              >
                Previous
              </button>

              <span className="text-sm">
                Page {page} of {lastPage}
              </span>

              <button
                type="button"
                className={buttonClass}
                disabled={page >= lastPage}
                onClick={() => setPage(value => value + 1)}
              >
                Next
              </button>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            Snapshot: {formatDate(data.asOf)} IST
          </p>
        </>
      )}
    </section>
  );
}