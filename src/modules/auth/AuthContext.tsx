import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isSupabaseConfigured } from "@/lib/env";
import { getSupabaseClient } from "@/services/supabaseClient";
import { fetchAuthenticatedUserContext } from "@/modules/auth/authService";
import {
  AuthContext,
  type AuthContextValue,
} from "@/modules/auth/auth-context";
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

  const mountedRef = useRef(false);
  const requestIdRef = useRef(0);
  const currentUserIdRef = useRef<string | null>(null);
  const activePharmacyIdRef = useRef<string | null>(null);

  activePharmacyIdRef.current = state.activePharmacyId;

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

  const loadSessionAndProfile = useCallback(
    async (showLoading = true): Promise<void> => {
      const requestId = ++requestIdRef.current;
      const supabase = getSupabaseClient();

      if (!supabase) {
        if (!mountedRef.current) return;

        currentUserIdRef.current = null;

        setState({
          ...initialAuthState,
          isLoading: false,
          isConfigured: false,
        });
        return;
      }

      if (showLoading) {
        setState((prev) => ({
          ...prev,
          isLoading: true,
          error: null,
        }));
      }

      try {
        const {
          data: { session },
          error: sessionError,
        } = await supabase.auth.getSession();

        if (sessionError) throw sessionError;

        if (!mountedRef.current || requestId !== requestIdRef.current) {
          return;
        }

        if (!session?.user) {
          currentUserIdRef.current = null;

          setState({
            ...initialAuthState,
            isLoading: false,
            isConfigured: true,
          });
          return;
        }

        const userId = session.user.id;

        const { profile, memberships } =
          await fetchAuthenticatedUserContext(userId);

        if (!mountedRef.current || requestId !== requestIdRef.current) {
          return;
        }

        const validIds = memberships.map(
          (membership) => membership.pharmacy_id
        );

        const previousActiveId =
          currentUserIdRef.current === userId
            ? activePharmacyIdRef.current
            : null;

        const activePharmacyId =
          previousActiveId && validIds.includes(previousActiveId)
            ? previousActiveId
            : resolveActivePharmacyId(validIds);

        currentUserIdRef.current = userId;

        setState({
          isLoading: false,
          isConfigured: true,
          isAuthenticated: Boolean(profile && profile.is_active),
          userId,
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
        if (!mountedRef.current || requestId !== requestIdRef.current) {
          return;
        }

        const message =
          err instanceof Error
            ? err.message
            : "Failed to initialize authentication.";

        console.error("[PRIOSIS AUTH] Loading failed:", message);

        setState((prev) => ({
          ...prev,
          isLoading: false,
          isConfigured: true,
          error: message,
        }));
      }
    },
    [resolveActivePharmacyId]
  );

  useEffect(() => {
    mountedRef.current = true;

    const supabase = getSupabaseClient();

    if (!supabase) {
      void loadSessionAndProfile();

      return () => {
        mountedRef.current = false;
        requestIdRef.current += 1;
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        requestIdRef.current += 1;
        currentUserIdRef.current = null;
        activePharmacyIdRef.current = null;

        setState({
          ...initialAuthState,
          isLoading: false,
          isConfigured: true,
        });

        return;
      }

      if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "USER_UPDATED"
      ) {
        void loadSessionAndProfile(false);
      }
    });

    void loadSessionAndProfile(true);

    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      subscription.unsubscribe();
    };
  }, [loadSessionAndProfile]);

  const refreshAuth = useCallback(async () => {
    await loadSessionAndProfile(true);
  }, [loadSessionAndProfile]);

  const setActivePharmacyId = useCallback(
    (pharmacyId: string) => {
      const allowed = state.memberships.some(
        (membership) =>
          membership.pharmacy_id === pharmacyId && membership.is_active
      );

      if (!allowed) return;

      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          ACTIVE_PHARMACY_STORAGE_KEY,
          pharmacyId
        );
      }

      activePharmacyIdRef.current = pharmacyId;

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
      refreshAuth,
      setActivePharmacyId,
    }),
    [state, refreshAuth, setActivePharmacyId]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}
