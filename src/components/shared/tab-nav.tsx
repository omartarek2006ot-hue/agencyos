import Link from "next/link";
import { cn } from "@/lib/utils";

/** URL-driven tabs for record pages (server-rendered, shareable, back-button friendly). */
export function TabNav({
  tabs,
  active,
  baseHref,
  label,
}: {
  tabs: { key: string; label: string; count?: number }[];
  active: string;
  baseHref: string;
  label: string;
}) {
  return (
    <nav aria-label={label} className="-mx-1 overflow-x-auto border-b border-border">
      <ul className="flex min-w-max gap-1 px-1">
        {tabs.map((t, i) => {
          const isActive = t.key === active;
          return (
            <li key={t.key}>
              <Link
                href={i === 0 ? baseHref : `${baseHref}?tab=${t.key}`}
                aria-current={isActive ? "page" : undefined}
                scroll={false}
                className={cn(
                  "-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors",
                  isActive ? "border-gold text-foreground" : "border-transparent text-muted hover:text-foreground",
                )}
              >
                {t.label}
                {t.count !== undefined && (
                  <span className={cn("tabular rounded-sm px-1 text-[11px]", isActive ? "bg-gold-soft text-gold" : "bg-surface-3 text-subtle")}>
                    {t.count}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
