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

const setup = (
  steps: Array<Record<string, unknown>>,
  server: { secrets?: boolean } = {},
) =>
  setupRunbook(steps, {
    title: "Finish",
    owner: { task: "T-1", agent: "session-1", label: "Lead" },
    server,
  });

const steps = [
  { title: "Tell the team" },
  { title: "Check the page" },
  { title: "Finish the change", body: "Mark this step done." },
];

/** The runbook-done events an agent reads, oldest first. */
async function closedEvents(s: TestServer, token: string, runbookId: number) {
  const read = await s.agent("GET", `/runbooks/${runbookId}`, token);
  expect(read.status).toBe(200);
  return [...read.body.events]
    .reverse()
    .filter((event) => event.type === "runbook-done")
    .map((event) => [event.reason, event.createdBy]);
}

const manual = (
  s: TestServer,
  stepId: number,
  body: Record<string, unknown> = { outcome: "done" },
) => s.person("POST", `/steps/${stepId}/manual`, body);

describe("Done on the Finish step (1.4.16)", () => {
  it("also marks the runbook done, with one runbook-done event", async () => {
    const { s, token, runbook } = await setup(steps);
    const [first, second, finish] = runbook.steps;
    await manual(s, first.id);
    await manual(s, second.id);
    const done = await manual(s, finish.id);
    expect(done.status).toBe(200);
    // The answer is the closed runbook: the page shows it as it is.
    expect(done.body.status).toBe("done");
    expect(done.body.steps[2].status).toBe("done");
    expect(done.body.steps[2].runs[0]).toMatchObject({
      mode: "manual",
      status: "done",
      userId: "alice",
    });
    expect(await closedEvents(s, token, runbook.id)).toEqual([
      ["done", "alice"],
    ]);
    expect(
      s.mock.audits.find(
        (a) =>
          a.action === "runbooks_step_manual" &&
          a.resourceId === String(finish.id),
      )?.details,
    ).toBe(
      `runbook ${runbook.id} step 3 marked done by hand, which closes the runbook`,
    );
    // The list reads it closed too.
    const list = await s.person("GET", "/runbooks");
    expect(
      list.body.find((row: { id: number }) => row.id === runbook.id),
    ).toMatchObject({ status: "done", nextKind: null });
  });

  it("closes it with other steps still open; they stay as they were", async () => {
    const { s, token, runbook } = await setup(steps);
    const done = await manual(s, runbook.steps[2].id);
    expect(done.body.status).toBe("done");
    expect(
      done.body.steps.map((step: { status: string }) => step.status),
    ).toEqual(["pending", "pending", "done"]);
    expect(await closedEvents(s, token, runbook.id)).toEqual([
      ["done", "alice"],
    ]);
  });

  it("only ticks the step with keepOpen", async () => {
    const { s, token, runbook } = await setup(steps);
    const ticked = await manual(s, runbook.steps[2].id, {
      outcome: "done",
      keepOpen: true,
    });
    expect(ticked.status).toBe(200);
    expect(ticked.body.status).toBe("open");
    expect(ticked.body.steps[2].status).toBe("done");
    expect(await closedEvents(s, token, runbook.id)).toEqual([]);
    // A later Mark done closes it once.
    await s.person("POST", `/runbooks/${runbook.id}/status`, {
      status: "done",
    });
    expect(await closedEvents(s, token, runbook.id)).toEqual([
      ["done", "alice"],
    ]);
  });

  it("does not close the runbook on Failed", async () => {
    const { s, runbook } = await setup(steps);
    const failed = await manual(s, runbook.steps[2].id, { outcome: "failed" });
    expect(failed.body.status).toBe("open");
    expect(failed.body.steps[2].status).toBe("failed");
  });

  it("changes nothing in a runbook that is done or abandoned", async () => {
    for (const status of ["done", "abandoned"]) {
      const { s, token, runbook } = await setup(steps);
      await s.person("POST", `/runbooks/${runbook.id}/status`, { status });
      const refused = await manual(s, runbook.steps[2].id);
      expect(refused.status).toBe(409);
      expect(refused.body.error).toBe(`this runbook is ${status}`);
      const shown = await view(s, runbook.id);
      expect(shown.status).toBe(status);
      expect(shown.steps[2].status).toBe("pending");
      expect(await closedEvents(s, token, runbook.id)).toEqual([
        [status, "alice"],
      ]);
    }
  });

  it("is not undone by a reopen of the runbook or of the step", async () => {
    const { s, runbook } = await setup(steps);
    const [first, , finish] = runbook.steps;
    await manual(s, first.id);
    await manual(s, finish.id);
    const reopened = await s.person("POST", `/runbooks/${runbook.id}/status`, {
      status: "open",
    });
    expect(reopened.body.status).toBe("open");
    expect(
      reopened.body.steps.map((step: { status: string }) => step.status),
    ).toEqual(["done", "pending", "done"]);
    const step = await s.person("POST", `/steps/${finish.id}/reopen`);
    expect(step.status).toBe(200);
    expect(step.body.status).toBe("open");
    expect(
      step.body.steps.map((each: { status: string }) => each.status),
    ).toEqual(["done", "pending", "pending"]);
  });

  it("deletes the secrets the runbook captured, as Mark done does", async () => {
    const { s, runbook } = await setup(
      [
        {
          title: "Make a token",
          hostId: 1,
          command: "make-token",
          secretCaptures: [{ name: "api_token", pattern: "token: (\\S+)" }],
        },
        { title: "Finish" },
      ],
      { secrets: true },
    );
    s.setExec(async () => execResult("token: tk-9f8e7d6c5b4a\n"));
    await runStep(s, runbook.id, runbook.steps[0].id);
    expect(s.secrets!.data.size).toBe(1);
    const done = await manual(s, runbook.steps[1].id);
    expect(done.body.status).toBe("done");
    expect(s.secrets!.data.size).toBe(0);
    expect(s.secrets!.calls).toContainEqual({
      method: "removePrefix",
      area: "plugin:runbooks",
      name: `runbooks/${runbook.id}/`,
    });
    expect(
      s.mock.audits.find((a) => a.action === "runbooks_secrets_remove"),
    ).toMatchObject({ success: true });
  });

  it("is only the last step with no command and a Finish title", async () => {
    const cases: Array<Array<Record<string, unknown>>> = [
      // Not the last step.
      [{ title: "Finish the change" }, { title: "Tell the team" }],
      // The last step, without a Finish title.
      [{ title: "Tell the team" }, { title: "Finishing touches" }],
    ];
    for (const list of cases) {
      const { s, runbook } = await setup(list);
      for (const step of runbook.steps) {
        const done = await manual(s, step.id);
        expect(done.body.status, step.title).toBe("open");
      }
    }
  });

  it("is never an agent's step: the agent completing it leaves the runbook open", async () => {
    const { s, token, runbook } = await setup([
      { title: "Tell the team" },
      { title: "Finish the change", owner: "agent" },
    ]);
    await manual(s, runbook.steps[0].id);
    const completed = await s.agent(
      "POST",
      `/steps/${runbook.steps[1].id}/complete`,
      token,
      { outcome: "done" },
    );
    expect(completed.status).toBe(200);
    expect((await view(s, runbook.id)).status).toBe("open");
    expect(await closedEvents(s, token, runbook.id)).toEqual([]);
    // Its person cannot mark it by hand either.
    const refused = await manual(s, runbook.steps[1].id);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("agent-step");
  });
});

