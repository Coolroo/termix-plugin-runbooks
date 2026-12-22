/**
 * BUG-033: a wait of 12 minutes (runbook 344, step 7) stopped at 10
 * minutes as interrupted, with an empty stdout. Under plugin API 2 the
 * person's rights for a sequence came from one ctx.asUser call, whose
 * token core ends after 10 minutes. The run now holds the rights with
 * holdActing, which takes a new grant every 5 minutes, and writes its own
 * records as Runbooks itself.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepOwnContext, RENEW_MS } from "../../src/backend/core/acting";
import { LOST } from "../../src/backend/running/live";
import { NO_ACCESS } from "../../src/backend/running/sequence-run";
import {
  agentRunbook,
  execResult,
  setupRunbook,
  shownRun,
  useTestServer,
  view,
  type TestServer,
} from "./helpers";
import { allowConsole } from "../setup";

const testServer = useTestServer();

afterEach(() => {
  vi.useRealTimers();
});

const TOKEN_MS = 10 * 60 * 1000;
const LINE = "waiting: this test ends at its time limit\n";

/**
 * Plugin API 2 as core has it: each ctx.asUser call gives its work a
 * token of 10 minutes, and asUser itself needs a token that is still
 * valid. A call with an ended token is refused; a call with no token
 * (Runbooks itself, or the request in these tests) is not. Person calls
 * with no token are counted: the run must make none.
 */
function rights(s: TestServer, tokenMs = TOKEN_MS) {
  const grants = new AsyncLocalStorage<{ endsAt: number }>();
  const requests = new AsyncLocalStorage<true>();
  const state = { refuseNew: false, ungranted: [] as string[], granted: 0 };
  // Runbooks itself, as activate keeps it in Termix: no person, no request.
  keepOwnContext({ currentActor: () => undefined } as never);
  const person = s.person;
  s.person = (...args) => requests.run(true, () => person(...args));
  const ctx = s.mock.ctx as unknown as Record<
    string,
    Record<string, (...args: never[]) => unknown>
  > & { asUser: (userId: string, fn: () => unknown) => Promise<unknown> };
  const refused = () =>
    Promise.reject(new Error("This plugin call has no valid actor"));
  const ended = () => {
    const grant = grants.getStore();
    return grant !== undefined && grant.endsAt <= Date.now();
  };
  const asUser = ctx.asUser.bind(ctx);
  ctx.asUser = (userId, fn) => {
    if (ended() || (grants.getStore() && state.refuseNew)) return refused();
    state.granted++;
    return grants.run({ endsAt: Date.now() + tokenMs }, () =>
      asUser(userId, fn),
    );
  };
  const guard = (area: string, name: string, person: boolean): void => {
    const call = ctx[area][name].bind(ctx[area]);
    ctx[area][name] = (...args: never[]) => {
      if (ended()) return refused();
      if (person && !grants.getStore() && !requests.getStore()) {
        state.ungranted.push(`${area}.${name}`);
      }
      return call(...args);
    };
  };
  for (const name of ["client", "persist", "batch"]) guard("db", name, false);
  guard("ssh", "connect", true);
  guard("hosts", "checkAccess", true);
  guard("audit", "record", false);
  // A VM step reaches HAW's service as the person.
  guard("services", "get", true);
  return state;
}

