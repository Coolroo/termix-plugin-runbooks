/**
 * Settings steps (1.4.15): the person presses Apply and their own browser
 * writes a few values to a plugin's settings in Termix, with their own
 * session and permissions, at the click. Nothing is granted to the agent
 * or to Runbooks. The step's shape and its checks, the values with their
 * {{name}}s filled in, what the card makes of core's answers (one row per
 * key, and why it cannot apply) and the run's lines for agents. Shared by
 * the server and the page; no React and no Node here.
 */

import { fillPlain, uniqueNames, type TextValues } from "./fill.js";
import { PLACEHOLDER } from "./names.js";

/** A plugin's id, as Termix core takes it. */
export const PLUGIN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A settings key, as a manifest declares it. */
export const SETTINGS_KEY = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
export const SETTINGS_SCOPES = ["admin", "user"] as const;
export type SettingsScope = (typeof SETTINGS_SCOPES)[number];
export const MAX_SETTINGS_KEYS = 50;
/** The whole field, as JSON, in bytes. */
export const MAX_SETTINGS_BYTES = 16 * 1024;
/** How deep a value's arrays and objects may go. */
const MAX_DEPTH = 8;
/** This plugin's own id: a step that changes Runbooks itself says so. */
export const SELF_PLUGIN = "runbooks";
/**
 * The event core sends after a save (announceSettingsChange): open
 * settings screens and the plugin's onSettingsChanged read again.
 */
export const SETTINGS_CHANGED_EVENT = "termix:plugin-settings-changed";

/** A JSON value, as a settings value is. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** The settings step's field, as stored. */
export interface SettingsSpec {
  plugin: string;
  scope: SettingsScope;
  /**
   * Key to value; strings may hold {{name}}. A value may be a list edit
   * (1.4.29), `{ "$add": [...], "$remove": [...] }`, instead of the whole
   * list.
   */
  values: Record<string, JsonValue>;
}

/**
 * A list edit (1.4.29): add the items that are not in the list, remove
 * the ones that are. Either part may be left out, not both. Items compare
 * as JSON with their keys in order, so object items work too.
 */
export interface ListEdit {
  $add?: JsonValue[];
  $remove?: JsonValue[];
}

const EDIT_KEYS = ["$add", "$remove"] as const;

