"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/cn";
import {
  buildMarketFilterSearchParams,
  type MarketFilterOption,
  type MarketFilterOptions,
  type MarketFilterState,
} from "./market-filter-model.ts";

type MarketFiltersProps = {
  state: MarketFilterState;
  options: MarketFilterOptions;
  /** Issues detected while parsing the URL. */
  issues: Array<{ parameter: string; code: string; message: string }>;
  unknownParameters: string[];
  defaultState: MarketFilterState;
  className?: string;
};

type ComboboxProps = {
  id: string;
  label: string;
  options: readonly MarketFilterOption[];
  value: string | undefined;
  placeholder: string;
  emptyLabel: string;
  hint?: string;
  required?: boolean;
  onChange: (value: string | undefined) => void;
};

function matches(option: MarketFilterOption, term: string): boolean {
  const haystack = `${option.label} ${option.meta ?? ""}`.toLowerCase();
  return haystack.includes(term);
}

/**
 * Accessible combobox: text input plus listbox with full keyboard support.
 * The selectable value is always the canonical id, never the display label.
 */
function SearchableCombobox({
  id,
  label,
  options,
  value,
  placeholder,
  emptyLabel,
  hint,
  required,
  onChange,
}: ComboboxProps) {
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = `${id}-listbox`;
  const optionId = `${id}-option`;

  const selected = options.find((option) => option.value === value);
  const filtered = useMemo(() => {
    const needle = term.trim().toLowerCase();
    if (needle === "") {
      return options;
    }
    return options.filter((option) => matches(option, needle));
  }, [options, term]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function onPointerDown(event: MouseEvent) {
      if (
        containerRef.current !== null &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const visible = filtered.slice(0, 60);
  const activeIndex =
    visible.length === 0 ? 0 : Math.min(active, visible.length - 1);

  function commit(next: string | undefined) {
    onChange(next);
    setTerm("");
    setOpen(false);
  }

  return (
    <div className="min-w-0" ref={containerRef}>
      <label
        htmlFor={id}
        className="mb-1.5 block text-[12px] font-medium leading-4 text-ink-soft"
      >
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={
            open && visible[active] !== undefined
              ? `${optionId}-${active}`
              : undefined
          }
          aria-required={required ? true : undefined}
          value={open ? term : (selected?.label ?? "")}
          placeholder={placeholder}
          onChange={(event) => {
            setTerm(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) {
                setOpen(true);
                return;
              }
              const delta = event.key === "ArrowDown" ? 1 : -1;
              setActive((current) => {
                const next = current + delta;
                if (next < 0) {
                  return visible.length - 1;
                }
                if (next >= visible.length) {
                  return 0;
                }
                return next;
              });
              return;
            }
            if (event.key === "Home" && open) {
              event.preventDefault();
              setActive(0);
              return;
            }
            if (event.key === "End" && open) {
              event.preventDefault();
              setActive(visible.length - 1);
              return;
            }
            if (event.key === "Enter") {
              if (open && visible[active] !== undefined) {
                event.preventDefault();
                commit(visible[active]?.value);
              }
              return;
            }
            if (event.key === "Escape") {
              if (open) {
                event.preventDefault();
                setOpen(false);
                setTerm("");
              }
            }
          }}
          className={cn(
            "h-9 w-full rounded-control border border-border bg-surface px-3 text-[13px] leading-[18px] text-ink placeholder:text-muted focus:border-action",
          )}
        />
        {open ? (
          <ul
            id={listboxId}
            role="listbox"
            aria-label={label}
            className="absolute left-0 top-[calc(100%+4px)] z-50 max-h-64 w-full overflow-y-auto rounded-control border border-border bg-surface py-1"
          >
            {visible.length === 0 ? (
              <li
                role="option"
                aria-selected={false}
                aria-disabled="true"
                className="px-3 py-2 text-[13px] text-muted"
              >
                {emptyLabel}
              </li>
            ) : (
              visible.map((option, index) => (
                <li
                  key={option.value}
                  id={`${optionId}-${index}`}
                  role="option"
                  aria-selected={option.value === value}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    commit(option.value);
                  }}
                  onMouseEnter={() => setActive(index)}
                  className={cn(
                    "cursor-pointer px-3 py-1.5 text-[13px] leading-[18px]",
                    index === activeIndex ? "bg-action-tint text-ink" : "text-ink",
                  )}
                >
                  <span className="block truncate">{option.label}</span>
                  {option.meta ? (
                    <span className="block truncate text-[11px] text-muted">
                      {option.meta}
                    </span>
                  ) : null}
                </li>
              ))
            )}
          </ul>
        ) : null}
      </div>
      {selected === undefined ? (
        <p className="mt-1 text-[12px] leading-4 text-muted">{placeholder}</p>
      ) : hint ? (
        <p className="mt-1 text-[12px] leading-4 text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function MarketFilters({
  state,
  options,
  issues,
  unknownParameters,
  defaultState,
  className,
}: MarketFiltersProps) {
  const router = useRouter();
  const titleId = useId();

  function update(patch: Partial<Record<string, string | undefined>>) {
    const next: MarketFilterState = { ...state };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") {
        delete (next as Record<string, unknown>)[key];
        continue;
      }
      (next as Record<string, unknown>)[key] = value;
    }
    // A district outside the selected state is dropped, never silently kept.
    if (
      patch.state !== undefined &&
      next.district !== undefined &&
      !options.districts.some((district) => district.value === next.district)
    ) {
      delete next.district;
    }
    // A stale grade is dropped when the pair no longer offers it.
    if (
      next.grade !== undefined &&
      !options.grades.some((grade) => grade.value === next.grade)
    ) {
      delete next.grade;
    }

    const query = buildMarketFilterSearchParams(next);
    router.replace(query === "" ? "/markets" : `/markets?${query}`, {
      scroll: false,
    });
  }

  function reset() {
    const query = buildMarketFilterSearchParams(defaultState);
    router.replace(query === "" ? "/markets" : `/markets?${query}`, {
      scroll: false,
    });
  }

  const selectedStateLabel =
    options.states.find((item) => item.value === state.state)?.label ?? null;

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "mb-4 rounded-panel border border-border bg-surface px-4 py-4 sm:px-5",
        className,
      )}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id={titleId} className="type-section text-ink">
          Exploration filters
        </h2>
        <Button variant="ghost" size="sm" onClick={reset}>
          Reset filters
        </Button>
      </div>

      <fieldset className="min-w-0">
        <legend className="sr-only">Commodity and market scope</legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <SearchableCombobox
            id="filter-commodity"
            label="Commodity"
            options={options.commodities}
            value={state.commodityId}
            placeholder="Search commodity or variety"
            emptyLabel="No commodity matches the current scope"
            onChange={(next) => update({ commodityId: next, grade: undefined })}
          />

          <SearchableCombobox
            id="filter-origin"
            label="Origin market"
            options={options.originMarkets}
            value={state.originMarketId}
            placeholder="Search origin market"
            emptyLabel="No market matches the current scope"
            onChange={(next) => update({ originMarketId: next, grade: undefined })}
          />

          <Select
            id="filter-grade"
            label={
              options.gradeSelectionRequired
                ? "Grade — explicit selection required"
                : "Grade"
            }
            options={options.grades}
            placeholder={
              options.grades.length === 0
                ? "No grade for this pair"
                : options.gradeSelectionRequired
                  ? "Select a grade"
                  : "Observed grade"
            }
            hint={
              options.gradeSelectionRequired
                ? "This market and commodity report more than one grade. No grade is selected automatically."
                : "Grades come from the validated snapshot observation."
            }
            value={state.grade ?? ""}
            onChange={(event) =>
              update({
                grade: event.target.value === "" ? undefined : event.target.value,
              })
            }
          />

          <Select
            id="filter-price"
            label="Price selection"
            options={[
              { value: "modal", label: "Observed modal price" },
              { value: "min", label: "Observed minimum price" },
              { value: "max", label: "Observed maximum price" },
            ]}
            value={state.priceField ?? "modal"}
            onChange={(event) => update({ priceField: event.target.value })}
            hint="All three are observed snapshot values."
          />

          <Select
            id="filter-state"
            label="State"
            options={options.states}
            placeholder={selectedStateLabel ?? "All states"}
            value={state.state ?? ""}
            onChange={(event) =>
              update({
                state: event.target.value === "" ? undefined : event.target.value,
                district: undefined,
              })
            }
          />

          <Select
            id="filter-district"
            label="District"
            options={options.districts}
            placeholder={
              state.state === undefined ? "Select a state first" : "All districts"
            }
            disabled={state.state === undefined}
            hint={
              state.state === undefined
                ? "District options narrow to the selected state."
                : `Districts within ${selectedStateLabel ?? "the selected state"}.`
            }
            value={state.district ?? ""}
            onChange={(event) =>
              update({
                district:
                  event.target.value === "" ? undefined : event.target.value,
              })
            }
          />
        </div>
      </fieldset>

      <fieldset className="mt-4 min-w-0 border-t border-border pt-4">
        <legend className="sr-only">Decision basis</legend>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Input
            id="filter-quantity"
            label="Quantity (kg)"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={String(state.quantityKg ?? 10_000)}
            onChange={(event) => {
              const next = event.target.value;
              if (/^\d*$/.test(next)) {
                update({ quantityKg: next === "" ? undefined : next });
              }
            }}
            hint="Positive integer kilograms. Unit: kg."
          />

          <Input
            id="filter-hold"
            label="Hold / storage days"
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={String(state.holdDays ?? 0)}
            onChange={(event) => {
              const next = event.target.value;
              if (/^\d*$/.test(next)) {
                update({ holdDays: next === "" ? undefined : next });
              }
            }}
            hint="0 days means storage is not requested."
          />

          <Select
            id="filter-date"
            label="Observation date"
            options={options.dates}
            placeholder="All snapshot dates"
            value={state.date ?? ""}
            onChange={(event) =>
              update({
                date: event.target.value === "" ? undefined : event.target.value,
              })
            }
            hint="Only dates present in the validated snapshot."
          />

          <div className="flex min-w-0 flex-col justify-end">
            <p className="type-meta text-muted">Decision basis</p>
            <p className="mt-1 text-[13px] leading-[18px] text-ink-soft">
              Origin, quantity, hold days and price selection form the basis a
              later comparison will use.
            </p>
          </div>
        </div>
      </fieldset>

      {options.unresolvedIds.length > 0 || issues.length > 0 ||
      unknownParameters.length > 0 ? (
        <div
          role="alert"
          className="mt-4 border-l-2 border-danger bg-subtle-surface px-3 py-2"
        >
          <p className="text-[12px] font-medium leading-4 text-ink">
            Some filter parameters were not accepted
          </p>
          <ul className="mt-1 space-y-0.5">
            {issues.map((issue) => (
              <li
                key={`${issue.parameter}-${issue.code}`}
                className="text-[12px] leading-4 text-muted"
              >
                {issue.parameter}: {issue.message}
              </li>
            ))}
            {options.unresolvedIds.map((unresolved) => (
              <li
                key={`unresolved-${unresolved.field}-${unresolved.id}`}
                className="text-[12px] leading-4 text-muted"
              >
                {unresolved.field}: {unresolved.message}
              </li>
            ))}
            {unknownParameters.map((parameter) => (
              <li
                key={`unknown-${parameter}`}
                className="text-[12px] leading-4 text-muted"
              >
                {parameter}: unknown filter parameter
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[12px] leading-4 text-muted">
            No value was substituted. Use reset filters to return to the
            validated defaults.
          </p>
        </div>
      ) : null}

      {options.commoditiesTruncated ? (
        <p className="mt-3 text-[12px] leading-4 text-muted">
          Showing {options.commodities.length} of {options.commoditiesTotal}{" "}
          commodities in the current scope. Narrow by state or district to reach
          the rest.
        </p>
      ) : null}

      {options.originMarketsTruncated ? (
        <p className="mt-1 text-[12px] leading-4 text-muted">
          Showing {options.originMarkets.length} of {options.originMarketsTotal}{" "}
          markets in the current scope.
        </p>
      ) : null}
    </section>
  );
}