/** A wait that never passes: every 60 s, within 12 minutes. */
const longWait = () => ({
  title: "Long wait",
  hostId: 1,
  sequence: [
    {
      type: "wait",
      label: "A wait that never passes (12 minutes)",
      command: "echo 'waiting: this test ends at its time limit'",
      checks: [{ type: "contains", text: "this line is never printed" }],
      within: 720,
      every: 60,
    },
  ],
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Starts the step's run and moves the fake clock until it ends. */
async function runToEnd(
  s: TestServer,
  runbookId: number,
  stepId: number,
): Promise<{ run: Any; runId: number }> {
  const shown = (await view(s, runbookId)).steps[0];
  const started = await s.person("POST", `/steps/${stepId}/run`, {
    revision: shown.revision,
    commandHash: shown.commandHash,
  });
  expect(started.status).toBe(200);
  const runId = started.body.id as number;
  for (let round = 0; round < 200; round++) {
    const run = await shownRun(s, runbookId, runId);
    if (run.status !== "running") return { run, runId };
    await vi.advanceTimersByTimeAsync(10_000);
  }
  throw new Error("the run did not end");
}

function stored(s: TestServer, runId: number) {
  return s.db.sqlite
    .prepare("SELECT status, error, stdout FROM p_runbooks_runs WHERE id = ?")
    .get(runId) as { status: string; error: string | null; stdout: string };
}

const fakeTimers = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

describe("a sequence longer than one token (BUG-033)", () => {
  it("goes on to its own time limit of 12 minutes, with new rights every 5 minutes", async () => {
    const { s, runbook } = await setupRunbook([longWait()]);
    s.setExec(async () => execResult(LINE));
    const state = rights(s);
    fakeTimers();
    const { run, runId } = await runToEnd(s, runbook.id, runbook.steps[0].id);
    const item = run.items[0];
    expect(item.status).toBe("failed");
    expect(item.error).toMatch(/^the checks did not pass within 12 min/);
    // Attempts at 0, 60, ..., 660 s; the next would start at the limit.
    expect(item.attempts).toHaveLength(12);
    const took = Date.parse(item.finishedAt) - Date.parse(item.startedAt);
    expect(took).toBeGreaterThan(TOKEN_MS);
    expect(took).toBeLessThanOrEqual(720_000);
    // The first grant, then one at 5 and one at 10 minutes.
    expect(state.granted).toBeGreaterThanOrEqual(3);
    expect(state.ungranted).toEqual([]);
    // The run keeps its items' output (stdout was empty in runbook 344).
    expect(run.stdout).toBe(LINE);
    expect(stored(s, runId)).toMatchObject({ status: "failed", stdout: LINE });
    expect((await view(s, runbook.id)).steps[0].status).toBe("failed");
  }, 30_000);

  it("still writes its end when core refuses new rights: the person's calls stop it", async () => {
    const { s, runbook } = await setupRunbook([longWait()]);
    s.setExec(async () => execResult(LINE));
    const state = rights(s);
    state.refuseNew = true;
    allowConsole(/could not be renewed|audit line runbooks_step_run/);
    fakeTimers();
    const { run, runId } = await runToEnd(s, runbook.id, runbook.steps[0].id);
    // The first grant ends at 10 minutes: the access check before the
    // next attempt is refused, and the run ends there, written.
    expect(run.items[0]).toMatchObject({
      status: "failed",
      error: NO_ACCESS,
    });
    expect(run.items[0].attempts).toHaveLength(10);
    expect(run).toMatchObject({ status: "failed", stdout: LINE });
    expect(stored(s, runId)).toMatchObject({ status: "failed", stdout: LINE });
    const events = s.db.sqlite
      .prepare(
        "SELECT reason FROM p_runbooks_events WHERE type = 'step-failed'",
      )
      .all();
    expect(events).toEqual([{ reason: "exit" }]);
  }, 30_000);

  it("renews no grant before RENEW_MS", async () => {
    const { s, runbook } = await setupRunbook([
      {
        title: "Short",
        hostId: 1,
        sequence: [{ type: "run", label: "One", command: "echo one" }],
      },
    ]);
    s.setExec(async () => execResult("one\n"));
    const state = rights(s);
    fakeTimers();
    const { run } = await runToEnd(s, runbook.id, runbook.steps[0].id);
    expect(run.status).toBe("done");
    expect(state.granted).toBe(1);
    // Ended: no timer renews it later.
    await vi.advanceTimersByTimeAsync(RENEW_MS * 3);
    expect(state.granted).toBe(1);
  });
});

describe("a sequence run that ends without its runner (BUG-033)", () => {
  it("keeps its items' output", async () => {
    const { s, runbook } = await setupRunbook([longWait()]);
    const stepId = runbook.steps[0].id;
    const at = new Date().toISOString();
    const runId = Number(
      (
        s.db.sqlite
          .prepare(
            `INSERT INTO p_runbooks_runs (step_id, runbook_id, mode, status, host_id, command, command_hash, user_id, started_at, stdout, stderr, truncated, timed_out)
             VALUES (?, ?, 'exec', 'running', 1, 'wait', 'h', 'alice', ?, '', '', 0, 0)`,
          )
          .run(stepId, runbook.id, at) as { lastInsertRowid: number | bigint }
      ).lastInsertRowid,
    );
    s.db.sqlite
      .prepare(
        `INSERT INTO p_runbooks_run_items (run_id, step_id, runbook_id, position, type, command, on_fail, status, started_at, stdout, stderr, truncated, timed_out, captured, max_attempts)
         VALUES (?, ?, ?, 1, 'wait', 'status', 'stop', 'running', ?, ?, '', 0, 0, '{}', 500)`,
      )
      .run(runId, stepId, runbook.id, at, LINE);
    await s.mock.runScheduled();
    expect(stored(s, runId)).toEqual({
      status: "failed",
      error: LOST,
      stdout: LINE,
    });
  });
});

describe("a VM step's wait longer than one token (BUG-033)", () => {
  it("reads on with new rights and ends at its own time limit", async () => {
    const s = await testServer({ haw: true });
    // HAW 1.0.3 does not wait itself: Runbooks reads the VM for 600 s.
    s.haw!.seed(1, { name: "build-1" });
    s.haw!.stuck = true;
    const token = await s.makeToken();
    const runbook = await agentRunbook(s, token, {
      title: "VMs",
      steps: [
        {
          title: "Start the build VM",
          vm: { host: 1, name: "build-1", action: "start", waitSeconds: 600 },
        },
      ],
    });
    // A token of 7 minutes, so a wait of 10 outlives the first one.
    const state = rights(s, 7 * 60 * 1000);
    fakeTimers();
    const step = (await view(s, runbook.id)).steps[0];
    const pressed = await s.person("POST", `/steps/${step.id}/vm`, {
      revision: step.revision,
    });
    expect(pressed.status, JSON.stringify(pressed.body)).toBe(200);
    const runId = pressed.body.run.id as number;
    let run: Any = null;
    for (let round = 0; round < 200; round++) {
      run = await shownRun(s, runbook.id, runId);
      if (run.status !== "running") break;
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(run).toMatchObject({
      status: "failed",
      error: "build-1 did not reach running in 600 s; its state is starting",
    });
    expect(state.granted).toBeGreaterThanOrEqual(2);
    expect(state.ungranted).toEqual([]);
  }, 30_000);
});
