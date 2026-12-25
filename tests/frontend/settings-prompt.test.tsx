/**
 * Settings steps through Termix's own prompt (1.4.23, T-050). Under plugin
 * API 2 the page is a frame, which may not read or write another plugin's
 * settings; on a core with app.requestSettingsChange (Termix 26.12.2) Apply
 * checks the step's gates, then asks core's prompt from the click, and
 * records the run with core's answer. Without the call the card says "Set
 * these by hand", and Runbooks' own settings apply as before.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  card,
  clickStep,
  fakeApi,
  listRow,
  locales,
  makeRun,
  makeRunbook,
  makeSummary,
  useRenderedApp,
} from "./helpers";
import type { Step } from "../../src/frontend/api-types";
import type { SettingsSpec } from "../../src/shared/settings";
import { page } from "../../src/frontend/settings/core-settings";

const render = useRenderedApp();
const realInFrame = page.inFrame;

beforeEach(() => {
  page.inFrame = () => true;
});

afterEach(() => {
  page.inFrame = realInFrame;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SPEC: SettingsSpec = {
  plugin: "openbao-secrets",
  scope: "admin",
  values: { allowedAppPaths: ["a", "b"], strict: true },
};

const settingsStep = (
  overrides: Partial<Step> & { id: number },
  spec: Partial<SettingsSpec> = {},
) => {
  const settings = { ...SPEC, ...spec };
  return clickStep({
    title: "Allow the app path",
    settings,
    resolvedSettings: settings.values,
    settingsHash: "h".repeat(64),
    settingsProblem: null,
    ...overrides,
  });
};

const FIELDS = [
  { key: "allowedAppPaths", type: "json" },
  { key: "strict", type: "boolean" },
  { key: "token", type: "secret" },
];

/**
 * Termix core behind app.fetch, as a frame reaches it: GET /plugins and
 * Runbooks' own settings; another plugin's settings are refused.
 */
function frameCore() {
  const paths: string[] = [];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, "http://termix.test/").pathname;
    paths.push(`${init.method ?? "GET"} ${path}`);
    if (path === "/plugins") {
      return json(200, [
        {
          id: "openbao-secrets",
          name: "OpenBao Secrets",
          contributes: { settings: { admin: FIELDS, user: FIELDS } },
        },
        {
          id: "runbooks",
          name: "Runbooks",
          contributes: {
            settings: { admin: [{ key: "banSleep", type: "boolean" }] },
          },
        },
      ]);
    }
    if (path === "/plugins/runbooks/settings/admin") {
      return init.method === "PUT"
        ? json(200, { id: "runbooks", values: { banSleep: true } })
        : json(200, { id: "runbooks", values: { banSleep: false } });
    }
    return json(403, { error: "Not available to plugin views" });
  });
  vi.stubGlobal("fetch", fetch);
  return { paths };
}

/** The repeat conflict the server answers a step that already ran. */
const repeatConflict = () => ({
  response: {
    status: 409,
    data: {
      error: "this step already ran",
      code: "repeat",
      repeat: {
        runId: 30,
        stepId: 1,
        runbookId: 7,
        sameStep: true,
        mode: "settings",
        status: "failed",
        userId: "alice",
        startedAt: "2026-12-07T10:00:00.000Z",
        finishedAt: "2026-12-07T10:00:01.000Z",
        exitCode: null,
      },
    },
  },
});

/**
 * A server that checks the gates, opens the run, then ends it. With
 * `repeat` it asks about the repeat until the page says yes.
 */
function server(step: Step, repeat = false) {
  const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
  const post = async (url: string, body?: unknown) => {
    const sent = body as Record<string, unknown>;
    posts.push({ url, body: sent });
    if (url === "/steps/1/settings") {
      if (repeat && !sent.confirmRepeat) throw repeatConflict();
      if (sent.check) return { data: { ok: true } };
      return {
        data: {
          run: makeRun({
            id: 31,
            mode: "settings",
            status: "awaiting-output",
            hostId: null,
          }),
        },
      };
    }
    return { data: makeRunbook([step], { title: "Paths" }) };
  };
  return { posts, post };
}

/**
 * Opens the runbook in a test app whose core has app.requestSettingsChange
 * (`prompt`), or not (null), as Termix 26.12.2 and 26.12.1 do.
 */