/** Whether a value is a list edit: an object with "$add" or "$remove". */
export function isListEdit(value: unknown): value is ListEdit {
  return (
    isPlainObject(value) &&
    EDIT_KEYS.some((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

/** What is wrong with a list edit at `path`, or null. */
function listEditProblem(edit: object, path: string) {
  const value = edit as Record<string, unknown>;
  const other = Object.keys(value).find(
    (key) => !(EDIT_KEYS as readonly string[]).includes(key),
  );
  if (other !== undefined) {
    return `${path} is a list edit, which has only "$add" and "$remove", not "${other.slice(0, 70)}"`;
  }
  let items = 0;
  for (const key of EDIT_KEYS) {
    if (!(key in value)) continue;
    if (!Array.isArray(value[key])) return `${path}.${key} must be a list`;
    items += (value[key] as unknown[]).length;
  }
  return items === 0
    ? `${path} must add or remove at least one item ("$add" or "$remove")`
    : null;
}

/** Field types whose value is a list, which a list edit may change. */
const LIST_TYPES = new Set(["list", "multiselect", "json"]);

/** Whether a field of this type may take a list edit. */
export function isListType(type: string | null | undefined): boolean {
  return Boolean(type && LIST_TYPES.has(type));
}

/**
 * A value now as a list: itself, an empty list when not set, and a
 * `list` field's text (saved while it was a textarea) as its lines. Null:
 * it is not a list.
 */
export function listItems(
  value: unknown,
  type?: string | null,
): JsonValue[] | null {
  if (Array.isArray(value)) return value as JsonValue[];
  if (value === undefined || value === null) return [];
  if (typeof value === "string" && type === "list") {
    return value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "");
  }
  return null;
}

/** The list after an edit: new items at the end, in order, once each. */
export function applyListEdit(items: JsonValue[], edit: ListEdit): JsonValue[] {
  const removed = new Set((edit.$remove ?? []).map(stableJson));
  const out = items.filter((item) => !removed.has(stableJson(item)));
  const there = new Set(out.map(stableJson));
  for (const item of edit.$add ?? []) {
    const key = stableJson(item);
    if (removed.has(key) || there.has(key)) continue;
    there.add(key);
    out.push(item);
  }
  return out;
}

/**
 * What a list change does: the items added and removed, and how many
 * others stay. `kept` is null when the list now is not known.
 */
export interface ListDiff {
  added: JsonValue[];
  removed: JsonValue[];
  kept: number | null;
}

/** The change from one list to another. */
export function listDiff(before: JsonValue[], after: JsonValue[]): ListDiff {
  const was = new Set(before.map(stableJson));
  const will = new Set(after.map(stableJson));
  const once = (items: JsonValue[], skip: Set<string>) => {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = stableJson(item);
      if (skip.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  return {
    added: once(after, was),
    removed: once(before, will),
    kept: after.filter((item) => was.has(stableJson(item))).length,
  };
}

/**
 * A list edit's change when the list now is not known (Termix's prompt
 * reads it, or the person sets it by hand): what it adds and removes.
 * With the list after (as core answered), the items it now has besides
 * the added ones.
 */
export function editDiff(edit: ListEdit, after?: JsonValue[] | null): ListDiff {
  const added = edit.$add ?? [];
  const keys = new Set(added.map(stableJson));
  return {
    added,
    removed: edit.$remove ?? [],
    kept: after
      ? after.filter((item) => !keys.has(stableJson(item))).length
      : null,
  };
}

/**
 * A list change in one line, as the run's lines say it:
 * `+ "a/b", - "c/d" (12 others kept)`.
 */
export function diffLine(diff: ListDiff): string {
  const parts = [
    ...diff.added.map((item) => `+ ${JSON.stringify(item)}`),
    ...diff.removed.map((item) => `- ${JSON.stringify(item)}`),
  ];
  const kept =
    diff.kept === null || diff.kept === 0
      ? ""
      : ` (${diff.kept} ${diff.kept === 1 ? "other" : "others"} kept)`;
  return parts.length ? `${parts.join(", ")}${kept}` : `no change${kept}`;
}

/**
 * What a run of a settings step keeps (1.4.15): the request the person
 * applied, the values before (from their browser's read) and after (from
 * core's answer to the write), and how it went. Never a secret: the card
 * refuses secret and custom fields, and the step's values cannot hold a
 * hidden value or a secret.
 */
export interface SettingsResult {
  plugin: string;
  scope: SettingsScope;
  keys: string[];
  /** The values the person applied, filled in. */
  asked: Record<string, JsonValue>;
  /** The requested keys' values before; null when set by hand. */
  before: Record<string, JsonValue> | null;
  /** The requested keys' values core answered after the write. */
  after: Record<string, JsonValue> | null;
  /** Core's words for each key it refused. */
  errors: Record<string, string> | null;
  /** Core's HTTP status for the write; null before it or by hand. */
  status: number | null;
  /** The person set the values in Termix's own screen ("I set them"). */
  manual: boolean;
  /**
   * Keys of secret or custom fields, as the person's browser read the
   * plugin's fields: their values are never kept, shown or given to
   * agents. Left out on runs that have none.
   */
  hiddenKeys?: string[];
}

/** What a run keeps, shows and gives agents for a secret or custom field. */
export const HIDDEN_FIELD = "[secret field]";

/** `values` with each of `keys` that it has replaced by HIDDEN_FIELD. */
export function maskKeys<T extends Record<string, unknown> | null>(
  values: T,
  keys: readonly string[] | undefined,
): T {
  if (!values || !keys?.length) return values;
  const out: Record<string, unknown> = { ...values };
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(out, key)) out[key] = HIDDEN_FIELD;
  }
  return out as T;
}

function fail(message: string): never {
  throw new Error(message);
}

/** A plain object: not null, not an array, not a class instance. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** What is wrong with a JSON value at `path`, or null. */
function jsonProblem(value: unknown, path: string, depth = 0): string | null {
  if (value === null || typeof value === "boolean") return null;
  if (typeof value === "string") return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? null : `${path} must be a finite number`;
  }
  if (depth >= MAX_DEPTH) {
    return `${path} is nested deeper than ${MAX_DEPTH} levels`;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const problem = jsonProblem(item, `${path}[${index}]`, depth + 1);
      if (problem) return problem;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      const problem = jsonProblem(item, `${path}.${key}`, depth + 1);
      if (problem) return problem;
    }
    return null;
  }
  return `${path} must be a string, number, boolean, null, array or object`;
}

/** Bytes of a text as UTF-8. */
function byteSize(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** A settings field as an author wrote it, checked. Throws a message. */
export function parseSettings(raw: unknown): SettingsSpec {
  if (!isPlainObject(raw)) {
    fail("settings must be an object { plugin, scope?, values }");
  }
  const unknown = Object.keys(raw).find(
    (key) => !["plugin", "scope", "values"].includes(key),
  );
  if (unknown !== undefined) fail(`settings has an unknown field "${unknown}"`);
  const { plugin, scope, values } = raw;
  if (typeof plugin !== "string" || !PLUGIN_ID.test(plugin)) {
    fail(
      `settings.plugin must be an installed plugin's id: ${PLUGIN_ID.source}`,
    );
  }
  if (
    scope !== undefined &&
    scope !== null &&
    !SETTINGS_SCOPES.includes(scope as SettingsScope)
  ) {
    fail(
      `settings.scope must be ${SETTINGS_SCOPES.join(" or ")}: host and core settings cannot be changed from a step`,
    );
  }
  if (!isPlainObject(values)) {
    fail("settings.values must be an object of settings keys and values");
  }
  const keys = Object.keys(values);
  if (keys.length === 0 || keys.length > MAX_SETTINGS_KEYS) {
    fail(`settings.values must have 1 to ${MAX_SETTINGS_KEYS} keys`);
  }
  for (const key of keys) {
    if (!SETTINGS_KEY.test(key)) {
      fail(
        `settings.values: "${key.slice(0, 70)}" is not a settings key: ${SETTINGS_KEY.source}`,
      );
    }
    const value = values[key];
    const path = `settings.values.${key}`;
    const problem =
      (isListEdit(value) && listEditProblem(value, path)) ||
      jsonProblem(value, path);
    if (problem) fail(problem);
  }
  const spec: SettingsSpec = {
    plugin,
    scope: (scope as SettingsScope | null | undefined) ?? "admin",
    values: values as Record<string, JsonValue>,
  };
  if (byteSize(JSON.stringify(spec)) > MAX_SETTINGS_BYTES) {
    fail(`settings is larger than ${MAX_SETTINGS_BYTES / 1024} KB as JSON`);
  }
  return spec;
}

/** Every string in a JSON value, in order. */
function strings(value: JsonValue): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") {
    return Object.values(value).flatMap(strings);
  }
  return [];
}

