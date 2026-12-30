import type { AppRole, PharmacyType, Profile } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

export type PlatformPermission =
  | "platform:manage_all"
  | "organization:manage"
  | "organization:manage_branches"
  | "pharmacy:create"
  | "pharmacy:edit"
  | "pharmacy:change_account_status"
  | "pharmacy:archive"
  | "pharmacy:assign_members"
  | "domain:manage"
  | "website:edit_draft"
  | "website:publish"
  | "compliance:edit_draft"
  | "compliance:submit"
  | "compliance:verify"
  | "document:upload"
  | "document:review"
  | "hospital_pricing:manage"
  | "seo:manage"
  | "gbp:manage"
  | "billing:manage"
  | "billing:manage_own"
  | "audit:view";

const ROLE_PERMISSIONS: Record<AppRole, ReadonlySet<PlatformPermission>> = {
  super_admin: new Set<PlatformPermission>([
    "platform:manage_all",
    "organization:manage",
    "organization:manage_branches",
    "pharmacy:create",
    "pharmacy:edit",
    "pharmacy:change_account_status",
    "pharmacy:archive",
    "pharmacy:assign_members",
    "domain:manage",
    "website:edit_draft",
    "website:publish",
    "compliance:edit_draft",
    "compliance:submit",
    "compliance:verify",
    "document:upload",
    "document:review",
    "hospital_pricing:manage",
    "seo:manage",
    "gbp:manage",
    "billing:manage",
    "billing:manage_own",
    "audit:view",
  ]),
  organization_admin: new Set<PlatformPermission>([
    "organization:manage_branches",
    "pharmacy:create",
    "pharmacy:edit",
    "pharmacy:change_account_status",
    "pharmacy:assign_members",
    "website:edit_draft",
    "website:publish",
    "compliance:edit_draft",
    "compliance:submit",
    "document:upload",
    "hospital_pricing:manage",
    "seo:manage",
    "gbp:manage",
    "billing:manage_own",
    "audit:view",
  ]),
  pharmacy_admin: new Set<PlatformPermission>([
    "pharmacy:edit",
    "pharmacy:assign_members",
    "website:edit_draft",
    "website:publish",
    "compliance:edit_draft",
    "compliance:submit",
    "document:upload",
    "hospital_pricing:manage",
    "seo:manage",
    "gbp:manage",
    "billing:manage_own",
    "audit:view",
  ]),
  pharmacy_staff: new Set<PlatformPermission>([
    "compliance:edit_draft",
    "compliance:submit",
    "document:upload",
    "hospital_pricing:manage",
    "audit:view",
  ]),
};

