import { describe, expect, it } from "vitest";
import {
  fillSettings,
  hiddenKeysOf,
  HIDDEN_FIELD,
  maskKeys,
  redactedSet,
  parseSettings,
  pickKeys,
  reportedValuesProblem,
  sameValue,
  settingsNames,
  settingsOutput,
  settingsReadProblem,
  settingsRefusal,
  settingsRows,
  stableJson,
  type CoreRead,
  type SettingsResult,
} from "../../../src/shared/settings";

const parsed = (raw: unknown) => {
  try {
    return parseSettings(raw);
  } catch (error) {
    return (error as Error).message;
  }
};

describe("a settings field (1.4.15)", () => {
  it("takes a plugin, a scope (admin by default) and 1 to 50 JSON values", () => {
    expect(parsed({ plugin: "openbao-secrets", values: { a: "x" } })).toEqual({
      plugin: "openbao-secrets",
      scope: "admin",
      values: { a: "x" },
    });
    expect(
      parsed({
        plugin: "ssh",
        scope: "user",
        values: { "a.b-c_d": [1, null] },
      }),
    ).toMatchObject({ scope: "user" });
    expect(
      parsed({ plugin: "ssh", scope: null, values: { a: 1 } }),
    ).toMatchObject({ scope: "admin" });
  });

  it("refuses what Termix would not take", () => {
    for (const [raw, message] of [
      [null, /must be an object/],
      [[], /must be an object/],
      [{ plugin: "ssh", values: { a: 1 }, host: 1 }, /unknown field "host"/],
      [{ plugin: "SSH", values: { a: 1 } }, /plugin/],
      [{ plugin: "-ssh", values: { a: 1 } }, /plugin/],
      [{ plugin: "a".repeat(65), values: { a: 1 } }, /plugin/],
      [{ plugin: "ssh", scope: "host", values: { a: 1 } }, /admin or user/],
      [{ plugin: "ssh", values: [] }, /values must be an object/],
      [{ plugin: "ssh", values: {} }, /1 to 50 keys/],
      [{ plugin: "ssh", values: { _a: 1 } }, /not a settings key/],
      [{ plugin: "ssh", values: { "a b": 1 } }, /not a settings key/],
      [{ plugin: "ssh", values: { a: Infinity } }, /finite number/],
      [{ plugin: "ssh", values: { a: new Date() } }, /must be a string/],
      [{ plugin: "ssh", values: { a: () => 1 } }, /must be a string/],
      [{ plugin: "ssh", values: { a: "é".repeat(8200) } }, /16 KB/],
    ] as const) {
      expect(parsed(raw)).toMatch(message);
    }
  });

  it("fills {{name}} in every string, plain, and names the missing ones", () => {
    const spec = parseSettings({
      plugin: "ssh",
      values: {
        path: "apps/{{app}}/{{host}}",
        list: ["{{app}}", 2, { deep: "{{ zone }}" }],
        on: true,
      },
    });
    expect(settingsNames(spec)).toEqual(["app", "host", "zone"]);
    expect(fillSettings(spec, { app: "<b>x</b>", zone: "z" })).toEqual({
      values: {
        path: "apps/<b>x</b>/{{host}}",
        list: ["<b>x</b>", 2, { deep: "z" }],
        on: true,
      },
      missing: ["host"],
    });
  });

  it("refuses a hidden value or a secret's name", () => {
    const spec = { values: { a: ["{{tok}}"], b: "{{pw}}" } };
    expect(settingsReadProblem(spec, new Set(), new Set())).toBeNull();
    expect(settingsReadProblem(spec, new Set(["tok"]), new Set())).toMatch(
      /\{\{tok\}\}, a value of a step hidden from agents/,
    );
    expect(settingsReadProblem(spec, new Set(), new Set(["pw"]))).toMatch(
      /\{\{pw\}\}: it is a secret's name/,
    );
  });

  it("compares values whatever the order of their keys", () => {
    expect(stableJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(
      '{"a":[{"c":2,"d":1}],"b":1}',
    );
    expect(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameValue("1", 1)).toBe(false);
    expect(sameValue(undefined, null)).toBe(false);
  });
});

describe("the card's read of core", () => {
  const read: CoreRead = {
    plugin: { id: "openbao-secrets", name: "OpenBao Secrets" },
    fields: [
      { key: "paths", type: "string" },
      { key: "on", type: "boolean" },
      { key: "token", type: "secret" },
      { key: "editor", type: "custom" },
    ],
    values: { paths: "a", on: true },
    status: 200,
  };

  it("makes one row per key with the value now and asked", () => {
    expect(settingsRows({ paths: "a,b", on: true }, read)).toEqual([
      {
        key: "paths",
        type: "string",
        now: "a",
        read: true,
        asked: "a,b",
        next: "a,b",
        diff: null,
        same: false,
      },
      {
        key: "on",
        type: "boolean",
        now: true,
        read: true,
        asked: true,
        next: true,
        diff: null,
        same: true,
      },
    ]);
    expect(settingsRows({ paths: "x" }, null)[0]).toMatchObject({
      read: false,
      same: false,
      type: null,
    });
  });

  it("refuses a plugin not installed, a role, an unknown key, a secret or custom field", () => {
    expect(settingsRefusal({ paths: "x" }, read)).toBeNull();
    expect(settingsRefusal({ paths: "x" }, { ...read, plugin: null })).toEqual({
      code: "not-installed",
    });
    expect(
      settingsRefusal({ paths: "x" }, { ...read, values: null, status: 403 }),
    ).toEqual({ code: "role" });
    expect(
      settingsRefusal({ paths: "x" }, { ...read, values: null, status: 500 }),
    ).toEqual({ code: "read-failed", status: 500 });
    expect(settingsRefusal({ nope: 1 }, read)).toEqual({
      code: "unknown-key",
      key: "nope",
    });
    expect(settingsRefusal({ token: "x" }, read)).toEqual({
      code: "secret-field",
      key: "token",
      type: "secret",
    });
    expect(settingsRefusal({ editor: "x" }, read)).toMatchObject({
      code: "secret-field",
      type: "custom",
    });
  });

  it("through Termix's prompt, refuses only from the fields (1.4.23)", () => {
    const prompt: CoreRead = {
      ...read,
      values: null,
      status: 0,
      viaPrompt: true,
    };
    // No read of the values: core's prompt decides on the role.
    expect(settingsRefusal({ paths: "x" }, prompt)).toBeNull();
    expect(
      settingsRefusal({ paths: "x" }, { ...prompt, plugin: null }),
    ).toEqual({ code: "not-installed" });
    expect(settingsRefusal({ nope: 1 }, prompt)).toEqual({
      code: "unknown-key",
      key: "nope",
    });
    expect(settingsRefusal({ token: "x" }, prompt)).toMatchObject({
      code: "secret-field",
    });
  });

  it("keeps only the step's keys of core's answer", () => {
    expect(
      pickKeys({ paths: "a", token: { set: true }, other: 1 }, ["paths", "on"]),
    ).toEqual({ paths: "a" });
    expect(pickKeys(null, ["paths"])).toEqual({});
    expect(
      reportedValuesProblem({ paths: "a" }, ["paths"], "after"),
    ).toBeNull();
    expect(reportedValuesProblem({ x: 1 }, ["paths"], "after")).toMatch(
      /does not change/,
    );
    expect(reportedValuesProblem("x", ["paths"], "after")).toMatch(/object/);
  });
});

describe("secret and custom fields", () => {
  it("are named by their type, read as set or not set, and masked", () => {
    const read = {
      fields: [
        { key: "token", type: "secret" },
        { key: "editor", type: "custom" },
        { key: "paths", type: "string" },
      ],
    };
    expect(hiddenKeysOf({ paths: "a", token: "x", editor: "y" }, read)).toEqual(
      ["token", "editor"],
    );
    expect(hiddenKeysOf({ token: "x" }, null)).toEqual([]);
    expect(redactedSet({ set: true })).toBe(true);
    expect(redactedSet({ set: false })).toBe(false);
    expect(redactedSet({ set: true, other: 1 })).toBeNull();
    expect(redactedSet("set")).toBeNull();
    expect(maskKeys({ token: "x", paths: "a" }, ["token", "editor"])).toEqual({
      token: HIDDEN_FIELD,
      paths: "a",
    });
    expect(maskKeys(null, ["token"])).toBeNull();
  });

  it("are never the same as asked: core never sends a secret", () => {
    const rows = settingsRows(
      { token: { set: true } },
      {
        plugin: { id: "x", name: "X" },
        fields: [{ key: "token", type: "secret" }],
        values: { token: { set: true } },
        status: 200,
      },
    );
    expect(rows[0].same).toBe(false);
  });
});

describe("a settings run's lines for agents", () => {
  const base: SettingsResult = {
    plugin: "openbao-secrets",
    scope: "admin",
    keys: ["kvMount", "on"],
    asked: { kvMount: "kv", on: true },
    before: { kvMount: "secret" },
    after: { kvMount: "kv", on: true },
    errors: null,
    status: 200,
    manual: false,
  };

  it("say each key before and after", () => {
    expect(settingsOutput(base)).toBe(
      'openbao-secrets admin kvMount: "secret" -> "kv"\n' +
        "openbao-secrets admin on: (not set) -> true\n",
    );
  });

  it("never say a secret or custom field's value", () => {
    const hidden = { ...base, hiddenKeys: ["on"] };
    expect(settingsOutput(hidden)).toBe(
      'openbao-secrets admin kvMount: "secret" -> "kv"\n' +
        "openbao-secrets admin on: [secret field] set\n",
    );
    expect(
      settingsOutput({
        ...hidden,
        after: null,
        errors: { on: "too short" },
      }).split("\n")[1],
    ).toBe("openbao-secrets admin on: [secret field] not set: too short");
    expect(
      settingsOutput({ ...hidden, manual: true, before: null, after: null }),
    ).toContain("on: [secret field] set by hand\n");
  });

  it("say what was refused, and what was set by hand", () => {
    expect(
      settingsOutput({
        ...base,
        after: null,
        status: 400,
        errors: { kvMount: "bad mount" },
      }),
    ).toBe(
      'openbao-secrets admin kvMount: "secret" -> "kv" not set: bad mount\n' +
        "openbao-secrets admin on: (not set) -> true not set\n",
    );
    expect(
      settingsOutput({ ...base, before: null, after: null, manual: true }),
    ).toBe(
      'openbao-secrets admin kvMount: set by hand to "kv"\n' +
        "openbao-secrets admin on: set by hand to true\n",
    );
  });
});
