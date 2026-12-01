import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "info" | "success" | "warning" | "danger";

const tones: Record<Tone, { box: string; icon: typeof Info }> = {
  info: { box: "border-info/30 bg-info-soft text-foreground", icon: Info },
  success: { box: "border-success/30 bg-success-soft text-foreground", icon: CircleCheck },
  warning: { box: "border-warning/30 bg-warning-soft text-foreground", icon: TriangleAlert },
  danger: { box: "border-danger/30 bg-danger-soft text-foreground", icon: CircleAlert },
};

const iconColors: Record<Tone, string> = {
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

type AlertProps = {
  tone?: Tone;
  title?: string;
  children: ReactNode;
  className?: string;
  /** `alert` pour une erreur à annoncer immédiatement, `status` pour une information. */
  role?: "alert" | "status";
};

export function Alert({ tone = "info", title, children, className, role }: AlertProps) {
  const Icon = tones[tone].icon;
  return (
    <div
      role={role ?? (tone === "danger" ? "alert" : "status")}
      className={cn(
        "flex gap-3 rounded-control border p-4 text-sm leading-6",
        tones[tone].box,
        className,
      )}
    >
      <Icon aria-hidden="true" className={cn("mt-0.5 size-5 shrink-0", iconColors[tone])} />
      <div className="min-w-0">
        {title ? <p className="font-semibold">{title}</p> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}
