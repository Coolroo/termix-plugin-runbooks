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
import type { Runbook, Step } from "../../src/frontend/api-types";
import { FINISH_CARD_ID } from "../../src/frontend/nav/StepNav";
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

const CLOSED_AT = "2026-12-08T09:30:00.000Z";

/**
 * A runbook with no Finish step of its own (1.4.17): the page ends it with
 * the built-in Finish card. Mark done answers as the server does: the
 * runbook closed, with who closed it and when.
 */
function plain(steps: Step[], overrides: Partial<Runbook> = {}) {
  let current = makeRunbook(steps, { title: "Ship it", ...overrides });
  return fakeApi({
    detail: () => current,
    post: async (url: string, body?: unknown) => {
      const { status } = (body ?? {}) as { status?: Runbook["status"] };
      if (url === "/runbooks/7/status" && status) {
        current = {
          ...current,
          status,
          nextStepId: null,
          closed: { by: "wyatt", at: CLOSED_AT },
        };
      }
      return { data: current };
    },
  });
}

const builtIn = () =>
  document.querySelector(
    `section[data-step="${FINISH_CARD_ID}"]`,
  ) as HTMLElement | null;

const builtInDone = () =>
  builtIn()!.querySelector("[data-finish-card-done]") as HTMLButtonElement;

/** Two steps open, one done, one not needed; no Finish step. */
const openPlain = () => withOpenSteps().slice(0, 4);

/** Every step ended: done, skipped, failed, replaced or not needed. */
const endedPlain = () => [
  clickStep({ id: 1, title: "Tell the team", status: "done" }),
  clickStep({ id: 2, title: "Old way", status: "skipped" }),
  clickStep({ id: 3, title: "Broke", status: "failed" }),
  clickStep({ id: 4, title: "Not this time", condition: NOT_NEEDED }),
];

