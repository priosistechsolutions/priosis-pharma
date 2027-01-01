import { Navigate, Route, Routes } from "react-router-dom";
import { useTenant } from "@/hooks/useTenant";
import { useAuth } from "@/hooks/useAuth";
import { canAccessHospitalPricingModule, hasPermission } from "@/lib/rbac";
import { DashboardLoadingSkeleton } from "@/components/common/States";
import { PublicPlatformLayout } from "@/layouts/PublicPlatformLayout";
import { AuthLayout } from "@/layouts/AuthLayout";
import { AdminLayout } from "@/layouts/AdminLayout";
import { OwnerLayout } from "@/layouts/OwnerLayout";
import { AuthGuard } from "@/modules/auth/AuthGuard";
import { AccessDeniedCard, RoleGuard } from "@/modules/auth/RoleGuard";
import { LoginPage } from "@/modules/auth/LoginPage";
import { RegisterPage } from "@/modules/auth/RegisterPage";
import { OnboardingPage } from "@/modules/auth/OnboardingPage";
import { ForgotPasswordPage } from "@/modules/auth/ForgotPasswordPage";
import { ResetPasswordPage } from "@/modules/auth/ResetPasswordPage";
import { PlatformLandingPage } from "@/modules/dashboard/PlatformLandingPage";
import { PlatformSiteSettingsPage } from "@/modules/platform-settings/PlatformSiteSettingsPage";
import { PublicLegalPage } from "@/modules/legal/PublicLegalPage";
import { ContactPage } from "@/modules/legal/ContactPage";
import { MasterOverviewPage } from "@/modules/dashboard/MasterOverviewPage";
import { OwnerOverviewPage } from "@/modules/dashboard/OwnerOverviewPage";
import { PublicPharmacySitePage } from "@/modules/public-site/PublicPharmacySitePage";
import { PharmaciesListPage } from "@/modules/pharmacies/PharmaciesListPage";
import { AddPharmacyPage } from "@/modules/pharmacies/AddPharmacyPage";
import { EditPharmacyPage } from "@/modules/pharmacies/EditPharmacyPage";
import { PharmacyDetailsPage } from "@/modules/pharmacies/PharmacyDetailsPage";
import { PharmacyProfilePage } from "@/modules/pharmacies/PharmacyProfilePage";
import { OrganizationsPage } from "@/modules/organizations/OrganizationsPage";
import { OrganizationDetailsPage } from "@/modules/organizations/OrganizationDetailsPage";
import { UsersRolesPage } from "@/modules/users/UsersRolesPage";
import { AuditLogsPage } from "@/modules/users/AuditLogsPage";
import { AccountSettingsPage } from "@/modules/users/AccountSettingsPage";
import { BrandingEditorPage } from "@/modules/website-builder/BrandingEditorPage";
import { WebsiteBuilderPage } from "@/modules/website-builder/WebsiteBuilderPage";
import { WebsitePreviewPage } from "@/modules/website-builder/WebsitePreviewPage";
import { WebsitePublicationPage } from "@/modules/website-builder/WebsitePublicationPage";
import { MasterWebsiteBuilderPage } from "@/modules/website-builder/MasterWebsiteBuilderPage";
import { DomainManagerPage } from "@/modules/domains/DomainManagerPage";
import { DomainDetailsPage } from "@/modules/domains/DomainDetailsPage";
import { OwnerDomainPage } from "@/modules/domains/OwnerDomainPage";
import { MasterComplianceManagerPage } from "@/modules/compliance/MasterComplianceManagerPage";
import { MasterPharmacyCompliancePage } from "@/modules/compliance/MasterPharmacyCompliancePage";
import { MasterDocumentsPage } from "@/modules/compliance/MasterDocumentsPage";
import { ComplianceCenterPage } from "@/modules/compliance/ComplianceCenterPage";
import { OwnerLicencesPage } from "@/modules/compliance/OwnerLicencesPage";
import { OwnerPharmacistsPage } from "@/modules/compliance/OwnerPharmacistsPage";
import { OwnerCompliancePage } from "@/modules/compliance/OwnerCompliancePage";
import { OwnerStockPage } from "@/modules/compliance/OwnerStockPage";
import { OwnerHospitalPricingPage } from "@/modules/compliance/OwnerHospitalPricingPage";
import { OwnerDocumentsPage } from "@/modules/compliance/OwnerDocumentsPage";
import { OwnerUpdateHistoryPage } from "@/modules/compliance/OwnerUpdateHistoryPage";
import { MasterSearchConsolePage } from "@/modules/seo/MasterSearchConsolePage";
import { OwnerSearchConsolePage } from "@/modules/seo/OwnerSearchConsolePage";
import { MasterBusinessProfilePage } from "@/modules/google-business/MasterBusinessProfilePage";
import { OwnerBusinessProfilePage } from "@/modules/google-business/OwnerBusinessProfilePage";
import { MasterAnalyticsDashboardPage } from "@/modules/analytics/MasterAnalyticsDashboardPage";
import { OwnerAnalyticsDashboardPage } from "@/modules/analytics/OwnerAnalyticsDashboardPage";
import { OwnerSeoManagerPage } from "@/modules/analytics/OwnerSeoManagerPage";
import { MasterBillingDashboardPage } from "@/modules/billing/MasterBillingDashboardPage";
import { OwnerBillingPage } from "@/modules/billing/OwnerBillingPage";

