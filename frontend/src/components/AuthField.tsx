import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { ErrorIcon } from "./ErrorIcon";

type AuthFieldProps = {
  label: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  error?: string;
  autoComplete?: string;
};

export function AuthField({
  label,
  type = "text",
  value,
  onChange,
  placeholder,
  error,
  autoComplete,
}: AuthFieldProps) {
  const isPassword = type === "password";
  const [showPassword, setShowPassword] = useState(false);
  const inputType = isPassword && showPassword ? "text" : type;

  return (
    <div className="flex flex-col gap-1.5 font-medium">
      <label className="text-[12px] text-[#171717]">
        {label}
        <div className="relative mt-1.5">
          <input
            type={inputType}
            value={value}
            autoComplete={autoComplete}
            onChange={(e) => onChange(e.currentTarget.value)}
            placeholder={placeholder}
            aria-invalid={!!error}
            className={`w-full rounded-lg bg-[#f2f2f2] px-4 py-2 ${isPassword ? "pr-10" : ""} text-sm text-neutral-900 placeholder:text-[#606060] placeholder:font-normal ring-1 ${error ? "ring-[#b91c1c]" : "ring-[#d4d4d4]"} transition-colors focus:bg-[#fafafa] focus:outline-none focus:ring-[0.8px] ${error ? "focus:ring-[#b91c1c]" : "focus:ring-black"}`}
          />
          {isPassword && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                setShowPassword((v) => !v);
              }}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex items-center px-3 text-[#606060] hover:text-[#171717] focus:outline-none focus-visible:text-[#171717]"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          )}
        </div>
      </label>
      {error && (
        <div className="text-[#b91c1c] flex items-center gap-2" role="alert">
          <ErrorIcon />
          <p className="text-xs font-normal">{error}</p>
        </div>
      )}
    </div>
  );
}
