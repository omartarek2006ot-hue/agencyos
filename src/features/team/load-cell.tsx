import { ProgressBar } from "@/components/shared/progress-bar";
import type { Workload } from "./queries";

export function LoadCell({ w, capacity }: { w: Workload; capacity: number }) {
  if (w.loadPct === null) return <span className="text-xs text-subtle">No capacity set</span>;
  const tone = w.loadPct > 100 ? "danger" : w.loadPct >= 80 ? "gold" : "success";
  return (
    <div className="flex flex-col gap-1">
      <ProgressBar value={Math.min(w.dueSoonHours, capacity)} max={capacity} tone={tone} label={`${w.dueSoonHours} of ${capacity} hours`} />
      <span className="tabular text-[11px] text-muted">
        {w.dueSoonHours}h / {capacity}h · <span className={w.loadPct > 100 ? "text-danger" : undefined}>{w.loadPct}%</span>
        {w.unestimated > 0 && <span className="text-subtle"> · {w.unestimated} unestimated</span>}
      </span>
    </div>
  );
}
