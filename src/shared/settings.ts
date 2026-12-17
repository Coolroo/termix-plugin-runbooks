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
  /** Key to value; strings may hold {{name}}. */
  values: Record<string, JsonValue>;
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
    const problem = jsonProblem(values[key], `settings.values.${key}`);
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
 * A settings run's output for agents: one plain line per key, such as
 * `openbao-secrets admin allowedAppPaths: "a" -> "a,b"`. By hand, the
 * value asked; refused, core's words for the key.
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
    if (result.manual) return `${head} set by hand to ${showValue(asked)}`;
    const before = result.before ? showValue(result.before[key]) : "?";
    if (result.after && !result.errors) {
      return `${head} ${before} -> ${showValue(result.after[key])}`;
    }
    const why = result.errors?.[key];
    return `${head} ${before} -> ${showValue(asked)} not set${why ? `: ${why}` : ""}`;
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
  | { code: "secret-field"; key: string; type: string };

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
    const known = Boolean(read?.values);
    const now = known ? read!.values![key] : undefined;
    return {
      key,
      type: field?.type ?? null,
      now,
      read: known,
      asked: value,
      // A secret field's value now is never sent: it cannot be the same.
      same: known && field?.type !== "secret" && sameValue(now, value),
    };
  });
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
  for (const key of Object.keys(asked)) {
    const field = read.fields.find((each) => each.key === key);
    if (!field) return { code: "unknown-key", key };
    if (SECRET_TYPES.has(field.type)) {
      return { code: "secret-field", key, type: field.type };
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
