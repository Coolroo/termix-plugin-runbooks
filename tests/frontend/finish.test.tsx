import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import {
  card,
  clickStep,
  fakeApi,
  locales,
  makeRunbook,
  openRunbook,
  pressEscape,
  useRenderedApp,
} from "./helpers";
import type { Step } from "../../src/frontend/api-types";
import type { StepCondition } from "../../src/shared/conditions";

useRenderedApp();

const NOT_NEEDED: StepCondition = {
  state: "not-met",
  rule: "step 1 failed",
  reason: "step 1 is done",
  notNeeded: true,
};

const FINISH = 9;

const finishStep = (overrides: Partial<Step> = {}) =>
  clickStep({
    id: FINISH,
    position: 5,
    title: "Finish the change",
    body: "Mark this step done.",
    ...overrides,
  });

/**
 * A runbook whose last step is Finish (1.4.16). A Done on it answers as
 * the server does: the runbook closed, or still open with keepOpen.
 */
function server(steps: Step[]) {
  let current = makeRunbook(steps, { title: "Ship it" });
  const api = fakeApi({
    detail: () => current,
    post: async (url: string, body?: unknown) => {
      const sent = (body ?? {}) as { outcome?: string; keepOpen?: boolean };
      if (url === `/steps/${FINISH}/manual` && sent.outcome === "done") {
        current = {
          ...current,
          status: sent.keepOpen ? "open" : "done",
          steps: current.steps.map((step) =>
            step.id === FINISH ? { ...step, status: "done" } : step,
          ),
        };
      }
      return { data: current };
    },
  });
  return api;
}

const open = (client: ReturnType<typeof server>) =>
  openRunbook(client, { title: "Ship it", shows: "Ship it" });

const doneButton = () =>
  card(FINISH).querySelector('[data-manual="done"]') as HTMLButtonElement;

const bar = () => document.querySelector("[data-next-bar]") as HTMLElement;

/** The runbook's status badge, beside its title. */
const header = () =>
  screen.getByRole("heading", { name: "Ship it" }).parentElement!;

/** Two steps still open: one pending, one pending that runs. */
const withOpenSteps = () => [
  clickStep({ id: 1, title: "Tell the team", status: "done" }),
  clickStep({ id: 2, title: "Check the page" }),
  clickStep({ id: 3, title: "Restart web", position: 3 }),
  clickStep({ id: 4, title: "Not this time", condition: NOT_NEEDED }),
  finishStep(),
];