function HospitalPricingRouteGuard() {
  const { activePharmacyId, memberships } = useAuth();
  const activeMembership = memberships.find((m) => m.pharmacy_id === activePharmacyId) ?? memberships[0];
  const pharmacyType = activeMembership?.pharmacy?.pharmacy_type;

  if (!canAccessHospitalPricingModule(pharmacyType)) {
    return (
      <AccessDeniedCard
        message="Hospital PTR/PTC pricing disclosures apply only to Hospital Pharmacies and are disabled for Retail Pharmacies."
        fallbackPath="/portal"
      />
    );
  }

  return <OwnerHospitalPricingPage />;
}

function OwnerSearchConsoleRouteGuard() {
  const { profile } = useAuth();
  if (!hasPermission(profile?.role, "seo:manage")) {
    return (
      <AccessDeniedCard
        message="Google Search Console integration management is restricted to Pharmacy Admins, Organization Admins, and Master Admins."
        fallbackPath="/portal"
      />
    );
  }
  return <OwnerSearchConsolePage />;
}

function OwnerBusinessProfileRouteGuard() {
  const { profile } = useAuth();
  if (!hasPermission(profile?.role, "gbp:manage")) {
    return (
      <AccessDeniedCard
        message="Google Business Profile management is restricted to Pharmacy Admins, Organization Admins, and Master Admins."
        fallbackPath="/portal"
      />
    );
  }
  return <OwnerBusinessProfilePage />;
}

function OwnerSeoAndAnalyticsGuard({ mode }: { mode: "seo" | "analytics" }) {
  const { profile } = useAuth();
  if (!hasPermission(profile?.role, "seo:manage")) {
    return (
      <AccessDeniedCard
        message="SEO configuration and website analytics are restricted to Pharmacy Admins, Organization Admins, and Master Admins."
        fallbackPath="/portal"
      />
    );
  }
  return mode === "seo" ? <OwnerSeoManagerPage /> : <OwnerAnalyticsDashboardPage />;
}

function OwnerBillingRouteGuard() {
  const { profile } = useAuth();
  if (!hasPermission(profile?.role, "billing:manage_own")) {
    return (
      <AccessDeniedCard
        message="Subscription and billing management is restricted to Pharmacy Admins, Organization Admins, and Master Admins."
        fallbackPath="/portal"
      />
    );
  }
  return <OwnerBillingPage />;
}

