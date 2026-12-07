import type { SelectHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "id"> & {
  id: string;
  label: string;
  options: readonly SelectOption[];
  placeholder?: string;
  hint?: string;
  error?: string;
  containerClassName?: string;
};

export function Select({
  id,
  label,
  options,
  placeholder,
  hint,
  error,
  containerClassName,
  className,
  disabled,
  ...props
}: SelectProps) {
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
      <div className="relative">
        <select
          {...props}
          id={id}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={cn(
            "h-9 w-full appearance-none rounded-control border bg-surface pr-8 pl-3 text-[13px] leading-[18px] text-ink focus:border-action disabled:cursor-not-allowed disabled:bg-subtle-surface disabled:text-disabled-text",
            error ? "border-danger" : "border-border",
            className,
          )}
        >
          {placeholder ? (
            <option value="" disabled>
              {placeholder}
            </option>
          ) : null}
          {options.map((option) => (
            <option
              key={option.value}
              value={option.value}
              disabled={option.disabled}
            >
              {option.label}
            </option>
          ))}
        </select>
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          width="14"
          height="14"
          fill="none"
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted"
        >
          <path
            d="m4 6 4 4 4-4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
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
