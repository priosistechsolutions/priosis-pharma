import type { Pharmacy, PharmacyMember, Profile } from "./database";

export interface PharmacyAssignment extends PharmacyMember {
  pharmacy?: Pick<
    Pharmacy,
    | "id"
    | "pharmacy_code"
    | "pharmacy_name"
    | "pharmacy_type"
    | "slug"
    | "website_status"
    | "organization_id"
  >;
}

export interface AuthState {
  isLoading: boolean;
  isConfigured: boolean;
  isAuthenticated: boolean;
  userId: string | null;
  email: string | null;
  profile: Profile | null;
  memberships: PharmacyAssignment[];
  activePharmacyId: string | null;
  error: string | null;
}
