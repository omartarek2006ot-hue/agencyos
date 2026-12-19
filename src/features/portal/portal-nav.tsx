"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/portal", label: "Overview" },
  { href: "/portal/approvals", label: "Approvals" },
  { href: "/portal/content", label: "Content schedule" },
  { href: "/portal/invoices", label: "Invoices" },
];

export function PortalNav({ pending }: { pending: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Portal" className="-mx-1 overflow-x-auto">
      <ul className="flex min-w-max gap-1 px-1">
        {LINKS.map((l) => {
          const active = l.href === "/portal" ? path === "/portal" : path.startsWith(l.href);
          return (
            <li key={l.href}>
              <Link href={l.href} aria-current={active ? "page" : undefined}
                className={cn("-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-[13px] font-medium",
                  active ? "border-gold text-foreground" : "border-transparent text-muted hover:text-foreground")}>
                {l.label}
                {l.href === "/portal/approvals" && pending > 0 && (
                  <span className="tabular rounded-sm bg-gold-soft px-1 text-[11px] text-gold">{pending}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
