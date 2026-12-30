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
import { createPaymentSessionGuard } from "@/lib/paymentSessionGuard";
import { getPaymentSessionIdentity } from "@/lib/paymentSessionIdentity";

import {
  clearActivePharmacySelection,
  readActivePharmacySelection,
  saveActivePharmacySelection,
} from "@/lib/activePharmacyStorage";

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

  const [paymentSessionGuard] = useState(
    createPaymentSessionGuard
  );

  const [paymentAuthorization, setPaymentAuthorization] =
    useState<ReturnType<typeof paymentSessionGuard.getAuthorization>>(null);

  const [paymentReady, setPaymentReady] = useState(false);

  const mountedRef = useRef(false);
  const requestIdRef = useRef(0);
  const currentUserIdRef = useRef<string | null>(null);
  const activePharmacyIdRef = useRef<string | null>(null);

  const selectionAuthorizationRef = useRef<{
    accountId: string;
    generation: number;
    allowedIds: string[];
  } | null>(null);

  const [selectionGeneration, setSelectionGeneration] =
    useState(0);

  const resolveActivePharmacyId = useCallback(
    (
      accountId: string,
      membershipPharmacyIds: string[]
    ): string | null => {
      const saved = readActivePharmacySelection(
        accountId,
        membershipPharmacyIds
      );

      return saved ?? membershipPharmacyIds[0] ?? null;
    },
    []
  );

  const loadSessionAndProfile = useCallback(
    async (showLoading = true): Promise<void> => {
      if (!mountedRef.current) return;

      const requestId = ++requestIdRef.current;
      selectionAuthorizationRef.current = null;
      setPaymentReady(false);

      const supabase = getSupabaseClient();

      if (!supabase) {
        if (!mountedRef.current) return;

        paymentSessionGuard.invalidate();

        clearActivePharmacySelection();
        currentUserIdRef.current = null;
        activePharmacyIdRef.current = null;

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
          paymentSessionGuard.invalidate();
          clearActivePharmacySelection();
          currentUserIdRef.current = null;
          activePharmacyIdRef.current = null;

          setState({
            ...initialAuthState,
            isLoading: false,
            isConfigured: true,
          });
          return;
        }

        const userId = session.user.id;

        const paymentSessionId = getPaymentSessionIdentity(
          session.access_token,
          userId
        );

        if (
          !paymentSessionId ||
          !paymentSessionGuard.matchesSession(
            userId,
            paymentSessionId
          )
        ) {
          paymentSessionGuard.invalidate();
        }

        if (currentUserIdRef.current !== userId) {
          paymentSessionGuard.invalidate();
          if (currentUserIdRef.current !== null) {
            clearActivePharmacySelection();
          }

          currentUserIdRef.current = null;
          activePharmacyIdRef.current = null;

          setState({
            ...initialAuthState,
            isLoading: true,
            isConfigured: true,
          });
        }

        const { profile, memberships } =
          await fetchAuthenticatedUserContext(userId);

        if (!mountedRef.current || requestId !== requestIdRef.current) {
          return;
        }

        if (!profile || profile.id !== userId) {
          throw new Error("Authenticated profile identity could not be verified.");
        }

        const validIds = memberships
          .filter(
            (membership) =>
              membership.is_active &&
              membership.user_id === userId &&
              profile.is_active
          )
          .map((membership) => membership.pharmacy_id);

        const previousActiveId =
          currentUserIdRef.current === userId
            ? activePharmacyIdRef.current
            : null;

        const activePharmacyId =
          previousActiveId && validIds.includes(previousActiveId)
            ? previousActiveId
            : resolveActivePharmacyId(userId, validIds);

        currentUserIdRef.current = userId;
        activePharmacyIdRef.current = activePharmacyId;

        if (!profile.is_active) {
          paymentSessionGuard.invalidate();
          clearActivePharmacySelection();
        } else {
          if (paymentSessionId) {
            paymentSessionGuard.authorize(
              userId,
              paymentSessionId
            );
          } else {
            paymentSessionGuard.invalidate();
          }
        }

        selectionAuthorizationRef.current =
          profile.is_active
            ? {
                accountId: userId,
                generation: requestId,
                allowedIds: validIds,
              }
            : null;

        setPaymentAuthorization(
          paymentSessionGuard.getAuthorization()
        );

        setPaymentReady(
          profile.is_active === true &&
          paymentSessionGuard.getAuthorization() !== null
        );

        setSelectionGeneration(requestId);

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

        paymentSessionGuard.invalidate();

        console.error("[PRIOSIS AUTH] Loading failed:", message);

        clearActivePharmacySelection();
        currentUserIdRef.current = null;
        activePharmacyIdRef.current = null;

        setState({
          ...initialAuthState,
          isLoading: false,
          isConfigured: true,
          error: "Unable to verify your account. Please sign in again.",
        });
      }
    },
    [resolveActivePharmacyId, paymentSessionGuard]
  );

  useEffect(() => {
    mountedRef.current = true;

    const supabase = getSupabaseClient();

    if (!supabase) {
      void loadSessionAndProfile();

      return () => {
        mountedRef.current = false;
        paymentSessionGuard.invalidate();
        requestIdRef.current += 1;
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mountedRef.current) return;

      if (event === "SIGNED_OUT") {
        setPaymentReady(false);
        paymentSessionGuard.invalidate();
        selectionAuthorizationRef.current = null;
        clearActivePharmacySelection();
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
        const nextUserId = session?.user?.id ?? null;

        const nextPaymentSessionId = nextUserId
          ? getPaymentSessionIdentity(
              session?.access_token,
              nextUserId
            )
          : null;

        if (
          !nextUserId ||
          !nextPaymentSessionId ||
          !paymentSessionGuard.matchesSession(
            nextUserId,
            nextPaymentSessionId
          )
        ) {
          paymentSessionGuard.invalidate();
        }

        const accountChanged =
          nextUserId !== currentUserIdRef.current;

        const eventRequestId = ++requestIdRef.current;
        selectionAuthorizationRef.current = null;
        setPaymentReady(false);

        if (accountChanged || !nextUserId) {
          paymentSessionGuard.invalidate();
          if (currentUserIdRef.current !== null || !nextUserId) {
            clearActivePharmacySelection();
          }

          currentUserIdRef.current = null;
          activePharmacyIdRef.current = null;

          setState({
            ...initialAuthState,
            isLoading: Boolean(nextUserId),
            isConfigured: true,
          });
        }

        if (!nextUserId) {
          return;
        }

        setTimeout(() => {
          if (
            mountedRef.current &&
            eventRequestId === requestIdRef.current
          ) {
            void loadSessionAndProfile(false);
          }
        }, 0);
      }
    });

    void loadSessionAndProfile(true);

    return () => {
      mountedRef.current = false;
      paymentSessionGuard.invalidate();
      selectionAuthorizationRef.current = null;
      requestIdRef.current += 1;
      subscription.unsubscribe();
    };
  }, [loadSessionAndProfile, paymentSessionGuard]);

  const refreshAuth = useCallback(async () => {
    await loadSessionAndProfile(true);
  }, [loadSessionAndProfile]);

  const setActivePharmacyId = useCallback(
    (pharmacyId: string) => {
      const accountId = state.userId;
      const authorization =
        selectionAuthorizationRef.current;

      if (
        !mountedRef.current ||
        !state.isAuthenticated ||
        state.isLoading ||
        !accountId ||
        currentUserIdRef.current !== accountId ||
        !authorization ||
        authorization.accountId !== accountId ||
        authorization.generation !== selectionGeneration ||
        authorization.generation !== requestIdRef.current
      ) {
        return;
      }

      const allowedIds = authorization.allowedIds;

      if (!allowedIds.includes(pharmacyId)) return;

      saveActivePharmacySelection(
        accountId,
        pharmacyId,
        allowedIds
      );

      activePharmacyIdRef.current = pharmacyId;

      setState((prev) => {
        if (
          !prev.isAuthenticated ||
          prev.isLoading ||
          prev.userId !== accountId ||
          !prev.memberships.some(
            (membership) =>
              membership.is_active &&
              membership.user_id === accountId &&
              membership.pharmacy_id === pharmacyId
          )
        ) {
          return prev;
        }

        return {
          ...prev,
          activePharmacyId: pharmacyId,
        };
      });
    },
    [
      selectionGeneration,
      state.userId,
      state.isAuthenticated,
      state.isLoading,
    ]
  );


  const capturePaymentSession = useCallback(
    (accountId: string) => {
      if (
        !mountedRef.current ||
        currentUserIdRef.current !== accountId ||
        !selectionAuthorizationRef.current ||
        selectionAuthorizationRef.current.accountId !== accountId ||
        selectionAuthorizationRef.current.generation !== requestIdRef.current ||
        !paymentAuthorization ||
        paymentAuthorization.accountId !== accountId ||
        !paymentAuthorization.isCurrent()
      ) {
        return null;
      }

      return paymentAuthorization;
    },
    [paymentAuthorization]
  );

  const canStartPayment = useCallback(
    (accountId: string): boolean =>
      capturePaymentSession(accountId) !== null,
    [capturePaymentSession]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      refreshAuth,
      setActivePharmacyId,
      capturePaymentSession,
      canStartPayment,
      paymentReady,
    }),
    [
      state,
      refreshAuth,
      setActivePharmacyId,
      capturePaymentSession,
      canStartPayment,
      paymentReady,
    ]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}