describe("the built-in Finish card (1.4.17)", () => {
  it("ends a runbook that has no Finish step, after its last step", async () => {
    await open(plain(openPlain()));
    const cards = [...document.querySelectorAll("section[data-step]")];
    expect(cards.at(-1)).toBe(builtIn());
    expect(cards).toHaveLength(5);
    expect(builtIn()!.getAttribute("data-kind")).toBe("finish");
    expect(builtIn()!.getAttribute("data-finish-card")).toBe("pending");
    expect(within(builtIn()!).getByRole("heading").textContent).toBe(
      locales.finish.card.title,
    );
    expect(builtIn()!.textContent).toContain(locales.finish.card.body);
    expect(builtInDone().textContent).toBe(locales.finish.done);
    // It is no step: no number, no Failed, no note.
    expect(builtIn()!.querySelector("[data-label]")).toBeNull();
    expect(builtIn()!.querySelector('[data-manual="failed"]')).toBeNull();
    expect(builtIn()!.querySelector("textarea")).toBeNull();
  });

  it("is not there when the last step is a Finish step", async () => {
    await open(server(withOpenSteps()));
    expect(builtIn()).toBeNull();
    expect(document.querySelector("[data-finish-card]")).toBeNull();
    expect(doneButton().textContent).toBe(locales.finish.done);
  });

  it("asks first while steps are open, without Only tick, and Finish and close closes the runbook", async () => {
    const client = plain(openPlain());
    await open(client);
    fireEvent.click(builtInDone());
    const dialog = await screen.findByRole("alertdialog");
    // Counted as on a Finish step: steps 2 and 3.
    expect(within(dialog).getByText("2 steps are not done")).toBeTruthy();
    expect(dialog.textContent).toContain(
      "Not done yet: 2. Check the page, 3. Restart web. Finish closes the runbook, as Mark done does.",
    );
    expect(dialog.textContent).not.toContain("tick");
    expect(dialog.querySelector("[data-finish-tick]")).toBeNull();
    const close = dialog.querySelector("[data-finish-close]")!;
    await vi.waitFor(() => expect(document.activeElement).toBe(close));
    expect(client.post).not.toHaveBeenCalled();
    fireEvent.click(close);
    await vi.waitFor(() =>
      expect(client.post).toHaveBeenCalledWith("/runbooks/7/status", {
        status: "done",
      }),
    );
    expect(client.post).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(within(header()).getByText(locales.runbook.status.done)),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(builtIn()!.getAttribute("data-finish-card")).toBe("done");
    expect(builtIn()!.querySelector("[data-finish-card-done]")).toBeNull();
    expect(bar().querySelector("[data-bar-caption]")!.textContent).toBe(
      "Runbook Done",
    );
  });

  it("sends nothing on Cancel or Esc", async () => {
    const client = plain(openPlain());
    await open(client);
    fireEvent.click(builtInDone());
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(dialog.querySelector("[data-finish-cancel]")!);
    await vi.waitFor(() =>
      expect(screen.queryByRole("alertdialog")).toBeNull(),
    );
    await vi.waitFor(() => expect(builtInDone().disabled).toBe(false));
    fireEvent.click(builtInDone());
    await screen.findByRole("alertdialog");
    await pressEscape("alertdialog");
    await vi.waitFor(() =>
      expect(screen.queryByRole("alertdialog")).toBeNull(),
    );
    expect(client.post).not.toHaveBeenCalled();
    expect(within(header()).getByText(locales.runbook.status.open));
  });

  it("closes the runbook at once when no step is open", async () => {
    const client = plain(endedPlain());
    await open(client);
    fireEvent.click(builtInDone());
    await vi.waitFor(() =>
      expect(client.post).toHaveBeenCalledWith("/runbooks/7/status", {
        status: "done",
      }),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await vi.waitFor(() =>
      expect(within(header()).getByText(locales.runbook.status.done)),
    );
  });

  it("shows who closed a done runbook and when", async () => {
    await open(
      plain(endedPlain(), {
        status: "done",
        nextStepId: null,
        closed: { by: "wyatt", at: CLOSED_AT },
      }),
    );
    expect(builtIn()!.getAttribute("data-finish-card")).toBe("done");
    expect(builtIn()!.getAttribute("data-state")).toBe("done");
    expect(builtIn()!.hasAttribute("aria-current")).toBe(false);
    expect(builtIn()!.querySelector("[data-finish-card-done]")).toBeNull();
    expect(builtIn()!.querySelector("[data-finish-closed]")!.textContent).toBe(
      `Runbook marked done by wyatt at ${new Date(CLOSED_AT).toLocaleString()}`,
    );
  });

  it("says only that a done runbook is done when it has no record of who closed it", async () => {
    await open(plain(endedPlain(), { status: "done", nextStepId: null }));
    expect(builtIn()!.querySelector("[data-finish-closed]")!.textContent).toBe(
      locales.finish.card.closed,
    );
  });

  it("shows as not done on an abandoned runbook, as its open steps do", async () => {
    await open(
      plain(openPlain(), {
        status: "abandoned",
        nextStepId: null,
        closed: { by: "wyatt", at: CLOSED_AT },
      }),
    );
    expect(builtIn()!.getAttribute("data-finish-card")).toBe("pending");
    expect(builtIn()!.getAttribute("data-state")).toBe(
      card(2).getAttribute("data-state"),
    );
    expect(builtIn()!.querySelector("[data-finish-card-done]")).toBeNull();
    expect(builtIn()!.querySelector("[data-finish-closed]")).toBeNull();
  });

  it("is the bar's and the rail's next item once every step ended", async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    await open(
      plain(endedPlain(), {
        progress: { done: 2, failed: 1, total: 4, notNeeded: 1 },
        nextStepId: null,
      }),
    );
    expect(bar().getAttribute("data-next-bar")).toBe(String(FINISH_CARD_ID));
    // The numbers are the server's: the card is not a step.
    expect(bar().querySelector("[data-bar-caption]")!.textContent).toBe(
      "All 4 steps done",
    );
    expect(bar().querySelector("[data-bar-title]")!.textContent).toBe(
      locales.finish.card.title,
    );
    expect(
      (bar().querySelector("[data-bar-progress]") as HTMLElement).style.width,
    ).toBe("100%");
    expect(builtIn()!.getAttribute("aria-current")).toBe("step");
    expect(builtIn()!.getAttribute("data-state")).toBe("current");

    fireEvent.click(bar().querySelector("[data-bar-item='go-to-step']")!);
    expect(scrolled.mock.contexts[0]).toBe(builtIn());
    expect(document.activeElement).toBe(builtIn());
    fireEvent.keyDown(card(1), { key: "n" });
    expect(scrolled.mock.contexts[1]).toBe(builtIn());

    const dots = [...document.querySelectorAll("[data-rail-step]")];
    const last = dots.at(-1)!;
    expect(dots).toHaveLength(5);
    expect(last.getAttribute("data-rail-step")).toBe(String(FINISH_CARD_ID));
    expect(last.getAttribute("data-state")).toBe("current");
    expect(last.getAttribute("aria-label")).toBe("Go to Finish");
  });

  it("is the rail's last dot while steps are open, and the bar names the next step", async () => {
    await open(
      plain(openPlain(), {
        progress: { done: 1, failed: 0, total: 4, notNeeded: 1 },
      }),
    );
    expect(bar().getAttribute("data-next-bar")).toBe("2");
    expect(bar().querySelector("[data-bar-caption]")!.textContent).toBe(
      "Next · step 2 of 4 · 1 done",
    );
    // Step 1 and the step not needed have ended: 2 of 4.
    expect(
      (bar().querySelector("[data-bar-progress]") as HTMLElement).style.width,
    ).toBe("50%");
    const last = [...document.querySelectorAll("[data-rail-step]")].at(-1)!;
    expect(last.getAttribute("data-rail-step")).toBe(String(FINISH_CARD_ID));
    expect(last.getAttribute("data-state")).toBe("pending");
    expect(builtIn()!.hasAttribute("aria-current")).toBe(false);
  });
});
