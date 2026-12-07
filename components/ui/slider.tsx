"use client";

import { useId } from "react";
import { cn } from "@/lib/cn";

type SliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange?: (value: number) => void;
  formatValue?: (value: number) => string;
  hint?: string;
  disabled?: boolean;
  className?: string;
};

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  formatValue = (nextValue) => String(nextValue),
  hint,
  disabled = false,
  className,
}: SliderProps) {
  const id = useId();
  const displayValue = formatValue(value);

  return (
    <div className={cn("min-w-0", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor={id}
          className="text-[12px] font-medium leading-4 text-ink-soft"
        >
          {label}
        </label>
        <output
          htmlFor={id}
          className="tnum text-[13px] font-medium leading-[18px] text-ink"
        >
          {displayValue}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={displayValue}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(event) => onChange?.(Number(event.target.value))}
        className="mt-2 h-5 w-full accent-action disabled:cursor-not-allowed"
      />
      <div className="mt-0.5 flex justify-between text-[12px] leading-4 text-muted">
        <span>{formatValue(min)}</span>
        <span>{formatValue(max)}</span>
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="mt-1 text-[12px] leading-4 text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
