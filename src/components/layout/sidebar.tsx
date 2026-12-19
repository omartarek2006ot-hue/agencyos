"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import type { NavItem, NavSection } from "./nav-config";

function isActive(pathname: string, href: string, exact = false) {
  if (exact) return pathname === href;
  return pathname === href || pathname.startsWith(href + "/");
}

function NavGroup({ item, pathname, onNavigate }: { item: NavItem; pathname: string; onNavigate?: () => void }) {
  const active = isActive(pathname, item.href);
  // Open while a child route is active, unless the user explicitly toggled it.
  const [toggled, setToggled] = React.useState<boolean | null>(null);
  const open = toggled ?? active;
  const Icon = item.icon;
  return (
    <li>
      <button
        type="button"
        onClick={() => setToggled(!open)}
        aria-expanded={open}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors",
          active ? "text-foreground" : "text-muted hover:bg-surface-2 hover:text-foreground",
        )}
      >
        <Icon className={cn("size-4 shrink-0", active ? "text-gold" : "text-subtle")} aria-hidden />
        <span className="flex-1 truncate text-left">{item.label}</span>
        <ChevronDown className={cn("size-3.5 text-subtle transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <ul className="mt-0.5 mb-1 ml-[18px] border-l border-border pl-2.5">
          {item.children!.map((child) => {
            const childActive = isActive(pathname, child.href, child.href === item.href);
            return (
              <li key={child.href}>
                <Link
                  href={child.href}
                  onClick={onNavigate}
                  aria-current={childActive ? "page" : undefined}
                  className={cn(
                    "block truncate rounded-md px-2 py-1 text-[12.5px] transition-colors",
                    childActive ? "bg-surface-2 text-gold" : "text-muted hover:text-foreground",
                  )}
                >
                  {child.label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

export function SidebarNav({ sections, onNavigate }: { sections: NavSection[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-5">
      {sections.map((section) => (
        <div key={section.title}>
          <p className="mb-1.5 px-2.5 text-[10.5px] font-semibold tracking-[0.14em] text-subtle uppercase">
            {section.title}
          </p>
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              if (item.children?.length) {
                return <NavGroup key={item.href} item={item} pathname={pathname} onNavigate={onNavigate} />;
              }
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors",
                      active
                        ? "bg-surface-2 text-foreground before:absolute before:top-1.5 before:bottom-1.5 before:-left-3 before:w-0.5 before:rounded-full before:bg-gold"
                        : "text-muted hover:bg-surface-2 hover:text-foreground",
                    )}
                  >
                    <Icon className={cn("size-4 shrink-0", active ? "text-gold" : "text-subtle")} aria-hidden />
                    <span className="truncate">{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function BrandMark({ orgName, tagline }: { orgName: string; tagline?: string | null }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex size-8 items-center justify-center rounded-md border border-gold/40 bg-gold-soft text-[13px] font-semibold text-gold">
        A
      </div>
      <div className="min-w-0 leading-tight">
        <p className="text-[13px] font-semibold tracking-tight">AgencyOS</p>
        <p className="truncate text-[11px] text-muted">
          {orgName}
          {tagline ? ` — ${tagline}` : ""}
        </p>
      </div>
    </div>
  );
}
