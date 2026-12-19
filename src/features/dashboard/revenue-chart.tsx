"use client";

import * as React from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { format, parse } from "date-fns";
import { formatMoney } from "@/lib/money";

type Point = { month: string; collected: string };

/**
 * Single-series column chart (no legend needed). Values arrive as exact strings;
 * they are converted to numbers only for bar geometry. Tooltip and the table
 * view show the exact formatted amounts.
 */
export function RevenueChart({ data, currency }: { data: Point[]; currency: string }) {
  const [view, setView] = React.useState<"chart" | "table">("chart");
  const rows = data.map((d) => ({
    ...d,
    label: format(parse(d.month, "yyyy-MM", new Date()), "MMM"),
    longLabel: format(parse(d.month, "yyyy-MM", new Date()), "MMMM yyyy"),
    value: Number(d.collected),
  }));
  const empty = rows.every((r) => r.value === 0);

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <div role="group" aria-label="Display as" className="inline-flex rounded-md border border-border p-0.5 text-[11px]">
          {(["chart", "table"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`rounded-sm px-2 py-0.5 capitalize ${view === v ? "bg-surface-3 text-foreground" : "text-muted hover:text-foreground"}`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {view === "table" ? (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[11px] tracking-wide text-muted uppercase">
              <th className="py-1.5 font-medium">Month</th>
              <th className="py-1.5 text-right font-medium">Collected</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month} className="border-t border-border">
                <td className="py-1.5">{r.longLabel}</td>
                <td className="tabular py-1.5 text-right">{formatMoney(r.collected, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative h-52">
          {empty ? (
            <div className="flex h-full flex-col items-center justify-center rounded-md border border-dashed border-border text-center">
              <p className="text-[13px] font-medium">No payments recorded in the last six months</p>
              <p className="mt-1 text-xs text-muted">Payments recorded against invoices will appear here.</p>
            </div>
          ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="30%">
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="0" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} tick={{ fill: "var(--muted)", fontSize: 11 }} />
              <YAxis
                width={64}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--subtle)", fontSize: 11 }}
                tickFormatter={(v: number) => formatMoney(v, currency, { compact: true }).replace(`${currency} `, "")}
              />
              <Tooltip
                cursor={{ fill: "rgb(255 255 255 / 0.03)" }}
                content={({ active, payload }) =>
                  active && payload?.length ? (
                    <div className="rounded-md border border-border-strong bg-surface-3 px-2.5 py-1.5 text-xs shadow-lg">
                      <p className="text-muted">{(payload[0].payload as (typeof rows)[number]).longLabel}</p>
                      <p className="tabular mt-0.5 font-medium text-foreground">
                        {formatMoney((payload[0].payload as (typeof rows)[number]).collected, currency)}
                      </p>
                    </div>
                  ) : null
                }
              />
              <Bar dataKey="value" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
          )}
        </div>
      )}
    </div>
  );
}
