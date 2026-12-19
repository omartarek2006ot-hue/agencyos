import { formatDate, isoDateInTz, timeInTz } from "@/lib/tz";
import type { EditableProduction } from "./production-form";
import type { ProductionRow } from "./queries";

/** Server rows → form values in the organization's time zone. */
export function toEditableProduction(r: ProductionRow, timeZone: string): EditableProduction {
  return {
    id: r.id,
    title: r.title,
    project_id: r.project_id,
    deliverable_id: r.deliverable_id,
    kind: r.kind,
    stage: r.stage,
    session_date: r.starts_at ? isoDateInTz(r.starts_at, timeZone) : null,
    start_time: r.starts_at && !r.all_day ? timeInTz(r.starts_at, timeZone) : null,
    end_time: r.ends_at ? timeInTz(r.ends_at, timeZone) : null,
    due_date: r.due_date,
    location: r.location,
    lead_id: r.lead_id,
    notes: r.notes,
    project: r.project,
    client_id: r.client_id,
    lead: r.lead,
  };
}

/** "Mon 22 Dec · 09:00–15:00" (or the date alone for all-day sessions). */
export function sessionLabel(r: Pick<ProductionRow, "starts_at" | "ends_at" | "all_day">, timeZone: string): string | null {
  if (!r.starts_at) return null;
  const day = formatDate(isoDateInTz(r.starts_at, timeZone), "weekday");
  if (r.all_day) return day;
  const start = timeInTz(r.starts_at, timeZone);
  return r.ends_at ? `${day} · ${start}–${timeInTz(r.ends_at, timeZone)}` : `${day} · ${start}`;
}
