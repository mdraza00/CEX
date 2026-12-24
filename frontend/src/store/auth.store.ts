import { create } from "zustand";
import { authApi } from "@/api";
import type { ILoginBody, ISignupBody, IUser } from "@/types";

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

type AuthState = {
  user: IUser | null;
  status: AuthStatus;
  checkSession: () => Promise<void>;
  login: (body: ILoginBody) => Promise<void>;
  signup: (body: ISignupBody) => Promise<void>;
  logout: () => Promise<void>;
};

export const useAuthStore = create<AuthState>()((set) => ({
  user: null,
  status: "loading",

  checkSession: async () => {
    try {
      const { user } = await authApi.me();
      set({ user, status: "authenticated" });
    } catch {
      set({ user: null, status: "unauthenticated" });
    }
  },

  // login and signup rethrow so the form can show field errors.
  login: async (body) => {
    const { user } = await authApi.login(body);
    set({ user, status: "authenticated" });
  },

  signup: async (body) => {
    const { user } = await authApi.signup(body);
    set({ user, status: "authenticated" });
  },

  logout: async () => {
    try {
      await authApi.logout();
    } finally {
      set({ user: null, status: "unauthenticated" });
    }
  },
}));