/** The {{name}}s a settings step's values use, in order of first use. */
export function settingsNames(spec: Pick<SettingsSpec, "values">): string[] {
  const names: string[] = [];
  for (const text of Object.values(spec.values).flatMap(strings)) {
    for (const match of text.matchAll(PLACEHOLDER)) {
      if (!names.includes(match[1])) names.push(match[1]);
    }
  }
  return names;
}

/**
 * Why a settings step may not read a value (1.4.15), or null: Apply
 * writes it where an agent may read it back, so it may not be a value of
 * a step hidden from agents, and a secret never fills a value.
 */
export function settingsReadProblem(
  spec: Pick<SettingsSpec, "values">,
  hidden: ReadonlySet<string>,
  secrets: ReadonlySet<string>,
): string | null {
  for (const name of settingsNames(spec)) {
    if (hidden.has(name)) {
      return `settings.values cannot use {{${name}}}, a value of a step hidden from agents`;
    }
    if (secrets.has(name)) {
      return `settings.values cannot use {{${name}}}: it is a secret's name, and a secret never fills a value`;
    }
  }
  return null;
}

/** A JSON value with {{name}} filled in each of its strings. */
function fillValue(
  value: JsonValue,
  values: TextValues,
  missing: string[][],
): JsonValue {
  if (typeof value === "string") {
    const filled = fillPlain(value, values);
    missing.push(filled.missing);
    return filled.text;
  }
  if (Array.isArray(value)) {
    return value.map((item) => fillValue(item, values, missing));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        fillValue(item, values, missing),
      ]),
    );
  }
  return value;
}

