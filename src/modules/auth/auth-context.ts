import type {
  BillingSessionAuthorization,
} from "@/lib/billingSessionAuthorization";

import { createContext } from "react";
import type { AuthState } from "@/types/auth";

export interface AuthContextValue extends AuthState {
  capturePaymentSession?: (
    accountId: string
  ) => BillingSessionAuthorization | null;
  paymentReady?: boolean;
  canStartPayment?: (accountId: string) => boolean;
  refreshAuth: () => Promise<void>;
  setActivePharmacyId: (pharmacyId: string) => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
