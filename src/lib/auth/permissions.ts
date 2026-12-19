/**
 * Permission keys. The database table `role_permissions` is the source of
 * truth; the app loads the signed-in user's permissions from it. This file
 * only provides types and labels.
 */
export const PERMISSIONS = [
  "dashboard.view",
  "clients.read", "clients.write", "clients.delete",
  "projects.read", "projects.write", "projects.delete",
  "tasks.read", "tasks.write", "tasks.delete",
  "team.read", "team.manage",
  "calendar.read", "calendar.write",
  "creative.read", "creative.write", "approvals.review",
  "finance.read", "finance.write",
  "invoices.read", "invoices.write",
  "integrations.manage",
  "ai.use",
  "settings.manage", "users.manage", "audit.read",
  "portal.access",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  "owner",
  "operations_manager",
  "account_manager",
  "creative_director",
  "designer",
  "photographer",
  "finance_manager",
  "client",
] as const;

export type AppRole = (typeof ROLES)[number];

export const ROLE_LABELS: Record<AppRole, string> = {
  owner: "Owner / Admin",
  operations_manager: "Operations Manager",
  account_manager: "Account Manager",
  creative_director: "Creative Director",
  designer: "Designer / Editor",
  photographer: "Photographer / Videographer",
  finance_manager: "Finance Manager",
  client: "Client",
};

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

export class PermissionSet {
  private readonly set: ReadonlySet<Permission>;
  constructor(perms: Iterable<string>) {
    this.set = new Set([...perms].filter(isPermission));
  }
  has(p: Permission): boolean {
    return this.set.has(p);
  }
  any(...ps: Permission[]): boolean {
    return ps.some((p) => this.set.has(p));
  }
  all(...ps: Permission[]): boolean {
    return ps.every((p) => this.set.has(p));
  }
  toArray(): Permission[] {
    return [...this.set];
  }
}

/** Roles a member with `actorRole` may assign. Only owners may grant owner. */
export function assignableRoles(actorRole: AppRole): AppRole[] {
  return actorRole === "owner" ? [...ROLES] : ROLES.filter((r) => r !== "owner");
}
