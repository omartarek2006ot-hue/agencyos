"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { Input, NativeSelect } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Returns a function that writes URL params (resetting the page) without a full reload. */
export function useUpdateParams() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const update = React.useCallback(
    (changes: Record<string, string | null | undefined>, { keepPage = false } = {}) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(changes)) {
        if (v === null || v === undefined || v === "") next.delete(k);
        else next.set(k, v);
      }
      if (!keepPage) next.delete("page");
      const qs = next.toString();
      startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
    },
    [params, pathname, router],
  );
  return { update, pending, params };
}

export function SearchBox({ placeholder, param = "q", className }: { placeholder: string; param?: string; className?: string }) {
  const { update, params } = useUpdateParams();
  const initial = params.get(param) ?? "";
  const [value, setValue] = React.useState(initial);
  const [lastInitial, setLastInitial] = React.useState(initial);
  if (initial !== lastInitial) {
    // URL changed elsewhere (e.g. "Clear filters"): follow it.
    setLastInitial(initial);
    setValue(initial);
  }
  React.useEffect(() => {
    if (value === initial) return;
    const t = setTimeout(() => update({ [param]: value.trim() || null }), 300);
    return () => clearTimeout(t);
  }, [value, initial, param, update]);
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-subtle" aria-hidden />
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        maxLength={100}
        onChange={(e) => setValue(e.target.value)}
        className="pl-8"
      />
    </div>
  );
}

export function FilterSelect({
  label,
  param,
  options,
  allLabel = "All",
  className,
}: {
  label: string;
  param: string;
  options: { value: string; label: string }[];
  allLabel?: string;
  className?: string;
}) {
  const { update, params } = useUpdateParams();
  return (
    <NativeSelect
      aria-label={label}
      className={cn("w-full sm:w-44", className)}
      value={params.get(param) ?? ""}
      onChange={(e) => update({ [param]: e.target.value || null })}
    >
      <option value="">{allLabel}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </NativeSelect>
  );
}

export function ClearFilters({ params: keys }: { params: string[] }) {
  const { update, params } = useUpdateParams();
  const active = keys.some((k) => params.get(k));
  if (!active) return null;
  return (
    <Button variant="ghost" size="sm" onClick={() => update(Object.fromEntries(keys.map((k) => [k, null])))}>
      <X /> Clear
    </Button>
  );
}

export function FilterBar({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">{children}</div>;
}

/** Column header that toggles ?sort / ?dir. Rendered inside a <th>. */
export function SortHeader({ label, column, sort, dir }: { label: string; column: string; sort: string; dir: "asc" | "desc" }) {
  const { update } = useUpdateParams();
  const active = sort === column;
  const Icon = !active ? ArrowUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={() => update({ sort: column, dir: active && dir === "asc" ? "desc" : "asc" })}
      className={cn("inline-flex items-center gap-1 uppercase hover:text-foreground", active && "text-foreground")}
      aria-label={`Sort by ${label}${active ? (dir === "asc" ? ", ascending" : ", descending") : ""}`}
    >
      {label}
      <Icon className="size-3" aria-hidden />
    </button>
  );
}

export function Pagination({ page, pageSize, total }: { page: number; pageSize: number; total: number }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const href = (p: number) => {
    const next = new URLSearchParams(params.toString());
    if (p <= 1) next.delete("page");
    else next.set("page", String(p));
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-3 px-5 py-3 text-[13px] text-muted">
      <span className="tabular">{from}–{to} of {total}</span>
      <div className="flex items-center gap-1">
        {page > 1 ? (
          <Button asChild variant="secondary" size="sm"><Link href={href(page - 1)} scroll={false}><ChevronLeft /> Previous</Link></Button>
        ) : (
          <Button variant="secondary" size="sm" disabled><ChevronLeft /> Previous</Button>
        )}
        <span className="tabular px-2">Page {page} of {pages}</span>
        {page < pages ? (
          <Button asChild variant="secondary" size="sm"><Link href={href(page + 1)} scroll={false}>Next <ChevronRight /></Link></Button>
        ) : (
          <Button variant="secondary" size="sm" disabled>Next <ChevronRight /></Button>
        )}
      </div>
    </nav>
  );
}
