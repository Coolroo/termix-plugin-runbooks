/**
 * BUG-031: a run stored as running whose command is gone. It stayed
 * running for ever: Stop said the step was not running, and amend and
 * later agent steps were refused.
 *
 * BUG-032: the same for a sequence. A wait of 15 minutes (runbook 308)
 * could not write its next attempt once the person's rights for it ended,
 * and its runner went away without ending the run.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  streamExec,
  type ExecChannel,
  type ExecClient,
} from "../../src/backend/running/stream-exec";
import { INTERRUPTED, LOST } from "../../src/backend/running/live";
import { NO_ACCESS } from "../../src/backend/running/sequence-run";
import { allowConsole } from "../setup";
import {
  execResult,
  FakeChannel,
  runStep,
  setupRunbook,
  shownRun,
  useTestServer,
  view,
  waitForRun,
  type TestServer,
} from "./helpers";

const testServer = useTestServer();

afterEach(() => {
  vi.useRealTimers();
});

const setup = (steps: Array<Record<string, unknown>>) =>
  setupRunbook(steps, { title: "Lost" });

/**
 * Plugin API 2 as core has it: work started through ctx.asUser carries a
 * token that ends after 10 minutes, and every ctx call it makes after that
 * is refused. Calls with no token (from activate, or a timer) are not.
 * Returns the switch that ends the token.
 */
function expiringRights(s: TestServer, person = false): { ended: boolean } {
  const grants = new AsyncLocalStorage<{ ended: boolean }>();
  const grant = { ended: false };
  const ctx = s.mock.ctx as unknown as Record<
    string,
    Record<string, (...args: never[]) => unknown>
  > & { asUser: (userId: string, fn: () => unknown) => Promise<unknown> };
  const asUser = ctx.asUser.bind(ctx);
  ctx.asUser = (userId, fn) => grants.run(grant, () => asUser(userId, fn));
  const calls: Array<[string, string]> = [
    ["db", "client"],
    ["db", "persist"],
    ["db", "batch"],
    // BUG-033: a sequence's own writes need no person; these do.
    ...(person
      ? ([
          ["hosts", "checkAccess"],
          ["ssh", "connect"],
          ["audit", "record"],
        ] as Array<[string, string]>)
      : []),
  ];
  for (const [area, name] of calls) {
    const call = ctx[area][name].bind(ctx[area]);
    ctx[area][name] = (...args: never[]) =>
      grants.getStore()?.ended
        ? Promise.reject(new Error("This plugin call has no valid actor"))
        : call(...args);
  }
  return grant;
}

/** A run left running with nothing in the plugin behind it. */
function insertLostRun(s: TestServer, runbookId: number, stepId: number) {
  const at = new Date().toISOString();
  const { lastInsertRowid } = s.db.sqlite
    .prepare(
      `INSERT INTO p_runbooks_runs (step_id, runbook_id, mode, status, host_id, command, command_hash, user_id, started_at, stdout, stderr, truncated, timed_out)
       VALUES (?, ?, 'exec', 'running', 1, 'read -r -p "Name: " n', 'h', 'alice', ?, 'Name: ', '', 0, 0)`,
    )
    .run(stepId, runbookId, at) as { lastInsertRowid: number | bigint };
  return Number(lastInsertRowid);
}

function stepFailedEvents(s: TestServer, stepId: number) {
  return s.db.sqlite
    .prepare(
      "SELECT * FROM p_runbooks_events WHERE type = 'step-failed' AND step_id = ?",
    )
    .all(stepId) as Array<{ reason: string; created_by: string }>;
}

describe("a run that ends after the person's rights for it ended", () => {
  it("still writes its end: an interactive run that waits for input times out", async () => {
    const { s, runbook } = await setup([
      {
        title: "Ask",
        hostId: 1,
        command: 'read -r -p "Name: " n',
        interactive: true,
        timeoutMs: 1000,
      },
    ]);
    const grant = expiringRights(s);
    const stepId = runbook.steps[0].id;
    let channel: FakeChannel | null = null;
    s.setChannel((opened) => (channel = opened));
    const started = await runStep(s, runbook.id, stepId, {}, "run", {
      wait: false,
    });
    expect(started.status).toBe(200);
    await vi.waitFor(() => expect(channel).not.toBeNull());
    channel!.out("Name: ");
    // Ten minutes pass: the token of the work ends before its time limit.
    grant.ended = true;
    const run = await waitForRun(s, runbook.id, started.body.id);
    expect(run).toMatchObject({
      status: "failed",
      timedOut: true,
      exitCode: null,
      error: null,
      stdout: "Name: ",
    });
    expect(channel!.closed).toBe(true);
    expect((await view(s, runbook.id)).steps[0].status).toBe("failed");
    expect(stepFailedEvents(s, stepId)).toMatchObject([{ reason: "exit" }]);
  });
});

