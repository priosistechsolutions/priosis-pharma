export type MembershipEnquiry = {
  requestId: string;
  pharmacyName?: string;
  planName: string;
  billingCycle: "monthly" | "annual";
  amountInPaise?: number;
};

export function buildMembershipEnquiryMessage(
  enquiry: MembershipEnquiry
): string {
  const clean = (value: string) =>
    value.replace(/[\r\n\t]+/g, " ").trim();

  const pharmacyName = clean(enquiry.pharmacyName ?? "");

  const lines = [
    "Hello PRIOSIS PHARMA,",
    "",
    "I am interested in a pharmacy membership.",
    "",
    `Request ID: ${clean(enquiry.requestId)}`,
  ];

  if (pharmacyName) {
    lines.push(`Pharmacy: ${pharmacyName}`);
  }

  lines.push(
    `Selected plan: ${clean(enquiry.planName)}`,
    `Billing cycle: ${enquiry.billingCycle}`
  );

  if (
    typeof enquiry.amountInPaise === "number" &&
    Number.isSafeInteger(enquiry.amountInPaise) &&
    enquiry.amountInPaise >= 0
  ) {
    const amount = new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
    }).format(enquiry.amountInPaise / 100);

    lines.push(`Quoted amount: ${amount}`);
  }

  lines.push(
    "",
    "Please review my membership enquiry."
  );

  return lines.join("\n");
}