async function open(
  step: Step,
  prompt: ((request: unknown) => Promise<unknown>) | null,
  post?: (url: string, body?: unknown) => Promise<unknown>,
  /** app.settingsChangeFeatures, as a core with list edits has it. */
  features?: unknown,
) {
  const client = fakeApi({
    list: [makeSummary({ title: "Paths" })],
    detail: makeRunbook([step], { title: "Paths" }),
    post,
  });
  const rendered = await render(client);
  if (prompt) {
    (
      rendered.app as { requestSettingsChange?: unknown }
    ).requestSettingsChange = prompt;
  }
  if (features !== undefined) {
    (
      rendered.app as { settingsChangeFeatures?: unknown }
    ).settingsChangeFeatures = features;
  }
  rendered.renderTab("runbooks", { isVisible: true });
  fireEvent.click(await waitFor(() => listRow("Paths")));
  await screen.findByRole("heading", { name: step.title });
  return client;
}

const apply = (id: number) =>
  card(id).querySelector("[data-settings-apply]") as HTMLButtonElement;

/** Waits until the card read the fields and offers Termix's prompt. */
const promptReady = (id: number) =>
  waitFor(() => {
    expect(card(id).querySelector("[data-settings-via-prompt]")).toBeTruthy();
    expect(apply(id).disabled).toBe(false);
  });

/** Clicks the button in the open confirm whose text starts with `label`. */
async function pick(label: string) {
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(
    within(dialog)
      .getAllByRole("button")
      .find((button) => button.textContent?.startsWith(label))!,
  );
}

