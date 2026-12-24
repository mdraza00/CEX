import { useLayoutEffect, useState } from "react";
import z from "zod";
import { AuthField, AuthLayout, submitButtonClass } from "@/components";
import { ApiRequestError } from "@/api";
import { Link } from "react-router";
import { useAuthStore } from "@/store";
import { loginSchema } from "@/schema";

export function Login() {
  const login = useAuthStore((s) => s.login);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useLayoutEffect(() => {
    document.title =
      "Log in - Backpack: Crypto Exchange & Wallet | Solana, Ethereum & BTC";
  }, []);

  async function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError("");

    const parsed = loginSchema.safeParse({ email: email.trim(), password });
    if (!parsed.success) {
      const fe = z.flattenError(parsed.error).fieldErrors;
      setErrors({ email: fe.email?.[0], password: fe.password?.[0] });
      return;
    }
    setErrors({});

    setSubmitting(true);
    try {
      await login(parsed.data);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setFormError(err.message);
        setErrors({
          email: err.fieldErrors.email?.[0],
          password: err.fieldErrors.password?.[0],
        });
      } else {
        setFormError("Something went wrong");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout title="Log in">
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <AuthField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          placeholder="you@example.com"
          error={errors.email}
        />
        <AuthField
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          placeholder="Enter your Password"
          error={errors.password}
        />
        {formError && (
          <p className="text-xs text-[#b91c1c]" role="alert">
            {formError}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className={submitButtonClass}
        >
          {submitting ? "Logging in..." : "Log in"}
        </button>
      </form>
      <p className="text-center text-xs text-[#606060]">
        Don't have an account?{" "}
        <Link to="/signup" className="font-semibold text-[#171717] underline">
          Sign up
        </Link>
      </p>
    </AuthLayout>
  );
}
