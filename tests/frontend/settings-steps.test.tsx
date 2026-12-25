import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  card,
  clickStep,
  fakeApi,
  locales,
  makeRun,
  makeRunbook,
  makeSummary,
  openRunbook,
  useRenderedApp,
} from "./helpers";
import type { Runbook, Step } from "../../src/frontend/api-types";
import type {
  JsonValue,
  SettingsResult,
  SettingsSpec,
} from "../../src/shared/settings";

useRenderedApp();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SPEC: SettingsSpec = {
  plugin: "openbao-secrets",
  scope: "admin",
  values: { kvMount: "kv", strict: true },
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

/** core's GET /plugins entry for a plugin with these admin fields. */
const plugin = (
  id: string,
  fields: Array<{ key: string; type: string }>,
  name = "OpenBao Secrets",
) => ({
  id,
  name,
  enabled: true,
  contributes: { settings: { admin: fields, user: [] } },
});

const FIELDS = [
  { key: "kvMount", type: "string" },
  { key: "strict", type: "boolean" },
  { key: "token", type: "secret" },
  { key: "editor", type: "custom" },
];

interface CoreCall {
  method: string;
  path: string;
  body: unknown;
}

/**
 * Termix core, faked behind the global fetch that app.fetch calls: GET
 * /plugins, GET and PUT /plugins/<id>/settings/<scope>.
 */
function fakeCore(
  options: {
    plugins?: readonly unknown[];
    values?: Record<string, unknown>;
    readStatus?: number;
    put?: (body: Record<string, unknown>) => { status: number; body: unknown };
    unreachable?: boolean;
    /** Each request in order, with the page's own posts. */
    log?: string[];
  } = {},
) {
  const calls: CoreCall[] = [];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    // The browser resolves the two ".." before it sends the request.
    const path = new URL(url, "http://termix.test/").pathname;
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ method, path, body });
    options.log?.push(`core ${method} ${path}`);
    if (options.unreachable) throw new TypeError("Failed to fetch");
    if (path === "/plugins") {
      return json(200, options.plugins ?? [plugin("openbao-secrets", FIELDS)]);
    }
    const match = /^\/plugins\/([^/]+)\/settings\/(admin|user)$/.exec(path);
    if (!match) return json(404, { error: "not found" });
    if (method === "GET") {
      const status = options.readStatus ?? 200;
      return json(
        status,
        status === 200
          ? {
              id: match[1],
              values: options.values ?? { kvMount: "secret", strict: true },
            }
          : { error: "Forbidden" },
      );
    }
    const answer = options.put?.(body) ?? {
      status: 200,
      body: {
        id: match[1],
        values: { kvMount: "kv", strict: true, token: { set: true } },
      },
    };
    return json(answer.status, answer.body);
  });
  vi.stubGlobal("fetch", fetch);
  return { calls, fetch };
}

const summary = makeSummary({ title: "Paths" });

async function open(
  detail: Runbook | (() => Runbook),
  post?: (url: string, body?: unknown) => Promise<unknown>,
) {
  const client = fakeApi({ list: [summary], detail, post });
  const first = typeof detail === "function" ? detail() : detail;
  const app = await openRunbook(client, {
    title: "Paths",
    shows: first.steps[0].title,
  });
  return { client, app };
}

const apply = (id: number) =>
  card(id).querySelector("[data-settings-apply]") as HTMLButtonElement;

/** Waits until the card has read core's values. */
const readDone = (id: number) =>
  waitFor(() =>
    expect(card(id).querySelector("[data-settings-now]")).toBeTruthy(),
  );

/** Clicks the button in the open confirm whose text starts with `label`. */
async function pick(label: string) {
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(
    within(dialog)
      .getAllByRole("button")
      .find((button) => button.textContent?.startsWith(label))!,
  );
}

