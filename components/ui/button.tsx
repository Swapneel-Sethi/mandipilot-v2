import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

type ButtonStyleOptions = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
};

const variantStyles: Record<ButtonVariant, string> = {
  primary:
    "border border-action bg-action text-white hover:border-action-strong hover:bg-action-strong active:border-action-strong active:bg-action-strong disabled:border-border disabled:bg-subtle-surface disabled:text-disabled-text",
  secondary:
    "border border-border bg-surface text-ink-soft hover:bg-subtle-surface active:bg-subtle-surface disabled:bg-subtle-surface disabled:text-disabled-text",
  ghost:
    "border border-transparent bg-transparent text-action-strong hover:bg-action-tint active:bg-action-tint disabled:text-disabled-text disabled:hover:bg-transparent",
  danger:
    "border border-border bg-surface text-danger hover:bg-subtle-surface active:bg-subtle-surface disabled:text-disabled-text",
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: "h-8 px-3",
  md: "h-9 px-3.5",
  lg: "h-10 px-4",
};

export function buttonClassName({
  variant = "primary",
  size = "md",
  className,
}: ButtonStyleOptions = {}): string {
  return cn(
    "type-button inline-flex shrink-0 items-center justify-center gap-2 rounded-control transition-colors duration-150 disabled:cursor-not-allowed",
    variantStyles[variant],
    sizeStyles[size],
    className,
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

export function Button({
  variant = "primary",
  size = "md",
  disabled,
  className,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled}
      className={buttonClassName({ variant, size, className })}
    >
      {children}
    </button>
  );
}
