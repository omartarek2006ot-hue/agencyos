import Link from "next/link";
import { format, parseISO } from "date-fns";
import { cn } from "@/lib/utils";
import { itemsOn, minutesLabel, type CalItem } from "./calendar-utils";
import { ItemChip, itemClass } from "./month-grid";
import { TimeScrollArea } from "./scroll-area";

const HOUR = 48; // px per hour
const MIN_HEIGHT = 22;

type Placed = { item: CalItem; start: number; end: number; lane: number; lanes: number };

/** Side-by-side layout for overlapping timed items on one day. */
function layout(items: CalItem[], day: string): Placed[] {
  const timed = items
    .map((item) => {
      // Multi-day timed items: clip to this day.
      const start = item.date < day ? 0 : item.startMin ?? 0;
      const rawEnd = item.endDate && item.endDate > day ? 24 * 60 : item.endMin ?? start + 60;
      return { item, start, end: Math.max(rawEnd, start + 15) };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Placed[] = [];
  let cluster: Placed[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    cluster.forEach((c) => (c.lanes = lanes));
    out.push(...cluster);
    cluster = [];
  };
  for (const t of timed) {
    if (t.start >= clusterEnd && cluster.length) flush();
    const used = new Set(cluster.filter((c) => c.end > t.start).map((c) => c.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    cluster.push({ ...t, lane, lanes: 1 });
    clusterEnd = Math.max(clusterEnd, t.end);
  }
  if (cluster.length) flush();
  return out;
}

/** Week and day views: an all-day row, then a 24-hour grid. */
export function TimeGrid({
  days, items, today, nowMin, dayHref,
}: {
  days: string[];
  items: CalItem[];
  today: string;
  nowMin: number;
  dayHref: (day: string) => string;
}) {
  const single = days.length === 1;
  const cols = { gridTemplateColumns: `56px repeat(${days.length}, minmax(${single ? 0 : 110}px, 1fr))` };
  return (
    <div className="overflow-x-auto">
      <div className={cn(!single && "min-w-[830px]")}>
        <div className="grid border-b border-border" style={cols}>
          <div />
          {days.map((d) => (
            <div key={d} className="border-l border-border px-2 py-2">
              <Link href={dayHref(d)} className={cn("inline-flex items-baseline gap-1.5 rounded px-1 hover:bg-surface-3", d === today && "text-gold")}>
                <span className="text-[11px] font-medium tracking-wide text-subtle uppercase">{format(parseISO(d), "EEE")}</span>
                <span className="tabular text-base font-semibold">{format(parseISO(d), "d")}</span>
              </Link>
            </div>
          ))}
        </div>
        <div className="grid border-b border-border" style={cols}>
          <div className="px-1.5 py-1.5 text-right text-[10px] text-subtle">All day</div>
          {days.map((d) => {
            const list = itemsOn(items, d).filter((i) => i.startMin === null);
            return (
              <div key={d} className="flex min-h-9 min-w-0 flex-col gap-1 border-l border-border p-1">
                {list.map((i) => <ItemChip key={`${i.id}-${d}`} item={i} />)}
              </div>
            );
          })}
        </div>
        <TimeScrollArea initialTop={7 * HOUR - 10} className="max-h-[620px] overflow-y-auto">
          <div className="relative grid" style={{ ...cols, height: 24 * HOUR }}>
            <div className="relative">
              {Array.from({ length: 24 }, (_, h) => (
                <span key={h} className="tabular absolute right-1.5 -translate-y-1/2 text-[10px] text-subtle" style={{ top: h * HOUR }}>
                  {h === 0 ? "" : minutesLabel(h * 60)}
                </span>
              ))}
            </div>
            {days.map((d) => {
              const placed = layout(itemsOn(items, d).filter((i) => i.startMin !== null), d);
              return (
                <div key={d} className="relative border-l border-border" aria-label={format(parseISO(d), "EEEE d MMMM")}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <div key={h} className="absolute inset-x-0 border-t border-border/60" style={{ top: h * HOUR }} />
                  ))}
                  {d === today && (
                    <div className="absolute inset-x-0 z-10 border-t-2 border-danger" style={{ top: (nowMin / 60) * HOUR }} aria-hidden>
                      <span className="absolute -top-[5px] -left-1 size-2 rounded-full bg-danger" />
                    </div>
                  )}
                  {placed.map(({ item, start, end, lane, lanes }) => {
                    const style = {
                      top: (start / 60) * HOUR + 1,
                      height: Math.max(((end - start) / 60) * HOUR - 2, MIN_HEIGHT),
                      left: `calc(${(lane / lanes) * 100}% + 2px)`,
                      width: `calc(${100 / lanes}% - 4px)`,
                    };
                    const body = (
                      <>
                        <span className="block truncate font-medium">{item.title}</span>
                        <span className="tabular block truncate opacity-80">
                          {minutesLabel(item.startMin ?? 0)}{item.endMin !== null && `–${minutesLabel(Math.min(item.endMin, 24 * 60 - 1))}`}
                          {item.subtitle && ` · ${item.subtitle}`}
                        </span>
                      </>
                    );
                    const cls = cn("absolute overflow-hidden rounded-sm border-l-2 px-1.5 py-0.5 text-[11px] leading-4", itemClass(item.tone));
                    return item.href ? (
                      <Link key={item.id} href={item.href} scroll={false} className={cn(cls, "hover:brightness-125")} style={style} title={item.title}>{body}</Link>
                    ) : (
                      <div key={item.id} className={cls} style={style}>{body}</div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </TimeScrollArea>
      </div>
    </div>
  );
}