/**
 * The step's values with the runbook's values filled in, as plain text
 * (as in a command): a name with no value stays as written and is missing.
 */
export function fillSettings(
  spec: Pick<SettingsSpec, "values">,
  values: TextValues,
): { values: Record<string, JsonValue>; missing: string[] } {
  const missing: string[][] = [];
  const filled = Object.fromEntries(
    Object.entries(spec.values).map(([key, value]) => [
      key,
      fillValue(value, values, missing),
    ]),
  );
  return { values: filled, missing: uniqueNames(...missing) };
}

/** JSON with every object's keys in order: the same value, the same text. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return value === undefined ? "null" : JSON.stringify(value);
}

/** Whether two settings values are the same value; not set is no value. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === undefined || b === undefined) return a === b;
  return stableJson(a) === stableJson(b);
}

/** A value in one line of text: JSON, "(not set)" when there is none. */
export function showValue(value: unknown): string {
  return value === undefined ? "(not set)" : JSON.stringify(value);
}

/** What a settings run's command says, for the record: no values. */
export function settingsCommand(
  spec: Pick<SettingsSpec, "plugin" | "scope">,
  keys: string[],
): string {
  return `${spec.plugin} ${spec.scope}: ${keys.join(", ")}`;
}

/**
 * The change to a list in one line, or null when the key is not a list
 * change: a list edit, or a list replaced while the list before is known
 * (1.4.29). `after` is the list as core answered, when it did.
 */
function listChange(
  asked: JsonValue | undefined,
  before: unknown,
  after: unknown,
): string | null {
  const was = Array.isArray(before) ? (before as JsonValue[]) : null;
  const now = Array.isArray(after) ? (after as JsonValue[]) : null;
  if (isListEdit(asked)) {
    if (was) {
      return diffLine(listDiff(was, now ?? applyListEdit(was, asked)));
    }
    return diffLine(editDiff(asked, now));
  }
  if (Array.isArray(asked) && was) {
    return diffLine(listDiff(was, now ?? asked));
  }
  return null;
}

/**
 * A settings run's output for agents: one plain line per key, such as
 * `openbao-secrets admin allowedAppPaths: ["a"] -> ["a","b"]`, and for a
 * list change only what changes (1.4.29), such as
 * `openbao-secrets admin allowedAppPaths: + "a/b", - "c/d" (12 others kept)`.
 * By hand, the value asked; refused, core's words for the key.
 */
export function settingsOutput(result: SettingsResult): string {
  const lines = result.keys.map((key) => {
    const head = `${result.plugin} ${result.scope} ${key}:`;
    // A secret or custom field: never its value, before, asked or after.
    if (result.hiddenKeys?.includes(key)) {
      const why = result.errors?.[key];
      const how = result.manual
        ? "set by hand"
        : result.after && !result.errors
          ? "set"
          : `not set${why ? `: ${why}` : ""}`;
      return `${head} ${HIDDEN_FIELD} ${how}`;
    }
    const asked = result.asked[key];
    const was = result.before
      ? (listItems(result.before[key]) ?? result.before[key])
      : undefined;
    const done = Boolean(result.after && !result.errors);
    if (result.manual) {
      const change = listChange(asked, undefined, undefined);
      return change
        ? `${head} set by hand: ${change}`
        : `${head} set by hand to ${showValue(asked)}`;
    }
    const why = result.errors?.[key];
    const notSet = ` not set${why ? `: ${why}` : ""}`;
    const change = listChange(
      asked,
      was,
      done ? listItems(result.after![key]) : undefined,
    );
    if (change) return `${head} ${change}${done ? "" : notSet}`;
    const before = result.before ? showValue(result.before[key]) : "?";
    if (done) {
      return `${head} ${before} -> ${showValue(result.after![key])}`;
    }
    return `${head} ${before} -> ${showValue(asked)}${notSet}`;
  });
  return `${lines.join("\n")}\n`;
}

// --- The card's read of core -----------------------------------------------

/** A field of a plugin's settings, as core's plugin list declares it. */
export interface CoreSettingsField {
  key: string;
  type: string;
  /** The target plugin's own i18n key: shown only when core resolves it. */
  labelKey?: string;
  hidden?: boolean;
  permission?: string;
}

