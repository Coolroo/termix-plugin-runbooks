/**
 * Work after a request's answer goes through ctx.asUser for the same person
 * (1.4.18, core/acting.ts). Under plugin API 2 a request's token ends 30
 * seconds after the answer, so a Run longer than that lost its end (found
 * live on Termix 26.12.0: the step stayed "running"). asUser gives the work
 * a token of its own while it runs.
 */

import { describe, expect, it } from "vitest";
import { execResult, setupRunbook, useTestServer } from "./helpers";

useTestServer();

async function runStep(
  s: Awaited<ReturnType<typeof setupRunbook>>["s"],
  runbookId: number,
  index: number,
) {
  const shown = (await s.person("GET", `/runbooks/${runbookId}`)).body as {
    steps: Array<{ id: number; revision: number; commandHash: string }>;
  };
  const step = shown.steps[index];
  return s.person("POST", `/steps/${step.id}/run`, {
    revision: step.revision,
    commandHash: step.commandHash,
  });
}

async function lastRun(
  s: Awaited<ReturnType<typeof setupRunbook>>["s"],
  runbookId: number,
  index: number,
) {
  for (let i = 0; i < 50; i++) {
    const shown = (await s.person("GET", `/runbooks/${runbookId}`)).body as {
      steps: Array<{ runs: Array<{ status: string; stdout: string | null }> }>;
    };
    const runs = shown.steps[index].runs;
    const run = runs[runs.length - 1];
    if (run && run.status !== "running") return run;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error("the run did not end");
}

describe("work after the answer (plugin API 2)", () => {
  it("runs a command's run as the person, through ctx.asUser", async () => {
    const { s, runbook } = await setupRunbook([
      { title: "A", hostId: 1, command: "uptime" },
    ]);
    s.setExec(async () => execResult("up 3 days\n"));
    const before = s.asUserCalls.length;
    expect((await runStep(s, runbook.id, 0)).status).toBe(200);
    const run = await lastRun(s, runbook.id, 0);
    expect(run.status).toBe("done");
    expect(s.asUserCalls.slice(before)).toEqual(["alice"]);
  });

  it("runs a sequence's items as the person, through ctx.asUser", async () => {
    const { s, runbook } = await setupRunbook([
      {
        title: "Seq",
        hostId: 1,
        sequence: [
          { type: "run", label: "One", command: "echo one" },
          { type: "run", label: "Two", command: "echo two" },
        ],
      },
    ]);
    s.setExec(async (_host, command) => execResult(`${command}\n`));
    const before = s.asUserCalls.length;
    expect((await runStep(s, runbook.id, 0)).status).toBe(200);
    const run = await lastRun(s, runbook.id, 0);
    expect(run.status).toBe("done");
    expect(s.asUserCalls.slice(before)).toEqual(["alice"]);
    expect(s.execCalls.map((call) => call.command)).toEqual([
      "echo one",
      "echo two",
    ]);
  });
});
