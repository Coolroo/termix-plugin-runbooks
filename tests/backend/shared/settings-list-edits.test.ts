/**
 * List edits in settings steps (1.4.29, termix T-058): the shared rules
 * the card, Apply and the run lines use. An edit adds the items that are
 * not in the list and removes the ones that are; items compare as JSON
 * with their keys in order; a change shows only its items.
 */
import { describe, expect, it } from "vitest";
import {
  applyListEdit,
  diffLine,
  editDiff,
  isListEdit,
  listDiff,
  listItems,
  mergedValues,
  parseSettings,
  promptRequest,
  settingsOutput,
  settingsRefusal,
  settingsRows,
  type CoreRead,
  type SettingsResult,
} from "../../../src/shared/settings.js";

describe("list edits: the rules", () => {
  it("knows a list edit from a value", () => {
    expect(isListEdit({ $add: ["a"] })).toBe(true);
    expect(isListEdit({ $remove: [] })).toBe(true);
    expect(isListEdit({ add: ["a"] })).toBe(false);
    expect(isListEdit(["a"])).toBe(false);
    expect(isListEdit(null)).toBe(false);
  });

  it("adds only items not there, at the end, and removes every copy of an item", () => {
    expect(
      applyListEdit(["a", "b", "a"], { $add: ["b", "c", "c"], $remove: ["a"] }),
    ).toEqual(["b", "c"]);
    expect(applyListEdit([], { $remove: ["x"] })).toEqual([]);
  });

  it("compares object items as JSON with their keys in order", () => {
    const now = [{ path: "a", mode: "r" }];
    expect(applyListEdit(now, { $add: [{ mode: "r", path: "a" }] })).toEqual(
      now,
    );
    expect(applyListEdit(now, { $remove: [{ mode: "r", path: "a" }] })).toEqual(
      [],
    );
  });

  it("reads a value now as a list: not set is empty, a list field's text is its lines", () => {
    expect(listItems(undefined)).toEqual([]);
    expect(listItems(null)).toEqual([]);
    expect(listItems(" a \n\nb\r\n", "list")).toEqual(["a", "b"]);
    expect(listItems("a\nb", "json")).toBeNull();
    expect(listItems({ a: 1 })).toBeNull();
  });

  it("says a change in one line, with the others kept", () => {
    expect(diffLine(listDiff(["a", "b", "c"], ["a", "c", "d"]))).toBe(
      '+ "d", - "b" (2 others kept)',
    );
    expect(diffLine(listDiff(["a"], ["a", "b"]))).toBe('+ "b" (1 other kept)');
    expect(diffLine(listDiff(["a"], ["a"]))).toBe("no change (1 other kept)");
    expect(diffLine(editDiff({ $add: ["x"], $remove: ["y"] }))).toBe(
      '+ "x", - "y"',
    );
    expect(diffLine(editDiff({ $add: ["x"] }, ["a", "x", "b"]))).toBe(
      '+ "x" (2 others kept)',
    );
  });

  it("refuses a list edit an author writes wrong", () => {
    const parse = (value: unknown) => () =>
      parseSettings({ plugin: "ssh", values: { paths: value } });
    expect(parse({ $add: ["a"], $remove: ["b"] })).not.toThrow();
    expect(parse({ $add: "a" })).toThrow(/\$add must be a list/);
    expect(parse({ $remove: [] })).toThrow(/at least one item/);
    expect(parse({ $add: ["a"], extra: 1 })).toThrow(/not "extra"/);
  });
});

describe("list edits: the card, Apply and the prompt", () => {
  const read = (
    values: Record<string, unknown> | null,
    extra: Partial<CoreRead> = {},
  ): CoreRead => ({
    plugin: { id: "openbao-secrets", name: "OpenBao Secrets" },
    fields: [
      { key: "paths", type: "json" },
      { key: "roles", type: "multiselect" },
      { key: "lines", type: "list" },
      { key: "mount", type: "string" },
    ],
    values,
    status: values ? 200 : 0,
    ...extra,
  });

  it("merges each edit into the list now, and keeps other values as asked", () => {
    expect(
      mergedValues(
        { paths: { $add: ["c"] }, lines: { $remove: ["b"] }, mount: "kv" },
        read({ paths: ["a"], lines: "a\nb" }),
      ),
    ).toEqual({ paths: ["a", "c"], lines: ["a"], mount: "kv" });
    expect(
      mergedValues({ paths: { $add: ["c"] } }, read({ paths: "text" })),
    ).toBeNull();
  });

  it("splits a request for Termix's prompt into values and edits", () => {
    expect(
      promptRequest({ paths: { $add: ["c"], $remove: ["a"] }, mount: "kv" }),
    ).toEqual({
      values: { mount: "kv" },
      edits: { paths: { add: ["c"], remove: ["a"] } },
    });
    expect(promptRequest({ mount: "kv" })).toEqual({ values: { mount: "kv" } });
  });

  it("gives a row the merged value, its change, and same when nothing changes", () => {
    const [edit, same, replace] = settingsRows(
      {
        paths: { $add: ["c"], $remove: ["a"] },
        lines: { $add: ["a"] },
        roles: ["r", "w"],
      },
      read({ paths: ["a", "b"], lines: ["a"], roles: ["r"] }),
    );
    expect(edit.next).toEqual(["b", "c"]);
    expect(edit.diff).toEqual({ added: ["c"], removed: ["a"], kept: 1 });
    expect(edit.same).toBe(false);
    expect(same.same).toBe(true);
    expect(replace.diff).toEqual({ added: ["w"], removed: [], kept: 1 });
  });

  it("refuses a list edit on a field that is not a list, and through an old prompt", () => {
    expect(
      settingsRefusal({ mount: { $add: ["x"] } }, read({ mount: "kv" })),
    ).toEqual({ code: "not-a-list", key: "mount", type: "string" });
    expect(
      settingsRefusal({ paths: { $add: ["x"] } }, read({ paths: { a: 1 } })),
    ).toEqual({ code: "not-a-list", key: "paths", type: "json" });
    const viaPrompt = read(null, { viaPrompt: true });
    expect(settingsRefusal({ paths: { $add: ["x"] } }, viaPrompt)).toEqual({
      code: "needs-list-edits",
      key: "paths",
    });
    expect(
      settingsRefusal(
        { paths: { $add: ["x"] } },
        { ...viaPrompt, listEdits: true },
      ),
    ).toBeNull();
    // A whole list still goes through an old prompt.
    expect(settingsRefusal({ paths: ["x"] }, viaPrompt)).toBeNull();
  });

  it("writes run lines with only the change, for agents", () => {
    const result: SettingsResult = {
      plugin: "openbao-secrets",
      scope: "admin",
      keys: ["paths", "mount"],
      asked: { paths: { $add: ["c"], $remove: ["a"] }, mount: "kv" },
      before: { paths: ["a", "b"], mount: "old" },
      after: { paths: ["b", "c"], mount: "kv" },
      errors: null,
      status: 200,
      manual: false,
    };
    expect(settingsOutput(result)).toBe(
      'openbao-secrets admin paths: + "c", - "a" (1 other kept)\n' +
        'openbao-secrets admin mount: "old" -> "kv"\n',
    );
  });
});
