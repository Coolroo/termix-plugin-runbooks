/**
 * Termix core's plugin settings, read and written from the person's own
 * browser with their own session (1.4.15), as core's Plugins screen does:
 * GET /plugins for the plugin and its fields, GET and PUT
 * /plugins/<id>/settings/<scope> for the values. Runbooks' backend is
 * never asked to write them.
 *
 * Core serves /plugins beside /plugin-api on the same backend, so the
 * requests go through app.fetch, which knows the backend's base path and
 * sends core's auth (the session cookie, and the desktop app's headers):
 * its path steps out of /plugin-api/runbooks/ with two "..", which the
 * browser resolves before it sends the request.
 *
 * Under plugin API 2 (1.4.18) the page is a frame, and the shell sends a
 * frame's core requests for it with the person's login, but only those on
 * a short list: GET /plugins and the plugin's OWN settings
 * (/plugins/runbooks/settings/admin|user, Termix 26.12.0
 * frame-core-rules.json). So a step that changes Runbooks itself still
 * applies. One that changes another plugin asks Termix's own prompt
 * (app.requestSettingsChange, Termix 26.12.2; 1.4.23): core shows each
 * value now and the new value and saves them as the person. On a core
 * without that call, the person sets the values by hand.
 *
 * A list edit (1.4.29) needs the list now. Where the page reads it, the
 * page merges the edit and writes the whole list. Through Termix's prompt
 * the page cannot read it, so core merges: only a core that says it takes
 * list edits (app.settingsChangeFeatures.listEdits) gets one.
 */

import type { TermixApp } from "@termix-ssh/plugin-sdk/frontend";
import {
  SELF_PLUGIN,
  type CoreRead,
  type CoreSettingsField,
  type JsonValue,
  type SettingsScope,
} from "../../shared/settings";

/**
 * The page cannot reach core with the person's session here: no answer,
 * an answer the page may not read, one that is not core's JSON, or a
 * frame (plugin API 2 draws a plugin in one). The card then asks the
 * person to set the values by hand.
 */
export class CoreUnreachable extends Error {}

/** What core answered a write. */
export interface CoreWrite {
  status: number;
  /** The scope's values after the write (200); null otherwise. */
  values: Record<string, unknown> | null;
  /** Core's words for each key it refused (400); null otherwise. */
  errors: Record<string, string> | null;
  /** Core's words for the whole answer, when it was refused. */
  error: string | null;
}

/**
 * What app.requestSettingsChange asks (Termix 26.12.2, SDK 2.14.0). The
 * published SDK this plugin builds with has no such call yet, so its
 * shape is declared here and the call is looked for at run time.
 */
export interface SettingsChangeRequest {
  plugin: string;
  scope: SettingsScope;
  /** Whole values. Left out when the request has only list edits. */
  values?: Record<string, unknown>;
  /**
   * List edits (1.4.29), on a core whose app.settingsChangeFeatures has
   * listEdits: core reads the list now, adds the items that are not
   * there, removes the ones that are, and saves the list.
   */
  edits?: Record<string, { add?: unknown[]; remove?: unknown[] }>;
  /** Why, in this plugin's words: core's prompt shows it. */
  reason?: string;
}

/**
 * Core's answer: ok once it saved every value (values: the asked keys,
 * secrets as `{ set }`); cancelled when the person said no; errors per
 * key, or error for the whole request, when nothing was saved. It never
 * rejects for a refusal; it throws "Not allowed now" without a recent
 * click in the frame.
 */
export interface SettingsChangeResult {
  ok: boolean;
  cancelled?: boolean;
  values?: Record<string, unknown>;
  errors?: Record<string, string>;
  error?: string;
}

export type RequestSettingsChange = (
  request: SettingsChangeRequest,
) => Promise<SettingsChangeResult>;

/** app.requestSettingsChange when this core has it, else null. */
export function settingsPrompt(app: object): RequestSettingsChange | null {
  const call = (app as { requestSettingsChange?: unknown })
    .requestSettingsChange;
  return typeof call === "function"
    ? (request) =>
        (call as RequestSettingsChange).call(
          app,
          request,
        ) as Promise<SettingsChangeResult>
    : null;
}

/**
 * Whether this core's prompt takes list edits (1.4.29): core says so in
 * app.settingsChangeFeatures, so the page does not guess from a version.
 */
export function promptTakesListEdits(app: object): boolean {
  const features = (app as { settingsChangeFeatures?: unknown })
    .settingsChangeFeatures;
  return Boolean(
    features &&
    typeof features === "object" &&
    (features as { listEdits?: unknown }).listEdits === true,
  );
}

/** Core's words when a frame asks without a recent click in it. */
export const NOT_ALLOWED_NOW = "Not allowed now";

/**
 * What the card says after Termix's prompt when no run records it: the
 * person cancelled it, core wants a new click (press Apply again), or core
 * did not open it, with its words.
 */
export type PromptNote =
  | { kind: "cancelled" }
  | { kind: "again" }
  | { kind: "error"; message: string };

