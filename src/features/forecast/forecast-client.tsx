"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { format, parse } from "date-fns";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { formatMoney } from "@/lib/money";
import { saveForecast } from "./actions";
import { saveForecastSchema, type ForecastParams, type SaveForecastInput } from "./schema";

export type ChartPoint = { period: string; actual: string | null; expected: string | null; lower: string | null; upper: string | null };

const GOLD = "var(--chart-1)";

/** Actual months (solid), forecast (dashed) and its rough range (band). One measure, one axis. */
export function ForecastChart({ data, currency, label }: { data: ChartPoint[]; currency: string; label: string }) {
  const [view, setView] = React.useState<"chart" | "table">("chart");
  const rows = data.map((d) => {
    const date = parse(d.period, "yyyy-MM", new Date());
    return {
      ...d, label: format(date, "MMM yy"), long: format(date, "MMMM yyyy"),
      a: d.actual === null ? null : Number(d.actual), e: d.expected === null ? null : Number(d.expected),
      band: d.lower === null || d.upper === null ? null : [Number(d.lower), Number(d.upper)],
    };
  });
  const money = (v: string | null) => (v === null ? "—" : formatMoney(v, currency));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-0.5 w-4 rounded-full" style={{ background: GOLD }} />{label}: actual</span>
        <span className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-0.5 w-4" style={{ backgroundImage: `linear-gradient(90deg, ${GOLD} 60%, transparent 0)`, backgroundSize: "6px 2px" }} />Forecast</span>
        <span className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-2.5 w-4 rounded-sm" style={{ background: "color-mix(in oklab, var(--chart-1) 22%, transparent)" }} />Rough range</span>
        <div role="group" aria-label="Display as" className="ml-auto inline-flex rounded-md border border-border p-0.5 text-[11px]">
          {(["chart", "table"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
              className={`rounded-sm px-2 py-0.5 capitalize ${view === v ? "bg-surface-3 text-foreground" : "text-muted hover:text-foreground"}`}>{v}</button>
          ))}
        </div>
      </div>
      {view === "table" ? (
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="text-left text-[11px] tracking-wide text-muted uppercase">
              <th className="py-1.5 font-medium">Month</th><th className="py-1.5 text-right font-medium">Actual</th>
              <th className="py-1.5 text-right font-medium">Forecast</th><th className="py-1.5 text-right font-medium">Range</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.period} className="border-t border-border">
                  <td className="py-1.5">{r.long}</td>
                  <td className="tabular py-1.5 text-right">{money(r.actual)}</td>
                  <td className="tabular py-1.5 text-right">{r.actual === null ? money(r.expected) : "—"}</td>
                  <td className="tabular py-1.5 text-right text-muted">{r.actual === null && r.lower !== null ? `${money(r.lower)} – ${money(r.upper)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} tick={{ fill: "var(--muted)", fontSize: 11 }} minTickGap={8} />
              <YAxis width={64} tickLine={false} axisLine={false} tick={{ fill: "var(--subtle)", fontSize: 11 }}
                tickFormatter={(v: number) => formatMoney(v, currency, { compact: true }).replace(`${currency} `, "")} />
              <Tooltip cursor={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as (typeof rows)[number];
                  return (
                    <div className="rounded-md border border-border-strong bg-surface-3 px-2.5 py-1.5 text-xs shadow-lg">
                      <p className="text-muted">{p.long}</p>
                      {p.actual !== null && <p className="mt-0.5 flex justify-between gap-4"><span className="text-muted">Actual</span><span className="tabular font-medium">{money(p.actual)}</span></p>}
                      {p.actual === null && p.expected !== null && <>
                        <p className="mt-0.5 flex justify-between gap-4"><span className="text-muted">Forecast</span><span className="tabular font-medium">{money(p.expected)}</span></p>
                        <p className="flex justify-between gap-4"><span className="text-muted">Range</span><span className="tabular">{money(p.lower)} – {money(p.upper)}</span></p>
                      </>}
                    </div>
                  );
                }} />
              <Area dataKey="band" stroke="none" fill="var(--chart-1)" fillOpacity={0.16} isAnimationActive={false} connectNulls={false} activeDot={false} />
              <Line dataKey="a" stroke={GOLD} strokeWidth={2} dot={false} activeDot={{ r: 4, fill: GOLD, stroke: "var(--surface)", strokeWidth: 2 }} isAnimationActive={false} connectNulls={false} />
              <Line dataKey="e" stroke={GOLD} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4, fill: GOLD, stroke: "var(--surface)", strokeWidth: 2 }} isAnimationActive={false} connectNulls={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

export function SaveForecastButton({ params, defaultName }: { params: ForecastParams; defaultName: string }) {
  const [open, setOpen] = React.useState(false);
  const form = useForm<SaveForecastInput>({ resolver: zodResolver(saveForecastSchema), defaultValues: { name: defaultName, notes: "" } });
  const { submit, serverError } = useActionSubmit(form, (v) => saveForecast(params, v), () => setOpen(false));
  const e = form.formState.errors;
  return (
    <>
      <Button onClick={() => { form.reset({ name: defaultName, notes: "" }); setOpen(true); }}><Save /> Save snapshot</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save forecast snapshot</DialogTitle>
            <DialogDescription>Saved forecasts cannot be edited, so they can be compared with what actually happened.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} noValidate>
            <DialogBody className="flex flex-col gap-3">
              <ServerError message={serverError} />
              <FormField id="fc-name" label="Name" error={e.name?.message} required><Input {...form.register("name")} /></FormField>
              <FormField id="fc-notes" label="Assumptions or notes" error={e.notes?.message}><Textarea rows={3} {...form.register("notes")} /></FormField>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" loading={form.formState.isSubmitting}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
