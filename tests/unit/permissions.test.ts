import { describe, expect, it } from "vitest";
import { PermissionSet, assignableRoles } from "@/lib/auth/permissions";
import { visibleNavigation } from "@/components/layout/nav-config";

describe("PermissionSet", () => {
  it("ignores unknown permission strings", () => {
    const p = new PermissionSet(["clients.read", "hack.everything"]);
    expect(p.toArray()).toEqual(["clients.read"]);
    expect(p.has("clients.read")).toBe(true);
    expect(p.any("finance.read", "clients.read")).toBe(true);
    expect(p.all("finance.read", "clients.read")).toBe(false);
  });
});

describe("assignableRoles", () => {
  it("only owners can grant the owner role", () => {
    expect(assignableRoles("owner")).toContain("owner");
    expect(assignableRoles("operations_manager")).not.toContain("owner");
  });
});

describe("visibleNavigation", () => {
  it("hides modules the user cannot access", () => {
    const labels = visibleNavigation(["dashboard.view", "tasks.read"]).flatMap((s) => s.items.map((i) => i.label));
    expect(labels).toContain("Dashboard");
    expect(labels).toContain("Tasks");
    expect(labels).not.toContain("Financial Intelligence");
    expect(labels).not.toContain("Users & Permissions");
  });
  it("shows only permitted finance sub-pages", () => {
    const fin = visibleNavigation(["invoices.read"])
      .flatMap((s) => s.items)
      .find((i) => i.label === "Financial Intelligence");
    expect(fin?.children?.map((c) => c.label)).toEqual(["Invoices & Payments"]);
  });
});
