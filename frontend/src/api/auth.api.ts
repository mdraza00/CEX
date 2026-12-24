import type { ILoginBody, ISignupBody, IUser } from "@/types";
import { api } from "./api";

export const authApi = {
  signup: async function (body: ISignupBody) {
    return api.post<{ user: IUser }>("/auth/signup", body).then((r) => r.data);
  },
  login: async function (body: ILoginBody) {
    return api.post<{ user: IUser }>("/auth/login", body).then((r) => r.data);
  },
  logout: async function () {
    return api.post<void>("/auth/logout").then(() => undefined);
  },
  me: async function () {
    return api.get<{ user: IUser }>("/auth/me").then((r) => r.data);
  },
};
