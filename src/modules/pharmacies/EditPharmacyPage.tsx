import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { getPharmacyById, updatePharmacy, type PharmacyFormInput } from "@/services/pharmacyService";
import { listOrganizations } from "@/services/organizationService";
import type { Organization, Pharmacy } from "@/types/database";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, ErrorState } from "@/components/common/States";
import { PharmacyForm } from "@/modules/pharmacies/PharmacyForm";

export function EditPharmacyPage() {
  const { pharmacyId } = useParams<{ pharmacyId: string }>();
  const navigate = useNavigate();

  const [pharmacy, setPharmacy] = useState<Pharmacy | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!pharmacyId) return;
    let active = true;
    setIsLoading(true);
    Promise.all([getPharmacyById(pharmacyId), listOrganizations()])
      .then(([pharm, orgs]) => {
        if (!active) return;
        setPharmacy(pharm);
        setOrganizations(orgs);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : "Failed to load pharmacy.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [pharmacyId]);

  const handleSave = async (values: PharmacyFormInput) => {
    if (!pharmacyId) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const updated = await updatePharmacy(pharmacyId, values);
      toast.success(`${updated.pharmacy_name} updated.`);
      navigate(`/admin/pharmacies/${updated.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to update pharmacy.";
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) return <DashboardLoadingSkeleton />;
  if (loadError || !pharmacy) {
    return <ErrorState message={loadError ?? "Pharmacy not found."} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Edit ${pharmacy.pharmacy_name}`}
        description={`Code: ${pharmacy.pharmacy_code} • Slug: /${pharmacy.slug}`}
      />
      <PharmacyForm
        mode="edit"
        initialData={pharmacy}
        organizations={organizations}
        isSubmitting={isSubmitting}
        errorMessage={submitError}
        onSubmit={handleSave}
        onCancel={() => navigate(`/admin/pharmacies/${pharmacy.id}`)}
      />
    </div>
  );
}
