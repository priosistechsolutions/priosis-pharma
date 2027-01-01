import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Cookie, ShieldCheck, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { recordLegalConsent } from "@/services/legalService";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

const STORAGE_KEY = "priosis_cookie_preferences_v1";
export const OPEN_COOKIE_BANNER_EVENT = "priosis:open-cookie-preferences";

interface StoredCookiePreferences {
  essential: true;
  optionalAnalytics: boolean;
  savedAt: string;
}

export function CookieConsentBanner() {
  const { isAuthenticated } = useAuth();
  const [open, setOpen] = useState(false);
  const [showCustomize, setShowCustomize] = useState(false);
  const [optionalAnalytics, setOptionalAnalytics] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        setOpen(true);
      } else {
        const parsed = JSON.parse(raw) as Partial<StoredCookiePreferences>;
        setOptionalAnalytics(Boolean(parsed.optionalAnalytics));
      }
    } catch {
      setOpen(true);
    }

    const handleOpen = () => {
      setShowCustomize(true);
      setOpen(true);
    };
    window.addEventListener(OPEN_COOKIE_BANNER_EVENT, handleOpen);
    return () => {
      window.removeEventListener(OPEN_COOKIE_BANNER_EVENT, handleOpen);
    };
  }, []);

  const persistChoice = async (analyticsOptIn: boolean) => {
    const next: StoredCookiePreferences = {
      essential: true,
      optionalAnalytics: analyticsOptIn,
      savedAt: new Date().toISOString(),
    };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore browser storage quota issues
    }
    setOptionalAnalytics(analyticsOptIn);
    setOpen(false);
    setShowCustomize(false);

    if (isAuthenticated) {
      await recordLegalConsent({
        consentKind: "cookie_preferences",
        sourceFlow: "cookie_banner",
        marketingOptIn: analyticsOptIn,
        metadata: next as unknown as Record<string, unknown>,
      }).catch(() => {
        // Non-blocking audit record
      });
    }
  };

  if (!open) return null;

  return (
    <aside
      aria-label="Cookie & Browser Storage Preferences"
      className="fixed bottom-4 left-4 z-40 max-w-md rounded-xl border border-border bg-card p-4 text-xs shadow-xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <Cookie className="h-4 w-4 text-teal-600" />
          <span>Cookie &amp; Browser Storage Notice</span>
        </div>
        <button
          type="button"
          onClick={() => void persistChoice(false)}
          aria-label="Use essential storage only"
          className="rounded p-1 text-muted-foreground hover:bg-muted"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <p className="mt-2 leading-relaxed text-muted-foreground">
        PRIOSIS PHARMA uses strictly necessary authentication and workspace storage. Non-essential tracking cookies are inactive by default. Review our{" "}
        <Link to="/cookie-policy" className="font-medium text-teal-600 hover:underline">
          Cookie Policy
        </Link>{" "}
        and{" "}
        <Link to="/privacy-policy" className="font-medium text-teal-600 hover:underline">
          Privacy Policy
        </Link>
        .
      </p>

      {showCustomize && (
        <div className="mt-3 space-y-2 rounded-lg border bg-muted/20 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="font-medium text-foreground">Essential Auth &amp; Security</p>
              <p className="text-[11px] text-muted-foreground">Always active for sessions &amp; tenant isolation</p>
            </div>
            <ShieldCheck className="h-4 w-4 text-teal-600" />
          </div>
          <div className="flex items-center justify-between gap-2 border-t pt-2">
            <div>
              <p className="font-medium text-foreground">Optional Diagnostics Telemetry</p>
              <p className="text-[11px] text-muted-foreground">Off by default; no third-party ad cookies used</p>
            </div>
            <Switch
              aria-label="Toggle optional diagnostics cookies"
              checked={optionalAnalytics}
              onCheckedChange={setOptionalAnalytics}
            />
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="teal" onClick={() => void persistChoice(false)}>
          Essential Only
        </Button>
        {showCustomize ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void persistChoice(optionalAnalytics)}
          >
            Save Preferences
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setShowCustomize(true)}
          >
            Manage Preferences
          </Button>
        )}
      </div>
    </aside>
  );
}
