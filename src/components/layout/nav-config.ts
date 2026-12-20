import {
  LayoutDashboard, Users, FolderKanban, CheckSquare, UserRound, CalendarDays,
  PenSquare, Clapperboard, Images, BadgeCheck, LineChart, Sparkles, Settings2,
  ShieldCheck, Plug, Bell, ScrollText, type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/lib/auth/permissions";

export type NavLeaf = { label: string; href: string; permission?: Permission };
export type NavItem = NavLeaf & { icon: LucideIcon; children?: NavLeaf[] };
export type NavSection = { title: string; items: NavItem[] };

export const NAVIGATION: NavSection[] = [
  {
    title: "Operations",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard, permission: "dashboard.view" },
      { label: "Clients", href: "/clients", icon: Users, permission: "clients.read" },
      { label: "Projects & Campaigns", href: "/projects", icon: FolderKanban, permission: "projects.read" },
      { label: "Tasks", href: "/tasks", icon: CheckSquare, permission: "tasks.read" },
      { label: "Team", href: "/team", icon: UserRound, permission: "team.read" },
      { label: "Calendar", href: "/calendar", icon: CalendarDays, permission: "calendar.read" },
    ],
  },
  {
    title: "Creative Studio",
    items: [
      { label: "Content Planner", href: "/studio/content", icon: PenSquare, permission: "creative.read" },
      { label: "Production Manager", href: "/studio/production", icon: Clapperboard, permission: "creative.read" },
      { label: "Media Library", href: "/studio/media", icon: Images, permission: "creative.read" },
      { label: "Approvals", href: "/studio/approvals", icon: BadgeCheck, permission: "creative.read" },
    ],
  },
  {
    title: "Business Intelligence",
    items: [
      {
        label: "Financial Intelligence",
        href: "/finance",
        icon: LineChart,
        permission: "finance.read",
        children: [
          { label: "Financial Overview", href: "/finance", permission: "finance.read" },
          { label: "Client Financials", href: "/finance/clients", permission: "finance.read" },
          { label: "Campaign Financials", href: "/finance/campaigns", permission: "finance.read" },
          { label: "Revenue & Expenses", href: "/finance/ledger", permission: "finance.read" },
          { label: "Invoices & Payments", href: "/finance/invoices", permission: "invoices.read" },
          { label: "Forecasting", href: "/finance/forecasting", permission: "finance.read" },
          { label: "Financial Alerts", href: "/finance/alerts", permission: "finance.read" },
          { label: "Advertising Integrations", href: "/finance/integrations", permission: "finance.read" },
          { label: "Financial Reports", href: "/finance/reports", permission: "finance.read" },
        ],
      },
    ],
  },
  {
    title: "Intelligence",
    items: [{ label: "AI Assistant", href: "/ai", icon: Sparkles, permission: "ai.use" }],
  },
  {
    title: "Settings",
    items: [
      { label: "General Settings", href: "/settings/general", icon: Settings2 },
      { label: "Users & Permissions", href: "/settings/users", icon: ShieldCheck, permission: "users.manage" },
      { label: "Integrations", href: "/settings/integrations", icon: Plug, permission: "integrations.manage" },
      { label: "Notifications", href: "/settings/notifications", icon: Bell },
      { label: "Audit Logs", href: "/settings/audit", icon: ScrollText, permission: "audit.read" },
    ],
  },
];

/** Filters navigation to what the given permissions allow. */
export function visibleNavigation(perms: readonly string[]): NavSection[] {
  const allowed = (p?: Permission) => !p || perms.includes(p);
  return NAVIGATION.map((section) => ({
    ...section,
    items: section.items
      .filter((i) => allowed(i.permission) || i.children?.some((c) => allowed(c.permission)))
      .map((i) => (i.children ? { ...i, children: i.children.filter((c) => allowed(c.permission)) } : i)),
  })).filter((s) => s.items.length > 0);
}
