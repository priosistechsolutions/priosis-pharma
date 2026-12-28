
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { isSupabaseConfigured } from "@/lib/env";
import { getSupabaseClient } from "@/services/supabaseClient";
import { fetchAuthenticatedUserContext } from "@/modules/auth/authService";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import type { AuthState } from "@/types/auth";

const ACTIVE_PHARMACY_STORAGE_KEY = "priosis_active_pharmacy_id";

const initialAuthState: AuthState = {
  isLoading: true,
  isConfigured: isSupabaseConfigured,
  isAuthenticated: false,
  userId: null,
  email: null,
  profile: null,
  memberships: [],
  activePharmacyId: null,
  error: null,
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>(initialAuthState);

  const resolveActivePharmacyId = useCallback(
    (membershipPharmacyIds: string[]): string | null => {
      if (membershipPharmacyIds.length === 0) return null;

      const saved =
        typeof window !== "undefined"
          ? window.sessionStorage.getItem(ACTIVE_PHARMACY_STORAGE_KEY)
          : null;

      if (saved && membershipPharmacyIds.includes(saved)) {
        return saved;
      }

      return membershipPharmacyIds[0];
    },
    []
  );

  const loadSessionAndProfile = useCallback(async () => {
    console.warn(
      "[PRIOSIS AUTH] loadSessionAndProfile START",
      new Date().toISOString()
    );

    const supabase = getSupabaseClient();

    if (!supabase) {
      console.warn("[PRIOSIS AUTH] Supabase client unavailable");

      setState({
        ...initialAuthState,
        isLoading: false,
        isConfigured: false,
      });
      return;
    }

    setState((prev) => ({ ...prev, isLoading: true, error: null }));

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError) {
        throw sessionError;
      }

      if (!session?.user) {
        console.warn("[PRIOSIS AUTH] No active session");

        setState({
          ...initialAuthState,
          isLoading: false,
          isConfigured: true,
        });
        return;
      }

      console.warn("[PRIOSIS AUTH] Loading user context");

      const { profile, memberships } = await fetchAuthenticatedUserContext(
        session.user.id
      );

      const validIds = memberships.map((m) => m.pharmacy_id);
      const activePharmacyId = resolveActivePharmacyId(validIds);

      console.warn("[PRIOSIS AUTH] User context loaded");

      setState({
        isLoading: false,
        isConfigured: true,
        isAuthenticated: Boolean(profile && profile.is_active),
        userId: session.user.id,
        email: session.user.email ?? profile?.email ?? null,
        profile,
        memberships,
        activePharmacyId,
        error:
          profile && !profile.is_active
            ? "Your account has been deactivated. Contact a PRIOSIS administrator."
            : null,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to initialize authentication.";

      console.error("[PRIOSIS AUTH] Loading failed:", message);

      setState({
        ...initialAuthState,
        isLoading: false,
        isConfigured: true,
        error: message,
      });
    }
  }, [resolveActivePharmacyId]);

  useEffect(() => {
    console.warn("[PRIOSIS AUTH] AuthProvider effect START");

    void loadSessionAndProfile();

    const supabase = getSupabaseClient();
    if (!supabase) return;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, _session) => {
      console.warn(
        "[PRIOSIS AUTH EVENT]",
        event,
        new Date().toISOString()
      );

      void loadSessionAndProfile();
    });

    return () => {
      console.warn("[PRIOSIS AUTH] AuthProvider effect CLEANUP");
      subscription.unsubscribe();
    };
  }, [loadSessionAndProfile]);

  const setActivePharmacyId = useCallback(
    (pharmacyId: string) => {
      const allowed = state.memberships.some(
        (m) => m.pharmacy_id === pharmacyId && m.is_active
      );

      if (!allowed) return;

      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          ACTIVE_PHARMACY_STORAGE_KEY,
          pharmacyId
        );
      }

      setState((prev) => ({
        ...prev,
        activePharmacyId: pharmacyId,
      }));
    },
    [state.memberships]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      refreshAuth: loadSessionAndProfile,
      setActivePharmacyId,
    }),
    [state, loadSessionAndProfile, setActivePharmacyId]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}
