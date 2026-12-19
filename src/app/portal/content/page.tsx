import type { Metadata } from "next";
import Link from "next/link";
import { addMonths, format, parseISO } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { formatDate, isoDateInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import { one, type SearchParams } from "@/lib/list-params";
import { portalContent, requirePortal } from "@/features/portal/queries";
import { ContentStatusBadge, PlatformBadge } from "@/features/studio/badges";

export const metadata: Metadata = { title: "Content schedule" };

export default async function PortalContentPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx } = await requirePortal();
  const m = one(await searchParams, "month");
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  const anchor = m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? `${m}-01` : `${today.slice(0, 7)}-01`;
  const month = parseISO(anchor);
  const end = format(addMonths(month, 1), "yyyy-MM-dd");
  const rows = (await portalContent(ctx, anchor, end)).filter((r) => r.publish_date < end);
  const days = [...new Set(rows.map((r) => r.publish_date))];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Content schedule</h1>
          <p className="mt-1 text-sm text-muted">Approved, scheduled and published content. Times are in {ctx.organization.timezone}.</p>
        </div>
        <div className="flex items-center gap-1">
          <Button asChild size="icon-sm" variant="secondary"><Link href={`/portal/content?month=${format(addMonths(month, -1), "yyyy-MM")}`} aria-label="Previous month"><ChevronLeft /></Link></Button>
          <span className="min-w-32 text-center text-sm font-medium">{format(month, "MMMM yyyy")}</span>
          <Button asChild size="icon-sm" variant="secondary"><Link href={`/portal/content?month=${format(addMonths(month, 1), "yyyy-MM")}`} aria-label="Next month"><ChevronRight /></Link></Button>
        </div>
      </div>
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={CalendarDays} title={`Nothing scheduled for ${format(month, "MMMM")}`} description="Content appears here once it has been approved." />
        ) : (
          <ol className="divide-y divide-border">
            {days.map((d) => (
              <li key={d} className="grid gap-2 px-5 py-4 sm:grid-cols-[9rem_1fr]">
                <p className={`tabular text-[13px] font-medium ${d === today ? "text-gold" : ""}`}>{formatDate(d, "weekday")}{d === today ? " · today" : ""}</p>
                <ul className="flex flex-col gap-3">
                  {rows.filter((r) => r.publish_date === d).map((r) => (
                    <li key={r.id} className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.publish_time && <span className="tabular text-xs text-muted">{r.publish_time.slice(0, 5)}</span>}
                        <PlatformBadge platform={r.platform} />
                        <span className="text-xs text-muted">{humanize(r.content_type)}</span>
                        <ContentStatusBadge status={r.status} />
                      </div>
                      <p className="mt-1 text-[13px] font-medium">{r.title}{r.project_name ? <span className="font-normal text-muted"> · {r.project_name}</span> : null}</p>
                      {r.caption && <p className="mt-1 max-w-2xl text-[13px] whitespace-pre-wrap text-foreground/85">{r.caption}</p>}
                      {r.published_url && (
                        <a href={r.published_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-gold hover:underline">
                          View the published post <ExternalLink className="size-3" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
