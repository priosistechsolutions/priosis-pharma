import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { createPharmacy, type PharmacyFormInput } from "@/services/pharmacyService";
import { listOrganizations } from "@/services/organizationService";
import type { Organization } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton } from "@/components/common/States";
import { PharmacyForm } from "@/modules/pharmacies/PharmacyForm";

export function AddPharmacyPage() {
  const { userId } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const lockedOrganizationId = searchParams.get("organizationId");

  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [loadingOrgs, setLoadingOrgs] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listOrganizations()
      .then((rows) => {
        if (active) setOrganizations(rows);
      })
      .catch((err) => {
        if (active) {
          setErrorMessage(err instanceof Error ? err.message : "Unable to load organizations.");
        }
      })
      .finally(() => {
        if (active) setLoadingOrgs(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleCreate = async (values: PharmacyFormInput) => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const created = await createPharmacy(values, userId);
      toast.success(`${created.pharmacy_name} (${created.pharmacy_code}) created.`);
      navigate(`/admin/pharmacies/${created.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to create pharmacy.";
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loadingOrgs) {
    return <DashboardLoadingSkeleton />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={lockedOrganizationId ? "Add Organization Pharmacy Branch" : "Add Pharmacy"}
        description="Register a new retail or hospital pharmacy tenant with strict validation and isolation."
      />
      <PharmacyForm
        mode="create"
        organizations={organizations}
        lockedOrganizationId={lockedOrganizationId}
        isSubmitting={isSubmitting}
        errorMessage={errorMessage}
        onSubmit={handleCreate}
        onCancel={() =>
          navigate(lockedOrganizationId ? `/admin/organizations/${lockedOrganizationId}` : "/admin/pharmacies")
        }
      />
    </div>
  );
}
