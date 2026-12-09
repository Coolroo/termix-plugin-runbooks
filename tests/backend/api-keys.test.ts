/**
 * Termix API keys (tmx_...) under plugin API 2 (1.4.18). Termix 26.12.0
 * sets req.apiKeyId on a plugin route again (Termix-SSH/Termix#1991), so a
 * script holding a key is refused wherever a person must act, as on plugin
 * API 1: every route that writes, the agent tokens and the admin's
 * notification routes. Reading a runbook with a key still works, and a
 * signed-in person is never refused. Agents' own rbk_ tokens are not core
 * API keys and keep working.
 */

import { describe, expect, it } from "vitest";
import { viaApiKey } from "@termix-ssh/plugin-sdk/backend";
import { agentRunbook, execResult, useTestServer } from "./helpers";

const testServer = useTestServer();

/** Runbooks' two refusals of a key: the person routes', the admin's. */
const KEY_REFUSAL = /^a Termix API key cannot /;

/** GET routes that need a person too: tokens and notification secrets. */
const PERSON_READS = ["/admin/notify", "/tokens"];

const filled = (path: string) => path.replace(/:[A-Za-z]+/g, "1");

describe("Termix API keys on the person routes (plugin API 2)", () => {
  it("refuses a key on every route where a person acts, and only there", async () => {
    const s = await testServer({ secrets: true, haw: true });
    const routes = s.routes();
    // Every write route there is, and the reads above.
    const writes = routes.filter((route) => route.method !== "GET");
    expect(writes.length).toBeGreaterThanOrEqual(29);
    const refusedReads: string[] = [];
    for (const route of routes) {
      const reply = await s.person(
        route.method,
        filled(route.path),
        route.method === "GET" ? undefined : {},
        { apiKey: true },
      );
      const refused =
        reply.status === 403 &&
        KEY_REFUSAL.test(String((reply.body as { error?: unknown })?.error));
      if (route.method !== "GET") {
        expect(refused, `${route.method} ${route.path}`).toBe(true);
      } else if (refused) {
        refusedReads.push(route.path);
      }
    }
    expect(refusedReads.sort()).toEqual(PERSON_READS);
    expect(s.execCalls).toHaveLength(0);
    // One request for each route: slow on a busy machine.
  }, 120_000);

  it("lets a signed-in person act where a key is refused", async () => {
    const s = await testServer();
    const token = await s.makeToken();
    const runbook = await agentRunbook(s, token, {
      title: "Keys",
      steps: [{ title: "A", hostId: 1, command: "uptime" }],
    });
    s.setExec(async () => execResult("up 3 days\n"));
    const step = (await s.person("GET", `/runbooks/${runbook.id}`)).body as {
      steps: Array<{ id: number; revision: number; commandHash: string }>;
    };
    const body = {
      revision: step.steps[0].revision,
      commandHash: step.steps[0].commandHash,
    };
    const path = `/steps/${step.steps[0].id}/run`;
    const byKey = await s.person("POST", path, body, { apiKey: true });
    expect(byKey.status).toBe(403);
    expect(s.execCalls).toHaveLength(0);
    const byPerson = await s.person("POST", path, body);
    expect(byPerson.status).toBeLessThan(300);
    expect(s.execCalls).toHaveLength(1);
    // A key may still read what it ran.
    const read = await s.person("GET", `/runbooks/${runbook.id}`, undefined, {
      apiKey: true,
    });
    expect(read.status).toBe(200);
  });

  it("keeps the agent's own token working: an rbk_ token is not a core key", async () => {
    const s = await testServer();
    const token = await s.makeToken();
    const runbook = await agentRunbook(s, token, {
      title: "Agent",
      steps: [{ title: "A", hostId: 1, command: "uptime" }],
    });
    const read = await s.agent("GET", `/runbooks/${runbook.id}`, token);
    expect(read.status).toBe(200);
  });

  it("asks core for the Authorization header on the agent routes only", async () => {
    // Plugin API 2 strips it unless the router asks (found live on
    // Termix 26.12.0: every agent call answered 401 without it).
    const s = await testServer();
    expect(s.routerOptions()).toMatchObject({
      public: ["/agent/*"],
      publicAuthorization: true,
    });
    const token = await s.makeToken();
    expect((await s.agent("GET", "/hosts", token)).status).toBe(200);
  });

  it("counts a request as a key's only when core named one, as the SDK does", () => {
    expect(viaApiKey({ apiKeyId: "key-1" })).toBe(true);
    expect(viaApiKey({ apiKeyId: "" })).toBe(false);
    expect(viaApiKey({})).toBe(false);
    expect(viaApiKey(null)).toBe(false);
  });
});
