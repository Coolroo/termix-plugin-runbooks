/**
 * Plugin API 2 (1.4.18): Termix 26.12.0 runs the frontend in sandboxed
 * frames. The SDK's frame checks run activate as a frame would and render
 * every view with the mock shell: what is registered must cross as data
 * (icons by Lucide name), and the views may ask core only for what a frame
 * may reach.
 */

import { describe, expect, it } from "vitest";
import { checkFrameApp, checkFrameViews } from "@termix-ssh/plugin-sdk/testing";
import * as plugin from "../../src/frontend/index";
import type { NotifyStatus } from "../../src/frontend/agents/NotifySetting";
import manifestJson from "../../manifest.json";
import { makeSummary } from "./helpers";

const manifest = manifestJson as unknown as Record<string, unknown>;

const hosts = [
  { id: 1, name: "web-1", ip: "10.0.0.1", folder: "web" },
] as never;

const notify: NotifyStatus = {
  enabled: true,
  url: "https://agents.example.test/hook",
  problem: null,
  secret: { set: false, madeAt: null, madeBy: null },
};

/**
 * What the server sends each view, by path: with the SDK's default `{}` a
 * view that reads a list or a field crashes, sends nothing more, and the
 * check covers less than it says (T-048).
 */
const ANSWERS: Record<string, unknown> = {
  "GET /plugin-api/runbooks/runbooks": [makeSummary()],
  "GET /plugin-api/runbooks/colors": {},
  "GET /plugin-api/runbooks/list-state": {},
  "GET /plugin-api/runbooks/admin/notify": notify,
  "GET /users/me": { userId: "alice", username: "alice", is_admin: true },
};

describe("Runbooks in a frame (plugin API 2)", () => {
  it("registers only what crosses to the shell", async () => {
    const { problems } = await checkFrameApp(plugin, { manifest });
    expect(problems).toEqual([]);
  });

  it("asks core only for what a frame may reach", async () => {
    const unanswered: string[] = [];
    const { refused, errors, rendered } = await checkFrameViews(plugin, {
      manifest,
      hosts,
      isAdmin: true,
      respond: (method, path) => {
        const request = `${method} ${path}`;
        if (request in ANSWERS) return ANSWERS[request];
        unanswered.push(request);
        return {};
      },
    });
    expect(refused).toEqual([]);
    expect(errors).toEqual([]);
    expect(unanswered).toEqual([]);
    expect(rendered).toEqual([
      "tab:runbooks",
      "settings:notify-secret",
      "settings:step-colors",
      "settings:step-colors-user",
    ]);
  }, 60_000);
});
