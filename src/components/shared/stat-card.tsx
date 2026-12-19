import * as React from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";

export function StatCard({
  label,
  value,
  icon: Icon,
  hint,
  tone = "default",
  href,
  restricted,
}: {
  label: string;
  value: React.ReactNode;
  icon: LucideIcon;
  hint?: React.ReactNode;
  tone?: "default" | "gold" | "danger" | "success";
  href?: string;
  restricted?: boolean;
}) {
  const body = (
    <div
      className={cn(
        "group flex h-full flex-col justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3.5 transition-colors",
        href && "hover:border-border-strong hover:bg-surface-2/60",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">{label}</span>
        <Icon
          className={cn(
            "size-4",
            tone === "gold" && "text-gold",
            tone === "danger" && "text-danger",
            tone === "success" && "text-success",
            tone === "default" && "text-subtle",
          )}
          aria-hidden
        />
      </div>
      {restricted ? (
        <div className="flex items-center gap-1.5 text-sm text-subtle">
          <Lock className="size-3.5" aria-hidden /> Restricted
        </div>
      ) : (
        <div>
          <div
            className={cn(
              "tabular text-[22px] leading-none font-semibold tracking-tight",
              tone === "danger" ? "text-danger" : "text-foreground",
            )}
          >
            {value}
          </div>
          {hint && <div className="mt-1.5 text-xs text-subtle">{hint}</div>}
        </div>
      )}
    </div>
  );
  return href && !restricted ? (
    <Link href={href} className="block focus-visible:rounded-lg">
      {body}
    </Link>
  ) : (
    body
  );
}
