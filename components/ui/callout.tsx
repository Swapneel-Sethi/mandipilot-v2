import type { ReactNode } from "react";
import {
  AlertCircleIcon,
  CheckIcon,
  InfoIcon,
} from "@/components/icons";
import { cn } from "@/lib/cn";

type CalloutTone = "neutral" | "info" | "danger" | "success";

const toneStyles: Record<
  CalloutTone,
  { border: string; icon: ReactNode; iconClass: string }
> = {
  neutral: {
    border: "border-l-border",
    icon: <InfoIcon />,
    iconClass: "text-muted",
  },
  info: {
    border: "border-l-action",
    icon: <InfoIcon />,
    iconClass: "text-action",
  },
  danger: {
    border: "border-l-danger",
    icon: <AlertCircleIcon />,
    iconClass: "text-danger",
  },
  success: {
    border: "border-l-success",
    icon: <CheckIcon />,
    iconClass: "text-success",
  },
};

type CalloutProps = {
  tone?: CalloutTone;
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  role?: "alert" | "status";
  className?: string;
};

export function Callout({
  tone = "neutral",
  title,
  children,
  action,
  role,
  className,
}: CalloutProps) {
  const styles = toneStyles[tone];

  return (
    <div
      role={role}
      className={cn(
        "border border-border border-l-2 bg-surface px-4 py-3",
        styles.border,
        className,
      )}
    >
      <div className="flex gap-2.5">
        <span className={cn("mt-0.5 shrink-0", styles.iconClass)}>
          {styles.icon}
        </span>
        <div className="min-w-0 flex-1">
          {title ? (
            <p className="text-[13px] font-medium leading-[18px] text-ink">
              {title}
            </p>
          ) : null}
          <div className="text-[13px] leading-[18px] text-muted">
            {children}
          </div>
          {action ? <div className="mt-2">{action}</div> : null}
        </div>
      </div>
    </div>
  );
}