export interface CoreSettings {
  read: (plugin: string, scope: SettingsScope) => Promise<CoreRead>;
  write: (
    plugin: string,
    scope: SettingsScope,
    values: Record<string, JsonValue>,
  ) => Promise<CoreWrite>;
  /**
   * Asks Termix's prompt to change the settings (a read with viaPrompt).
   * Call it from a click. Rejects with CoreUnreachable without the call.
   */
  request: (request: SettingsChangeRequest) => Promise<SettingsChangeResult>;
}

/** Core's path for a plugin's settings in one scope. */
const settingsPath = (plugin: string, scope: SettingsScope) =>
  `plugins/${encodeURIComponent(plugin)}/settings/${scope}`;

/** Where the page runs; replaceable in tests (jsdom is never a frame). */
export const page = {
  /** Whether the page runs in a frame, as under plugin API 2. */
  inFrame(): boolean {
    try {
      return window.self !== window.top;
    } catch {
      // A frame of another origin may not even read window.top.
      return true;
    }
  },
};

export function coreSettings(
  fetch: TermixApp["fetch"],
  prompt: RequestSettingsChange | null = null,
  /** Termix's prompt takes list edits (promptTakesListEdits). */
  listEdits = false,
): CoreSettings {
  /** One request to core: its status and JSON body, or CoreUnreachable. */
  async function call(
    path: string,
    init: RequestInit = {},
  ): Promise<{ status: number; body: Record<string, unknown> | unknown[] }> {
    let response: Response;
    try {
      // app.fetch sends the session cookie (credentials "include", as
      // core's own client does) and the desktop app's headers.
      response = await fetch(`../../${path}`, {
        ...init,
        headers: { Accept: "application/json", ...init.headers },
      });
    } catch (error) {
      throw new CoreUnreachable(
        error instanceof Error ? error.message : "no answer",
      );
    }
    if (response.type === "opaque" || response.type === "opaqueredirect") {
      throw new CoreUnreachable("an answer the page may not read");
    }
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("json")) {
      throw new CoreUnreachable(`not core's answer (${response.status})`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new CoreUnreachable(`not core's answer (${response.status})`);
    }
    return {
      status: response.status,
      body: body && typeof body === "object" ? (body as never) : {},
    };
  }

  /** Another plugin's settings, which a frame may not read or write. */
  const elsewhere = (plugin: string) =>
    plugin !== SELF_PLUGIN && page.inFrame();

  /** A frame reaches only Runbooks' own settings through the shell. */
  function reachable(plugin: string): void {
    if (elsewhere(plugin)) {
      throw new CoreUnreachable("another plugin's settings, from a frame");
    }
  }

  return {
    async read(plugin, scope) {
      // Termix's prompt reads the values; the page reads only the fields.
      const viaPrompt = Boolean(prompt) && elsewhere(plugin);
      if (!viaPrompt) reachable(plugin);
      const list = await call("plugins");
      if (list.status !== 200 || !Array.isArray(list.body)) {
        throw new CoreUnreachable(`core's plugin list (${list.status})`);
      }
      const found = (list.body as Array<Record<string, unknown>>).find(
        (entry) => entry?.id === plugin,
      );
      if (!found) return { plugin: null, fields: [], values: null, status: 0 };
      const contributes = found.contributes as {
        settings?: Partial<Record<SettingsScope, CoreSettingsField[]>>;
      } | null;
      const fields = contributes?.settings?.[scope];
      if (viaPrompt) {
        return {
          plugin: {
            id: plugin,
            name: typeof found.name === "string" ? found.name : plugin,
          },
          fields: Array.isArray(fields) ? fields : [],
          values: null,
          status: 0,
          viaPrompt: true,
          listEdits,
        };
      }
      const read = await call(settingsPath(plugin, scope));
      const values = (read.body as { values?: unknown }).values;
      return {
        plugin: {
          id: plugin,
          name: typeof found.name === "string" ? found.name : plugin,
        },
        fields: Array.isArray(fields) ? fields : [],
        values:
          read.status === 200 && values && typeof values === "object"
            ? (values as Record<string, unknown>)
            : null,
        status: read.status,
      };
    },

    async write(plugin, scope, values) {
      reachable(plugin);
      const answer = await call(settingsPath(plugin, scope), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const body = answer.body as {
        values?: unknown;
        errors?: unknown;
        error?: unknown;
      };
      const errors =
        body.errors && typeof body.errors === "object"
          ? Object.fromEntries(
              Object.entries(body.errors as Record<string, unknown>).map(
                ([key, message]) => [key, String(message)],
              ),
            )
          : null;
      return {
        status: answer.status,
        values:
          answer.status === 200 &&
          body.values &&
          typeof body.values === "object"
            ? (body.values as Record<string, unknown>)
            : null,
        errors,
        error: typeof body.error === "string" ? body.error : null,
      };
    },

    async request(request) {
      if (!prompt) throw new CoreUnreachable("no settings prompt in this core");
      return prompt(request);
    },
  };
}