/** A server that opens the run, then ends it with what the page said. */
function server(log?: string[]) {
  const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
  const post = async (url: string, body?: unknown) => {
    posts.push({ url, body: body as Record<string, unknown> });
    log?.push(`post ${url}`);
    if (url === "/steps/1/settings") {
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
    return { data: makeRunbook([settingsStep({ id: 1 })], { title: "Paths" }) };
  };
  return { posts, post };
}

describe("settings steps on the page (f-b1307b00)", () => {
  it("reads the values now and shows one row per key, with what changes", async () => {
    const core = fakeCore();
    await open(makeRunbook([settingsStep({ id: 1 })], { title: "Paths" }));
    const box = card(1);
    expect(box.getAttribute("data-kind")).toBe("settings");
    await readDone(1);
    expect(core.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      "GET /plugins",
      "GET /plugins/openbao-secrets/settings/admin",
    ]);
    expect(box.querySelector("[data-settings-name]")!.textContent).toContain(
      "OpenBao Secrets",
    );
    expect(box.querySelector("[data-settings-target]")!.textContent).toContain(
      "openbao-secrets",
    );
    const changed = box.querySelector('[data-settings-row="kvMount"]')!;
    expect(changed.querySelector("[data-settings-type]")!.textContent).toBe(
      "string",
    );
    expect(changed.querySelector("[data-settings-now]")!.textContent).toBe(
      '"secret"',
    );
    expect(changed.querySelector("[data-settings-asked]")!.textContent).toBe(
      '"kv"',
    );
    const same = box.querySelector('[data-settings-row="strict"]')!;
    expect(same.getAttribute("data-same")).toBe("true");
    expect(same.textContent).toContain(locales.settingsStep.same);
    expect(box.querySelector("[data-settings-self]")).toBeNull();
    expect(apply(1).disabled).toBe(false);
    // No Done by hand, Run or Send: Apply is the step.
    expect(within(box).queryByText(locales.step.done)).toBeNull();
    expect(within(box).queryByText(locales.step.run)).toBeNull();
  });

  it("shows values as text, in full, with JSON pretty-printed", async () => {
    fakeCore({
      plugins: [plugin("openbao-secrets", [{ key: "map", type: "json" }])],
      values: {},
    });
    const value: JsonValue = { "<b>": ["<script>x</script>", 1] };
    await open(
      makeRunbook([settingsStep({ id: 1 }, { values: { map: value } })], {
        title: "Paths",
      }),
    );
    await readDone(1);
    const row = card(1).querySelector('[data-settings-row="map"]')!;
    expect(row.querySelector("[data-settings-now]")!.textContent).toBe(
      locales.settingsStep.notSet,
    );
    expect(row.querySelector("[data-settings-asked]")!.textContent).toBe(
      JSON.stringify(value, null, 2),
    );
    expect(row.querySelector("script, b")).toBeNull();
  });

  it("says when it changes Runbooks itself", async () => {
    fakeCore({
      plugins: [
        plugin("runbooks", [{ key: "banSleep", type: "boolean" }], "Runbooks"),
      ],
      values: { banSleep: true },
    });
    await open(
      makeRunbook(
        [
          settingsStep(
            { id: 1 },
            { plugin: "runbooks", values: { banSleep: false } },
          ),
        ],
        { title: "Paths" },
      ),
    );
    await readDone(1);
    expect(card(1).querySelector("[data-settings-self]")!.textContent).toBe(
      locales.settingsStep.self,
    );
  });

  it("asks, opens the run, writes exactly those values as the person, and reports it", async () => {
    const log: string[] = [];
    const core = fakeCore({ log });
    const { posts, post } = server(log);
    const changed: Array<{ pluginId: string; scope: string }> = [];
    const listener = (event: Event) =>
      changed.push((event as CustomEvent).detail);
    window.addEventListener("termix:plugin-settings-changed", listener);
    try {
      await open(
        makeRunbook([settingsStep({ id: 1 })], { title: "Paths" }),
        post,
      );
      await readDone(1);
      fireEvent.click(apply(1));
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog.textContent).toContain(
        "Apply these settings to OpenBao Secrets?",
      );
      expect(dialog.textContent).toContain('"secret"\n→ "kv"');
      expect(dialog.textContent).toContain(locales.settingsStep.asYou);
      await pick(locales.settingsStep.apply);
      await waitFor(() => expect(posts).toHaveLength(2));
      expect(posts[0]).toEqual({
        url: "/steps/1/settings",
        body: {
          revision: 1,
          settingsHash: "h".repeat(64),
          before: { kvMount: "secret", strict: true },
        },
      });
      const put = core.calls.find((call) => call.method === "PUT")!;
      expect(put.path).toBe("/plugins/openbao-secrets/settings/admin");
      expect(put.body).toEqual({ kvMount: "kv", strict: true });
      // The run opens, then the browser writes, then it reports.
      expect(log.filter((line) => !line.startsWith("core GET"))).toEqual([
        "post /steps/1/settings",
        "core PUT /plugins/openbao-secrets/settings/admin",
        "post /steps/1/settings/end",
      ]);
      expect(posts[1]).toEqual({
        url: "/steps/1/settings/end",
        body: {
          runId: 31,
          outcome: "done",
          status: 200,
          // Only the step's keys: never the plugin's other fields.
          after: { kvMount: "kv", strict: true },
          errors: null,
          error: null,
        },
      });
      expect(changed).toEqual([
        { pluginId: "openbao-secrets", scope: "admin" },
      ]);
    } finally {
      window.removeEventListener("termix:plugin-settings-changed", listener);
    }
  });

  it("reports core's per-key refusals as a failed run", async () => {
    fakeCore({
      put: () => ({
        status: 400,
        body: {
          error: "Some settings were rejected",
          errors: { kvMount: "must be a mount name" },
        },
      }),
    });
    const { posts, post } = server();
    await open(
      makeRunbook([settingsStep({ id: 1 })], { title: "Paths" }),
      post,
    );
    await readDone(1);
    fireEvent.click(apply(1));
    await pick(locales.settingsStep.apply);
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1].body).toEqual({
      runId: 31,
      outcome: "failed",
      status: 400,
      after: null,
      errors: { kvMount: "must be a mount name" },
      error: "HTTP 400: Some settings were rejected",
    });
  });

  it("says the person's role cannot change it on a 403", async () => {
    fakeCore({ put: () => ({ status: 403, body: { error: "Forbidden" } }) });
    const { posts, post } = server();
    await open(
      makeRunbook([settingsStep({ id: 1 })], { title: "Paths" }),
      post,
    );
    await readDone(1);
    fireEvent.click(apply(1));
    await pick(locales.settingsStep.apply);
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1].body).toMatchObject({
      outcome: "failed",
      status: 403,
      error: locales.settingsStep.role,
    });
  });

  it("applies again after a failed run, once the person says yes to the repeat", async () => {
    fakeCore();
    const bodies: Array<Record<string, unknown>> = [];
    const post = async (url: string, body?: unknown) => {
      if (url === "/steps/1/settings") {
        bodies.push(body as Record<string, unknown>);
        if (!(body as { confirmRepeat?: boolean }).confirmRepeat) {
          throw {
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
          };
        }
        return {
          data: {
            run: makeRun({
              id: 31,
              mode: "settings",
              status: "awaiting-output",
            }),
          },
        };
      }
      return {
        data: makeRunbook([settingsStep({ id: 1 })], { title: "Paths" }),
      };
    };
    const failedRun = makeRun({
      id: 30,
      mode: "settings",
      status: "failed",
      hostId: null,
      error: "HTTP 500: Failed to update the plugin's settings",
    });
    await open(
      makeRunbook(
        [settingsStep({ id: 1, status: "failed", runs: [failedRun] })],
        {
          title: "Paths",
        },
      ),
      post,
    );
    await readDone(1);
    expect(apply(1).disabled).toBe(false);
    fireEvent.click(apply(1));
    await pick(locales.settingsStep.apply);
    const repeat = await screen.findByRole("alertdialog");
    await waitFor(() =>
      expect(repeat.textContent).toContain(locales.repeat.titleStep),
    );
    await pick(locales.repeat.again);
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toMatchObject({ confirmRepeat: true });
  });

  it("shows a failed run's words and each refused key", async () => {
    fakeCore();
    const result: SettingsResult = {
      plugin: "openbao-secrets",
      scope: "admin",
      keys: ["kvMount", "strict"],
      asked: SPEC.values,
      before: { kvMount: "secret" },
      after: null,
      errors: { kvMount: "must be a mount name" },
      status: 400,
      manual: false,
    };
    await open(
      makeRunbook(
        [
          settingsStep({
            id: 1,
            status: "failed",
            runs: [
              makeRun({
                mode: "settings",
                status: "failed",
                hostId: null,
                error: "HTTP 400: Some settings were rejected",
                settings: result,
              }),
            ],
          }),
        ],
        { title: "Paths" },
      ),
    );
    const failed = card(1).querySelector("[data-settings-failed]")!;
    // The failure is said once, in the run's details.
    expect(failed.textContent).not.toContain("HTTP 400");
    expect(
      card(1).textContent!.split("HTTP 400: Some settings were rejected"),
    ).toHaveLength(2);
    expect(card(1).querySelector("[data-run]")!.textContent).toContain(
      "HTTP 400: Some settings were rejected",
    );
    expect(
      failed.querySelector('[data-settings-error="kvMount"]')!.textContent,
    ).toBe("kvMount: must be a mount name");
  });

  for (const [what, core, code, words] of [
    [
      "a plugin that is not installed",
      { plugins: [] },
      "not-installed",
      "openbao-secrets is not installed in this Termix.",
    ],
    [
      "a role that cannot read the settings",
      { readStatus: 403 },
      "role",
      locales.settingsStep.refused.role,
    ],
    [
      "a key the plugin does not declare",
      { plugins: [plugin("openbao-secrets", [FIELDS[0]])] },
      "unknown-key",
      "openbao-secrets has no admin setting strict.",
    ],
  ] as const) {
    it(`refuses ${what}`, async () => {
      fakeCore(core);
      await open(makeRunbook([settingsStep({ id: 1 })], { title: "Paths" }));
      await waitFor(() =>
        expect(
          card(1)
            .querySelector("[data-settings-refused]")
            ?.getAttribute("data-settings-refused"),
        ).toBe(code),
      );
      expect(
        card(1).querySelector("[data-settings-refusal]")!.textContent,
      ).toBe(words);
      expect(apply(1).disabled).toBe(true);
    });
  }

  for (const key of ["token", "editor"]) {
    it(`refuses a ${key === "token" ? "secret" : "custom"} field`, async () => {
      fakeCore({ values: {} });
      await open(
        makeRunbook([settingsStep({ id: 1 }, { values: { [key]: "x" } })], {
          title: "Paths",
        }),
      );
      await waitFor(() =>
        expect(
          card(1)
            .querySelector("[data-settings-refused]")
            ?.getAttribute("data-settings-refused"),
        ).toBe("secret-field"),
      );
      expect(
        card(1).querySelector("[data-settings-refusal]")!.textContent,
      ).toContain("set it in the plugin's own settings screen");
      expect(apply(1).disabled).toBe(true);
    });
  }

  it("never prints a secret field's value: set or not set, and the asked value hidden", async () => {
    fakeCore({
      values: { token: { set: true }, editor: { set: false } },
    });
    await open(
      makeRunbook(
        [
          settingsStep(
            { id: 1 },
            { values: { token: "s.agent-wrote-this", editor: "{}" } },
          ),
        ],
        { title: "Paths" },
      ),
    );
    await readDone(1);
    const token = card(1).querySelector('[data-settings-row="token"]')!;
    expect(token.querySelector("[data-settings-now]")!.textContent).toBe(
      locales.settingsStep.secretSet,
    );
    expect(token.querySelector("[data-settings-asked]")!.textContent).toBe(
      locales.settingsStep.secretAsked,
    );
    // A custom field core sends redacted reads the same way.
    const editor = card(1).querySelector('[data-settings-row="editor"]')!;
    expect(editor.querySelector("[data-settings-now]")!.textContent).toBe(
      locales.settingsStep.secretNotSet,
    );
    expect(card(1).textContent).not.toContain("s.agent-wrote-this");
    expect(card(1).textContent).not.toContain('"set"');
  });

  it("lets the person mark a refused step failed", async () => {
    fakeCore({ plugins: [] });
    const { client } = await open(
      makeRunbook([settingsStep({ id: 1 })], { title: "Paths" }),
    );
    await waitFor(() =>
      expect(card(1).querySelector("[data-settings-mark-failed]")).toBeTruthy(),
    );
    fireEvent.click(card(1).querySelector("[data-settings-mark-failed]")!);
    await waitFor(() =>
      expect(client.post).toHaveBeenCalledWith("/steps/1/manual", {
        outcome: "failed",
        note: "",
      }),
    );
  });

  it("waits for its values, and says why a hidden value refuses it", async () => {
    fakeCore();
    await open(
      makeRunbook(
        [
          settingsStep({ id: 1, missing: ["path"], settingsHash: null }),
          settingsStep({
            id: 2,
            title: "Use the token",
            settingsProblem:
              "settings.values cannot use {{token}}, a value of a step hidden from agents",
          }),
        ],
        { title: "Paths" },
      ),
    );
    await readDone(1);
    await readDone(2);
    expect(apply(1).disabled).toBe(true);
    expect(card(1).querySelector("[data-missing]")!.textContent).toContain(
      "path",
    );
    expect(apply(2).disabled).toBe(true);
    expect(
      card(2).querySelector("[data-settings-problem]")!.textContent,
    ).toContain("hidden from agents");
  });

  it("asks the person to set them by hand when the page cannot reach core", async () => {
    fakeCore({ unreachable: true });
    const { posts, post } = server();
    const { app } = await open(
      makeRunbook([settingsStep({ id: 1 })], { title: "Paths" }),
      post,
    );
    await waitFor(() =>
      expect(card(1).querySelector("[data-settings-by-hand]")).toBeTruthy(),
    );
    const box = card(1);
    expect(apply(1)).toBeNull();
    expect(box.querySelector("[data-settings-where]")!.textContent).toBe(
      "Plugins › openbao-secrets › Settings",
    );
    expect(
      box.querySelector('[data-settings-row="kvMount"]')!.textContent,
    ).toContain('"kv"');
    fireEvent.click(box.querySelector("[data-settings-open-plugins]")!);
    expect(app.shellCalls).toContainEqual(
      expect.objectContaining({
        method: "openSingletonTab",
        args: ["plugins"],
      }),
    );
    fireEvent.click(box.querySelector("[data-settings-set-by-hand]")!);
    await pick(locales.settingsStep.byHand.done);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      url: "/steps/1/settings",
      body: { revision: 1, settingsHash: "h".repeat(64), manual: true },
    });
  });

  it("offers no Open Plugins or I set them once the step is done", async () => {
    fakeCore({ unreachable: true });
    const result: SettingsResult = {
      plugin: "openbao-secrets",
      scope: "admin",
      keys: ["kvMount", "strict"],
      asked: SPEC.values,
      before: null,
      after: null,
      errors: null,
      status: null,
      manual: true,
    };
    await open(
      makeRunbook(
        [
          settingsStep({
            id: 1,
            status: "done",
            runs: [
              makeRun({
                mode: "settings",
                status: "done",
                hostId: null,
                settings: result,
              }),
            ],
          }),
        ],
        { title: "Paths" },
      ),
    );
    await waitFor(() =>
      expect(card(1).querySelector("[data-settings-by-hand]")).toBeTruthy(),
    );
    expect(card(1).querySelector("[data-settings-open-plugins]")).toBeNull();
    expect(card(1).querySelector("[data-settings-set-by-hand]")).toBeNull();
  });

  it("asks how an Apply that did not report back went", async () => {
    fakeCore({ values: { kvMount: "kv", strict: true } });
    const { client } = await open(
      makeRunbook(
        [
          settingsStep({
            id: 1,
            runs: [
              makeRun({
                id: 31,
                mode: "settings",
                status: "awaiting-output",
                hostId: null,
                finishedAt: null,
              }),
            ],
          }),
        ],
        { title: "Paths" },
      ),
    );
    // Read: both values are as asked now.
    await waitFor(() =>
      expect(
        card(1).querySelectorAll('[data-settings-row][data-same="true"]'),
      ).toHaveLength(2),
    );
    const box = card(1);
    expect(box.querySelector("[data-settings-unreported]")).toBeTruthy();
    expect(apply(1)).toBeNull();
    // No paste box: the step ends with its own buttons.
    expect(
      box.querySelector("textarea[placeholder]")?.getAttribute("placeholder"),
    ).not.toBe(locales.run.pastePlaceholder);
    fireEvent.click(box.querySelector('[data-settings-end="done"]')!);
    await waitFor(() =>
      expect(client.post).toHaveBeenCalledWith("/steps/1/settings/end", {
        runId: 31,
        outcome: "done",
        after: { kvMount: "kv", strict: true },
      }),
    );
  });
});

