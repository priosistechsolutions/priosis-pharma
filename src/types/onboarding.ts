import type {
  PharmacyType,
  SubscriptionPlan,
} from "./database";

export type OnboardingMembershipPlan = Pick<
  SubscriptionPlan,
  | "id"
  | "code"
  | "name"
  | "description"
  | "monthly_price_inr"
  | "annual_price_inr"
  | "trial_days"
  | "max_custom_domains"
  | "max_staff_members"
  | "max_websites"
  | "max_storage_mb"
  | "support_level"
  | "supported_pharmacy_types"
  | "feature_flags"
  | "features"
  | "sort_order"
>;

export interface OnboardingPlansResponse {
  pharmacyType: PharmacyType;
  plans: OnboardingMembershipPlan[];
}

export type OnboardingBillingCycle = "monthly" | "annual";

export interface OnboardingMembershipSelection {
  planId: string;
  billingCycle: OnboardingBillingCycle;
}
