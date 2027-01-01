import { useState, type FormEvent } from "react";
import { Store, Hospital, ArrowRight, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { checkOnboardingSlugAvailability } from "@/services/billingService";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  pharmacyOnboardingSchema,
  type PharmacyOnboardingDetails,
} from "@/lib/validation";

interface PharmacyOnboardingFormProps {
  accountEmail: string;
  ownerName: string;
  initialDetails?: PharmacyOnboardingDetails;
  onContinue: (details: PharmacyOnboardingDetails) => void;
}

type FormValues = PharmacyOnboardingDetails;

const fields = [
  { name: "pharmacy_name", label: "Pharmacy name", placeholder: "City Pharmacy" },
  { name: "organization_name", label: "Organization name", placeholder: "Business or legal name" },
  { name: "owner_name", label: "Owner name", placeholder: "Full name" },
  { name: "email", label: "Primary email", placeholder: "owner@example.com", type: "email" },
  { name: "phone", label: "Primary phone", placeholder: "+91", type: "tel" },
  { name: "address_line1", label: "Address line 1", placeholder: "Street and building" },
  { name: "address_line2", label: "Address line 2 (optional)", placeholder: "Landmark or locality" },
  { name: "city", label: "City", placeholder: "City" },
  { name: "district", label: "District", placeholder: "District" },
  { name: "state", label: "State", placeholder: "State" },
  { name: "postal_code", label: "PIN code", placeholder: "226001" },
  { name: "slug", label: "Preferred website slug", placeholder: "city-pharmacy" },
] as const;

export function PharmacyOnboardingForm({
  accountEmail,
  ownerName,
  initialDetails,
  onContinue,
}: PharmacyOnboardingFormProps) {
  const [values, setValues] = useState<FormValues>(() =>
    initialDetails ?? {
      pharmacy_name: "",
      pharmacy_type: "retail",
      organization_name: "",
      owner_name: ownerName,
      email: accountEmail,
      phone: "",
      address_line1: "",
      address_line2: "",
      city: "",
      district: "",
      state: "",
      postal_code: "",
      country: "India",
      slug: "",
    }
  );

  const [errors, setErrors] = useState<
    Partial<Record<keyof FormValues, string>>
  >({});

  const [formError, setFormError] = useState<string | null>(null);
  const [slugStatus, setSlugStatus] = useState<{
    checking: boolean;
    available?: boolean;
    message?: string;
  }>({ checking: false });

  function updateField<K extends keyof FormValues>(
    field: K,
    value: FormValues[K]
  ) {
    setValues((previous) => ({
      ...previous,
      [field]: value,
    }));

    setErrors((previous) => ({
      ...previous,
      [field]: undefined,
    }));

    if (field === "slug") {
      setSlugStatus({ checking: false });
    }

    setFormError(null);
  }

  async function handleCheckSlug() {
    const candidate = values.slug.trim().toLowerCase();
    if (!candidate) return;
    setSlugStatus({ checking: true });
    try {
      const result = await checkOnboardingSlugAvailability(candidate);
      setSlugStatus({
        checking: false,
        available: result.available,
        message: result.available
          ? `Slug "/site/${result.slug ?? candidate}" is available.`
          : result.message ||
            "This website slug is already in use or invalid. Choose another unique slug.",
      });
    } catch {
      setSlugStatus({
        checking: false,
        message: "Slug availability will be checked on activation.",
      });
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const result = pharmacyOnboardingSchema.safeParse(values);

    if (!result.success) {
      const nextErrors: Partial<Record<keyof FormValues, string>> = {};

      for (const issue of result.error.issues) {
        const field = issue.path[0] as keyof FormValues | undefined;

        if (field && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }

      setErrors(nextErrors);
      setFormError("Please review the highlighted pharmacy details.");
      return;
    }

    setErrors({});
    setFormError(null);
    onContinue(result.data);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-navy-900">
          Tell us about your pharmacy
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Enter your business details to find a compatible membership plan.
        </p>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold">Pharmacy type</legend>

        <div className="grid gap-3 sm:grid-cols-2">
          {(["retail", "hospital"] as const).map((type) => {
            const Icon = type === "retail" ? Store : Hospital;
            const selected = values.pharmacy_type === type;

            return (
              <button
                key={type}
                type="button"
                aria-pressed={selected}
                onClick={() => updateField("pharmacy_type", type)}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  selected
                    ? "border-teal-600 bg-teal-50"
                    : "border-border bg-white hover:border-teal-400"
                }`}
              >
                <Icon className="mb-2 h-6 w-6 text-teal-600" />
                <span className="block font-semibold">
                  {type === "retail" ? "Retail Pharmacy" : "Hospital Pharmacy"}
                </span>
                <span className="text-xs text-muted-foreground">
                  {type === "retail"
                    ? "Independent medical store"
                    : "Hospital-based pharmacy"}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((field) => {
          const id = `onboarding-${field.name}`;
          const error = errors[field.name];
          const optional = field.name === "address_line2";

          return (
            <div key={field.name} className="space-y-2">
              <Label htmlFor={id}>
                {field.label}
                {!optional && <span aria-hidden="true"> *</span>}
              </Label>

              <Input
                id={id}
                name={field.name}
                type={"type" in field ? field.type : "text"}
                value={values[field.name] ?? ""}
                placeholder={field.placeholder}
                required={!optional}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={(event) =>
                  updateField(field.name, event.target.value)
                }
              />

              {error && (
                <p id={`${id}-error`} className="text-xs text-red-600">
                  {error}
                </p>
              )}

              {field.name === "slug" && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      Hosted URL preview: <span className="font-mono">/site/{values.slug || "your-pharmacy"}</span>
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-teal-700"
                      disabled={slugStatus.checking || !values.slug.trim()}
                      onClick={() => void handleCheckSlug()}
                    >
                      {slugStatus.checking ? (
                        <>
                          <Loader2 className="mr-1 h-3 w-3 animate-spin" /> Checking...
                        </>
                      ) : (
                        "Check availability"
                      )}
                    </Button>
                  </div>
                  {slugStatus.message && (
                    <p
                      className={`flex items-center gap-1 text-xs ${
                        slugStatus.available
                          ? "text-emerald-700"
                          : slugStatus.available === false
                            ? "text-red-600"
                            : "text-muted-foreground"
                      }`}
                    >
                      {slugStatus.available ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      ) : slugStatus.available === false ? (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      ) : null}
                      {slugStatus.message}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}

        <div className="space-y-2">
          <Label htmlFor="onboarding-country">Country</Label>
          <Input
            id="onboarding-country"
            value="India"
            readOnly
          />
        </div>
      </div>

      {formError && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {formError}
        </p>
      )}

      <div className="flex justify-end border-t border-border pt-4">
        <Button type="submit" className="w-full gap-2 sm:w-auto">
          Continue to Membership Plans & 7-Day Trial
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>

      <p className="text-center text-xs text-muted-foreground">
        Multiple pharmacies may share the same business name. Every pharmacy receives its own permanent PRX account ID and unique website slug.
      </p>
    </form>
  );
}