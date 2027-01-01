import { useState } from "react";
import { Link } from "react-router-dom";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Mail,
  MessageCircle,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import {
  BILLING_DURATIONS,
  PREMIUM_BENEFITS,
  PREMIUM_DURATION_CATALOG,
  computePremiumDurationPricing,
  formatInrExact,
  type BillingDuration,
} from "@/lib/membershipPricing";
import {
  createPharmacyMembershipEnquiry,
  type PharmacyMembershipEnquiryRecord,
} from "@/services/billingService";
import { formatDateTime } from "@/utils/formatting";
import type { BillingSettings, Pharmacy } from "@/types/database";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface WhatsAppUpgradeSectionProps {
  pharmacy: Pharmacy;
  billingSettings: BillingSettings;
  enquiries: PharmacyMembershipEnquiryRecord[];
  canManage: boolean;
  onEnquiryCreated: () => Promise<void>;
}

const ENQUIRY_STATUS_LABELS: Record<string, string> = {
  initiated: "Initiated",
  pending: "Pending Review",
  under_review: "Under Review",
  payment_verified: "Payment Verified",
  activated: "Activated",
  cancelled: "Cancelled",
  expired: "Expired",
  rejected: "Rejected",
  approved: "Approved",
};

export function WhatsAppUpgradeSection({
  pharmacy,
  billingSettings,
  enquiries,
  canManage,
  onEnquiryCreated,
}: WhatsAppUpgradeSectionProps) {
  const [selectedDuration, setSelectedDuration] = useState<BillingDuration>("half_yearly");
  const [acknowledgedTerms, setAcknowledgedTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [activeEnquiryResult, setActiveEnquiryResult] = useState<{
    enquiryCode: string;
    formattedMessage: string;
    whatsappUrl: string | null;
    mailtoUrl: string | null;
    contactAvailable: boolean;
    durationLabel: string;
    payableAmountInr: number;
  } | null>(null);

  const selectedPricing = computePremiumDurationPricing(selectedDuration, {
    tax_enabled: billingSettings.tax_enabled,
    tax_rate_percent: billingSettings.tax_rate_percent,
    tax_configuration_status: billingSettings.tax_configuration_status,
  });

  const handleContinueToWhatsApp = async () => {
    if (!canManage || submitting) return;
    if (!acknowledgedTerms) {
      toast.error(
        "Please acknowledge the selected membership duration, authoritative payable amount, and Subscription & Refund Policy terms first."
      );
      return;
    }
    setSubmitting(true);
    try {
      const response = await createPharmacyMembershipEnquiry({
        pharmacyId: pharmacy.id,
        billingDuration: selectedDuration,
        legalAcknowledgementAccepted: true,
      });

      setActiveEnquiryResult({
        enquiryCode: response.enquiry.enquiryCode,
        formattedMessage: response.formattedMessage,
        whatsappUrl: response.whatsappUrl,
        mailtoUrl: response.mailtoUrl,
        contactAvailable: response.contactAvailable,
        durationLabel: response.pricing.durationLabel,
        payableAmountInr: response.enquiry.payableAmountInr,
      });

      if (response.whatsappUrl) {
        window.open(response.whatsappUrl, "_blank", "noopener,noreferrer");
        toast.success(
          `Enquiry ${response.enquiry.enquiryCode} saved. Opening configured WhatsApp destination.`
        );
      } else if (response.mailtoUrl) {
        toast.info(
          `Enquiry ${response.enquiry.enquiryCode} saved. WhatsApp is currently disabled; use the email link or copy the message below.`
        );
      } else {
        toast.info(
          `Enquiry ${response.enquiry.enquiryCode} saved. Membership contact numbers are not yet published; copy your enquiry ID for support.`
        );
      }

      await onEnquiryCreated();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not prepare WhatsApp membership enquiry."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="border-teal-500/30 shadow-sm">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-teal-600" />
                <CardTitle className="text-lg">
                  PRIOSIS Premium Membership — WhatsApp Enquiry & Manual UPI / QR
                </CardTitle>
              </div>
              <CardDescription className="mt-1">
                Select a billing duration below to lock your official quote and initiate a verified WhatsApp enquiry for{" "}
                <span className="font-semibold text-foreground">{pharmacy.pharmacy_name}</span>{" "}
                (<span className="font-mono text-xs">{pharmacy.pharmacy_code}</span>).
              </CardDescription>
            </div>
            <Badge variant="outline" className="font-mono text-xs">
              Account ID: {pharmacy.pharmacy_code}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          {billingSettings.tax_configuration_status !== "configured_gst" && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300">
              Tax / GST note: Statutory GST treatment is configurable in platform settings and currently{" "}
              {billingSettings.tax_enabled
                ? `enabled at ${billingSettings.tax_rate_percent}%`
                : "not applied"}
              . Final amounts below are calculated strictly on the server.
            </div>
          )}

          {/* 3 Authoritative Durations */}
          <div className="grid gap-4 md:grid-cols-3">
            {BILLING_DURATIONS.map((duration) => {
              const def = PREMIUM_DURATION_CATALOG[duration];
              const pricing = computePremiumDurationPricing(duration, {
                tax_enabled: billingSettings.tax_enabled,
                tax_rate_percent: billingSettings.tax_rate_percent,
                tax_configuration_status: billingSettings.tax_configuration_status,
              });
              const selected = selectedDuration === duration;

              return (
                <button
                  key={duration}
                  type="button"
                  onClick={() => setSelectedDuration(duration)}
                  className={`flex flex-col justify-between rounded-xl border-2 p-5 text-left transition-all ${
                    selected
                      ? "border-teal-600 bg-teal-50/60 shadow-sm dark:bg-teal-950/30"
                      : "border-border bg-card hover:border-teal-400"
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-bold text-foreground">
                        {def.label}
                      </span>
                      {def.badgeText ? (
                        <Badge variant={selected ? "default" : "secondary"}>
                          {def.badgeText}
                        </Badge>
                      ) : (
                        <Badge variant="outline">Standard</Badge>
                      )}
                    </div>

                    <div className="pt-1">
                      <p className="text-2xl font-extrabold text-teal-700 dark:text-teal-400">
                        {formatInrExact(pricing.totalPayableInr)}
                      </p>
                      {pricing.discountPercent > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          <span className="line-through">
                            {formatInrExact(pricing.baseAmountInr)}
                          </span>{" "}
                          · {pricing.discountPercent}% discount ({formatInrExact(pricing.discountAmountInr)} saved)
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Base rate INR 499.00 / calendar month
                        </p>
                      )}
                      {pricing.taxEnabled && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Includes {pricing.taxRatePercent}% {billingSettings.tax_label}:{" "}
                          {formatInrExact(pricing.taxAmountInr)}
                        </p>
                      )}
                    </div>
                  </div>

                  <p className="mt-4 text-xs font-medium text-teal-700 dark:text-teal-400">
                    {selected ? "✓ Selected duration" : "Select duration →"}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Benefits + Quote Summary */}
          <div className="grid gap-5 rounded-xl border bg-muted/20 p-5 lg:grid-cols-5">
            <div className="space-y-2.5 lg:col-span-3">
              <p className="text-sm font-semibold text-foreground">
                Included in Every Paid Duration
              </p>
              <ul className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                {PREMIUM_BENEFITS.map((benefit) => (
                  <li key={benefit} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600" />
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col justify-between space-y-3 rounded-lg border bg-card p-4 lg:col-span-2">
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-foreground">Selected Membership Summary</p>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Plan</span>
                  <span className="font-medium">Premium ({selectedPricing.durationLabel})</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Original Base</span>
                  <span>{formatInrExact(selectedPricing.baseAmountInr)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Discount</span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {selectedPricing.discountPercent}% (-{formatInrExact(selectedPricing.discountAmountInr)})
                  </span>
                </div>
                <div className="flex justify-between border-t pt-1.5 text-sm font-bold">
                  <span>Final Payable</span>
                  <span className="text-teal-700 dark:text-teal-400">
                    {formatInrExact(selectedPricing.totalPayableInr)}
                  </span>
                </div>
              </div>

              {canManage ? (
                <div className="space-y-3">
                  <label
                    htmlFor="upgrade-terms-ack"
                    className="flex items-start gap-2 rounded-md border bg-muted/20 p-2.5 text-[11px] leading-relaxed text-muted-foreground cursor-pointer"
                  >
                    <input
                      id="upgrade-terms-ack"
                      type="checkbox"
                      checked={acknowledgedTerms}
                      onChange={(e) => setAcknowledgedTerms(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-border accent-teal-600"
                    />
                    <span>
                      I confirm the selected <strong>{selectedPricing.durationLabel}</strong> duration at{" "}
                      <strong>{formatInrExact(selectedPricing.totalPayableInr)}</strong> and acknowledge the{" "}
                      <Link
                        to="/subscription-policy"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-teal-600 hover:underline"
                      >
                        Subscription Policy
                      </Link>{" "}
                      and{" "}
                      <Link
                        to="/refund-policy"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-teal-600 hover:underline"
                      >
                        Refund Policy
                      </Link>
                      .
                    </span>
                  </label>
                  <Button
                    type="button"
                    size="lg"
                    disabled={submitting}
                    onClick={() => void handleContinueToWhatsApp()}
                    className="w-full gap-2 bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-4 w-4" />
                    {submitting ? "Generating Enquiry..." : "Continue to WhatsApp"}
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Only Pharmacy Admins or Organization Admins can initiate membership upgrades.
                </p>
              )}

              <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600" />
                <span>
                  Generates an enquiry ID and pre-filled WhatsApp message. Paid membership activates only after Super Admin verifies your UPI/QR payment.
                </span>
              </p>
            </div>
          </div>

          {activeEnquiryResult && (
            <div className="space-y-3 rounded-xl border border-emerald-300 bg-emerald-50/60 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                    Membership Enquiry Recorded: <span className="font-mono">{activeEnquiryResult.enquiryCode}</span>
                  </p>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    {activeEnquiryResult.durationLabel} · {formatInrExact(activeEnquiryResult.payableAmountInr)}. Opening WhatsApp does not confirm payment delivery or auto-activate membership.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard.writeText(activeEnquiryResult.formattedMessage);
                      toast.success("Enquiry message copied to clipboard.");
                    }}
                  >
                    <Copy className="mr-1.5 h-3.5 w-3.5" />
                    Copy Message
                  </Button>
                  {activeEnquiryResult.whatsappUrl ? (
                    <a
                      href={activeEnquiryResult.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open WhatsApp Again
                    </a>
                  ) : activeEnquiryResult.mailtoUrl ? (
                    <a
                      href={activeEnquiryResult.mailtoUrl}
                      className="inline-flex items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-xs font-semibold hover:bg-muted"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      Send via Email
                    </a>
                  ) : (
                    <span className="rounded-md border bg-background px-3 py-1.5 text-xs text-muted-foreground">
                      Contact channel unavailable — quote saved under {activeEnquiryResult.enquiryCode}
                    </span>
                  )}
                </div>
              </div>
              <pre className="whitespace-pre-wrap break-words rounded-lg border bg-background p-3 font-mono text-xs">
                {activeEnquiryResult.formattedMessage}
              </pre>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Enquiry History */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Membership Enquiry History</CardTitle>
          <CardDescription>
            Tracks your pharmacy&apos;s WhatsApp upgrade & renewal enquiries from initiation through Super Admin verification.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {enquiries.length === 0 ? (
            <p className="rounded-md border bg-muted/30 p-4 text-xs text-muted-foreground">
              No WhatsApp membership enquiries initiated yet. Select a billing duration above to start one.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Enquiry ID</TableHead>
                  <TableHead>Duration &amp; Quote</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Notes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {enquiries.map((enq) => (
                  <TableRow key={enq.id}>
                    <TableCell className="font-mono text-xs font-semibold">
                      {enq.enquiry_code || enq.id.slice(0, 8)}
                    </TableCell>
                    <TableCell className="text-xs">
                      <p className="font-medium capitalize">
                        {(enq.billing_duration || "monthly").replace("_", " ")}
                      </p>
                      <p className="text-muted-foreground">
                        {formatInrExact((enq.quoted_amount_paise || 0) / 100)}
                      </p>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={
                          enq.status === "activated" || enq.status === "payment_verified"
                            ? "verified"
                            : enq.status === "initiated"
                              ? "pending"
                              : enq.status
                        }
                        label={ENQUIRY_STATUS_LABELS[enq.status] ?? enq.status}
                      />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(enq.created_at)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {enq.review_notes || "Awaiting manual verification"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
