import { describe, expect, it } from "vitest";
import { TOOLS } from "../../src/backend/agents/mcp/tools";
import { APP_FIELD, APP_PART } from "../../src/shared/secret-steps";
import { LIBRARY_REF, NAME } from "../../src/shared/names";
import {
  MAX_SETTINGS_KEYS,
  PLUGIN_ID,
  SETTINGS_KEY,
  SETTINGS_SCOPES,
} from "../../src/shared/settings";

// The schemas are plain objects; reading them deeply is the point.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Schema = any;

function stepSchema(): Schema {
  const create = TOOLS.find((tool) => tool.name === "create_runbook");
  return (create!.inputSchema as Schema).properties.steps.items;
}

describe("MCP schema patterns", () => {
  it("match the regular expressions the server checks with", () => {
    const step = stepSchema().properties;
    expect(step.captures.items.properties.name.pattern).toBe(NAME.source);
    expect(step.secretCaptures.items.properties.name.pattern).toBe(NAME.source);
    expect(step.generate.properties.name.pattern).toBe(NAME.source);
    expect(step.ask.properties.name.pattern).toBe(NAME.source);
    for (const kind of ["generate", "ask"]) {
      const [, library, app] = step[kind].properties.store.oneOf;
      expect(library.properties.library.pattern).toBe(LIBRARY_REF.source);
      expect(app.properties.field.pattern).toBe(APP_FIELD.source);
    }
    // 1.4.15: a settings step's plugin, keys and scopes.
    const settings = step.settings;
    expect(settings.required).toEqual(["plugin", "values"]);
    expect(settings.additionalProperties).toBe(false);
    expect(settings.properties.plugin.pattern).toBe(PLUGIN_ID.source);
    expect(settings.properties.scope.enum).toEqual([...SETTINGS_SCOPES]);
    expect(settings.properties.values.propertyNames.pattern).toBe(
      SETTINGS_KEY.source,
    );
    expect(settings.properties.values.maxProperties).toBe(MAX_SETTINGS_KEYS);
  });

  it("puts settings on every tool that takes a step", () => {
    const tools = TOOLS.filter((tool) =>
      JSON.stringify(tool.inputSchema).includes('"hideOutputFromAgents"'),
    );
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      ["add_steps", "amend_step", "create_runbook", "update_step"].sort(),
    );
    for (const tool of tools) {
      expect(JSON.stringify(tool.inputSchema)).toContain(
        '"settings":{"type":["object","null"]',
      );
    }
  });

  it("takes the library paths the server takes, and refuses the others", () => {
    const pattern = new RegExp(
      stepSchema().properties.generate.properties.store.oneOf[1].properties
        .library.pattern,
    );
    for (const ref of [
      "mine/db",
      "shared/registry/password",
      "mine/a/b/c/d",
      "mine/a/b/c/d/e",
      "shared/",
      "mine//x",
      "other/x",
      `mine/${"x".repeat(201)}`,
    ]) {
      expect(pattern.test(ref)).toBe(LIBRARY_REF.test(ref));
    }
  });

  it("takes an app path when the server takes each of its parts", () => {
    const pattern = new RegExp(
      stepSchema().properties.ask.properties.store.oneOf[2].properties.app
        .pattern,
    );
    for (const app of [
      "grafana/home-server",
      "a/b",
      "a",
      "a/b/c",
      "a b/c",
      `${"x".repeat(65)}/y`,
    ]) {
      const parts = app.split("/");
      expect(pattern.test(app)).toBe(
        parts.length === 2 && parts.every((part) => APP_PART.test(part)),
      );
    }
  });
});
