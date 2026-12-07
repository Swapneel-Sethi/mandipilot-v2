import type { ReactNode } from "react";

type PageHeaderProps = {
  title: string;
  subtitle?: string;
  support?: string;
  meta?: ReactNode;
  actions?: ReactNode;
  badge?: ReactNode;
};

export function PageHeader({
  title,
  subtitle,
  support,
  meta,
  actions,
  badge,
}: PageHeaderProps) {
  return (
    <header className="mb-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="type-page-title text-ink">{title}</h1>
          {subtitle ? (
            <p className="mt-1 text-[13px] leading-[18px] text-muted">
              {subtitle}
            </p>
          ) : null}
          {support ? (
            <p className="mt-2 max-w-[72ch] text-[13px] leading-[18px] text-ink-soft">
              {support}
            </p>
          ) : null}
        </div>
        {badge || actions ? (
          <div className="flex flex-wrap items-center gap-2">
            {badge}
            {actions}
          </div>
        ) : null}
      </div>
      {meta ? <div className="type-meta text-muted">{meta}</div> : null}
    </header>
  );
}
