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
 * applies; one that changes another plugin asks the person to set the
 * values by hand.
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

export interface CoreSettings {
  read: (plugin: string, scope: SettingsScope) => Promise<CoreRead>;
  write: (
    plugin: string,
    scope: SettingsScope,
    values: Record<string, JsonValue>,
  ) => Promise<CoreWrite>;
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

export function coreSettings(fetch: TermixApp["fetch"]): CoreSettings {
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

  /** A frame reaches only Runbooks' own settings through the shell. */
  function reachable(plugin: string): void {
    if (plugin !== SELF_PLUGIN && page.inFrame()) {
      throw new CoreUnreachable("another plugin's settings, from a frame");
    }
  }

  return {
    async read(plugin, scope) {
      reachable(plugin);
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
  };
}
