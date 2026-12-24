import { AuthLayout, submitButtonClass } from "@/components";
import { useAuthStore } from "@/store";

export function Home() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  if (!user) return null;

  return (
    <AuthLayout title={`Welcome, ${user.name}`}>
      <p className="text-center text-sm text-[#606060]">Signed in as {user.email}</p>
      <button type="button" onClick={() => logout()} className={submitButtonClass}>
        Log out
      </button>
    </AuthLayout>
  );
}
