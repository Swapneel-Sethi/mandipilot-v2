import type { InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  containerClassName?: string;
};

export function Input({
  id,
  label,
  hint,
  error,
  containerClassName,
  className,
  disabled,
  ...props
}: InputProps) {
  const describedBy = [hint && !error ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cn("min-w-0", containerClassName)}>
      <label
        htmlFor={id}
        className="mb-1.5 block text-[12px] font-medium leading-4 text-ink-soft"
      >
        {label}
      </label>
      <input
        {...props}
        id={id}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={cn(
          "h-9 w-full rounded-control border bg-surface px-3 text-[13px] leading-[18px] text-ink placeholder:text-muted focus:border-action disabled:cursor-not-allowed disabled:bg-subtle-surface disabled:text-disabled-text",
          error ? "border-danger" : "border-border",
          className,
        )}
      />
      {hint && !error ? (
        <p id={`${id}-hint`} className="mt-1 text-[12px] leading-4 text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-1 text-[12px] leading-4 text-danger"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
