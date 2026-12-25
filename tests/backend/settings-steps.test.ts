/**
 * Settings steps (1.4.15, f-b1307b00): the person's own browser writes a
 * plugin's settings at Apply, and Runbooks keeps the run it reports. The
 * step's shape and its refusals, the person view's filled values and hash,
 * opening and ending a run, the gates (stale, order, repeat), "I set
 * them", and what agents read of it.
 */
import { describe, expect, it } from "vitest";
import {
  agentRunbook,
  auditText,
  execResult,
  runStep,
  setupRunbook,
  useTestServer,
  view,
  type TestServer,
} from "./helpers";

const testServer = useTestServer();

const ALLOW = {
  title: "Allow the app path for beszel-agent",
  body: "The agent reads its secret from this path.",
  settings: {
    plugin: "openbao-secrets",
    values: { allowedAppPaths: ["{{app}}/wyatt-pc"], strict: true },
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Shown = any;

async function stepOf(s: TestServer, runbookId: number, index: number) {
  return (await view(s, runbookId)).steps[index] as Shown;
}

/** Opens a settings step's run with what the view showed. */
function open(s: TestServer, step: Shown, extra: Record<string, unknown> = {}) {
  return s.person("POST", `/steps/${step.id}/settings`, {
    revision: step.revision,
    settingsHash: step.settingsHash,
    ...extra,
  });
}

function end(s: TestServer, step: Shown, body: Record<string, unknown>) {
  return s.person("POST", `/steps/${step.id}/settings/end`, body);
}

/** Opens and ends a run as the page does after core answered 200. */
async function applyOk(s: TestServer, runbookId: number, index: number) {
  const step = await stepOf(s, runbookId, index);
  const opened = await open(s, step, {
    before: { allowedAppPaths: ["old/wyatt-pc"] },
  });
  expect(opened.status, JSON.stringify(opened.body)).toBe(200);
  const ended = await end(s, step, {
    runId: opened.body.run.id,
    outcome: "done",
    status: 200,
    after: step.resolvedSettings,
  });
  expect(ended.status, JSON.stringify(ended.body)).toBe(200);
  return { opened, ended };
}

describe("settings steps: what an agent writes", () => {
  it("stores the step with admin as the default scope, and fills its values for the person", async () => {
    const { s, token, runbook } = await setupRunbook([ALLOW], {
      values: { app: "beszel-agent" },
    });
    expect(runbook.steps[0].settings).toEqual({
      plugin: "openbao-secrets",
      scope: "admin",
      values: { allowedAppPaths: ["{{app}}/wyatt-pc"], strict: true },
    });
    const step = await stepOf(s, runbook.id, 0);
    expect(step.resolvedSettings).toEqual({
      allowedAppPaths: ["beszel-agent/wyatt-pc"],
      strict: true,
    });
    expect(step.settingsHash).toMatch(/^[0-9a-f]{64}$/);
    expect(step.missing).toEqual([]);
    expect(step.settingsProblem).toBeNull();
    expect(step.command).toBeNull();
    const agent = await s.agent("GET", `/runbooks/${runbook.id}`, token);
    expect(agent.body.steps[0].settings.plugin).toBe("openbao-secrets");
  });

  it("waits for a value that is not set: no hash, the name is missing", async () => {
    const { s, runbook } = await setupRunbook([ALLOW]);
    const step = await stepOf(s, runbook.id, 0);
    expect(step.missing).toEqual(["app"]);
    expect(step.settingsHash).toBeNull();
    expect(step.resolvedSettings.allowedAppPaths).toEqual(["{{app}}/wyatt-pc"]);
    const opened = await open(s, step);
    expect(opened.status).toBe(409);
    expect(opened.body.code).toBe("missing-values");
  });

  const refused: Array<[string, Record<string, unknown>, RegExp]> = [
    ["a command", { hostId: 1, command: "true" }, /cannot have command/],
    ["a host", { hostId: 1 }, /cannot have hostId/],
    ["an agent owner", { owner: "agent" }, /is for a person/],
    [
      "captures",
      { captures: [{ name: "x", pattern: "(.*)" }] },
      /cannot have captures/,
    ],
    [
      "checks",
      { checks: [{ type: "contains", text: "x" }] },
      /cannot have checks/,
    ],
    [
      "a VM",
      { vm: { host: 1, name: "build-1", action: "show" } },
      /cannot have vm/,
    ],
    [
      "a decision",
      {
        decision: {
          options: [
            { id: "a", label: "A" },
            { id: "b", label: "B" },
          ],
        },
      },
      /cannot have decision/,
    ],
    ["interactive", { interactive: true }, /cannot have interactive/],
    ["a time limit", { timeoutMs: 5000 }, /cannot have timeoutMs/],
  ];
  for (const [what, extra, message] of refused) {
    it(`refuses ${what} on a settings step`, async () => {
      const s = await testServer();
      const token = await s.makeToken();
      const made = await s.agent("POST", "/runbooks", token, {
        title: "Bad",
        steps: [{ ...ALLOW, ...extra }],
      });
      expect(made.status).toBe(400);
      expect(made.body.error).toMatch(message);
    });
  }

  const bad: Array<[string, unknown, RegExp]> = [
    ["no object", "x", /must be an object/],
    ["an unknown field", { ...ALLOW.settings, hostId: 1 }, /unknown field/],
    ["a bad plugin id", { plugin: "Open Bao", values: { a: 1 } }, /plugin/],
    [
      "the host scope",
      { plugin: "ssh", scope: "host", values: { a: 1 } },
      /admin or user/,
    ],
    ["no keys", { plugin: "ssh", values: {} }, /1 to 50 keys/],
    [
      "51 keys",
      {
        plugin: "ssh",
        values: Object.fromEntries(
          Array.from({ length: 51 }, (_, i) => [`k${i}`, i]),
        ),
      },
      /1 to 50 keys/,
    ],
    [
      "a bad key",
      { plugin: "ssh", values: { "9lives": 1 } },
      /not a settings key/,
    ],
    [
      "a value nested too deep",
      {
        plugin: "ssh",
        values: { deep: [[[[[[[[[1]]]]]]]]] },
      },
      /nested deeper/,
    ],
    [
      "more than 16 KB",
      { plugin: "ssh", values: { big: "x".repeat(17 * 1024) } },
      /16 KB/,
    ],
    [
      "a list edit whose $add is not a list",
      { plugin: "ssh", values: { paths: { $add: "a/b" } } },
      /paths\.\$add must be a list/,
    ],
    [
      "a list edit that adds and removes nothing",
      { plugin: "ssh", values: { paths: { $add: [], $remove: [] } } },
      /at least one item/,
    ],
    [
      "a list edit with another key",
      { plugin: "ssh", values: { paths: { $add: ["a"], keep: true } } },
      /only "\$add" and "\$remove", not "keep"/,
    ],
  ];
  for (const [what, settings, message] of bad) {
    it(`refuses settings with ${what}`, async () => {
      const s = await testServer();
      const token = await s.makeToken();
      const made = await s.agent("POST", "/runbooks", token, {
        title: "Bad",
        steps: [{ title: "Change", settings }],
      });
      expect(made.status).toBe(400);
      expect(made.body.error).toMatch(message);
    });
  }

  it("takes any JSON value: arrays, objects, numbers, null", async () => {
    const values = {
      list: ["a", "b"],
      map: { a: { b: [1, null] } },
      count: 3.5,
      off: false,
      empty: null,
    };
    const { runbook } = await setupRunbook([
      { title: "Change", settings: { plugin: "ssh", scope: "user", values } },
    ]);
    expect(runbook.steps[0].settings).toEqual({
      plugin: "ssh",
      scope: "user",
      values,
    });
  });

  it("refuses a value of a step hidden from agents, and a secret's name", async () => {
    const s = await testServer();
    const token = await s.makeToken();
    const hidden = await s.agent("POST", "/runbooks", token, {
      title: "Hidden",
      steps: [
        {
          title: "Make a token",
          hostId: 1,
          command: "make-token",
          captures: [{ name: "tok", pattern: "token=(\\S+)" }],
          hideOutputFromAgents: true,
        },
        {
          title: "Use it",
          settings: { plugin: "ssh", values: { token: "{{tok}}" } },
        },
      ],
    });
    expect(hidden.status).toBe(400);
    expect(hidden.body.error).toMatch(
      /steps\[1\]: settings\.values cannot use \{\{tok\}\}, a value of a step hidden from agents/,
    );
    const secret = await s.agent("POST", "/runbooks", token, {
      title: "Secret",
      steps: [
        {
          title: "Make a password",
          hostId: 1,
          command: "make-password",
          secretCaptures: [{ name: "pw", pattern: "password=(\\S+)" }],
        },
        {
          title: "Use it",
          settings: { plugin: "ssh", values: { nested: { pw: ["{{pw}}"] } } },
        },
      ],
    });
    expect(secret.status).toBe(400);
    expect(secret.body.error).toMatch(/\{\{pw\}\}: it is a secret's name/);
  });

  it("works through update_step, amend_step and MCP, with the same checks", async () => {
    const { s, token, runbook } = await setupRunbook([
      {
        title: "Make a token",
        hostId: 1,
        command: "make-token",
        captures: [{ name: "tok", pattern: "token=(\\S+)" }],
        hideOutputFromAgents: true,
      },
      { title: "Later" },
    ]);
    const stepId = runbook.steps[1].id;
    const changed = await s.agent("PATCH", `/steps/${stepId}`, token, {
      settings: { plugin: "ssh", values: { mode: "strict" } },
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect((await stepOf(s, runbook.id, 1)).settings.values).toEqual({
      mode: "strict",
    });
    const leak = await s.agent("PATCH", `/steps/${stepId}`, token, {
      settings: { plugin: "ssh", values: { mode: "{{tok}}" } },
    });
    expect(leak.status).toBe(400);
    expect(leak.body.error).toMatch(/hidden from agents/);
    const command = await s.agent("PATCH", `/steps/${stepId}`, token, {
      command: "reboot",
    });
    expect(command.status).toBe(400);
    const amendLeak = await s.agent("POST", `/steps/${stepId}/amend`, token, {
      kind: "substep",
      reason: "and the token",
      step: {
        title: "Token",
        settings: { plugin: "ssh", values: { token: "{{tok}}" } },
      },
    });
    expect(amendLeak.status).toBe(400);
    const amended = await s.agent("POST", `/steps/${stepId}/amend`, token, {
      kind: "substep",
      reason: "the user setting too",
      step: {
        title: "Mine",
        settings: { plugin: "ssh", scope: "user", values: { theme: "dark" } },
      },
    });
    expect(amended.status, JSON.stringify(amended.body)).toBe(200);
    const mcp = await s.agent("POST", "/mcp", token, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "add_steps",
        arguments: {
          runbookId: runbook.id,
          steps: [
            {
              title: "Runbooks itself",
              settings: { plugin: "runbooks", values: { banSleep: false } },
            },
          ],
        },
      },
    });
    expect(mcp.body.result.isError, JSON.stringify(mcp.body)).toBeFalsy();
    const steps = (await view(s, runbook.id)).steps as Shown[];
    expect(
      steps.map((step) =>
        step.settings ? `${step.settings.plugin}/${step.settings.scope}` : null,
      ),
    ).toEqual([null, "ssh/admin", "ssh/user", "runbooks/admin"]);
  });
});

describe("settings steps: Apply", () => {
  it("opens a run for the request shown, then ends it with what core answered", async () => {
    const { s, token, runbook } = await setupRunbook([ALLOW], {
      values: { app: "beszel-agent" },
    });
    const step = await stepOf(s, runbook.id, 0);
    const opened = await open(s, step, {
      before: { allowedAppPaths: ["other/wyatt-pc"], strict: true },
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body.run).toMatchObject({
      mode: "settings",
      status: "awaiting-output",
      hostId: null,
      userId: "alice",
      command: "openbao-secrets admin: allowedAppPaths, strict",
      settings: {
        plugin: "openbao-secrets",
        scope: "admin",
        keys: ["allowedAppPaths", "strict"],
        asked: {
          allowedAppPaths: ["beszel-agent/wyatt-pc"],
          strict: true,
        },
        before: { allowedAppPaths: ["other/wyatt-pc"], strict: true },
        after: null,
        manual: false,
      },
    });
    expect((await stepOf(s, runbook.id, 0)).status).toBe("pending");
    // The page's write happens now, in the person's browser; then it says.
    const ended = await end(s, step, {
      runId: opened.body.run.id,
      outcome: "done",
      status: 200,
      after: {
        allowedAppPaths: ["beszel-agent/wyatt-pc"],
        strict: true,
      },
    });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    const done = ended.body.steps[0];
    expect(done.status).toBe("done");
    expect(done.runs[0]).toMatchObject({ status: "done", mode: "settings" });
    expect(done.runs[0].stdout).toBe(
      // A list says only what changes (1.4.29).
      'openbao-secrets admin allowedAppPaths: + "beszel-agent/wyatt-pc", - "other/wyatt-pc"\n' +
        "openbao-secrets admin strict: true -> true\n",
    );
    const agent = await s.agent("GET", `/runbooks/${runbook.id}`, token);
    const run = agent.body.steps[0].runs[0];
    expect(run.stdout).toBe(done.runs[0].stdout);
    expect(run.settings).toMatchObject({
      plugin: "openbao-secrets",
      before: { allowedAppPaths: ["other/wyatt-pc"] },
      after: { allowedAppPaths: ["beszel-agent/wyatt-pc"] },
      status: 200,
    });
    expect(auditText(s)).toContain("runbooks_step_settings");
  });

  it("ends failed with core's words for each key, and may be tried again", async () => {
    const { s, runbook } = await setupRunbook([ALLOW], {
      values: { app: "x" },
    });
    const step = await stepOf(s, runbook.id, 0);
    const opened = await open(s, step, {
      before: { allowedAppPaths: ["a/wyatt-pc"] },
    });
    const ended = await end(s, step, {
      runId: opened.body.run.id,
      outcome: "failed",
      status: 400,
      errors: {
        allowedAppPaths: "must be a list of app paths",
        other: "not ours",
      },
      error: "HTTP 400: Some settings were rejected",
    });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    const failed = ended.body.steps[0];
    expect(failed.status).toBe("failed");
    expect(failed.runs[0].error).toBe("HTTP 400: Some settings were rejected");
    // Only the step's keys are kept.
    expect(failed.runs[0].settings.errors).toEqual({
      allowedAppPaths: "must be a list of app paths",
    });
    expect(failed.runs[0].stdout).toContain(
      'allowedAppPaths: + "x/wyatt-pc", - "a/wyatt-pc" not set: must be a list of app paths',
    );
    // Trying again asks first: the step ran.
    const again = await open(s, await stepOf(s, runbook.id, 0));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("repeat");
    expect(again.body.repeat.sameStep).toBe(true);
    const confirmed = await open(s, await stepOf(s, runbook.id, 0), {
      confirmRepeat: true,
    });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  });

  it("refuses a request that changed since the person saw it", async () => {
    const { s, token, runbook } = await setupRunbook([ALLOW], {
      values: { app: "one" },
    });
    const step = await stepOf(s, runbook.id, 0);
    // A value it reads changes: the filled request is not the one shown.
    const changed = await s.agent("PATCH", `/runbooks/${runbook.id}`, token, {
      values: { app: "two" },
    });
    expect(changed.status).toBe(200);
    const stale = await open(s, step);
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("stale");
    const revision = await open(s, { ...step, revision: step.revision + 1 });
    expect(revision.status).toBe(409);
    expect(revision.body.code).toBe("stale");
    const fresh = await open(s, await stepOf(s, runbook.id, 0));
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(200);
    expect(fresh.body.run.settings.asked.allowedAppPaths).toEqual([
      "two/wyatt-pc",
    ]);
  });

  it("asks before the same request again from another step in 24 hours", async () => {
    const { s, runbook } = await setupRunbook([ALLOW, ALLOW], {
      values: { app: "x" },
    });
    await applyOk(s, runbook.id, 0);
    const second = await stepOf(s, runbook.id, 1);
    expect(second.settingsHash).toBe(
      (await stepOf(s, runbook.id, 0)).settingsHash,
    );
    const asked = await open(s, second);
    expect(asked.status).toBe(409);
    expect(asked.body.code).toBe("repeat");
    expect(asked.body.repeat).toMatchObject({
      sameStep: false,
      mode: "settings",
    });
    expect(asked.body.error).toMatch(/applied in the last 24 hours/);
  });

  it("keeps the usual gates: order, and one open run at a time", async () => {
    const { s, runbook } = await setupRunbook(
      [{ title: "First", hostId: 1, command: "true" }, ALLOW],
      { values: { app: "x" } },
    );
    const step = await stepOf(s, runbook.id, 1);
    const order = await open(s, step);
    expect(order.status).toBe(409);
    expect(order.body.code).toBe("order");
    const opened = await open(s, step, { outOfOrder: true });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    const twice = await open(s, step, { outOfOrder: true });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("running");
  });

  it("fills {{name}} inside list items, as OpenBao Secrets 1.0.8 takes allowedAppPaths", async () => {
    const LIST = {
      title: "Allow the app paths for beszel-agent",
      settings: {
        plugin: "openbao-secrets",
        values: {
          allowedAppPaths: ["{{app}}/wyatt-pc", "{{app}}/home-server"],
        },
      },
    };
    const { s, runbook } = await setupRunbook([LIST], {
      values: { app: "beszel-agent" },
    });
    const step = await stepOf(s, runbook.id, 0);
    const paths = ["beszel-agent/wyatt-pc", "beszel-agent/home-server"];
    expect(step.resolvedSettings).toEqual({ allowedAppPaths: paths });
    // Through Termix's prompt: the check, then the run with core's answer.
    const checked = await open(s, step, { check: true });
    expect(checked.body).toEqual({ ok: true });
    const opened = await open(s, step);
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body.run.settings.asked).toEqual({ allowedAppPaths: paths });
    const ended = await end(s, step, {
      runId: opened.body.run.id,
      outcome: "done",
      status: null,
      after: { allowedAppPaths: paths },
    });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    expect((await stepOf(s, runbook.id, 0)).runs[0].stdout).toBe(
      `openbao-secrets admin allowedAppPaths: ? -> ${JSON.stringify(paths)}\n`,
    );
  });

  it("checks the gates with check true and opens no run (1.4.23)", async () => {
    const { s, runbook } = await setupRunbook(
      [{ title: "First", hostId: 1, command: "true" }, ALLOW],
      { values: { app: "x" } },
    );
    const step = await stepOf(s, runbook.id, 1);
    const order = await open(s, step, { check: true });
    expect(order.status).toBe(409);
    expect(order.body.code).toBe("order");
    const checked = await open(s, step, { check: true, outOfOrder: true });
    expect(checked.status, JSON.stringify(checked.body)).toBe(200);
    expect(checked.body).toEqual({ ok: true });
    expect((await stepOf(s, runbook.id, 1)).runs).toEqual([]);
    const stale = await open(
      s,
      { ...step, settingsHash: "0".repeat(64) },
      {
        check: true,
        outOfOrder: true,
      },
    );
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("stale");
    // Core's prompt saved: the run opens with the same flags, no before.
    const opened = await open(s, step, { outOfOrder: true });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body.run.settings.before).toBeNull();
    const ended = await end(s, step, {
      runId: opened.body.run.id,
      outcome: "done",
      status: null,
      after: step.resolvedSettings,
    });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    const done = await stepOf(s, runbook.id, 1);
    expect(done.status).toBe("done");
    expect(done.runs[0].stdout).toContain(
      "openbao-secrets admin strict: ? -> true",
    );
    // A check after it asks about the repeat, as Apply does.
    const repeat = await open(s, done, { check: true, outOfOrder: true });
    expect(repeat.status).toBe(409);
    expect(repeat.body.code).toBe("repeat");
  });

  it("checks what the page reports", async () => {
    const { s, runbook } = await setupRunbook([ALLOW], {
      values: { app: "x" },
    });
    const step = await stepOf(s, runbook.id, 0);
    const extra = await open(s, step, { before: { notOurs: 1 } });
    expect(extra.status).toBe(400);
    expect(extra.body.error).toMatch(/does not change/);
    const opened = await open(s, step);
    const wrongRun = await end(s, step, {
      runId: opened.body.run.id + 99,
      outcome: "done",
    });
    expect(wrongRun.status).toBe(409);
    expect(wrongRun.body.code).toBe("not-running");
    const badStatus = await end(s, step, {
      runId: opened.body.run.id,
      outcome: "done",
      status: 99,
    });
    expect(badStatus.status).toBe(400);
    const badAfter = await end(s, step, {
      runId: opened.body.run.id,
      outcome: "done",
      after: { other: "x" },
    });
    expect(badAfter.status).toBe(400);
  });

  it("never keeps a secret or custom field's values, for the person or for agents", async () => {
    const { s, token, runbook } = await setupRunbook([
      {
        title: "Token",
        settings: {
          plugin: "ssh",
          values: { token: "s.agent-wrote-this", mode: "strict" },
        },
      },
    ]);
    const step = await stepOf(s, runbook.id, 0);
    const bad = await open(s, step, { hiddenKeys: ["notOurs"] });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/hiddenKeys/);
    const opened = await open(s, step, {
      before: { token: { set: false }, mode: "loose" },
      hiddenKeys: ["token"],
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body.run.settings).toMatchObject({
      asked: { token: "[secret field]", mode: "strict" },
      before: { token: "[secret field]", mode: "loose" },
      hiddenKeys: ["token"],
    });
    const ended = await end(s, step, {
      runId: opened.body.run.id,
      outcome: "done",
      status: 200,
      after: { token: { set: true }, mode: "strict" },
    });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    const run = ended.body.steps[0].runs[0];
    expect(run.settings.after).toEqual({
      token: "[secret field]",
      mode: "strict",
    });
    expect(run.stdout).toBe(
      "ssh admin token: [secret field] set\n" +
        'ssh admin mode: "loose" -> "strict"\n',
    );
    const agent = await s.agent("GET", `/runbooks/${runbook.id}`, token);
    const agentRun = agent.body.steps[0].runs[0];
    expect(agentRun.stdout).toBe(run.stdout);
    expect(agentRun.settings.asked.token).toBe("[secret field]");
    // Only the step as the agent wrote it holds the agent's own text.
    expect(JSON.stringify(agentRun)).not.toContain("s.agent-wrote-this");
    expect(
      JSON.stringify(
        s.db.sqlite.prepare("SELECT * FROM p_runbooks_runs").all(),
      ),
    ).not.toContain("s.agent-wrote-this");
  });

  it("records values set by hand with I set them, with no before or after", async () => {
    const { s, runbook } = await setupRunbook([ALLOW], {
      values: { app: "x" },
    });
    const step = await stepOf(s, runbook.id, 0);
    const opened = await open(s, step, {
      manual: true,
      before: { allowedAppPaths: ["ignored"] },
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body.run).toMatchObject({
      status: "done",
      settings: { manual: true, before: null, after: null },
    });
    expect(opened.body.run.stdout).toBe(
      'openbao-secrets admin allowedAppPaths: set by hand to ["x/wyatt-pc"]\n' +
        "openbao-secrets admin strict: set by hand to true\n",
    );
    expect((await stepOf(s, runbook.id, 0)).status).toBe("done");
  });

  it("has no Run, Send or Done by hand; Failed by hand ends it", async () => {
    const { s, runbook } = await setupRunbook([ALLOW], {
      values: { app: "x" },
    });
    const step = await stepOf(s, runbook.id, 0);
    const run = await s.person("POST", `/steps/${step.id}/run`, {
      revision: step.revision,
      commandHash: null,
    });
    expect(run.status).toBe(400);
    expect(run.body.code).toBe("settings");
    const done = await s.person("POST", `/steps/${step.id}/manual`, {
      outcome: "done",
    });
    expect(done.status).toBe(400);
    expect(done.body.code).toBe("settings");
    const failed = await s.person("POST", `/steps/${step.id}/manual`, {
      outcome: "failed",
      note: "the plugin is not installed",
    });
    expect(failed.status, JSON.stringify(failed.body)).toBe(200);
    expect(failed.body.steps[0].status).toBe("failed");
  });

  it("refuses at Apply a value whose step was hidden after it was written", async () => {
    const { s, runbook } = await setupRunbook([
      {
        title: "Make a token",
        hostId: 1,
        command: "make-token",
        captures: [{ name: "tok", pattern: "token=(\\S+)" }],
      },
      {
        title: "Use it",
        settings: { plugin: "ssh", values: { token: "{{tok}}" } },
      },
    ]);
    s.setExec(async () => execResult("token=abcd1234\n"));
    const ran = await runStep(s, runbook.id, runbook.steps[0].id);
    expect(ran.body.status).toBe("done");
    const ready = await stepOf(s, runbook.id, 1);
    expect(ready.resolvedSettings).toEqual({ token: "abcd1234" });
    expect(ready.settingsProblem).toBeNull();
    const hide = await s.person("POST", `/steps/${runbook.steps[0].id}/hide`, {
      hidden: true,
    });
    expect(hide.status).toBe(200);
    const step = await stepOf(s, runbook.id, 1);
    expect(step.settingsProblem).toMatch(/hidden from agents/);
    const opened = await open(s, step);
    expect(opened.status).toBe(400);
    expect(opened.body.code).toBe("hidden-value");
  });

  it("hides a hidden step's run from agents: output and values", async () => {
    const { s, token, runbook } = await setupRunbook(
      [{ ...ALLOW, hideOutputFromAgents: true }],
      { values: { app: "x" } },
    );
    await applyOk(s, runbook.id, 0);
    const agent = await s.agent("GET", `/runbooks/${runbook.id}`, token);
    const run = agent.body.steps[0].runs[0];
    expect(run).toMatchObject({
      mode: "settings",
      status: "done",
      stdout: "[hidden by owner]",
    });
    expect(run.settings).toMatchObject({
      plugin: "openbao-secrets",
      keys: ["allowedAppPaths", "strict"],
      asked: {},
      before: {},
      after: {},
      status: 200,
    });
    expect(JSON.stringify(agent.body)).not.toContain("x/wyatt-pc");
  });

  it("lets a when rule read its output", async () => {
    const { s, runbook } = await setupRunbook(
      [
        ALLOW,
        {
          title: "Only after the path changed",
          when: {
            step: 1,
            output: { type: "contains", text: '+ "x/wyatt-pc"' },
          },
        },
      ],
      { values: { app: "x" } },
    );
    await applyOk(s, runbook.id, 0);
    const later = await stepOf(s, runbook.id, 1);
    expect(later.condition).toMatchObject({ notNeeded: false });
  });
});

describe("settings steps: a runbook made with them", () => {
  it("is made in one request with other steps", async () => {
    const s = await testServer();
    const token = await s.makeToken();
    const made = await agentRunbook(s, token, {
      title: "Allow and restart",
      values: { app: "beszel-agent" },
      steps: [
        ALLOW,
        { title: "Restart", hostId: 1, command: "systemctl restart x" },
      ],
    });
    expect(made.steps.map((step: Shown) => Boolean(step.settings))).toEqual([
      true,
      false,
    ]);
  });
});

describe("settings steps: list edits (1.4.29, T-058)", () => {
  const EDIT = {
    title: "Allow one more app path",
    settings: {
      plugin: "openbao-secrets",
      values: {
        allowedAppPaths: {
          $add: ["{{app}}/wyatt-pc"],
          $remove: ["old/wyatt-pc"],
        },
      },
    },
  };

  it("stores a list edit and fills {{name}} in its items", async () => {
    const { s, runbook } = await setupRunbook([EDIT], {
      values: { app: "beszel-agent" },
    });
    expect(runbook.steps[0].settings.values).toEqual(EDIT.settings.values);
    const step = await stepOf(s, runbook.id, 0);
    expect(step.resolvedSettings).toEqual({
      allowedAppPaths: {
        $add: ["beszel-agent/wyatt-pc"],
        $remove: ["old/wyatt-pc"],
      },
    });
    expect(step.missing).toEqual([]);
  });

  it("keeps the edit as asked and the whole lists before and after, and says only the change", async () => {
    const { s, token, runbook } = await setupRunbook([EDIT], {
      values: { app: "x" },
    });
    const step = await stepOf(s, runbook.id, 0);
    const before = ["a/wyatt-pc", "old/wyatt-pc", "b/wyatt-pc"];
    const after = ["a/wyatt-pc", "b/wyatt-pc", "x/wyatt-pc"];
    const opened = await open(s, step, { before: { allowedAppPaths: before } });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    const ended = await end(s, step, {
      runId: opened.body.run.id,
      outcome: "done",
      status: 200,
      after: { allowedAppPaths: after },
    });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    const run = ended.body.steps[0].runs[0];
    expect(run.settings).toMatchObject({
      asked: {
        allowedAppPaths: { $add: ["x/wyatt-pc"], $remove: ["old/wyatt-pc"] },
      },
      before: { allowedAppPaths: before },
      after: { allowedAppPaths: after },
    });
    expect(run.stdout).toBe(
      'openbao-secrets admin allowedAppPaths: + "x/wyatt-pc", - "old/wyatt-pc" (2 others kept)\n',
    );
    const agent = await s.agent("GET", `/runbooks/${runbook.id}`, token);
    expect(agent.body.steps[0].runs[0].stdout).toBe(run.stdout);
  });

  it("says the change from the edit when Termix's prompt merged it (no before)", async () => {
    const { s, runbook } = await setupRunbook([EDIT], {
      values: { app: "x" },
    });
    const step = await stepOf(s, runbook.id, 0);
    const opened = await open(s, step);
    const ended = await end(s, step, {
      runId: opened.body.run.id,
      outcome: "done",
      status: null,
      after: { allowedAppPaths: ["a/wyatt-pc", "x/wyatt-pc"] },
    });
    expect(ended.body.steps[0].runs[0].stdout).toBe(
      'openbao-secrets admin allowedAppPaths: + "x/wyatt-pc", - "old/wyatt-pc" (1 other kept)\n',
    );
  });

  it("says the items set by hand, and the items not set when refused", async () => {
    const { s, runbook } = await setupRunbook([EDIT, EDIT], {
      values: { app: "x" },
    });
    const first = await stepOf(s, runbook.id, 0);
    const byHand = await open(s, first, { manual: true });
    expect(byHand.body.run.stdout).toBe(
      'openbao-secrets admin allowedAppPaths: set by hand: + "x/wyatt-pc", - "old/wyatt-pc"\n',
    );
    const second = await stepOf(s, runbook.id, 1);
    const opened = await open(s, second, {
      before: { allowedAppPaths: ["old/wyatt-pc"] },
      confirmRepeat: true,
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    const ended = await end(s, second, {
      runId: opened.body.run.id,
      outcome: "failed",
      status: 400,
      errors: { allowedAppPaths: "must be a list of app paths" },
    });
    expect(ended.body.steps[1].runs[0].stdout).toBe(
      'openbao-secrets admin allowedAppPaths: + "x/wyatt-pc", - "old/wyatt-pc" not set: must be a list of app paths\n',
    );
  });
});
