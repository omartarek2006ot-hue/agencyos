import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { extractFigures, unverifiedFigures } = await import("@/lib/ai/grounding");
const { AI_TOOLS, apiToolsFor, runTool, toolsFor } = await import("@/lib/ai/tools");
const { SYSTEM_PROMPT, contextBlock } = await import("@/lib/ai/prompt");
const { PermissionSet } = await import("@/lib/auth/permissions");
type Ctx = Parameters<typeof toolsFor>[0];

function ctxWith(perms: string[]): Ctx {
  const organization = { id: "00000000-0000-0000-0000-000000000001", name: "MUSE", base_currency: "EGP", timezone: "Africa/Cairo" };
  return {
    user: { id: "u1", email: "a@example.test" },
    profile: { full_name: "A", avatar_url: null, email: "a@example.test" },
    organization, memberships: [], role: "designer", permissions: new PermissionSet(perms),
  } as unknown as Ctx;
}

describe("figure check", () => {
  const tool = JSON.stringify({ revenue: "1499300.00", profit: "822275.00", roi: "121.5", roas: "3.66", margin: "N/A" });

  it("accepts figures that appear in tool results, at the precision shown", () => {
    expect(unverifiedFigures("Net revenue was EGP 1,499,300.00 and profit EGP 822275.00 (ROI 121.5%, ROAS 3.66x).", [tool])).toEqual([]);
    expect(unverifiedFigures("Revenue was about EGP 1.5M.", [tool])).toEqual([]);
    expect(unverifiedFigures("Revenue was EGP 1,499k.", [tool])).toEqual([]);
  });

  it("flags figures that match nothing", () => {
    expect(unverifiedFigures("Profit was EGP 900,000.00 and ROI 140%.", [tool])).toEqual(["EGP 900,000.00", "140%"]);
  });

  it("flags a sum the model calculated itself", () => {
    // 1499300 + 822275 = 2321575: not in any tool result, so it must be flagged.
    expect(unverifiedFigures("Together that is EGP 2,321,575.", [tool])).toEqual(["EGP 2,321,575"]);
  });

  it("skips counts, years, dates, times and IDs", () => {
    const text = "In 2026, 4 campaigns ran across 12 tasks. Due 2026-12-01 at 14:30, see 01/12/2026 and id 3f2b1c4e-1111-2222-3333-444455556666.";
    expect(extractFigures(text)).toEqual([]);
  });

  it("accepts numbers the user wrote in the question", () => {
    expect(unverifiedFigures("With a budget of EGP 50,000 you would be at 80% of plan.", [tool, "My budget is 50000 and we are at 80%"])).toEqual([]);
  });

  it("treats negative figures by magnitude", () => {
    expect(unverifiedFigures("Profit was −EGP 822,275.00.", [tool])).toEqual([]);
  });
});

describe("tools", () => {
  it("are offered only for permissions the user holds", () => {
    expect(toolsFor(ctxWith([])).map((t) => t.name)).toEqual([]);
    const designer = toolsFor(ctxWith(["projects.read", "tasks.read", "creative.read"])).map((t) => t.name);
    expect(designer).toEqual(["list_projects", "project_details", "list_tasks", "content_pipeline"]);
    expect(designer.some((n) => /campaign_performance|finance|invoice|forecast/.test(n))).toBe(false);
    const all = toolsFor(ctxWith(AI_TOOLS.flatMap((t) => t.permissions)));
    expect(all).toHaveLength(AI_TOOLS.length);
  });

  it("have unique names, object schemas and eager input streaming", () => {
    const tools = apiToolsFor(ctxWith(AI_TOOLS.flatMap((t) => t.permissions)));
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
    for (const t of tools) {
      expect(t.input_schema.type).toBe("object");
      expect(t.eager_input_streaming).toBe(true);
      expect(t.description?.length ?? 0).toBeGreaterThan(40);
    }
  });

  it("refuses a tool the user may not use, without touching the database", async () => {
    const run = await runTool(ctxWith(["tasks.read"]), "finance_summary", {});
    expect(run.ok).toBe(false);
    expect(run.result).toMatch(/not allowed/i);
  });

  it("rejects unknown tools and invalid input before running anything", async () => {
    expect((await runTool(ctxWith(["finance.read"]), "drop_tables", {})).ok).toBe(false);
    const bad = await runTool(ctxWith(["clients.read"]), "list_clients", { status: "nonsense" });
    expect(bad.ok).toBe(false);
    expect(bad.result).toMatch(/invalid/i);
  });
});

describe("prompt", () => {
  it("keeps the stable system prompt free of per-request data", () => {
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(SYSTEM_PROMPT).toMatch(/never/i);
  });

  it("puts organization, currency, time zone and date in the context block", () => {
    const block = contextBlock(ctxWith([]));
    expect(block).toContain("Base currency: EGP");
    expect(block).toContain("Time zone: Africa/Cairo");
    expect(block).toMatch(/Today: \d{4}-\d{2}-\d{2}/);
  });
});
