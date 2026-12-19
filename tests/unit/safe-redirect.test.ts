import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/safe-redirect";

describe("safeNextPath", () => {
  it("allows same-origin paths", () => {
    expect(safeNextPath("/settings/users")).toBe("/settings/users");
    expect(safeNextPath("/dashboard?range=ytd")).toBe("/dashboard?range=ytd");
  });
  it.each([
    "//evil.com", "/\\evil.com", "/%5Cevil.com", "%2F%2Fevil.com", "https://evil.com", "javascript:alert(1)",
    "/\t/evil.com", "", undefined, 42, "/%E0%A4%A", "/" + "a".repeat(600),
  ])("rejects %s", (v) => {
    expect(safeNextPath(v)).toBe("/dashboard");
  });
});