describe("who closed the runbook (1.4.17)", () => {
  /** The runbook-done events an agent reads, newest first. */
  async function newestClosed(s: TestServer, token: string, id: number) {
    const read = await s.agent("GET", `/runbooks/${id}`, token);
    return read.body.events.find(
      (event: { type: string }) => event.type === "runbook-done",
    );
  }

  it("is the page's: its newest runbook-done event, while it is closed", async () => {
    const { s, token, runbook } = await setup(steps);
    expect((await view(s, runbook.id)).closed).toBeNull();
    const done = await s.person("POST", `/runbooks/${runbook.id}/status`, {
      status: "done",
    });
    const event = await newestClosed(s, token, runbook.id);
    expect(done.body.closed).toEqual({ by: "alice", at: event.createdAt });
    const reopened = await s.person("POST", `/runbooks/${runbook.id}/status`, {
      status: "open",
    });
    expect(reopened.body.closed).toBeNull();
    // The agent closes it this time.
    const patched = await s.agent("PATCH", `/runbooks/${runbook.id}`, token, {
      status: "abandoned",
    });
    expect(patched.status).toBe(200);
    const again = await newestClosed(s, token, runbook.id);
    expect(again.reason).toBe("abandoned");
    expect((await view(s, runbook.id)).closed).toEqual({
      by: again.createdBy,
      at: again.createdAt,
    });
  });

  it("is not in the agent's answers, which have no Finish card", async () => {
    const { s, token, runbook } = await setup(steps.slice(0, 2));
    await s.person("POST", `/runbooks/${runbook.id}/status`, {
      status: "done",
    });
    const read = await s.agent("GET", `/runbooks/${runbook.id}`, token);
    expect(read.body).not.toHaveProperty("closed");
    expect(read.body.steps).toHaveLength(2);
    expect(read.body.progress).toMatchObject({ done: 0, total: 2 });
    expect((await view(s, runbook.id)).steps).toHaveLength(2);
  });
});