describe("the Finish step's Done (1.4.16)", () => {
  it("says that Done closes the runbook; other steps say Done", async () => {
    await open(server(withOpenSteps()));
    expect(doneButton().textContent).toBe(locales.finish.done);
    expect(doneButton().textContent).toBe("Done · closes the runbook");
    expect(card(2).querySelector('[data-manual="done"]')!.textContent).toBe(
      locales.step.done,
    );
  });

  it("asks first while steps are open, and Finish and close closes it", async () => {
    const client = server(withOpenSteps());
    await open(client);
    fireEvent.click(doneButton());
    const dialog = await screen.findByRole("alertdialog");
    // Steps 2 and 3: the done step and the one not needed do not count.
    expect(within(dialog).getByText("2 steps are not done")).toBeTruthy();
    expect(dialog.textContent).toContain(
      "Not done yet: 2. Check the page, 3. Restart web.",
    );
    // Finish and close is the default: it has the focus.
    const close = dialog.querySelector("[data-finish-close]")!;
    await vi.waitFor(() => expect(document.activeElement).toBe(close));
    expect(close.textContent).toBe(locales.finish.close);
    expect(dialog.querySelector("[data-finish-tick]")!.textContent).toBe(
      locales.finish.tick,
    );
    expect(client.post).not.toHaveBeenCalled();
    fireEvent.click(close);
    await vi.waitFor(() =>
      expect(client.post).toHaveBeenCalledWith(`/steps/${FINISH}/manual`, {
        outcome: "done",
        note: "",
      }),
    );
    // The answer is the closed runbook: header, bar and buttons show it.
    await vi.waitFor(() =>
      expect(within(header()).getByText(locales.runbook.status.done)),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(bar().getAttribute("data-next-bar")).toBe("none");
    expect(bar().querySelector("[data-bar-caption]")!.textContent).toBe(
      "Runbook Done",
    );
    expect(screen.queryByText(locales.runbook.markDone)).toBeNull();
    expect(screen.getByText(locales.runbook.reopen)).toBeTruthy();
    expect(doneButton()).toBeNull();
  });

  it("only ticks the step with Only tick this step, and the runbook stays open", async () => {
    const client = server(withOpenSteps());
    await open(client);
    fireEvent.click(doneButton());
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(dialog.querySelector("[data-finish-tick]")!);
    await vi.waitFor(() =>
      expect(client.post).toHaveBeenCalledWith(`/steps/${FINISH}/manual`, {
        outcome: "done",
        note: "",
        keepOpen: true,
      }),
    );
    await vi.waitFor(() => expect(doneButton()).toBeNull());
    expect(within(header()).getByText(locales.runbook.status.open));
    expect(screen.getByText(locales.runbook.markDone)).toBeTruthy();
    expect(bar().querySelector("[data-bar-caption]")!.textContent).not.toBe(
      "Runbook Done",
    );
  });

  it("sends nothing on Cancel or Esc", async () => {
    const client = server(withOpenSteps());
    await open(client);
    fireEvent.click(doneButton());
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(dialog.querySelector("[data-finish-cancel]")!);
    await vi.waitFor(() =>
      expect(screen.queryByRole("alertdialog")).toBeNull(),
    );
    // The buttons wait while a question is open.
    await vi.waitFor(() => expect(doneButton().disabled).toBe(false));
    fireEvent.click(doneButton());
    await screen.findByRole("alertdialog");
    await pressEscape("alertdialog");
    await vi.waitFor(() =>
      expect(screen.queryByRole("alertdialog")).toBeNull(),
    );
    expect(client.post).not.toHaveBeenCalled();
    expect(within(header()).getByText(locales.runbook.status.open));
  });

  it("asks nothing when no step is open: it ticks the step and closes the runbook", async () => {
    // Done, skipped, failed, replaced and not needed: none of them is open.
    const client = server([
      clickStep({ id: 1, title: "Tell the team", status: "done" }),
      clickStep({ id: 2, title: "Old way", status: "skipped" }),
      clickStep({ id: 3, title: "Broke", status: "failed" }),
      clickStep({ id: 4, title: "First try", status: "replaced" }),
      clickStep({ id: 5, title: "Not this time", condition: NOT_NEEDED }),
      finishStep({ position: 6 }),
    ]);
    await open(client);
    fireEvent.click(doneButton());
    await vi.waitFor(() =>
      expect(client.post).toHaveBeenCalledWith(`/steps/${FINISH}/manual`, {
        outcome: "done",
        note: "",
      }),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await vi.waitFor(() =>
      expect(within(header()).getByText(locales.runbook.status.done)),
    );
    expect(bar().querySelector("[data-bar-caption]")!.textContent).toBe(
      "Runbook Done",
    );
  });

  it("asks nothing for Failed, or for Done on a step that is not Finish", async () => {
    const client = server(withOpenSteps());
    await open(client);
    fireEvent.click(card(FINISH).querySelector('[data-manual="failed"]')!);
    await vi.waitFor(() =>
      expect(client.post).toHaveBeenCalledWith(`/steps/${FINISH}/manual`, {
        outcome: "failed",
        note: "",
      }),
    );
    fireEvent.click(card(2).querySelector('[data-manual="done"]')!);
    await vi.waitFor(() =>
      expect(client.post).toHaveBeenCalledWith("/steps/2/manual", {
        outcome: "done",
        note: "",
      }),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("is only the last step: a Finish title earlier is a plain Done", async () => {
    const steps: Step[] = [
      clickStep({ id: 1, title: "Finish the backup" }),
      clickStep({ id: 2, title: "Tell the team" }),
    ];
    const client = fakeApi({
      detail: makeRunbook(steps, { title: "Ship it" }),
    });
    await open(client as ReturnType<typeof server>);
    const done = card(1).querySelector('[data-manual="done"]')!;
    expect(done.textContent).toBe(locales.step.done);
    fireEvent.click(done);
    await vi.waitFor(() =>
      expect(client.post).toHaveBeenCalledWith("/steps/1/manual", {
        outcome: "done",
        note: "",
      }),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
