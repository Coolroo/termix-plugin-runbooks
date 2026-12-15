import { describe, expect, it } from "vitest";
import { allowConsole, check } from "../setup";

// tests/setup.ts fails a test on a console line it did not expect (T-048).
describe("the console guard", () => {
  it("lets a test write the lines it allows, and prints none of them", () => {
    allowConsole(/^expected: /);
    console.error("expected: a refused request, %s", "in a test about it");
    console.warn("expected: a warning");
    expect(() => check("now")).not.toThrow();
  });
});
