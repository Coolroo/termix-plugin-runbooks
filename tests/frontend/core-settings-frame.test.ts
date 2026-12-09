/**
 * Settings steps under plugin API 2 (1.4.18): the page is a frame, and the
 * shell sends a frame's core requests only for GET /plugins and the
 * plugin's own settings. So Runbooks' own settings go to core as before;
 * another plugin's are never asked for, and the card offers "Set these by
 * hand" (CoreUnreachable).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  coreSettings,
  CoreUnreachable,
  page,
} from "../../src/frontend/settings/core-settings";

const realInFrame = page.inFrame;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** app.fetch as the frame has it: a path under the plugin's API root. */
function frameFetch() {
  const paths: string[] = [];
  const fetch = vi.fn(async (path: string, init: RequestInit = {}) => {
    const resolved = new URL(
      `/plugin-api/runbooks/${path}`,
      "https://termix.example",
    ).pathname;
    paths.push(`${init.method ?? "GET"} ${resolved}`);
    if (resolved === "/plugins") {
      return json(200, [
        {
          id: "runbooks",
          name: "Runbooks",
          contributes: {
            settings: { admin: [{ key: "banSleep", type: "boolean" }] },
          },
        },
      ]);
    }
    if (resolved === "/plugins/runbooks/settings/admin") {
      return json(200, { id: "runbooks", values: { banSleep: false } });
    }
    return json(403, { error: "Not available to plugin views" });
  });
  return { fetch, paths };
}

beforeEach(() => {
  page.inFrame = () => true;
});

afterEach(() => {
  page.inFrame = realInFrame;
});

describe("settings steps in a frame (plugin API 2)", () => {
  it("reads and writes Runbooks' own settings through the shell", async () => {
    const { fetch, paths } = frameFetch();
    const core = coreSettings(fetch as never);
    const read = await core.read("runbooks", "admin");
    expect(read.plugin).toEqual({ id: "runbooks", name: "Runbooks" });
    expect(read.values).toEqual({ banSleep: false });
    const wrote = await core.write("runbooks", "admin", { banSleep: true });
    expect(wrote.status).toBe(200);
    // Every path is one the shell lets a frame reach.
    expect(paths).toEqual([
      "GET /plugins",
      "GET /plugins/runbooks/settings/admin",
      "PUT /plugins/runbooks/settings/admin",
    ]);
  });

  it("never asks core for another plugin's settings: the card says set them by hand", async () => {
    const { fetch } = frameFetch();
    const core = coreSettings(fetch as never);
    await expect(core.read("openbao-secrets", "admin")).rejects.toBeInstanceOf(
      CoreUnreachable,
    );
    await expect(
      core.write("openbao-secrets", "user", { strict: true }),
    ).rejects.toBeInstanceOf(CoreUnreachable);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks core for any plugin in the page, as on plugin API 1", async () => {
    page.inFrame = () => false;
    const { fetch, paths } = frameFetch();
    const core = coreSettings(fetch as never);
    const read = await core.read("openbao-secrets", "admin");
    expect(read.plugin).toBeNull();
    expect(paths).toEqual(["GET /plugins"]);
  });
});