/**
 * What the card read from Termix core with the person's session: the
 * plugin (null: not installed), its fields for the step's scope, and the
 * values now (null when core refused the read, with its status).
 */
export interface CoreRead {
  plugin: { id: string; name: string } | null;
  fields: CoreSettingsField[];
  values: Record<string, unknown> | null;
  /** The settings read's HTTP status; 0 when it was not asked. */
  status: number;
  /**
   * Apply asks Termix's own prompt (app.requestSettingsChange, Termix
   * 26.12.2; 1.4.23): another plugin's settings from a frame, whose values
   * the page may not read. Core's prompt shows the values now and decides
   * on the person's role.
   */
  viaPrompt?: boolean;
  /**
   * Termix's prompt takes list edits and merges them itself (1.4.29: core
   * says so with app.settingsChangeFeatures.listEdits). Without it, a step
   * with a list edit cannot go through the prompt.
   */
  listEdits?: boolean;
}

/**
 * Why the card cannot apply, from core's answers: the plugin is not
 * installed, the person's role cannot read its settings (so it cannot
 * write them), a key it does not declare for the scope, or a field that
 * may hold a secret (secret, and custom such as Runbooks' notifySecret):
 * those are set in the plugin's own settings screen.
 */
export type SettingsRefusal =
  | { code: "not-installed" }
  | { code: "role" }
  | { code: "read-failed"; status: number }
  | { code: "unknown-key"; key: string }
  | { code: "secret-field"; key: string; type: string }
  | { code: "not-a-list"; key: string; type: string }
  | { code: "needs-list-edits"; key: string };

/** Field types a step never writes: they may hold a secret. */
const SECRET_TYPES = new Set(["secret", "custom"]);

/** Whether a field of this type may hold a secret: secret or custom. */
export function isSecretType(type: string | null | undefined): boolean {
  return Boolean(type && SECRET_TYPES.has(type));
}

/** The asked keys whose fields may hold a secret, as core declares them. */
export function hiddenKeysOf(
  asked: Record<string, unknown>,
  read: Pick<CoreRead, "fields"> | null,
): string[] {
  return Object.keys(asked).filter((key) =>
    isSecretType(read?.fields.find((field) => field.key === key)?.type),
  );
}

/**
 * Core's redacted secret, `{ set: boolean }` (secrets are never sent to
 * the browser): whether a value is set, else null for any other value.
 */
export function redactedSet(value: unknown): boolean | null {
  if (!isPlainObject(value)) return null;
  const keys = Object.keys(value);
  return keys.length === 1 && typeof value.set === "boolean" ? value.set : null;
}

/** One row of the card: a requested key, its field and the change. */
export interface SettingsRow {
  key: string;
  /** The field's type, as the manifest declares it; null: not declared. */
  type: string | null;
  /** The value now; undefined when not set or not read. */
  now: unknown;
  /** Whether the card read the value now. */
  read: boolean;
  asked: JsonValue;
  /**
   * The value Apply writes: the value asked, or for a list edit the list
   * now with the edit (1.4.29). Undefined when the list now is not known.
   */
  next: JsonValue | undefined;
  /**
   * A list change, shown as its items added and removed (1.4.29): a list
   * edit, or a list replaced while the list now is known. Null otherwise.
   */
  diff: ListDiff | null;
  /** The value now is the value asked. */
  same: boolean;
}

/** The card's rows, one per requested key, in the author's order. */
export function settingsRows(
  asked: Record<string, JsonValue>,
  read: CoreRead | null,
): SettingsRow[] {
  return Object.entries(asked).map(([key, value]) => {
    const field = read?.fields.find((each) => each.key === key);
    const type = field?.type ?? null;
    const known = Boolean(read?.values);
    const now = known ? read!.values![key] : undefined;
    const items = known ? listItems(now, type) : null;
    let next: JsonValue | undefined = value;
    let diff: ListDiff | null = null;
    if (isListEdit(value)) {
      next = items ? applyListEdit(items, value) : undefined;
      diff = items ? listDiff(items, next as JsonValue[]) : editDiff(value);
    } else if (Array.isArray(value) && items && isListType(type)) {
      diff = listDiff(items, value);
    }
    return {
      key,
      type,
      now,
      read: known,
      asked: value,
      next,
      diff,
      // A secret field's value now is never sent: it cannot be the same.
      same:
        known &&
        next !== undefined &&
        type !== "secret" &&
        sameValue(now ?? (isListEdit(value) ? [] : undefined), next),
    };
  });
}

