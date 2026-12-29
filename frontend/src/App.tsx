import "./index.css";
import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, Outlet } from "react-router";
import { History, Home, Login, Signup, Trade, Wallet } from "./screens";
import { GuestRoute, ProtectedRoute } from "./routes/guards";
import { useAuthStore } from "./store";

export function App() {
  const checkSession = useAuthStore((s) => s.checkSession);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<GuestRoute />}>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          <Route path="/" element={<Home />} />
          <Route path="/trade/:symbol" element={<Trade />} />
          <Route path="/wallet" element={<Wallet />} />
          <Route path="/history" element={<History />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