describe("list edits on the page (1.4.29, T-058)", () => {
  const LIST_FIELDS = [
    { key: "allowedAppPaths", type: "json" },
    { key: "roles", type: "multiselect" },
    { key: "kvMount", type: "string" },
  ];
  const listPlugin = [plugin("openbao-secrets", LIST_FIELDS)];
  const EDIT = {
    values: {
      allowedAppPaths: { $add: ["x/wyatt-pc"], $remove: ["old/wyatt-pc"] },
    },
  };
  const lines = (row: Element, what: string) =>
    [...row.querySelectorAll(`[data-settings-${what}]`)].map(
      (line) => line.textContent,
    );
  const diffDone = (id: number) =>
    waitFor(() =>
      expect(card(id).querySelector("[data-settings-kept]")).toBeTruthy(),
    );

  it("shows only the items added and removed, the others as a count, and all with Show all", async () => {
    fakeCore({
      plugins: listPlugin,
      values: {
        allowedAppPaths: ["a/wyatt-pc", "old/wyatt-pc", "b/wyatt-pc"],
      },
    });
    await open(
      makeRunbook([settingsStep({ id: 1 }, EDIT)], { title: "Paths" }),
    );
    await diffDone(1);
    const row = card(1).querySelector('[data-settings-row="allowedAppPaths"]')!;
    expect(lines(row, "added")).toEqual(["+ x/wyatt-pc"]);
    expect(lines(row, "removed")).toEqual(["- old/wyatt-pc"]);
    expect(row.querySelector("[data-settings-kept]")!.textContent).toBe(
      "2 other items do not change",
    );
    // The rest of the list is not shown until the person asks.
    expect(row.textContent).not.toContain("a/wyatt-pc");
    expect(row.querySelector("[data-settings-now]")).toBeNull();
    const all = row.querySelector(
      "[data-settings-show-all]",
    ) as HTMLButtonElement;
    expect(all.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(all);
    expect(all.getAttribute("aria-expanded")).toBe("true");
    expect(
      JSON.parse(row.querySelector("[data-settings-now]")!.textContent!),
    ).toEqual(["a/wyatt-pc", "old/wyatt-pc", "b/wyatt-pc"]);
    expect(
      JSON.parse(row.querySelector("[data-settings-asked]")!.textContent!),
    ).toEqual(["a/wyatt-pc", "b/wyatt-pc", "x/wyatt-pc"]);
  });

  it("shows a whole list asked as its change too", async () => {
    fakeCore({
      plugins: listPlugin,
      values: { roles: ["read", "write"] },
    });
    await open(
      makeRunbook(
        [settingsStep({ id: 1 }, { values: { roles: ["read", "admin"] } })],
        { title: "Paths" },
      ),
    );
    await diffDone(1);
    const row = card(1).querySelector('[data-settings-row="roles"]')!;
    expect(lines(row, "added")).toEqual(["+ admin"]);
    expect(lines(row, "removed")).toEqual(["- write"]);
    expect(row.querySelector("[data-settings-kept]")!.textContent).toBe(
      "1 other item does not change",
    );
  });

  it("reads the list again at Apply and writes it with the edit merged in", async () => {
    const values: Record<string, unknown> = {
      allowedAppPaths: ["a/wyatt-pc", "old/wyatt-pc"],
    };
    const core = fakeCore({
      plugins: listPlugin,
      values,
      put: (body) => ({
        status: 200,
        body: { id: "openbao-secrets", values: body },
      }),
    });
    const { posts, post } = server();
    await open(
      makeRunbook([settingsStep({ id: 1 }, EDIT)], { title: "Paths" }),
      post,
    );
    await diffDone(1);
    // Someone adds an item after the card read the list.
    values.allowedAppPaths = ["a/wyatt-pc", "old/wyatt-pc", "c/wyatt-pc"];
    fireEvent.click(apply(1));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("+ x/wyatt-pc");
    expect(dialog.textContent).toContain("- old/wyatt-pc");
    await pick(locales.settingsStep.apply);
    await waitFor(() => expect(posts).toHaveLength(2));
    const put = core.calls.find((call) => call.method === "PUT")!;
    expect(put.body).toEqual({
      allowedAppPaths: ["a/wyatt-pc", "c/wyatt-pc", "x/wyatt-pc"],
    });
    expect(posts[0].body).toMatchObject({
      before: {
        allowedAppPaths: ["a/wyatt-pc", "old/wyatt-pc", "c/wyatt-pc"],
      },
    });
    expect(posts[1].body).toMatchObject({
      outcome: "done",
      after: { allowedAppPaths: ["a/wyatt-pc", "c/wyatt-pc", "x/wyatt-pc"] },
    });
  });

  it("refuses a list edit on a string field, and on a json field that is not a list now", async () => {
    fakeCore({
      plugins: listPlugin,
      values: { allowedAppPaths: { not: "a list" }, kvMount: "kv" },
    });
    await open(
      makeRunbook(
        [
          settingsStep({ id: 1 }, { values: { kvMount: { $add: ["x"] } } }),
          settingsStep({ id: 2, title: "Second" }, EDIT),
        ],
        { title: "Paths" },
      ),
    );
    for (const id of [1, 2]) {
      await waitFor(() =>
        expect(
          card(id).querySelector('[data-settings-refused="not-a-list"]'),
        ).toBeTruthy(),
      );
      expect(apply(id).disabled).toBe(true);
    }
  });
});
