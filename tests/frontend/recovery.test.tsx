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
import type {
  Runbook,
  Step,
  StepCondition,
} from "../../src/frontend/api-types";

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
function runbook(condition: StepCondition, way: Partial<Step> = {}): Runbook {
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
        ...way,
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

/** The way back as a step run outside Termix: it needs pasted output. */
const OUTSIDE: Partial<Step> = {
  where: "wyatt-pc, PowerShell",
  hostId: null,
  hostName: null,
};

/** A 409 answer as the server sends it. */
const conflict = (data: Record<string, unknown>) => ({
  response: { status: 409, data: { error: "refused", ...data } },
});

async function open(
  condition: StepCondition,
  post?: (url: string, body?: unknown) => Promise<unknown>,
  way: Partial<Step> = {},
) {
  const client = fakeApi({
    list: [makeSummary({ title: "Runtime" })],
    detail: () => runbook(condition, way),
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

describe("recovery steps on the page (T-053, T-054)", () => {
  it("is an open striped box, never Next, with Arm under its reason and no Run", async () => {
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
    // 1.4.28: no Show and no Fold; Arm is in the banner, after the reason.
    expect(box.querySelector("[data-recovery-open]")).toBeNull();
    expect(box.querySelector("[data-recovery-fold]")).toBeNull();
    const banner = box.querySelector("[data-recovery-banner]")!;
    const armButton = banner.querySelector("[data-recovery-arm]")!;
    expect(armButton.textContent).toBe(locales.recovery.armRun);
    expect(armButton.getAttribute("data-recovery-arm")).toBe("run");
    expect(armButton.className).not.toContain("ml-auto");
    expect(
      banner
        .querySelector("[data-recovery-reason]")!
        .compareDocumentPosition(armButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The step's command shows; its Run does not.
    expect(box.textContent).toContain("On web-1");
    expect(within(box).queryByText(locales.step.run)).toBeNull();
    expect(box.getAttribute("aria-current")).toBeNull();
    // Next is the step after it.
    expect(card(3).getAttribute("aria-current")).toBe("step");
  });

  it("asks with the reason and the command; Cancel runs nothing", async () => {
    const client = await open(MET);
    fireEvent.click(card(2).querySelector("[data-recovery-arm]")!);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Arm recovery step 2?");
    expect(dialog.textContent).toContain(`When to use it: ${REASON}`);
    expect(dialog.textContent).toContain("Its rule holds: step 1 failed.");
    expect(dialog.textContent).toContain(locales.recovery.armRunHint);
    await pick(locales.common?.cancel ?? "Cancel");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(client.post).not.toHaveBeenCalled();
    expect(within(card(2)).queryByText(locales.step.run)).toBeNull();
  });

  it("Arm and run runs the step at once, with confirmRecovery and no second confirm", async () => {
    const client = await open(MET, async () => ({
      data: { id: 40, status: "running", running: true },
    }));
    const reads = () =>
      client.get.mock.calls.filter(([url]) => url === "/runbooks/7").length;
    const before = reads();
    fireEvent.click(card(2).querySelector("[data-recovery-arm]")!);
    await pick(locales.recovery.armRunConfirm);
    await waitFor(() =>
      expect(client.post).toHaveBeenCalledWith("/steps/2/run", {
        revision: 1,
        commandHash: "c".repeat(64),
        confirmRecovery: true,
      }),
    );
    expect(client.post).toHaveBeenCalledTimes(1);
    // The page reads the runbook again after the run.
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("Arm and mark done ends a step with no command at once", async () => {
    const client = await open(MET, async () => ({ data: runbook(MET) }), {
      hostId: null,
      hostName: null,
      command: null,
      resolvedCommand: null,
      commandHash: null,
    });
    const armButton = card(2).querySelector("[data-recovery-arm]")!;
    expect(armButton.textContent).toBe(locales.recovery.armDone);
    fireEvent.click(armButton);
    await pick(locales.recovery.armDoneConfirm);
    await waitFor(() =>
      expect(client.post).toHaveBeenCalledWith("/steps/2/manual", {
        outcome: "done",
        note: "",
        confirmRecovery: true,
      }),
    );
  });

  it("a step that needs its controls is armed by the confirm, and its start sends confirmRecovery", async () => {
    let calls = 0;
    const client = await open(
      MET,
      async () => {
        calls += 1;
        if (calls === 1) {
          throw conflict({
            code: "recovery",
            step: { id: 2, position: 2, label: "2", title: "The way back" },
            reason: REASON,
          });
        }
        return { data: runbook(MET, OUTSIDE) };
      },
      OUTSIDE,
    );
    const armButton = card(2).querySelector("[data-recovery-arm]")!;
    expect(armButton.getAttribute("data-recovery-arm")).toBe("controls");
    expect(armButton.textContent).toBe(locales.recovery.arm);
    expect(card(2).querySelector("[data-outside-paste]")).toBeNull();
    await arm();
    await waitFor(() =>
      expect(
        card(2).querySelector('[data-recovery-banner="armed"]'),
      ).toBeTruthy(),
    );
    expect(client.post).not.toHaveBeenCalled();
    expect(card(2).querySelector("[data-recovery-heading]")?.textContent).toBe(
      locales.recovery.headingArmed,
    );
    // Its own controls show now: the paste box and Done.
    const paste = card(2).querySelector("[data-outside-paste]")!;
    fireEvent.change(paste.querySelector("textarea")!, {
      target: { value: "ok" },
    });
    fireEvent.click(paste.querySelector('[data-outside-mark="done"]')!);
    await waitFor(() =>
      expect(client.post).toHaveBeenLastCalledWith(
        "/steps/2/manual",
        expect.objectContaining({ outcome: "done", confirmRecovery: true }),
      ),
    );

    // Disarm hides them again.
    fireEvent.click(card(2).querySelector("[data-recovery-disarm]")!);
    await waitFor(() =>
      expect(card(2).querySelector("[data-outside-paste]")).toBeNull(),
    );
    expect(card(2).querySelector("[data-recovery-arm]")).toBeTruthy();
  });

  it("is one line while its rule waits, with no Arm", async () => {
    await open(WAITING);
    expect(card(2).getAttribute("data-recovery")).toBe("hidden");
    expect(card(2).querySelector("[data-recovery-line]")?.textContent).toBe(
      "Not shown yet: only if step 1 failed",
    );
    expect(card(2).querySelector("[data-recovery-arm]")).toBeNull();
  });

  it("says not needed, with the fix, and has no Arm", async () => {
    await open(FIXED);
    expect(card(2).getAttribute("data-recovery")).toBe("not-needed");
    expect(card(2).querySelector("[data-recovery-line]")?.textContent).toBe(
      "Not needed: step 1 failed, but step 1a fixed it",
    );
    expect(card(2).querySelector("[data-recovery-arm]")).toBeNull();
    expect(within(card(2)).queryByText(locales.step.run)).toBeNull();
  });
});