describe("settings steps through Termix's prompt (T-050)", () => {
  it("checks the gates, asks core's prompt, and records what core saved", async () => {
    const { paths } = frameCore();
    const step = settingsStep({ id: 1 });
    const { posts, post } = server(step);
    const prompt = vi.fn(async () => ({
      ok: true,
      values: { allowedAppPaths: ["a", "b"], strict: true },
    }));
    await open(step, prompt, post);
    await promptReady(1);
    const box = card(1);
    // The values asked, without a read of the values now.
    expect(box.querySelector("[data-settings-now]")).toBeNull();
    expect(
      box.querySelector('[data-settings-row="allowedAppPaths"]')!.textContent,
    ).toContain('"b"');
    expect(box.querySelector("[data-settings-as-you]")!.textContent).toBe(
      locales.settingsStep.prompt.asYou,
    );
    expect(box.querySelector("[data-settings-by-hand]")).toBeNull();
    expect(paths).toEqual(["GET /plugins"]);

    fireEvent.click(apply(1));
    await waitFor(() => expect(posts).toHaveLength(3));
    // Core's prompt is the confirm: Runbooks asks nothing of its own.
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledWith({
      plugin: "openbao-secrets",
      scope: "admin",
      values: { allowedAppPaths: ["a", "b"], strict: true },
      reason: 'Runbook "Paths", step 1: Allow the app path',
    });
    expect(posts[0]).toEqual({
      url: "/steps/1/settings",
      body: { revision: 1, settingsHash: "h".repeat(64), check: true },
    });
    // The run opens once core answered, with no values before.
    expect(posts[1]).toEqual({
      url: "/steps/1/settings",
      body: { revision: 1, settingsHash: "h".repeat(64) },
    });
    expect(posts[2]).toEqual({
      url: "/steps/1/settings/end",
      body: {
        runId: 31,
        outcome: "done",
        status: null,
        after: { allowedAppPaths: ["a", "b"], strict: true },
        errors: null,
        error: null,
      },
    });
    // The page never read or wrote the plugin's settings itself.
    expect(paths.filter((path) => path !== "GET /plugins")).toEqual([]);
  });

  it("asks for the person's own settings in the user scope", async () => {
    frameCore();
    const step = settingsStep({ id: 1 }, { scope: "user" });
    const { posts, post } = server(step);
    const prompt = vi.fn(async () => ({
      ok: true,
      values: { allowedAppPaths: ["a", "b"], strict: true },
    }));
    await open(step, prompt, post);
    await promptReady(1);
    fireEvent.click(apply(1));
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(prompt).toHaveBeenCalledWith(
      expect.objectContaining({ plugin: "openbao-secrets", scope: "user" }),
    );
  });

  it("records core's per-key refusals as a failed run", async () => {
    frameCore();
    const step = settingsStep({ id: 1 });
    const { posts, post } = server(step);
    const prompt = vi.fn(async () => ({
      ok: false,
      errors: { allowedAppPaths: "must be a list of paths" },
    }));
    await open(step, prompt, post);
    await promptReady(1);
    fireEvent.click(apply(1));
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(posts[2].body).toEqual({
      runId: 31,
      outcome: "failed",
      status: null,
      after: null,
      errors: { allowedAppPaths: "must be a list of paths" },
      error: null,
    });
  });

  it("records core's refusal of the whole request as a failed run", async () => {
    frameCore();
    const step = settingsStep({ id: 1 });
    const { posts, post } = server(step);
    const prompt = vi.fn(async () => ({
      ok: false,
      error: "Admin access required",
    }));
    await open(step, prompt, post);
    await promptReady(1);
    fireEvent.click(apply(1));
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(posts[2].body).toMatchObject({
      outcome: "failed",
      error: "Admin access required",
    });
  });

  it("opens no run when the person cancels core's prompt", async () => {
    frameCore();
    const step = settingsStep({ id: 1 });
    const { posts, post } = server(step);
    const prompt = vi.fn(async () => ({ ok: false, cancelled: true }));
    await open(step, prompt, post);
    await promptReady(1);
    fireEvent.click(apply(1));
    await waitFor(() =>
      expect(
        card(1).querySelector('[data-settings-note="cancelled"]'),
      ).toBeTruthy(),
    );
    expect(card(1).textContent).toContain(
      locales.settingsStep.prompt.cancelled,
    );
    // Only the check: the step is still open.
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toMatchObject({ check: true });
    expect(apply(1).disabled).toBe(false);
  });

  it("asks to press Apply again when core wants a new click, and asks the repeat once", async () => {
    frameCore();
    const step = settingsStep({ id: 1, status: "failed" });
    const { posts, post } = server(step, true);
    const prompt = vi
      .fn()
      .mockRejectedValueOnce(new Error("Not allowed now"))
      .mockResolvedValueOnce({
        ok: true,
        values: { allowedAppPaths: ["a", "b"], strict: true },
      });
    await open(step, prompt, post);
    await promptReady(1);
    fireEvent.click(apply(1));
    await pick(locales.repeat.again);
    await waitFor(() =>
      expect(
        card(1).querySelector('[data-settings-note="again"]'),
      ).toBeTruthy(),
    );
    expect(card(1).textContent).toContain(locales.settingsStep.prompt.again);
    // The check without and with the yes; no run yet.
    expect(posts.map((each) => each.body.confirmRepeat ?? false)).toEqual([
      false,
      true,
    ]);

    fireEvent.click(apply(1));
    await waitFor(() => expect(posts).toHaveLength(5));
    // No second repeat question: the yes is kept for the next Apply.
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(posts[2].body).toMatchObject({ check: true, confirmRepeat: true });
    expect(posts[3].body).toEqual({
      revision: 1,
      settingsHash: "h".repeat(64),
      confirmRepeat: true,
    });
    expect(posts[4].body).toMatchObject({ outcome: "done" });
    expect(card(1).querySelector("[data-settings-note]")).toBeNull();
  });

  it("asks nothing of core after a no to the repeat", async () => {
    frameCore();
    const step = settingsStep({ id: 1, status: "failed" });
    const { posts, post } = server(step, true);
    const prompt = vi.fn();
    await open(step, prompt, post);
    await promptReady(1);
    fireEvent.click(apply(1));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(posts).toHaveLength(1);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("shows core's words when it does not open its prompt", async () => {
    frameCore();
    const step = settingsStep({ id: 1 });
    const { posts, post } = server(step);
    const prompt = vi
      .fn()
      .mockRejectedValue(new Error("Not available on this page"));
    await open(step, prompt, post);
    await promptReady(1);
    fireEvent.click(apply(1));
    await waitFor(() =>
      expect(
        card(1).querySelector('[data-settings-note="error"]'),
      ).toBeTruthy(),
    );
    expect(card(1).textContent).toContain(
      "Termix did not open its prompt: Not available on this page",
    );
    expect(posts).toHaveLength(1);
  });

  for (const [what, values, code] of [
    ["a key the plugin does not declare", { nope: 1 }, "unknown-key"],
    ["a secret field", { token: "x" }, "secret-field"],
  ] as const) {
    it(`refuses ${what} before core's prompt`, async () => {
      frameCore();
      const step = settingsStep({ id: 1 }, { values });
      const prompt = vi.fn();
      await open(step, prompt);
      await waitFor(() =>
        expect(
          card(1)
            .querySelector("[data-settings-refused]")
            ?.getAttribute("data-settings-refused"),
        ).toBe(code),
      );
      expect(apply(1).disabled).toBe(true);
      expect(prompt).not.toHaveBeenCalled();
    });
  }

  it("says set these by hand on a core without the call (Termix 26.12.1)", async () => {
    const { paths } = frameCore();
    const step = settingsStep({ id: 1 });
    await open(step, null);
    await waitFor(() =>
      expect(card(1).querySelector("[data-settings-by-hand]")).toBeTruthy(),
    );
    expect(apply(1)).toBeNull();
    expect(card(1).querySelector("[data-settings-via-prompt]")).toBeNull();
    expect(paths).toEqual([]);
  });

  it("applies Runbooks' own settings as before, with its own confirm", async () => {
    const { paths } = frameCore();
    const step = settingsStep(
      { id: 1 },
      { plugin: "runbooks", values: { banSleep: true } },
    );
    const { posts, post } = server(step);
    const prompt = vi.fn();
    await open(step, prompt, post);
    await waitFor(() =>
      expect(card(1).querySelector("[data-settings-now]")).toBeTruthy(),
    );
    expect(card(1).querySelector("[data-settings-via-prompt]")).toBeNull();
    fireEvent.click(apply(1));
    await pick(locales.settingsStep.apply);
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(prompt).not.toHaveBeenCalled();
    expect(posts[0].body).not.toHaveProperty("check");
    expect(paths).toContain("PUT /plugins/runbooks/settings/admin");
  });
});

describe("list edits through Termix's prompt (1.4.29, T-058)", () => {
  const EDIT = {
    values: {
      allowedAppPaths: { $add: ["x/wyatt-pc"], $remove: ["old/wyatt-pc"] },
      strict: true,
    },
  };

  it("sends the list edit as edits, for core to merge, and the other values as values", async () => {
    frameCore();
    const step = settingsStep({ id: 1 }, EDIT);
    const { posts, post } = server(step);
    const prompt = vi.fn(async () => ({
      ok: true,
      values: { allowedAppPaths: ["a/wyatt-pc", "x/wyatt-pc"], strict: true },
    }));
    await open(step, prompt, post, { listEdits: true });
    await promptReady(1);
    const row = card(1).querySelector('[data-settings-row="allowedAppPaths"]')!;
    // Without the list now, the card shows what the edit adds and removes.
    expect(
      [...row.querySelectorAll("[data-settings-added]")].map(
        (line) => line.textContent,
      ),
    ).toEqual(["+ x/wyatt-pc"]);
    expect(
      [...row.querySelectorAll("[data-settings-removed]")].map(
        (line) => line.textContent,
      ),
    ).toEqual(["- old/wyatt-pc"]);
    expect(row.querySelector("[data-settings-kept]")).toBeNull();
    expect(row.querySelector("[data-settings-show-all]")).toBeNull();

    fireEvent.click(apply(1));
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(prompt).toHaveBeenCalledWith(
      expect.objectContaining({
        plugin: "openbao-secrets",
        scope: "admin",
        values: { strict: true },
        edits: {
          allowedAppPaths: { add: ["x/wyatt-pc"], remove: ["old/wyatt-pc"] },
        },
      }),
    );
    expect(posts[2].body).toMatchObject({
      outcome: "done",
      after: {
        allowedAppPaths: ["a/wyatt-pc", "x/wyatt-pc"],
        strict: true,
      },
    });
  });

  it("leaves values out when the step has only list edits", async () => {
    frameCore();
    const step = settingsStep(
      { id: 1 },
      { values: { allowedAppPaths: { $add: ["x/wyatt-pc"] } } },
    );
    const { posts, post } = server(step);
    const prompt = vi.fn(async () => ({
      ok: true,
      values: { allowedAppPaths: ["x/wyatt-pc"] },
    }));
    await open(step, prompt, post, { listEdits: true });
    await promptReady(1);
    fireEvent.click(apply(1));
    await waitFor(() => expect(posts).toHaveLength(3));
    const request = (prompt.mock.calls[0] as unknown[])[0] as Record<
      string,
      unknown
    >;
    expect(request).not.toHaveProperty("values");
    expect(request.edits).toEqual({ allowedAppPaths: { add: ["x/wyatt-pc"] } });
  });

  it("says list edits need a newer Termix, with Apply off, on a core without them", async () => {
    frameCore();
    const step = settingsStep({ id: 1 }, EDIT);
    const prompt = vi.fn();
    await open(step, prompt);
    const refused = await waitFor(() => {
      const found = card(1).querySelector(
        '[data-settings-refused="needs-list-edits"]',
      );
      expect(found).toBeTruthy();
      return found!;
    });
    expect(refused.textContent).toContain("list edits need a newer Termix");
    expect(apply(1).disabled).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("refuses a list edit on a field that is not a list", async () => {
    frameCore();
    const step = settingsStep(
      { id: 1 },
      { values: { strict: { $add: [true] } } },
    );
    await open(step, vi.fn(), undefined, { listEdits: true });
    await waitFor(() =>
      expect(
        card(1).querySelector('[data-settings-refused="not-a-list"]'),
      ).toBeTruthy(),
    );
    expect(apply(1).disabled).toBe(true);
  });
});