/**
 * The values Apply writes when the page reads the values now (1.4.29):
 * each list edit merged into the list now; other values as asked. Null
 * when a list edit's value now is not a list (the card refuses it).
 */
export function mergedValues(
  asked: Record<string, JsonValue>,
  read: Pick<CoreRead, "fields" | "values">,
): Record<string, JsonValue> | null {
  const out: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(asked)) {
    if (!isListEdit(value)) {
      out[key] = value;
      continue;
    }
    const type = read.fields.find((field) => field.key === key)?.type;
    const items = listItems(read.values?.[key], type);
    if (!items) return null;
    out[key] = applyListEdit(items, value);
  }
  return out;
}

/**
 * The request Termix's prompt takes (1.4.29): whole values in `values`,
 * list edits in `edits` as { add, remove }. Either may be left out.
 */
export function promptRequest(asked: Record<string, JsonValue>): {
  values?: Record<string, JsonValue>;
  edits?: Record<string, { add?: JsonValue[]; remove?: JsonValue[] }>;
} {
  const values: Record<string, JsonValue> = {};
  const edits: Record<string, { add?: JsonValue[]; remove?: JsonValue[] }> = {};
  for (const [key, value] of Object.entries(asked)) {
    if (!isListEdit(value)) {
      values[key] = value;
      continue;
    }
    edits[key] = {
      ...(value.$add ? { add: value.$add } : {}),
      ...(value.$remove ? { remove: value.$remove } : {}),
    };
  }
  return {
    ...(Object.keys(values).length ? { values } : {}),
    ...(Object.keys(edits).length ? { edits } : {}),
  };
}

/** Why the card cannot apply now, or null: the first refusal found. */
export function settingsRefusal(
  asked: Record<string, JsonValue>,
  read: CoreRead,
): SettingsRefusal | null {
  if (!read.plugin) return { code: "not-installed" };
  // Through Termix's prompt there is no read of the values: core's prompt
  // reads them and refuses for the person's role itself.
  if (!read.viaPrompt) {
    if (read.status === 403) return { code: "role" };
    if (read.status === 404) return { code: "not-installed" };
    if (!read.values) return { code: "read-failed", status: read.status };
  }
  for (const [key, value] of Object.entries(asked)) {
    const field = read.fields.find((each) => each.key === key);
    if (!field) return { code: "unknown-key", key };
    if (SECRET_TYPES.has(field.type)) {
      return { code: "secret-field", key, type: field.type };
    }
    if (!isListEdit(value)) continue;
    // 1.4.29: only a list takes a list edit; a json field only when its
    // value now is a list (through Termix's prompt, core checks that).
    if (
      !isListType(field.type) ||
      (read.values && !listItems(read.values[key], field.type))
    ) {
      return { code: "not-a-list", key, type: field.type };
    }
    if (read.viaPrompt && !read.listEdits) {
      return { code: "needs-list-edits", key };
    }
  }
  return null;
}

/** The requested keys of a settings answer, the others left out. */
export function pickKeys(
  values: unknown,
  keys: readonly string[],
): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {};
  if (!isPlainObject(values)) return out;
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      out[key] = values[key] as JsonValue;
    }
  }
  return out;
}

/** What is wrong with a values object the page reports, or null. */
export function reportedValuesProblem(
  value: unknown,
  keys: readonly string[],
  field: string,
): string | null {
  if (!isPlainObject(value)) return `${field} must be an object`;
  const extra = Object.keys(value).find((key) => !keys.includes(key));
  if (extra !== undefined) {
    return `${field} has "${extra.slice(0, 70)}", which the step does not change`;
  }
  const problem = jsonProblem(value, field);
  if (problem) return problem;
  if (byteSize(JSON.stringify(value)) > MAX_SETTINGS_BYTES * 4) {
    return `${field} is larger than ${(MAX_SETTINGS_BYTES * 4) / 1024} KB as JSON`;
  }
  return null;
}
