import { createContext } from "react";
import type { AuthState } from "@/types/auth";

export interface AuthContextValue extends AuthState {
  refreshAuth: () => Promise<void>;
  setActivePharmacyId: (pharmacyId: string) => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
