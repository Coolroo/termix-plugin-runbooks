import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  card,
  clickStep,
  fakeApi,
  locales,
  makeRunbook,
  makeStep,
  makeSummary,
  openRunbook,
  useRenderedApp,
} from "./helpers";
import type { Runbook, StepCondition } from "../../src/frontend/api-types";

useRenderedApp();

afterEach(() => {
  vi.restoreAllMocks();
});

const REASON = "Only if step 1 still fails: this turns Sysbox off";

const MET: StepCondition = {
  state: "met",
  rule: "step 1 failed",
  reason: "step 1 failed",
  notNeeded: false,
};

const WAITING: StepCondition = {
  state: "waiting",
  rule: "step 1 failed",
  reason: "waiting for step 1",
  notNeeded: false,
};

const FIXED: StepCondition = {
  state: "not-met",
  rule: "step 1 failed",
  reason: "step 1 failed, but step 1a fixed it",
  notNeeded: true,
  fixedBy: "1a",
};

/** Step 1, its way back as step 2 with `condition`, and step 3 next. */
function runbook(condition: StepCondition): Runbook {
  return makeRunbook(
    [
      clickStep({ id: 1, title: "Switch the runtime", status: "failed" }),
      makeStep({
        id: 2,
        title: "The way back",
        commandHash: "c".repeat(64),
        recovery: { reason: REASON },
        when: { step: 1, status: "failed" },
        condition,
      }),
      clickStep({ id: 3, title: "Tell the team" }),
    ],
    {
      title: "Runtime",
      nextStepId: 3,
      progress: { done: 0, failed: 1, total: 2, notNeeded: 0 },
    },
  );
}

/** A 409 answer as the server sends it. */
const conflict = (data: Record<string, unknown>) => ({
  response: { status: 409, data: { error: "refused", ...data } },
});

async function open(
  condition: StepCondition,
  post?: (url: string, body?: unknown) => Promise<unknown>,
) {
  const client = fakeApi({
    list: [makeSummary({ title: "Runtime" })],
    detail: () => runbook(condition),
    post,
  });
  await openRunbook(client, { title: "Runtime", shows: "Tell the team" });
  return client;
}

/**
 * Arms the open recovery step: Arm, then Arm it in the question. The
 * page arms it as soon as the question resolves, so the click waits in act.
 */
async function arm() {
  fireEvent.click(card(2).querySelector("[data-recovery-arm]")!);
  const dialog = await screen.findByRole("alertdialog");
  await act(async () => {
    fireEvent.click(within(dialog).getByText(locales.recovery.armConfirm));
  });
}

/** Clicks the button in the open confirm whose text starts with `label`. */
async function pick(label: string) {
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(
    within(dialog)
      .getAllByRole("button")
      .find((button) => button.textContent?.startsWith(label))!,
  );
}

describe("recovery steps on the page (T-053)", () => {
  it("is a folded striped box, never Next, with no buttons until armed", async () => {
    await open(MET);
    const box = card(2);
    expect(box.getAttribute("data-kind")).toBe("recovery");
    expect(box.getAttribute("data-recovery")).toBe("ready");
    expect(box.style.background).toContain("repeating-linear-gradient");
    expect(box.querySelector("[data-recovery-heading]")?.textContent).toBe(
      locales.recovery.heading,
    );
    expect(box.querySelector("[data-recovery-line]")?.textContent).toBe(
      "Can be used now: step 1 failed. It is not the next step.",
    );
    expect(box.textContent).toContain(REASON);
    expect(within(box).queryByText(locales.step.run)).toBeNull();
    expect(box.getAttribute("aria-current")).toBeNull();
    // Next is the step after it.
    expect(card(3).getAttribute("aria-current")).toBe("step");

    // Show opens it: still no Run, only Arm and Fold.
    fireEvent.click(box.querySelector("[data-recovery-open]")!);
    const opened = card(2);
    expect(opened.querySelector("[data-recovery-banner]")).toBeTruthy();
    expect(within(opened).queryByText(locales.step.run)).toBeNull();
    expect(within(opened).getByText(locales.recovery.arm)).toBeTruthy();
    fireEvent.click(opened.querySelector("[data-recovery-fold]")!);
    expect(card(2).querySelector("[data-recovery-folded]")).toBeTruthy();
  });

  it("asks with the reason before it arms; Cancel leaves it safe", async () => {
    await open(MET);
    fireEvent.click(card(2).querySelector("[data-recovery-open]")!);
    fireEvent.click(card(2).querySelector("[data-recovery-arm]")!);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Arm recovery step 2?");
    expect(dialog.textContent).toContain(`When to use it: ${REASON}`);
    expect(dialog.textContent).toContain("Its rule holds: step 1 failed.");
    await pick(locales.common?.cancel ?? "Cancel");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(within(card(2)).queryByText(locales.step.run)).toBeNull();
  });

  it("shows its buttons once armed, and a Run sends confirmRecovery", async () => {
    let calls = 0;
    const client = await open(MET, async () => {
      calls += 1;
      if (calls === 1) {
        throw conflict({
          code: "recovery",
          step: { id: 2, position: 2, label: "2", title: "The way back" },
          reason: REASON,
        });
      }
      return { data: { id: 40, status: "done", running: false } };
    });
    fireEvent.click(card(2).querySelector("[data-recovery-open]")!);
    await arm();
    await waitFor(() =>
      expect(
        card(2).querySelector('[data-recovery-banner="armed"]'),
      ).toBeTruthy(),
    );
    expect(card(2).querySelector("[data-recovery-heading]")?.textContent).toBe(
      locales.recovery.headingArmed,
    );
    // The second, separate action: Run, with its own confirm.
    const reads = () =>
      client.get.mock.calls.filter(([url]) => url === "/runbooks/7").length;
    const before = reads();
    fireEvent.click(within(card(2)).getByText(locales.step.run));
    await pick(locales.run.confirm);
    await waitFor(() =>
      expect(client.post).toHaveBeenLastCalledWith("/steps/2/run", {
        revision: 1,
        commandHash: "c".repeat(64),
        confirmRecovery: true,
      }),
    );
    // The page reads the runbook again after the run.
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("Disarm hides its buttons again", async () => {
    await open(MET);
    fireEvent.click(card(2).querySelector("[data-recovery-open]")!);
    await arm();
    await waitFor(() =>
      expect(within(card(2)).getByText(locales.step.run)).toBeTruthy(),
    );
    fireEvent.click(card(2).querySelector("[data-recovery-disarm]")!);
    await waitFor(() =>
      expect(within(card(2)).queryByText(locales.step.run)).toBeNull(),
    );
    expect(card(2).querySelector("[data-recovery-arm]")).toBeTruthy();
  });

  it("is one line while its rule waits, and does not open", async () => {
    await open(WAITING);
    expect(card(2).getAttribute("data-recovery")).toBe("hidden");
    expect(card(2).querySelector("[data-recovery-line]")?.textContent).toBe(
      "Not shown yet: only if step 1 failed",
    );
    expect(card(2).querySelector("[data-recovery-open]")).toBeNull();
  });

  it("says not needed, with the fix, and does not open", async () => {
    await open(FIXED);
    expect(card(2).getAttribute("data-recovery")).toBe("not-needed");
    expect(card(2).querySelector("[data-recovery-line]")?.textContent).toBe(
      "Not needed: step 1 failed, but step 1a fixed it",
    );
    expect(card(2).querySelector("[data-recovery-open]")).toBeNull();
    expect(within(card(2)).queryByText(locales.step.run)).toBeNull();
  });
});
