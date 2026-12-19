"use client";

import * as React from "react";
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { format, parse } from "date-fns";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * Finance charts. Values arrive as exact decimal strings; they become numbers
 * only for geometry. Tooltips and the table view show the exact amounts.
 * Palette: --chart-1 (gold), --chart-2 (blue), --chart-3 (aqua), validated
 * together on the dark surface. Every multi-series chart has a legend.
 */

type Series = { key: string; label: string; color: string; dashed?: boolean };

function ViewToggle({ view, setView }: { view: "chart" | "table"; setView: (v: "chart" | "table") => void }) {
  return (
    <div role="group" aria-label="Display as" className="inline-flex rounded-md border border-border p-0.5 text-[11px]">
      {(["chart", "table"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => setView(v)}
          className={cn("rounded-sm px-2 py-0.5 capitalize", view === v ? "bg-surface-3 text-foreground" : "text-muted hover:text-foreground")}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block h-0.5 w-4 rounded-full"
            style={s.dashed ? { backgroundImage: `linear-gradient(90deg, ${s.color} 60%, transparent 0)`, backgroundSize: "6px 2px" } : { background: s.color }}
          />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

function TipBox({ title, rows }: { title: string; rows: { label: string; color: string; value: string }[] }) {
  return (
    <div className="rounded-md border border-border-strong bg-surface-3 px-2.5 py-1.5 text-xs shadow-lg">
      <p className="text-muted">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="mt-0.5 flex items-center gap-1.5 text-foreground">
          <span aria-hidden className="inline-block size-2 rounded-full" style={{ background: r.color }} />
          <span className="text-muted">{r.label}</span>
          <span className="tabular ml-auto pl-3 font-medium">{r.value}</span>
        </p>
      ))}
    </div>
  );
}

function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center rounded-md border border-dashed border-border px-4 text-center">
      <p className="text-[13px] font-medium">{title}</p>
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </div>
  );
}

const axisTick = { fill: "var(--subtle)", fontSize: 11 };
const compact = (currency: string) => (v: number) => formatMoney(v, currency, { compact: true }).replace(`${currency} `, "");