export function hasPermission(role: AppRole | null | undefined, permission: PlatformPermission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function isActiveSuperAdmin(profile: Profile | null | undefined): boolean {
  return Boolean(profile && profile.is_active && profile.role === "super_admin");
}

export function canAccessMasterAdmin(profile: Profile | null | undefined): boolean {
  return isActiveSuperAdmin(profile);
}

export function canAccessOwnerPortal(
  profile: Profile | null | undefined,
  memberships: PharmacyAssignment[]
): boolean {
  if (!profile || !profile.is_active) return false;
  if (profile.role === "super_admin") return true;
  if (profile.role === "organization_admin" && Boolean(profile.organization_id)) return true;
  return memberships.some((membership) => membership.is_active);
}

export function getPharmacyAccessRole(
  profile: Profile | null | undefined,
  memberships: PharmacyAssignment[],
  pharmacyId: string,
  pharmacyOrganizationId?: string | null
): AppRole | null {
  if (!profile || !profile.is_active) return null;
  if (profile.role === "super_admin") return "super_admin";
  if (
    profile.role === "organization_admin" &&
    profile.organization_id &&
    pharmacyOrganizationId &&
    profile.organization_id === pharmacyOrganizationId
  ) {
    return "organization_admin";
  }

  const membership = memberships.find(
    (m) => m.pharmacy_id === pharmacyId && m.is_active
  );
  return membership ? membership.role : null;
}

export function canManagePharmacy(
  profile: Profile | null | undefined,
  memberships: PharmacyAssignment[],
  pharmacyId: string,
  pharmacyOrganizationId?: string | null
): boolean {
  const effectiveRole = getPharmacyAccessRole(
    profile,
    memberships,
    pharmacyId,
    pharmacyOrganizationId
  );
  return (
    effectiveRole === "super_admin" ||
    effectiveRole === "organization_admin" ||
    effectiveRole === "pharmacy_admin"
  );
}

export function canAccessHospitalPricingModule(pharmacyType: PharmacyType | null | undefined): boolean {
  return pharmacyType === "hospital";
}

export function canManageOrganizationBranches(
  profile: Profile | null | undefined,
  organizationId?: string | null
): boolean {
  if (!profile || !profile.is_active) return false;
  if (profile.role === "super_admin") return true;
  if (profile.role === "organization_admin" && Boolean(profile.organization_id)) {
    if (!organizationId) return false;
    return profile.organization_id === organizationId;
  }
  return false;
}

export function canChangePharmacyAccountStatus(
  profile: Profile | null | undefined,
  pharmacyOrganizationId?: string | null
): boolean {
  if (!profile || !profile.is_active) return false;
  if (profile.role === "super_admin") return true;
  if (
    profile.role === "organization_admin" &&
    Boolean(profile.organization_id) &&
    Boolean(pharmacyOrganizationId) &&
    profile.organization_id === pharmacyOrganizationId
  ) {
    return true;
  }
  return false;
}

export function canAssignMemberRole(
  actorProfile: Profile | null | undefined,
  memberships: PharmacyAssignment[],
  targetRole: AppRole,
  targetOrganizationId?: string | null,
  targetPharmacyId?: string | null
): boolean {
  if (!actorProfile || !actorProfile.is_active) return false;
  if (actorProfile.role === "super_admin") return true;

  if (actorProfile.role === "organization_admin") {
    if (targetRole === "super_admin" || targetRole === "organization_admin") return false;
    if (!actorProfile.organization_id || !targetOrganizationId) return false;
    return actorProfile.organization_id === targetOrganizationId;
  }

  if (actorProfile.role === "pharmacy_admin") {
    if (targetRole !== "pharmacy_staff" || !targetPharmacyId) return false;
    return memberships.some(
      (m) =>
        m.pharmacy_id === targetPharmacyId &&
        m.is_active &&
        m.role === "pharmacy_admin"
    );
  }

  return false;
}

export function getDefaultDashboardPath(
  profile: Profile | null | undefined,
  memberships: PharmacyAssignment[]
): string {
  if (canAccessMasterAdmin(profile)) {
    return "/admin";
  }
  if (canAccessOwnerPortal(profile, memberships)) {
    return "/portal";
  }
  return "/unauthorized";
}

export function canEnterOnboarding(
  profile: Profile | null | undefined,
  memberships: PharmacyAssignment[]
): boolean {
  return Boolean(
    profile?.is_active &&
    profile.role === "pharmacy_staff" &&
    !profile.organization_id &&
    memberships.length === 0
  );
}

export function getPostLoginPath(
  profile: Profile | null | undefined,
  memberships: PharmacyAssignment[]
): string {
  const defaultPath = getDefaultDashboardPath(profile, memberships);

  if (defaultPath !== "/unauthorized") {
    return defaultPath;
  }

  if (canEnterOnboarding(profile, memberships)) {
    return "/onboarding";
  }

  return "/unauthorized";
}

export function formatRoleLabel(role: AppRole): string {
  switch (role) {
    case "super_admin":
      return "Master Super Admin";
    case "organization_admin":
      return "Organization Admin";
    case "pharmacy_admin":
      return "Pharmacy Admin";
    case "pharmacy_staff":
      return "Pharmacy Staff";
  }
}