export function AppRoutes() {
  const tenantResolution = useTenant();

  if (tenantResolution.status === "loading") {
    return (
      <div className="mx-auto max-w-5xl p-8">
        <DashboardLoadingSkeleton />
      </div>
    );
  }

  // Custom pharmacy domain routing: never expose PRIOSIS platform or admin routes on tenant domains.
  if (tenantResolution.classification === "tenant") {
    return (
      <Routes>
        <Route path="/*" element={<PublicPharmacySitePage resolution={tenantResolution} />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route element={<PublicPlatformLayout />}>
        <Route path="/" element={<PlatformLandingPage />} />
        <Route path="/privacy-policy" element={<PublicLegalPage policyType="privacy_policy" />} />
        <Route path="/terms-and-conditions" element={<PublicLegalPage policyType="terms_of_service" />} />
        <Route path="/refund-policy" element={<PublicLegalPage policyType="refund_policy" />} />
        <Route path="/subscription-policy" element={<PublicLegalPage policyType="subscription_policy" />} />
        <Route path="/cookie-policy" element={<PublicLegalPage policyType="cookie_policy" />} />
        <Route path="/acceptable-use-policy" element={<PublicLegalPage policyType="acceptable_use_policy" />} />
        <Route path="/disclaimer" element={<PublicLegalPage policyType="disclaimer" />} />
        <Route path="/data-deletion" element={<PublicLegalPage policyType="data_deletion" />} />
        <Route path="/about" element={<PublicLegalPage policyType="about_page" />} />
        <Route path="/contact" element={<ContactPage />} />
      </Route>

      {/* Slug-based development preview for PUBLISHED pharmacy websites only */}
      <Route path="/site/:slug/*" element={<PublicPharmacySitePage />} />

      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route
          path="/onboarding"
          element={
            <AuthGuard>
              <OnboardingPage />
            </AuthGuard>
          }
        />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
      </Route>

      <Route
        path="/admin"
        element={
          <AuthGuard>
            <RoleGuard allowedRoles={["super_admin"]} redirectOnDenied>
              <AdminLayout />
            </RoleGuard>
          </AuthGuard>
        }
      >
        <Route index element={<MasterOverviewPage />} />
        <Route path="pharmacies" element={<PharmaciesListPage />} />
        <Route path="pharmacies/new" element={<AddPharmacyPage />} />
        <Route path="pharmacies/:pharmacyId" element={<PharmacyDetailsPage />} />
        <Route path="pharmacies/:pharmacyId/edit" element={<EditPharmacyPage />} />
        <Route path="organizations" element={<OrganizationsPage />} />
        <Route path="organizations/:orgId" element={<OrganizationDetailsPage />} />
        <Route path="website-builder" element={<MasterWebsiteBuilderPage />} />
        <Route path="website-builder/:pharmacyId/preview" element={<WebsitePreviewPage />} />
        <Route path="domains" element={<DomainManagerPage />} />
        <Route path="domains/:domainId" element={<DomainDetailsPage />} />
        <Route path="google-search-console" element={<MasterSearchConsolePage />} />
        <Route path="google-business" element={<MasterBusinessProfilePage />} />
        <Route path="compliance" element={<MasterComplianceManagerPage />} />
        <Route path="compliance/:pharmacyId" element={<MasterPharmacyCompliancePage />} />
        <Route path="documents" element={<MasterDocumentsPage />} />
        <Route path="users" element={<UsersRolesPage />} />
        <Route path="analytics" element={<MasterAnalyticsDashboardPage />} />
        <Route path="subscriptions" element={<MasterBillingDashboardPage />} />
        <Route path="audit-logs" element={<AuditLogsPage />} />
        <Route
          path="settings"
          element={<PlatformSiteSettingsPage />}
        />
      </Route>

      <Route
        path="/portal"
        element={
          <AuthGuard>
            <RoleGuard
              allowedRoles={["organization_admin", "pharmacy_admin", "pharmacy_staff"]}
              requirePharmacyMembership
            >
              <OwnerLayout />
            </RoleGuard>
          </AuthGuard>
        }
      >
        <Route index element={<OwnerOverviewPage />} />
        <Route path="profile" element={<PharmacyProfilePage />} />
        <Route path="branches" element={<OrganizationDetailsPage />} />
        <Route path="branding" element={<BrandingEditorPage />} />
        <Route path="website-builder" element={<WebsiteBuilderPage />} />
        <Route path="domain" element={<OwnerDomainPage />} />
        <Route path="seo" element={<OwnerSeoAndAnalyticsGuard mode="seo" />} />
        <Route path="analytics" element={<OwnerSeoAndAnalyticsGuard mode="analytics" />} />
        <Route path="google-search-console" element={<OwnerSearchConsoleRouteGuard />} />
        <Route path="google-business-profile" element={<OwnerBusinessProfileRouteGuard />} />
        <Route path="billing" element={<OwnerBillingRouteGuard />} />
        <Route path="compliance-center" element={<ComplianceCenterPage />} />
        <Route path="licences" element={<OwnerLicencesPage />} />
        <Route path="pharmacists" element={<OwnerPharmacistsPage />} />
        <Route path="compliance" element={<OwnerCompliancePage />} />
        <Route path="stock" element={<OwnerStockPage />} />
        <Route path="hospital-pricing" element={<HospitalPricingRouteGuard />} />
        <Route path="documents" element={<OwnerDocumentsPage />} />
        <Route path="preview" element={<WebsitePreviewPage />} />
        <Route path="publication" element={<WebsitePublicationPage />} />
        <Route path="history" element={<OwnerUpdateHistoryPage />} />
        <Route path="settings" element={<AccountSettingsPage />} />
      </Route>

      <Route
        path="/unauthorized"
        element={
          <AccessDeniedCard
            message="Your account is not authorized for the requested area."
            fallbackPath="/"
          />
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}



