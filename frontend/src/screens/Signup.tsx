import { useLayoutEffect, useState } from "react";
import z from "zod";
import { AuthField, AuthLayout, submitButtonClass } from "@/components";
import { ApiRequestError } from "@/api";
import { Link } from "react-router";
import { useAuthStore } from "@/store";
import { signupSchema } from "@/schema";

export function Signup() {
  const signup = useAuthStore((s) => s.signup);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useLayoutEffect(() => {
    document.title =
      "Sign up - Backpack: Crypto Exchange & Wallet | Solana, Ethereum & BTC";
  }, []);

  async function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError("");

    const parsed = signupSchema.safeParse({
      name,
      email: email.trim(),
      password,
    });
    if (!parsed.success) {
      const fe = z.flattenError(parsed.error).fieldErrors;
      setErrors({
        name: fe.name?.[0],
        email: fe.email?.[0],
        password: fe.password?.[0],
      });
      return;
    }
    setErrors({});

    setSubmitting(true);
    try {
      await signup(parsed.data);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setFormError(err.message);
        setErrors({
          name: err.fieldErrors.name?.[0],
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
    <AuthLayout title="Sign up">
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <AuthField
          label="Name"
          autoComplete="name"
          value={name}
          onChange={setName}
          placeholder="Your name"
          error={errors.name}
        />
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
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          placeholder="At least 8 characters"
          error={errors.password}
        />
        {formError && !errors.email && (
          <p className="text-xs text-[#b91c1c]" role="alert">
            {formError}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className={submitButtonClass}
        >
          {submitting ? "Creating account..." : "Sign up"}
        </button>
      </form>
      <p className="text-center text-xs text-[#606060]">
        Already have an account?{" "}
        <Link to="/login" className="font-semibold text-[#171717] underline">
          Log in
        </Link>
      </p>
    </AuthLayout>
  );
}
