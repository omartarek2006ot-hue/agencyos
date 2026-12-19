"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarRange } from "lucide-react";
import { Input, NativeSelect } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { RANGE_PRESETS, type DateRange } from "@/lib/date-range";

export function DateRangeFilter({ range }: { range: DateRange }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const [custom, setCustom] = React.useState({ from: range.from, to: range.to });
  const [showCustom, setShowCustom] = React.useState(range.preset === "custom");

  function apply(next: Record<string, string | null>) {
    const sp = new URLSearchParams(params.toString());
    Object.entries(next).forEach(([k, v]) => (v === null ? sp.delete(k) : sp.set(k, v)));
    startTransition(() => router.push(`${pathname}?${sp.toString()}`, { scroll: false }));
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy={pending}>
      <div className="relative">
        <CalendarRange className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2 text-subtle" aria-hidden />
        <NativeSelect
          aria-label="Date range"
          className="w-44 pl-8"
          value={showCustom ? "custom" : range.preset}
          onChange={(e) => {
            if (e.target.value === "custom") return setShowCustom(true);
            setShowCustom(false);
            apply({ range: e.target.value, from: null, to: null });
          }}
        >
          {RANGE_PRESETS.map((p) => (
            <option key={p.key} value={p.key}>{p.label}</option>
          ))}
        </NativeSelect>
      </div>
      {showCustom && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (custom.from && custom.to && custom.from <= custom.to) apply({ range: "custom", ...custom });
          }}
        >
          <Input type="date" aria-label="From" className="w-38" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
          <span className="text-subtle">–</span>
          <Input type="date" aria-label="To" className="w-38" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
          <Button type="submit" variant="secondary" size="md" loading={pending} disabled={!custom.from || !custom.to || custom.from > custom.to}>
            Apply
          </Button>
        </form>
      )}
    </div>
  );
}
