import type { IApiError } from "@/types";
import axios, { type AxiosError } from "axios";

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public fieldErrors: Record<string, string[] | undefined> = {},
    public status?: number,
  ) {
    super(message);
  }
}

export const api = axios.create({
  baseURL: process.env.BUN_BASE_URL,
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
});

// Turn every failed request into an ApiRequestError so callers handle one shape.
api.interceptors.response.use(
  (response) => response,
  (error: AxiosError<IApiError>) => {
    if (!error.response) {
      return Promise.reject(new ApiRequestError("Could not reach the server"));
    }
    const data = error.response.data;
    return Promise.reject(
      new ApiRequestError(
        data?.message ?? "Something went wrong",
        data?.errors,
        error.response.status,
      ),
    );
  },
);