/** Monthly lines (e.g. net revenue vs total costs). */
export function TrendChart({
  data,
  series,
  currency,
  emptyTitle,
  emptyHint,
  height = 220,
}: {
  data: ({ period: string } & Record<string, string>)[];
  series: Series[];
  currency: string;
  emptyTitle: string;
  emptyHint: string;
  height?: number;
}) {
  const [view, setView] = React.useState<"chart" | "table">("chart");
  const rows = data.map((d) => {
    const date = parse(d.period, "yyyy-MM", new Date());
    const row: Record<string, string | number> = { ...d, label: format(date, data.length > 12 ? "MMM yy" : "MMM"), long: format(date, "MMMM yyyy") };
    for (const s of series) row[`${s.key}__n`] = Number(d[s.key]);
    return row as Record<string, string | number> & { period: string; long: string };
  });
  const empty = rows.every((r) => series.every((s) => Number(r[s.key]) === 0));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Legend series={series} />
        <span className="ml-auto"><ViewToggle view={view} setView={setView} /></span>
      </div>
      {view === "table" ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-[11px] tracking-wide text-muted uppercase">
                <th className="py-1.5 font-medium">Month</th>
                {series.map((s) => <th key={s.key} className="py-1.5 text-right font-medium">{s.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.period} className="border-t border-border">
                  <td className="py-1.5">{r.long}</td>
                  {series.map((s) => <td key={s.key} className="tabular py-1.5 text-right">{formatMoney(String(r[s.key]), currency)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ height }}>
          {empty ? <Empty title={emptyTitle} hint={emptyHint} /> : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} tick={{ fill: "var(--muted)", fontSize: 11 }} minTickGap={8} />
                <YAxis width={64} tickLine={false} axisLine={false} tick={axisTick} tickFormatter={compact(currency)} />
                <Tooltip
                  cursor={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as (typeof rows)[number];
                    return <TipBox title={p.long} rows={series.map((s) => ({ label: s.label, color: s.color, value: formatMoney(String(p[s.key]), currency) }))} />;
                  }}
                />
                {series.map((s) => (
                  <Line
                    key={s.key}
                    type="linear"
                    dataKey={`${s.key}__n`}
                    name={s.label}
                    stroke={s.color}
                    strokeWidth={2}
                    strokeDasharray={s.dashed ? "5 4" : undefined}
                    dot={rows.length <= 2 ? { r: 4, fill: s.color, stroke: "var(--surface)", strokeWidth: 2 } : false}
                    activeDot={{ r: 4, fill: s.color, stroke: "var(--surface)", strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      )}
    </div>
  );
}

/** Grouped horizontal bars: expected vs actual per line. */
export function ExpectedActualChart({
  rows,
  currency,
}: {
  rows: { label: string; expected: string; actual: string }[];
  currency: string;
}) {
  const [view, setView] = React.useState<"chart" | "table">("chart");
  const series: Series[] = [
    { key: "expected", label: "Expected", color: "var(--chart-2)" },
    { key: "actual", label: "Actual", color: "var(--chart-1)" },
  ];
  const data = rows.map((r) => ({ ...r, expected__n: Number(r.expected), actual__n: Number(r.actual) }));
  const empty = data.every((d) => d.expected__n === 0 && d.actual__n === 0);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Legend series={series} />
        <span className="ml-auto"><ViewToggle view={view} setView={setView} /></span>
      </div>
      {view === "table" ? (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[11px] tracking-wide text-muted uppercase">
              <th className="py-1.5 font-medium">Line</th>
              <th className="py-1.5 text-right font-medium">Expected</th>
              <th className="py-1.5 text-right font-medium">Actual</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-border">
                <td className="py-1.5">{r.label}</td>
                <td className="tabular py-1.5 text-right">{formatMoney(r.expected, currency)}</td>
                <td className="tabular py-1.5 text-right">{formatMoney(r.actual, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div style={{ height: Math.max(180, rows.length * 46) }}>
          {empty ? <Empty title="No plan or actuals yet" hint="Set a campaign budget and record entries to compare them." /> : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }} barGap={2} barCategoryGap="28%">
                <CartesianGrid horizontal={false} stroke="var(--border)" />
                <XAxis type="number" tickLine={false} axisLine={false} tick={axisTick} tickFormatter={compact(currency)} />
                <YAxis type="category" dataKey="label" width={96} tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} tick={{ fill: "var(--muted)", fontSize: 11 }} />
                <Tooltip
                  cursor={{ fill: "rgb(255 255 255 / 0.03)" }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as (typeof data)[number];
                    return <TipBox title={p.label} rows={series.map((s) => ({ label: s.label, color: s.color, value: formatMoney(p[s.key as "expected" | "actual"], currency) }))} />;
                  }}
                />
                <Bar dataKey="expected__n" name="Expected" fill="var(--chart-2)" radius={[0, 4, 4, 0]} maxBarSize={12} isAnimationActive={false} />
                <Bar dataKey="actual__n" name="Actual" fill="var(--chart-1)" radius={[0, 4, 4, 0]} maxBarSize={12} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      )}
    </div>
  );
}

/** Single-series horizontal bars (e.g. expenses by category), largest first. */
export function BreakdownChart({
  rows,
  currency,
  emptyTitle,
  emptyHint,
  valueLabel = "Amount",
}: {
  rows: { label: string; value: string; hint?: string }[];
  currency: string;
  emptyTitle: string;
  emptyHint: string;
  valueLabel?: string;
}) {
  const [view, setView] = React.useState<"chart" | "table">("chart");
  const data = [...rows].sort((a, b) => Number(b.value) - Number(a.value)).map((r) => ({ ...r, n: Number(r.value) }));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-end"><ViewToggle view={view} setView={setView} /></div>
      {view === "table" || data.length === 0 ? (
        data.length === 0 ? <div className="h-40"><Empty title={emptyTitle} hint={emptyHint} /></div> : (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-[11px] tracking-wide text-muted uppercase">
                <th className="py-1.5 font-medium">Category</th>
                <th className="py-1.5 text-right font-medium">{valueLabel}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.label} className="border-t border-border">
                  <td className="py-1.5">{r.label}{r.hint && <span className="ml-1 text-xs text-subtle">{r.hint}</span>}</td>
                  <td className="tabular py-1.5 text-right">{formatMoney(r.value, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : (
        <div style={{ height: Math.max(140, data.length * 34) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }} barCategoryGap="30%">
              <CartesianGrid horizontal={false} stroke="var(--border)" />
              <XAxis type="number" tickLine={false} axisLine={false} tick={axisTick} tickFormatter={compact(currency)} />
              <YAxis type="category" dataKey="label" width={110} tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} tick={{ fill: "var(--muted)", fontSize: 11 }} />
              <Tooltip
                cursor={{ fill: "rgb(255 255 255 / 0.03)" }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as (typeof data)[number];
                  return <TipBox title={p.label} rows={[{ label: valueLabel, color: "var(--chart-1)", value: formatMoney(p.value, currency) }]} />;
                }}
              />
              <Bar dataKey="n" fill="var(--chart-1)" radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
