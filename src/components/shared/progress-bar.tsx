import { cn } from "@/lib/utils";

/** Thin progress meter; the label is announced to assistive tech. */
export function ProgressBar({ value, max, label, className, tone = "gold" }: { value: number; max: number; label: string; className?: string; tone?: "gold" | "danger" | "success" }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-surface-3", className)}
    >
      <div
        className={cn("h-full rounded-full", tone === "gold" && "bg-gold", tone === "danger" && "bg-danger", tone === "success" && "bg-success")}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