describe("a lost run", () => {
  it("ends on Stop, as stopped by the person, and is audited", async () => {
    const { s, runbook } = await setup([
      { title: "Ask", hostId: 1, command: "read n", interactive: true },
    ]);
    const stepId = runbook.steps[0].id;
    const runId = insertLostRun(s, runbook.id, stepId);
    const stopped = await s.person("POST", `/steps/${stepId}/stop`);
    expect(stopped.status).toBe(200);
    expect(stopped.body).toMatchObject({
      id: runId,
      status: "failed",
      running: false,
      error: `stopped by alice; ${LOST}`,
      stdout: "Name: ",
    });
    expect((await view(s, runbook.id)).steps[0].status).toBe("failed");
    expect(stepFailedEvents(s, stepId)).toMatchObject([
      { reason: "stopped", created_by: "alice" },
    ]);
    expect(
      s.mock.audits.find((a) => a.action === "runbooks_step_stop"),
    ).toMatchObject({ success: true, resourceId: String(stepId) });
    const again = await s.person("POST", `/steps/${stepId}/stop`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("not-running");
  });

  it("ends as interrupted when its runbook is read, once", async () => {
    const { s, runbook } = await setup([
      { title: "Ask", hostId: 1, command: "read n", interactive: true },
    ]);
    const stepId = runbook.steps[0].id;
    const runId = insertLostRun(s, runbook.id, stepId);
    const shown = await view(s, runbook.id);
    expect(shown.steps[0].status).toBe("failed");
    expect(shown.steps[0].runs[0]).toMatchObject({
      id: runId,
      status: "failed",
      running: false,
      error: LOST,
    });
    await view(s, runbook.id);
    expect(stepFailedEvents(s, stepId)).toMatchObject([
      { reason: "interrupted", created_by: "termix" },
    ]);
  });

  it("leaves a run that runs now alone", async () => {
    const { s, runbook } = await setup([
      { title: "Tail", hostId: 1, command: "tail -f log" },
    ]);
    const stepId = runbook.steps[0].id;
    let channel: FakeChannel | null = null;
    s.setChannel((opened) => (channel = opened));
    const started = await runStep(s, runbook.id, stepId, {}, "run", {
      wait: false,
    });
    await vi.waitFor(() => expect(channel).not.toBeNull());
    const shown = await view(s, runbook.id);
    expect(shown.steps[0].runs[0]).toMatchObject({
      id: started.body.id,
      status: "running",
      running: true,
    });
    channel!.exit(0);
    expect((await waitForRun(s, runbook.id, started.body.id)).status).toBe(
      "done",
    );
  });

  it("does not hold its step from amend replace", async () => {
    const { s, token, runbook } = await setup([
      { title: "Ask", hostId: 1, command: "read n", interactive: true },
    ]);
    const stepId = runbook.steps[0].id;
    insertLostRun(s, runbook.id, stepId);
    const reply = await s.agent("POST", `/steps/${stepId}/amend`, token, {
      kind: "replace",
      reason: "the prompt asks for the wrong thing",
      step: { title: "Ask again", hostId: 1, command: "echo fixed" },
    });
    expect(reply.status).toBe(200);
    const shown = await view(s, runbook.id);
    expect(shown.steps.map((step: { status: string }) => step.status)).toEqual([
      "replaced",
      "pending",
    ]);
  });

  it("does not hold a later agent step", async () => {
    const { s, token, runbook } = await setup([
      { title: "Ask", hostId: 1, command: "read n", interactive: true },
      { title: "Check", owner: "agent", command: "curl -s x" },
    ]);
    insertLostRun(s, runbook.id, runbook.steps[0].id);
    const reply = await s.agent(
      "POST",
      `/steps/${runbook.steps[1].id}/complete`,
      token,
      { outcome: "done", note: "checked", output: "ok" },
    );
    expect(reply.status).toBe(200);
  });
});

/** A wait for "healthy" in the output, every 30 s, within 15 minutes. */
const waitStep = (extra: Record<string, unknown> = {}) => ({
  title: "Wait",
  hostId: 1,
  sequence: [
    {
      type: "wait",
      command: "status",
      checks: [{ type: "contains", text: "healthy" }],
      within: 900,
      every: 30,
      ...extra,
    },
  ],
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Reads the run until `ok`, moving the fake clock `stepMs` between reads. */
async function runUntil(
  s: TestServer,
  runbookId: number,
  runId: number,
  ok: (run: Any) => boolean,
  stepMs: number,
): Promise<Any> {
  for (let round = 0; round < 500; round++) {
    const run = await shownRun(s, runbookId, runId);
    if (ok(run)) return run;
    await vi.advanceTimersByTimeAsync(stepMs);
  }
  throw new Error("never got there");
}

const fakeTimers = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

describe("a wait item (BUG-032)", () => {
  it("ends its run when its rights end before its time limit, and amend then works", async () => {
    const { s, token, runbook } = await setup([waitStep()]);
    s.setExec(async () => execResult("starting\n"));
    // BUG-033: the run renews its rights; here core ends them anyway.
    const grant = expiringRights(s, true);
    allowConsole(/audit line runbooks_step_run/);
    const stepId = runbook.steps[0].id;
    fakeTimers();
    const started = await runStep(s, runbook.id, stepId, {}, "run", {
      wait: false,
    });
    expect(started.status).toBe(200);
    await runUntil(
      s,
      runbook.id,
      started.body.id,
      (run) =>
        run.items[0].attempts.length === 1 &&
        run.items[0].nextAttemptAt !== null,
      0,
    );
    // The person's rights end: the next attempt's access check is refused.
    // The run writes its end as Runbooks itself (BUG-033), with nobody
    // reading the runbook, and keeps its output.
    grant.ended = true;
    await vi.advanceTimersByTimeAsync(30_000);
    const ended = `item 1 failed: ${NO_ACCESS}`;
    expect(
      s.db.sqlite
        .prepare(
          "SELECT status, error, stdout FROM p_runbooks_runs WHERE id = ?",
        )
        .get(started.body.id),
    ).toEqual({ status: "failed", error: ended, stdout: "starting\n" });
    const run = await shownRun(s, runbook.id, started.body.id);
    expect(run).toMatchObject({
      status: "failed",
      running: false,
      error: ended,
    });
    expect(run.items[0]).toMatchObject({
      status: "failed",
      error: NO_ACCESS,
      nextAttemptAt: null,
    });
    expect((await view(s, runbook.id)).steps[0].status).toBe("failed");
    expect(stepFailedEvents(s, stepId)).toMatchObject([
      { reason: "exit", created_by: "alice" },
    ]);
    // The store and the live runs agree: nothing runs, nothing holds it.
    const stop = await s.person("POST", `/steps/${stepId}/stop`);
    expect(stop.status).toBe(409);
    expect(stop.body.code).toBe("not-running");
    const reply = await s.agent("POST", `/steps/${stepId}/amend`, token, {
      kind: "replace",
      reason: "the wait was cut off",
      step: waitStep({ within: 300 }),
    });
    expect(reply.status).toBe(200);
  });

  it("ends its run when its time limit passes", async () => {
    const { s, token, runbook } = await setup([waitStep({ within: 90 })]);
    s.setExec(async () => execResult("starting\n"));
    const stepId = runbook.steps[0].id;
    fakeTimers();
    const started = await runStep(s, runbook.id, stepId, {}, "run", {
      wait: false,
    });
    const run = await runUntil(
      s,
      runbook.id,
      started.body.id,
      (shown) => shown.status !== "running",
      1000,
    );
    // Attempts at 0, 30 and 60 s; the next would start at the limit.
    expect(run).toMatchObject({ status: "failed", running: false });
    expect(run.items[0]).toMatchObject({
      status: "failed",
      error: "the checks did not pass within 1 min 30 s (3 attempts)",
      nextAttemptAt: null,
    });
    expect(
      Date.parse(run.items[0].finishedAt) - Date.parse(run.items[0].startedAt),
    ).toBeLessThanOrEqual(90_000);
    const reply = await s.agent("POST", `/steps/${stepId}/amend`, token, {
      kind: "replace",
      reason: "it never got healthy",
      step: waitStep(),
    });
    expect(reply.status).toBe(200);
  });

  it("ends on Stop when its runner is gone, with the item that ran", async () => {
    const { s, runbook } = await setup([waitStep()]);
    const stepId = runbook.steps[0].id;
    const runId = insertLostRun(s, runbook.id, stepId);
    s.db.sqlite
      .prepare(
        `INSERT INTO p_runbooks_run_items (run_id, step_id, runbook_id, position, type, command, on_fail, status, started_at, truncated, timed_out, captured, max_attempts)
         VALUES (?, ?, ?, 1, 'wait', 'status', 'stop', 'running', ?, 0, 0, '{}', 500)`,
      )
      .run(runId, stepId, runbook.id, new Date().toISOString());
    const stopped = await s.person("POST", `/steps/${stepId}/stop`);
    expect(stopped.status).toBe(200);
    expect(stopped.body).toMatchObject({
      id: runId,
      status: "failed",
      running: false,
      error: `stopped by alice; ${LOST}`,
    });
    expect(stopped.body.items[0]).toMatchObject({
      status: "failed",
      error: `stopped by alice; ${LOST}`,
    });
    expect(stepFailedEvents(s, stepId)).toMatchObject([
      { reason: "stopped", created_by: "alice" },
    ]);
  });
});

describe("the periodic sweep (BUG-032)", () => {
  it("runs every minute and ends a lost run with nobody reading its runbook", async () => {
    const { s, runbook } = await setup([
      { title: "Ask", hostId: 1, command: "read n", interactive: true },
    ]);
    expect(
      s.mock.scheduled.some(
        (job) => job.kind === "every" && job.ms === 60_000 && !job.stopped,
      ),
    ).toBe(true);
    const stepId = runbook.steps[0].id;
    const runId = insertLostRun(s, runbook.id, stepId);
    await s.mock.runScheduled();
    const row = s.db.sqlite
      .prepare("SELECT status, error FROM p_runbooks_runs WHERE id = ?")
      .get(runId) as { status: string; error: string };
    expect(row).toEqual({ status: "failed", error: LOST });
    expect(stepFailedEvents(s, stepId)).toMatchObject([
      { reason: "interrupted", created_by: "termix" },
    ]);
    await s.mock.runScheduled();
    expect(stepFailedEvents(s, stepId)).toHaveLength(1);
  });

  it("leaves a run that runs now alone", async () => {
    const { s, runbook } = await setup([
      { title: "Tail", hostId: 1, command: "tail -f log" },
    ]);
    let channel: FakeChannel | null = null;
    s.setChannel((opened) => (channel = opened));
    const started = await runStep(
      s,
      runbook.id,
      runbook.steps[0].id,
      {},
      "run",
      {
        wait: false,
      },
    );
    await vi.waitFor(() => expect(channel).not.toBeNull());
    await s.mock.runScheduled();
    expect((await shownRun(s, runbook.id, started.body.id)).status).toBe(
      "running",
    );
    channel!.exit(0);
    expect((await waitForRun(s, runbook.id, started.body.id)).status).toBe(
      "done",
    );
  });
});

describe("the sweep at start", () => {
  it("ends a run left running but keeps a step a person skipped meanwhile", async () => {
    const at = new Date().toISOString();
    const s = await testServer({
      seed: (db) => {
        db.sqlite
          .prepare(
            `INSERT INTO p_runbooks_runbooks (id, title, summary, status, "values", created_by, created_by_user_id, created_at, updated_at, revision)
             VALUES (1, 'Old', '', 'open', '{}', 'lead', 'alice', ?, ?, 1)`,
          )
          .run(at, at);
        db.sqlite
          .prepare(
            `INSERT INTO p_runbooks_steps (id, runbook_id, position, title, body, host_id, command, expect, captures, hide_output_from_agents, status, skip_reason, owner_note, revision, created_at, updated_at)
             VALUES (1, 1, 1, 'Ask', '', 1, 'read n', '', '[]', 0, 'skipped', 'not needed', '', 1, ?, ?)`,
          )
          .run(at, at);
        db.sqlite
          .prepare(
            `INSERT INTO p_runbooks_runs (id, step_id, runbook_id, mode, status, host_id, command, command_hash, user_id, started_at, stdout, stderr, truncated, timed_out)
             VALUES (1, 1, 1, 'exec', 'running', 1, 'read n', 'h', 'alice', ?, '', '', 0, 0)`,
          )
          .run(at);
      },
    });
    const shown = await view(s, 1);
    expect(shown.steps[0]).toMatchObject({
      status: "skipped",
      skipReason: "not needed",
    });
    expect(shown.steps[0].runs[0]).toMatchObject({
      status: "failed",
      error: INTERRUPTED,
    });
    expect(stepFailedEvents(s, 1)).toEqual([]);
  });
});

describe("streamExec's time limit", () => {
  it("runs from the request: a channel that never opens times out, and is closed if it opens later", async () => {
    vi.useFakeTimers();
    let open:
      ((error: Error | undefined, channel: ExecChannel) => void) | null = null;
    const client: ExecClient = {
      exec: (_command, _options, callback) => {
        open = callback;
      },
    };
    const handle = streamExec(client, "read n", {
      timeoutMs: 1000,
      maxOutputBytes: 1024,
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await handle.result).toMatchObject({ code: null, timedOut: true });
    const channel = new FakeChannel();
    open!(undefined, channel as unknown as ExecChannel);
    expect(channel.closed).toBe(true);
  });
});
