import { Navigate, Outlet, useLocation } from "react-router";
import { useAuthStore } from "@/store";

type FromState = { from?: { pathname: string } } | null;

// Only for logged-in users; others go to /login and come back afterwards.
export function ProtectedRoute() {
  const status = useAuthStore((s) => s.status);
  const location = useLocation();

  if (status === "loading") return null;
  if (status !== "authenticated") {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  return <Outlet />;
}

// Only for logged-out users (login, signup); others go back where they came from.
export function GuestRoute() {
  const status = useAuthStore((s) => s.status);
  const location = useLocation();

  if (status === "loading") return null;
  if (status === "authenticated") {
    const from = (location.state as FromState)?.from?.pathname ?? "/";
    return <Navigate to={from} replace />;
  }
  return <Outlet />;
}
