import { describe, expect, it } from "vitest";
import {
  execResult,
  runStep,
  setupRunbook,
  useTestServer,
  view,
  type TestServer,
} from "./helpers";

useTestServer();

const OWNER = { task: "T-53", agent: "session:abc", label: "Lead" };

const REASON = "Only if step 1 still fails: this turns Sysbox off";

/** A change, its way back when it failed, and a last step. */
const STEPS = [
  { title: "Switch the runtime", hostId: 1, command: "switch" },
  {
    title: "The way back",
    hostId: 1,
    command: "switch-back",
    recovery: { reason: REASON },
    when: { step: 1, status: "failed" },
  },
  { title: "Tell the team", hostId: 1, command: "notify" },
];

const setup = (steps: Array<Record<string, unknown>> = STEPS) =>
  setupRunbook(steps, { title: "Runtime", owner: OWNER });

const amend = (
  s: TestServer,
  token: string,
  stepId: number,
  body: Record<string, unknown>,
) => s.agent("POST", `/steps/${stepId}/amend`, token, body);

/** The step with this title, as the person sees it now. */
async function stepNamed(s: TestServer, runbookId: number, title: string) {
  const shown = await view(s, runbookId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return shown.steps.find((step: any) => step.title === title);
}

/** Every exec fails while `fail` says so. */
function failWhile(s: TestServer, fail: (command: string) => boolean) {
  s.setExec(async (_host, command) =>
    fail(command) ? execResult("", { stderr: "boom", code: 1 }) : execResult(),
  );
}

describe("recovery steps (T-053)", () => {
  it("keeps the field, and refuses a bad one or an agent's step", async () => {
    const { s, token, runbook } = await setup();
    expect(runbook.steps[1].recovery).toEqual({ reason: REASON });
    expect(runbook.steps[0].recovery).toBeNull();

    const bad = async (step: Record<string, unknown>) =>
      (
        await s.agent("POST", "/runbooks", token, {
          title: "Bad",
          steps: [step],
        })
      ).body.error as string;
    expect(await bad({ title: "Back", recovery: {} })).toMatch(
      /recovery.reason must say/,
    );
    expect(
      await bad({ title: "Back", recovery: { reason: "a", why: "b" } }),
    ).toMatch(/unknown field "why"/);
    expect(await bad({ title: "Back", recovery: { reason: "a\nb" } })).toMatch(
      /one line/,
    );
    expect(await bad({ title: "Back", recovery: "yes" })).toMatch(
      /must be an object/,
    );
    expect(
      await bad({
        title: "Back",
        owner: "agent",
        recovery: { reason: "undo" },
      }),
    ).toMatch(/recovery step is for a person/);
  });

  it("patch-step makes a step a way back, and takes it off again", async () => {
    const { s, token, runbook } = await setup();
    const patched = await s.agent(
      "PATCH",
      `/steps/${runbook.steps[2].id}`,
      token,
      { recovery: { reason: "undo the notice" } },
    );
    expect(patched.status).toBe(200);
    expect(patched.body.steps[2].recovery).toEqual({
      reason: "undo the notice",
    });
    const off = await s.agent("PATCH", `/steps/${runbook.steps[2].id}`, token, {
      recovery: null,
    });
    expect(off.body.steps[2].recovery).toBeNull();
  });

  it("is never next, never holds up a later step, and the progress leaves it out", async () => {
    const { s, token, runbook } = await setup();
    const [change, back, tell] = runbook.steps;
    let shown = await view(s, runbook.id);
    expect(shown.nextStepId).toBe(change.id);
    expect(shown.progress).toEqual({
      done: 0,
      failed: 0,
      total: 2,
      notNeeded: 0,
    });

    // The change fails: the way back may be used, but Tell is next.
    failWhile(s, (command) => command === "switch");
    await runStep(s, runbook.id, change.id);
    shown = await view(s, runbook.id);
    expect(shown.steps[1].condition).toMatchObject({
      state: "met",
      notNeeded: false,
    });
    expect(shown.nextStepId).toBe(tell.id);
    // The pending way back is no earlier step still to do.
    const told = await runStep(s, runbook.id, tell.id);
    expect(told.status).toBe(200);
    shown = await view(s, runbook.id);
    expect(shown.nextStepId).toBeNull();
    expect(shown.progress).toEqual({
      done: 1,
      failed: 1,
      total: 2,
      notNeeded: 0,
    });

    // The list's next kind and the agent's view say the same.
    const list = await s.person("GET", "/runbooks");
    expect(list.body[0].nextKind).toBeNull();
    const read = await s.agent("GET", `/runbooks/${runbook.id}`, token);
    expect(read.body.nextStepId).toBeNull();
    expect(read.body.steps[1].recovery).toEqual({ reason: REASON });
    expect(back.id).toBe(read.body.steps[1].id);
  });

  it("starts only once armed: the 409 recovery names the step and its reason", async () => {
    const { s, runbook } = await setup();
    const [change, back] = runbook.steps;
    failWhile(s, (command) => command === "switch");
    await runStep(s, runbook.id, change.id);

    const refused = await runStep(s, runbook.id, back.id);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      code: "recovery",
      reason: REASON,
      step: { id: back.id, label: "2", title: "The way back" },
    });
    expect(refused.body.error).toContain("arm it first");
    // Not past any other question either: Send to terminal too.
    const sent = await runStep(s, runbook.id, back.id, {}, "terminal");
    expect(sent.body.code).toBe("recovery");
    // Nothing ran.
    expect((await stepNamed(s, runbook.id, "The way back")).runs).toEqual([]);

    const armed = await runStep(s, runbook.id, back.id, {
      confirmRecovery: true,
    });
    expect(armed.status).toBe(200);
    expect(armed.body.status).toBe("done");
    // Once it ran, it counts as any step.
    const shown = await view(s, runbook.id);
    expect(shown.progress.total).toBe(3);
  });

  it("asks to be armed for Done by hand on a step with no command", async () => {
    const { s, runbook } = await setup([
      { title: "Change it", hostId: 1, command: "change" },
      {
        title: "Restore the snapshot",
        body: "In the hypervisor's console, restore `before-change`.",
        recovery: { reason: "only if the change broke the VM" },
      },
    ]);
    const back = runbook.steps[1];
    const refused = await s.person("POST", `/steps/${back.id}/manual`, {
      outcome: "done",
    });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("recovery");
    const done = await s.person("POST", `/steps/${back.id}/manual`, {
      outcome: "done",
      confirmRecovery: true,
    });
    expect(done.status).toBe(200);
    // Skip needs no arming: it runs nothing.
    const skip = await setup([
      { title: "Change", hostId: 1, command: "change" },
      { title: "Undo", recovery: { reason: "undo" } },
    ]);
    const skipped = await skip.s.person(
      "POST",
      `/steps/${skip.runbook.steps[1].id}/skip`,
      { reason: "not needed" },
    );
    expect(skipped.status).toBe(200);
  });

  it("reads a failure that a later sub-step fixed as fixed: not needed, with fixedBy", async () => {
    const { s, token, runbook } = await setup();
    const [change, back] = runbook.steps;
    failWhile(s, (command) => command === "switch" || command === "fix-1");
    await runStep(s, runbook.id, change.id);
    expect((await view(s, runbook.id)).steps[1].condition.state).toBe("met");

    // 1a, a fix, fails: the way back is still there.
    const first = await amend(s, token, change.id, {
      kind: "substep",
      reason: "the check asked without a sign-in",
      step: { title: "Fix 1", hostId: 1, command: "fix-1" },
    });
    expect(first.status).toBe(200);
    await runStep(s, runbook.id, (await stepNamed(s, runbook.id, "Fix 1")).id);
    let way = await stepNamed(s, runbook.id, "The way back");
    expect(way.condition).toMatchObject({ state: "met", notNeeded: false });
    expect(way.condition.fixedBy).toBeUndefined();

    // 1b passes: the failure is fixed, and the way back is not needed.
    const second = await amend(s, token, change.id, {
      kind: "substep",
      reason: "sign in first",
      step: { title: "Fix 2", hostId: 1, command: "fix-2" },
    });
    expect(second.status).toBe(200);
    await runStep(s, runbook.id, (await stepNamed(s, runbook.id, "Fix 2")).id);
    way = await stepNamed(s, runbook.id, "The way back");
    expect(way.condition).toMatchObject({
      state: "not-met",
      notNeeded: true,
      fixedBy: "1b",
      reason: "step 1 failed, but step 1b fixed it",
    });
    expect(back.id).toBe(way.id);
    // The agent reads the same.
    const read = await s.agent("GET", `/runbooks/${runbook.id}`, token);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const agentWay = read.body.steps.find((step: any) => step.id === back.id);
    expect(agentWay.condition).toMatchObject({
      notNeeded: true,
      fixedBy: "1b",
    });
  });

  it("reads the replacement of the failed step, as any rule does", async () => {
    const { s, token, runbook } = await setup();
    const [change] = runbook.steps;
    failWhile(s, (command) => command === "switch");
    await runStep(s, runbook.id, change.id);
    await amend(s, token, change.id, {
      kind: "replace",
      reason: "the right flag",
      step: { title: "Switch, fixed", hostId: 1, command: "switch --fixed" },
    });
    let way = await stepNamed(s, runbook.id, "The way back");
    expect(way.condition.state).toBe("waiting");
    await runStep(
      s,
      runbook.id,
      (await stepNamed(s, runbook.id, "Switch, fixed")).id,
    );
    way = await stepNamed(s, runbook.id, "The way back");
    expect(way.condition).toMatchObject({
      state: "not-met",
      notNeeded: true,
      reason: "step 1a is done",
    });
  });

  it("keeps a plain step's rule as it was: no fix is read for it", async () => {
    const { s, token, runbook } = await setup([
      STEPS[0],
      { ...STEPS[1], recovery: null, title: "Plain way back" },
    ]);
    failWhile(s, (command) => command === "switch");
    await runStep(s, runbook.id, runbook.steps[0].id);
    await amend(s, token, runbook.steps[0].id, {
      kind: "substep",
      reason: "fix",
      step: { title: "Fix", hostId: 1, command: "fix" },
    });
    await runStep(s, runbook.id, (await stepNamed(s, runbook.id, "Fix")).id);
    const plain = await stepNamed(s, runbook.id, "Plain way back");
    expect(plain.condition).toMatchObject({ state: "met", notNeeded: false });
  });

  it("is not the step before a later step's wait timer", async () => {
    const { s, runbook } = await setup([
      STEPS[0],
      STEPS[1],
      { ...STEPS[2], waitAfterPreviousSeconds: 60 },
    ]);
    const shown = await view(s, runbook.id);
    expect(shown.steps[2].wait.previous.label).toBe("1");
  });
});
