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
import manifestJson from "../../manifest.json";

const manifest = manifestJson as unknown as Record<string, unknown>;

const hosts = [
  { id: 1, name: "web-1", ip: "10.0.0.1", folder: "web" },
] as never;

describe("Runbooks in a frame (plugin API 2)", () => {
  it("registers only what crosses to the shell", async () => {
    const { problems } = await checkFrameApp(plugin, { manifest });
    expect(problems).toEqual([]);
  });

  it("asks core only for what a frame may reach", async () => {
    const { refused } = await checkFrameViews(plugin, { manifest, hosts });
    expect(refused).toEqual([]);
  }, 60_000);
});
